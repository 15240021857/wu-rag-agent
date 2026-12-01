import type { ApiResponse, PageResult } from '@/types/api'
import type {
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
} from '@/types/rag'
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

export function fetchConversations() {
  return http<ConversationSummary[]>({ url: '/rag/conversations', method: 'GET' })
}

export function fetchConversation(id: string) {
  return http<ConversationDetail>({ url: `/rag/conversations/${id}`, method: 'GET' })
}

export function deleteConversation(id: string) {
  return http<null>({ url: `/rag/conversations/${id}`, method: 'DELETE' })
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
  return {
    kind: 'step',
    name: value.name,
    status: value.status,
    ...(query ? { query } : {}),
  }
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
