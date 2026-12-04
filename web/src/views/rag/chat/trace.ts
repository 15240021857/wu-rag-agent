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
  /** 参数页展示的文本。工具调用用 JSON，其余用输入原文。 */
  args: string
  /** 只有工具项才有。没有调用时是「无」。 */
  tool?: string
  /** 实际检索的知识库名称。没检索时不填。 */
  kb?: string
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

/** 右侧 Schema 页的说明。没有真实的工具定义文件，只写这条轨迹是什么。 */
export function traceSchema(span: TraceSpan) {
  if (span.type === 'tool' && span.tool === 'clock 当前时间') {
    return 'clock\n用户问当前日期或钟点时调用。返回北京时间，不查知识库。'
  }
  if (span.type === 'tool' && span.tool === 'search_kb 知识库检索') {
    return 'search_kb\n当问题需要知识库资料才能回答时调用。query 是不依赖上文也能检索的完整问句。'
  }
  if (span.type === 'tool') return '本轮没有工具调用。'
  if (span.type === 'system') return '装入本轮的系统提示词，告诉模型该怎么回答。'
  if (span.type === 'user') return '用户这一轮发出的问题。'
  if (span.type === 'context') return '这一轮之前、实际带给模型的近几条历史。最多 5 条。'
  return '模型根据系统提示、用户问题和工具结果生成的回答。思考过程尚未记录。'
}

/** 交给模型的消息上限。当前用户消息占 1 条，上下文最多再带 5 条。 */
const MAX_SENT = 6

/** 把一轮问答拆成系统、用户、上下文、工具、助手。id 用用户消息下标，方便从回答跳过来。 */
export function buildTraceSpans(input: {
  systemPrompt: string
  knowledgeName: string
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
    const contextInput = prior.length
      ? prior.map((row) => `${row.role === 'user' ? '用户' : '助手'}：${row.content}`).join('\n\n')
      : '这是本对话的第一轮，没有更早的消息。'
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
    spans.push(span({
      id: `${base}-context`,
      type: 'context',
      turn,
      title: prior.length ? `带入 ${prior.length} 条历史` : '无历史上下文',
      input: contextInput,
      output: prior.length ? `本轮带入 ${prior.length} 条历史消息` : '未带入历史',
      args: contextInput,
    }))
    spans.push(toolSpan(base, turn, queries, answer, input.knowledgeName, usedClock))
    const summary = [
      '系统提示已装入',
      `用户：${item.content}`,
      queries.length
        ? `工具结果：${citationText(answer) || '已返回'}`
        : usedClock
          ? '工具结果：已返回当前时间'
          : '本轮没有工具结果',
    ].join('\n')
    spans.push(span({
      id: `${base}-assistant`,
      type: 'assistant',
      turn,
      title: '生成回答',
      input: summary,
      output: answer.content || '（尚未生成）',
      args: summary,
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

function span(partial: Omit<TraceSpan, 'step'> & { step?: number }): TraceSpan {
  return { step: 0, ...partial }
}

function searchQueries(answer: ChatMessage) {
  if (answer.queries?.length) return answer.queries
  if (answer.trace?.queries?.length) return answer.trace.queries
  return (answer.steps ?? []).filter((item) => item !== 'clock')
}

function usedClockTool(answer: ChatMessage) {
  return Boolean(
    answer.trace?.tools?.includes('clock') || answer.steps?.includes('clock'),
  )
}

function toolSpan(
  base: string,
  turn: number,
  queries: string[],
  answer: ChatMessage,
  knowledgeName: string,
  usedClock: boolean,
): TraceSpan {
  if (!queries.length && usedClock) {
    return span({
      id: `${base}-tool`,
      type: 'tool',
      turn,
      title: 'clock',
      input: '当前时间',
      output: '已返回北京时间',
      args: '{}',
      tool: 'clock 当前时间',
    })
  }
  if (!queries.length) {
    return span({
      id: `${base}-tool`,
      type: 'tool',
      turn,
      title: '未调用工具',
      input: '本轮没有发起工具调用',
      output: '未调用知识库',
      args: '{}',
      tool: '无',
    })
  }
  const args = JSON.stringify({ queries }, null, 2)
  return span({
    id: `${base}-tool`,
    type: 'tool',
    turn,
    title: 'search_kb',
    input: queries.join('\n'),
    output: citationText(answer) || '没有检索到资料',
    args,
    tool: 'search_kb 知识库检索',
    kb: knowledgeName || '未绑定知识库',
  })
}

function citationText(message: ChatMessage) {
  return (message.citations ?? [])
    .map((cite, index) => `[${index + 1}] ${cite.documentName}\n${cite.content}`)
    .join('\n\n')
}
