import type { PageQuery } from './api'

export type ChunkMethod = 'CHAR' | 'FIXED' | 'HEADING'

/** 新增和调整分段时可选的两种切法。FIXED 只留给旧数据展示。 */
export type ChunkChoice = 'CHAR' | 'HEADING'

export interface ChunkRule {
  chunkMethod: ChunkChoice
  chunkSeparator: string
  chunkSize: number
}
export type KnowledgeVisibility = 'PUBLIC' | 'CUSTOM'
export type VectorStatus = 'PROCESSING' | 'READY' | 'FAILED'

export interface Knowledge {
  id: string
  name: string
  description: string
  visibility: KnowledgeVisibility
  ownerId: string
  ownerName: string
  documentCount: number
  updatedAt: string
}

export interface KnowledgePayload {
  name: string
  description: string
}

export interface KnowledgeQuery extends PageQuery {
  name: string
}

export interface DocumentChunk {
  index: number
  content: string
  charCount: number
}

export interface KnowledgeDocument {
  id: string
  knowledgeId: string
  knowledgeName: string
  fileName: string
  fileType: string
  size: number
  chunkMethod: ChunkMethod
  chunkSeparator: string
  chunkSize: number
  chunkCount: number
  vectorStatus: VectorStatus
  ready: boolean
  progress: number
  updatedAt: string
}

export interface DocumentDetail extends KnowledgeDocument {
  content: string
  chunks: DocumentChunk[]
}

export type DocumentPreviewKind = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'text' | 'none'

export interface DocumentPreview {
  fileName: string
  fileType: string
  kind: DocumentPreviewKind
  url: string | null
  text: string | null
  downloadUrl: string | null
}

export interface DocumentQuery extends PageQuery {
  knowledgeId: string
  fileName: string
  vectorStatus: VectorStatus | ''
}

export interface Citation {
  documentId: string
  documentName: string
  chunkIndex: number
  content: string
  /** gte-rerank-v2 相关度，越大越相关。旧记录可以没有。 */
  score?: number
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  citations?: Citation[]
  /** 这一轮检索过的问句，只在当前页面展示，不写入对话记录。 */
  steps?: string[]
  searching?: boolean
}

export interface ConversationSummary {
  id: string
  title: string
  knowledgeId: string
  knowledgeName: string
  updatedAt: string
}

export interface ConversationDetail extends ConversationSummary {
  systemPrompt: string
  messages: ChatMessage[]
}

export interface ChatPayload {
  conversationId?: string
  knowledgeId: string
  systemPrompt: string
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
}

export type ChatStreamEvent =
  | { kind: 'text'; text: string }
  | { kind: 'citations'; citations: Citation[] }
  | { kind: 'step'; name: string; status: 'start' | 'end'; query?: string }
  | { kind: 'error'; message: string }
  | { kind: 'conversation'; conversationId: string }
  | { kind: 'done' }
