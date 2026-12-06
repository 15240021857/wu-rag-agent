import type { ApiResponse, PageResult } from '@/types/api'
import type {
  ChatOptions,
  ChatPayload,
  ChatStreamEvent,
  Citation,
  ConversationDetail,
  ConversationSummary,
  ChunkRule,
  DocumentChunk,
  DocumentDetail,
  DocumentPreview,
  DocumentQuery,
  Knowledge,
  KnowledgeDocument,
  KnowledgePayload,
  KnowledgeQuery,
  Agent,
  AgentDraft,
  AgentQuery,
  WorkbenchOverview,
} from '@/types/rag'
import { DIRECT_UPLOAD_BYTES } from '@/constants/rag'
import { apiBase, getToken, http, rejectApi } from '@/utils/request'

export function fetchKnowledges(params: KnowledgeQuery) {
  return http<PageResult<Knowledge>>({ url: '/rag/knowledges', method: 'GET', params })
}

export function createKnowledge(data: KnowledgePayload) {
  return http<Knowledge>({ url: '/rag/knowledges', method: 'POST', data })
}

export function updateKnowledge(id: string, data: KnowledgePayload) {
  return http<Knowledge>({ url: `/rag/knowledges/${id}`, method: 'PUT', data })
}

export function deleteKnowledge(id: string) {
  return http<null>({ url: `/rag/knowledges/${id}`, method: 'DELETE' })
}

export function fetchAgents(params: AgentQuery) {
  return http<PageResult<Agent>>({ url: '/rag/agents', method: 'GET', params })
}

export function fetchAgent(id: string) {
  return http<Agent>({ url: `/rag/agents/${id}`, method: 'GET' })
}

export function createAgent(data: AgentDraft) {
  return http<Agent>({ url: '/rag/agents', method: 'POST', data })
}

export function saveAgentDraft(id: string, data: AgentDraft) {
  return http<Agent>({ url: `/rag/agents/${id}`, method: 'PUT', data })
}

export function publishAgent(id: string) {
  return http<Agent>({ url: `/rag/agents/${id}/publish`, method: 'POST' })
}

export function disableAgent(id: string) {
  return http<Agent>({ url: `/rag/agents/${id}/disable`, method: 'POST' })
}

export function enableAgent(id: string) {
  return http<Agent>({ url: `/rag/agents/${id}/enable`, method: 'POST' })
}

export function setDefaultAgent(id: string) {
  return http<Agent>({ url: `/rag/agents/${id}/default`, method: 'POST' })
}

export function deleteAgent(id: string) {
  return http<null>({ url: `/rag/agents/${id}`, method: 'DELETE' })
}

export function fetchDocuments(params: DocumentQuery) {
  return http<PageResult<KnowledgeDocument>>({ url: '/rag/documents', method: 'GET', params })
}

export function fetchDocument(id: string) {
  return http<KnowledgeDocument>({ url: `/rag/documents/${id}`, method: 'GET' })
}

export function fetchDocumentDetail(id: string) {
  return http<DocumentDetail>({ url: `/rag/documents/${id}/detail`, method: 'GET' })
}

export function fetchDocumentPreview(id: string) {
  return http<DocumentPreview>({ url: `/rag/documents/${id}/preview`, method: 'GET' })
}

