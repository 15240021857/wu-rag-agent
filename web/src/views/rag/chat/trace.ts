import type { ChatMessage } from '@/types/rag'

export type TraceType = 'system' | 'user' | 'context' | 'assistant' | 'tool'

export interface TraceSpan {
  id: string
  type: TraceType
  turn: number
  /** 这一轮里的第几步，从 1 开始。 */
  step: number
  title: string
  input: string
  output: string
  /** 工具参数。检索是问句，当前时间是空对象。 */
  args: string
  tool?: string
  /** 这一轮实际检索的知识库名称。 */
  kb?: string
  /** 这次检索过滤用的知识库 id。 */
  kbIds?: string[]
  /** 模型这一轮的思考。没有就不显示。 */
  thinking?: string
  /** 助手回答上记下的用量。没有就不显示。 */
  elapsedMs?: number
  totalTokens?: number
  firstTokenMs?: number
  startedAt?: string
  /** 这一轮真正调用过的工具名。 */
  toolsUsed?: string[]
}

export const TRACE_LABEL: Record<TraceType, string> = {
  system: '系统',
  user: '用户',
  context: '上下文',
  assistant: '助手',
  tool: '工具',
}

export const TRACE_LAYER: Record<TraceType, string> = {
  system: '系统提示',
  user: '用户消息',
  context: '上下文',
  assistant: '助手消息',
  tool: '工具调用',
}

/** 系统页「工具」tab 的说明。这是定义，不是某一次调用。 */
export const TOOL_CATALOG: Record<string, { label: string; detail: string }> = {
  search_kb: {
    label: 'search_kb 知识库检索',
    detail:
      '答案在企业文档里才调用。query 是不依赖上文也能检索的完整问句。\n\n{\n  "type": "object",\n  "properties": {\n    "query": { "type": "string" }\n  },\n  "required": ["query"]\n}',
  },
  clock: {
    label: 'clock 当前时间',
    detail: '用户要现在的日期或钟点才调用。无参数。',
  },
}

export function toolCatalog(names: string[]) {
  return names
    .filter((name) => TOOL_CATALOG[name])
    .map((name) => ({ name, ...TOOL_CATALOG[name] }))
}

export function toolSchema(name: string) {
  return TOOL_CATALOG[name]?.detail ?? ''
}

/** 交给模型的消息上限。当前用户消息占 1 条，上下文最多再带 5 条。 */
const MAX_SENT = 6

/** 把一轮问答拆成系统、用户、上下文、工具、助手。没发生的步骤不出现。 */
export function buildTraceSpans(input: {
  systemPrompt: string
  knowledgeName: string
  knowledgeIds: string[]
  messages: ChatMessage[]
}): TraceSpan[] {
  const spans: TraceSpan[] = []
  let turn = 0
  input.messages.forEach((item, index) => {
    if (item.role !== 'user') return
    const answer = input.messages[index + 1]
    if (!answer || answer.role !== 'assistant') return
    turn += 1
    const prior = input.messages.slice(0, index + 1).slice(-MAX_SENT).slice(0, -1)
    const queries = searchQueries(answer)
    const usedClock = usedClockTool(answer)
    const base = String(index)
    const prompt = input.systemPrompt.trim() || '（没有系统提示）'
    spans.push(span({
      id: `${base}-system`,
      type: 'system',
      turn,
      title: '初始系统提示词',
      input: prompt,
      output: '已装入本轮系统提示',
      args: prompt,
    }))
    spans.push(span({
      id: `${base}-user`,
      type: 'user',
      turn,
      title: item.content || '用户消息',
      input: item.content,
      output: '已写入本轮用户消息',
      args: item.content,
    }))
    const contextInput = contextText(input.knowledgeIds, input.knowledgeName, prior)
    spans.push(span({
      id: `${base}-context`,
      type: 'context',
      turn,
      title: prior.length ? `检索范围 · ${prior.length} 条历史` : '检索范围',
      input: contextInput,
      output: prior.length ? `本轮带入 ${prior.length} 条历史消息` : '没有更早的消息',
      args: contextInput,
      kb: input.knowledgeName || '未绑定知识库',
      kbIds: input.knowledgeIds,
    }))
    queries.forEach((query, queryIndex) => {
      spans.push(span({
        id: `${base}-search-${queryIndex}`,
        type: 'tool',
        turn,
        title: `search_kb ${query}`,
        input: query,
        output: citationText(answer) || '没有检索到资料',
        args: JSON.stringify(
          { query, kb_ids: input.knowledgeIds },
          null,
          2,
        ),
        tool: 'search_kb 知识库检索',
        kb: input.knowledgeName || '未绑定知识库',
        kbIds: input.knowledgeIds,
      }))
    })
    if (usedClock) {
      spans.push(span({
        id: `${base}-clock`,
        type: 'tool',
        turn,
        title: 'clock',
        input: '当前时间',
        output: '已返回北京时间',
        args: '{}',
        tool: 'clock 当前时间',
      }))
    }
    const usedNames = [
      ...(queries.length ? ['search_kb'] : []),
      ...(usedClock ? ['clock'] : []),
    ]
    const summary = [
      '系统提示已装入',
      `用户：${item.content}`,
      usedNames.length ? `工具：${usedNames.join('、')}` : '本轮没有工具结果',
    ].join('\n')
    spans.push(span({
      id: `${base}-assistant`,
      type: 'assistant',
      turn,
      title: '生成回答',
      input: summary,
      output: answer.content || '（尚未生成）',
      args: summary,
      elapsedMs: answer.elapsedMs,
      totalTokens: answer.totalTokens,
      firstTokenMs: answer.firstTokenMs,
      startedAt: answer.createdAt,
      toolsUsed: usedNames,
      thinking: answer.thinking || answer.trace?.thinking,
    }))
  })
  const stepOfTurn = new Map<number, number>()
  for (const item of spans) {
    const next = (stepOfTurn.get(item.turn) ?? 0) + 1
    stepOfTurn.set(item.turn, next)
    item.step = next
  }
  return spans
}

function contextText(
  knowledgeIds: string[],
  knowledgeName: string,
  prior: ChatMessage[],
) {
  const scope = [
    `kb_id：${knowledgeIds.length ? knowledgeIds.join('、') : '未绑定'}`,
    `知识库：${knowledgeName || '未绑定知识库'}`,
  ]
  const history = prior.length
    ? prior.map((row) => `${row.role === 'user' ? '用户' : '助手'}：${row.content}`).join('\n\n')
    : '这是本对话的第一轮，没有更早的消息。'
  return `${scope.join('\n')}\n\n历史消息\n${history}`
}

function span(partial: Omit<TraceSpan, 'step'> & { step?: number }): TraceSpan {
  return { step: 0, ...partial }
}

function searchQueries(answer: ChatMessage) {
  if (answer.queries?.length) return answer.queries
  if (answer.trace?.queries?.length) return answer.trace.queries
  return (answer.calls ?? [])
    .map((item) => (item.name === 'search_kb' ? item.query : ''))
    .filter((item): item is string => Boolean(item))
}

function usedClockTool(answer: ChatMessage) {
  return Boolean(
    answer.trace?.tools?.includes('clock') ||
    answer.calls?.some((item) => item.name === 'clock'),
  )
}

function citationText(message: ChatMessage) {
  return (message.citations ?? [])
    .map((cite, index) => `[${index + 1}] ${cite.documentName}\n${cite.content}`)
    .join('\n\n')
}
