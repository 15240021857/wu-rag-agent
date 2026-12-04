/** 兜底回答里会出现的句子。用来算无答案率，不代表检索失败。 */
const NO_ANSWER_MARKS = ['在资料中没有找到相关内容', '资料中没找到'];

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface WorkbenchMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
  knowledgeId: string | null;
  knowledgeName: string;
  agentId: string | null;
  agentName: string;
}

export interface RankItem {
  name: string;
  count: number;
}

/** 上海自然日，格式 YYYY-MM-DD。 */
export function shanghaiDay(date: Date) {
  return new Date(date.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

/** 含今天在内的 7 个自然日。 */
export function lastSevenDays(now: Date) {
  const today = shanghaiDay(now);
  const [year, month, day] = today.split('-').map(Number);
  const start = Date.UTC(year, month - 1, day);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start - (6 - index) * 24 * 60 * 60 * 1000);
    return date.toISOString().slice(0, 10);
  });
}

export function dayLabel(day: string) {
  return day.slice(5);
}

export function isNoAnswer(content: string) {
  return NO_ANSWER_MARKS.some((mark) => content.includes(mark));
}

/** 把 7 天内的消息收成趋势、今日问答、无答案率和两个排行。Token 还没记录，固定为 0。 */
export function summarizeMessages(messages: WorkbenchMessage[], now: Date) {
  const days = lastSevenDays(now);
  const daySet = new Set(days);
  const today = days[days.length - 1] ?? '';
  const questionCounts = days.map(() => 0);
  const tokenCounts = days.map(() => 0);
  const knowledgeCounts = new Map<string, { name: string; count: number }>();
  const agentCounts = new Map<string, { name: string; count: number }>();
  let todayQuestions = 0;
  let todayAnswers = 0;
  let todayMisses = 0;

  for (const message of messages) {
    const day = shanghaiDay(message.createdAt);
    if (!daySet.has(day)) continue;
    const index = days.indexOf(day);
    if (message.role === 'user') {
      questionCounts[index] += 1;
      if (day === today) todayQuestions += 1;
      addRank(knowledgeCounts, message.knowledgeId, message.knowledgeName);
      addRank(agentCounts, message.agentId, message.agentName);
    } else if (day === today) {
      todayAnswers += 1;
      if (isNoAnswer(message.content)) todayMisses += 1;
    }
  }

  const noAnswerRate = todayAnswers
    ? Math.round((todayMisses / todayAnswers) * 1000) / 10
    : 0;

  return {
    days: days.map(dayLabel),
    questionCounts,
    tokenCounts,
    todayQuestions,
    todayTokens: 0,
    noAnswerRate,
    knowledgeRank: topRank(knowledgeCounts),
    agentRank: topRank(agentCounts),
  };
}

function addRank(
  bucket: Map<string, { name: string; count: number }>,
  id: string | null,
  name: string,
) {
  if (!id || !name) return;
  const current = bucket.get(id) ?? { name, count: 0 };
  current.count += 1;
  bucket.set(id, current);
}

function topRank(bucket: Map<string, { name: string; count: number }>): RankItem[] {
  return [...bucket.values()]
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, 'zh'))
    .slice(0, 5)
    .map((item) => ({ name: item.name, count: item.count }));
}