/** docx、xlsx 预览要原文字节。这个接口返回文件本身，不走 JSON 包装。 */
export async function fetchDocumentFile(id: string) {
  const token = getToken()
  let response: Response
  try {
    response = await fetch(`${apiBase()}/rag/documents/${id}/file`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  } catch {
    throw rejectApi(0, undefined)
  }
  if (!response.ok) throw rejectApi(response.status, await readBody(response))
  return response.arrayBuffer()
}

export function createDocument(knowledgeId: string, file: File, rule: ChunkRule) {
  const body = new FormData()
  body.append('file', file)
  body.append('knowledgeId', knowledgeId)
  appendChunkRule(body, rule)
  return http<KnowledgeDocument>({
    url: '/rag/documents',
    method: 'POST',
    data: body,
    timeout: 120_000,
  })
}

interface UploadSession {
  uploadId: string
  received: number[]
  chunkSize: number
}

/** 10MB 及以下一次上传。更大的按片上传，进度按已传到的字节计算，中断后用同一个文件接着传。 */
export async function uploadKnowledgeFile(
  knowledgeId: string,
  file: File,
  rule: ChunkRule,
  onProgress?: (percent: number) => void,
) {
  if (file.size <= DIRECT_UPLOAD_BYTES) {
    onProgress?.(100)
    return createDocument(knowledgeId, file, rule)
  }
  const fingerprint = `${knowledgeId}|${file.name}|${file.size}|${file.lastModified}`
  const session = await beginUpload(knowledgeId, file, rememberedUploadId(fingerprint))
  rememberUpload(fingerprint, session.uploadId)
  const pending = missingIndexes(file.size, session.chunkSize, session.received)
  let sent = file.size - pending.reduce((sum, index) => sum + sliceSize(file.size, session.chunkSize, index), 0)
  onProgress?.(Math.min(99, Math.round((sent / file.size) * 100)))
  for (const index of pending) {
    const start = index * session.chunkSize
    const slice = file.slice(start, start + session.chunkSize)
    await sendChunk(session.uploadId, index, slice)
    sent += slice.size
    onProgress?.(Math.min(99, Math.round((sent / file.size) * 100)))
  }
  const document = await completeUpload(session.uploadId, rule)
  forgetUpload(fingerprint)
  onProgress?.(100)
  return document
}

function beginUpload(knowledgeId: string, file: File, uploadId: string) {
  return http<UploadSession>({
    url: '/rag/documents/uploads',
    method: 'POST',
    data: {
      knowledgeId,
      fileName: file.name,
      fileSize: file.size,
      ...(uploadId ? { uploadId } : {}),
    },
  })
}

function sendChunk(uploadId: string, index: number, slice: Blob) {
  const body = new FormData()
  body.append('index', String(index))
  body.append('file', slice, 'chunk')
  return http<UploadSession>({
    url: `/rag/documents/uploads/${uploadId}/chunks`,
    method: 'POST',
    data: body,
    timeout: 120_000,
  })
}

function completeUpload(uploadId: string, rule: ChunkRule) {
  return http<KnowledgeDocument>({
    url: `/rag/documents/uploads/${uploadId}/complete`,
    method: 'POST',
    data: rule,
    timeout: 180_000,
  })
}

function missingIndexes(fileSize: number, chunkSize: number, received: number[]) {
  const have = new Set(received)
  const count = Math.ceil(fileSize / chunkSize)
  const pending: number[] = []
  for (let index = 0; index < count; index += 1) {
    if (!have.has(index)) pending.push(index)
  }
  return pending
}

function sliceSize(fileSize: number, chunkSize: number, index: number) {
  const start = index * chunkSize
  return Math.min(chunkSize, fileSize - start)
}

const UPLOAD_MEMORY_KEY = 'rag-doc-upload'

function rememberedUploadId(fingerprint: string) {
  const map = readUploadMemory()
  return map[fingerprint] ?? ''
}

function rememberUpload(fingerprint: string, uploadId: string) {
  const map = readUploadMemory()
  map[fingerprint] = uploadId
  localStorage.setItem(UPLOAD_MEMORY_KEY, JSON.stringify(map))
}

function forgetUpload(fingerprint: string) {
  const map = readUploadMemory()
  delete map[fingerprint]
  localStorage.setItem(UPLOAD_MEMORY_KEY, JSON.stringify(map))
}

function readUploadMemory() {
  try {
    const raw = localStorage.getItem(UPLOAD_MEMORY_KEY)
    if (!raw) return {} as Record<string, string>
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as Record<string, string>
  } catch {
    return {}
  }
}

/** 上传前预览 txt、md。和入库使用同一套切分。 */
export function previewChunkText(payload: ChunkRule & { content: string; fileName: string }) {
  return http<{ chunks: DocumentChunk[] }>({
    url: '/rag/documents/chunk-preview',
    method: 'POST',
    data: payload,
    timeout: 60_000,
  })
}

/** 调整分段时预览。pdf 使用已经保存的 Markdown。 */
export function previewDocumentChunks(id: string, rule: ChunkRule) {
  return http<{ chunks: DocumentChunk[] }>({
    url: `/rag/documents/${id}/chunk-preview`,
    method: 'POST',
    data: rule,
    timeout: 60_000,
  })
}

/** 按新规则重新切块并更新向量。 */
export function rechunkDocument(id: string, rule: ChunkRule) {
  return http<KnowledgeDocument>({
    url: `/rag/documents/${id}/rechunk`,
    method: 'POST',
    data: rule,
    timeout: 30_000,
  })
}

function appendChunkRule(body: FormData, rule: ChunkRule) {
  body.append('chunkMethod', rule.chunkMethod)
  body.append('chunkSeparator', rule.chunkSeparator)
  body.append('chunkSize', String(rule.chunkSize))
}

export function deleteDocument(id: string) {
  return http<null>({ url: `/rag/documents/${id}`, method: 'DELETE' })
}

export function fetchWorkbench() {
  return http<WorkbenchOverview>({ url: '/rag/workbench', method: 'GET' })
}

export function fetchChatAgents() {
  return http<ChatOptions>({ url: '/rag/chat/agents', method: 'GET' })
}

export function fetchConversations(agentId?: string, debug = false) {
  return http<ConversationSummary[]>({
    url: '/rag/conversations',
    method: 'GET',
    params: {
      ...(agentId ? { agentId } : {}),
      ...(debug ? { debug: true } : {}),
    },
  })
}

export function fetchConversation(id: string) {
  return http<ConversationDetail>({ url: `/rag/conversations/${id}`, method: 'GET' })
}

export function deleteConversation(id: string) {
  return http<null>({ url: `/rag/conversations/${id}`, method: 'DELETE' })
}

/** 点赞或点踩。reaction 传 null 表示取消，feedback 可以是空字符串。 */
export function sendMessageFeedback(
  id: string,
  body: { reaction: 'UP' | 'DOWN' | null; feedback?: string },
) {
  return http<{ id: string; reaction: 'UP' | 'DOWN' | null; feedback: string }>({
    url: `/rag/messages/${id}/feedback`,
    method: 'PATCH',
    data: body,
  })
}

export async function sendChat(data: ChatPayload, onEvent: (event: ChatStreamEvent) => void, signal?: AbortSignal) {
  let response: Response
  try {
    const token = getToken()
    response = await fetch(`${apiBase()}/rag/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
      signal,
    })
  } catch {
    throw rejectApi(0, undefined)
  }
  const contentType = response.headers.get('content-type') ?? ''
  if (!response.ok || !contentType.includes('text/event-stream')) {
    throw rejectApi(response.status, await readBody(response))
  }
  try {
    await readSse(response, onEvent)
  } catch (error) {
    if (signal?.aborted) throw error
    throw rejectApi(0, undefined)
  }
}

async function readBody(response: Response): Promise<ApiResponse<unknown> | undefined> {
  try {
    const body: unknown = await response.json()
    if (!isRecord(body)) return undefined
    return {
      code: typeof body.code === 'number' ? body.code : response.status,
      message: typeof body.message === 'string' ? body.message : '',
      data: body.data ?? null,
    }
  } catch {
    return undefined
  }
}

async function readSse(response: Response, onEvent: (event: ChatStreamEvent) => void) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('检索服务不可用')
  const decoder = new TextDecoder()
  let pending = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const blocks = pending.split('\n\n')
      pending = blocks.pop() ?? ''
      for (const block of blocks) {
        const event = readBlock(block)
        if (event) onEvent(event)
      }
      if (done) break
    }
  } finally {
    reader.releaseLock()
  }
}

function readBlock(block: string): ChatStreamEvent | undefined {
  const data = block
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trimStart())
    .join('\n')
  if (!data) return undefined
  if (data === '[DONE]') return { kind: 'done' }
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return undefined
  }
  if (!isRecord(parsed)) return undefined
  if (typeof parsed.error === 'string') return { kind: 'error', message: parsed.error }
  const usage = readUsage(parsed.usage)
  if (usage) return usage
  if (typeof parsed.thinking === 'string' && parsed.thinking) {
    return { kind: 'thinking', text: parsed.thinking }
  }
  const step = readStep(parsed.step)
  if (step) return step
  const citations = readCitations(parsed.citations)
  if (citations) return { kind: 'citations', citations }
  if (typeof parsed.text === 'string') return { kind: 'text', text: parsed.text }
  if (typeof parsed.conversationId === 'string') return { kind: 'conversation', conversationId: parsed.conversationId }
  return undefined
}

function readStep(value: unknown): Extract<ChatStreamEvent, { kind: 'step' }> | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.name !== 'string' || !value.name) return undefined
  if (value.status !== 'start' && value.status !== 'end') return undefined
  const query = typeof value.query === 'string' ? value.query : undefined
  const result = typeof value.result === 'string' ? value.result : undefined
  const kbIds = Array.isArray(value.kbIds)
    ? value.kbIds.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
  return {
    kind: 'step',
    name: value.name,
    status: value.status,
    ...(query ? { query } : {}),
    ...(result ? { result } : {}),
    ...(kbIds.length ? { kbIds } : {}),
  }
}

function readUsage(value: unknown): Extract<ChatStreamEvent, { kind: 'usage' }> | undefined {
  if (!isRecord(value)) return undefined
  const elapsedMs = readCount(value.elapsedMs)
  const totalTokens = readCount(value.totalTokens)
  const firstTokenMs = readCount(value.firstTokenMs)
  if (elapsedMs === undefined && totalTokens === undefined && firstTokenMs === undefined) return undefined
  return {
    kind: 'usage',
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
    ...(firstTokenMs === undefined ? {} : { firstTokenMs }),
  }
}

function readCount(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.round(value)
}

function readCitations(value: unknown): Citation[] | undefined {
  if (!Array.isArray(value)) return undefined
  const citations: Citation[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    if (
      typeof item.documentId !== 'string' ||
      typeof item.documentName !== 'string' ||
      typeof item.content !== 'string' ||
      typeof item.chunkIndex !== 'number'
    ) {
      continue
    }
    const score =
      typeof item.score === 'number' && Number.isFinite(item.score) ? item.score : undefined
    citations.push({
      documentId: item.documentId,
      documentName: item.documentName,
      chunkIndex: item.chunkIndex,
      content: item.content,
      ...(score === undefined ? {} : { score }),
    })
  }
  return citations.length ? citations : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
