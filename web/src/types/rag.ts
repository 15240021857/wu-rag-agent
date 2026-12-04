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

export type AgentStatus = 'DRAFT' | 'PUBLISHED' | 'DISABLED'
export type AgentTool = 'search_kb' | 'clock'

/** 智能体卡片和编排页共用。kbIds、prompt 是草稿，不是已发布快照。 */
export interface Agent {
  id: string
  name: string
  description: string
  status: AgentStatus
  dirty: boolean
  isDefault: boolean
  ownerName: string
  visibility: KnowledgeVisibility
  prompt: string
  kbIds: string[]
  tools: string[]
  /** 指定部门。本企业公开时为空。 */
  deptIds: string[]
  /** 用户白名单。本企业公开时为空。 */
  userIds: string[]
  kbCount: number
  updatedAt: string
}

export interface AgentDraft {
  name: string
  description: string
  prompt: string
  visibility: KnowledgeVisibility
  kbIds: string[]
  tools: string[]
  deptIds: string[]
  userIds: string[]
}

export interface AgentQuery extends PageQuery {
  name?: string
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
  /** 服务端保存的检索问句，以及本轮用过的工具。刷新后靠它还原轨迹。 */
  trace?: { queries: string[]; tools?: string[] }
  /** 这一轮检索过的问句。当前页面先用它显示，保存后与 trace.queries 一致。 */
  queries?: string[]
  steps?: string[]
  searching?: boolean
}

export interface ConversationSummary {
  id: string
  title: string
  agentId: string
  agentName: string
  knowledgeId: string
  knowledgeName: string
  updatedAt: string
}

export interface ChatAgentOption {
  id: string
  name: string
}

export interface ChatOptions {
  defaultAgentId: string
  agents: ChatAgentOption[]
}

export interface WorkbenchRank {
  name: string
  count: number
}

export interface WorkbenchOverview {
  publishedAgents: number
  knowledges: number
  documents: number
  todayQuestions: number
  todayTokens: number
  noAnswerRate: number
  days: string[]
  questionCounts: number[]
  tokenCounts: number[]
  knowledgeRank: WorkbenchRank[]
  agentRank: WorkbenchRank[]
}

export interface ConversationDetail extends ConversationSummary {
  systemPrompt: string
  messages: ChatMessage[]
}

export interface ChatPayload {
  conversationId?: string
  agentId?: string
  /** 编排页调试。用草稿，不进员工历史。 */
  debug?: boolean
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
}

export type ChatStreamEvent =
  | { kind: 'text'; text: string }
  | { kind: 'citations'; citations: Citation[] }
  | { kind: 'step'; name: string; status: 'start' | 'end'; query?: string }
  | { kind: 'error'; message: string }
  | { kind: 'conversation'; conversationId: string }
  | { kind: 'done' }
