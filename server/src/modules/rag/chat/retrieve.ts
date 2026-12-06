export interface IncomingCitation {
  documentId: string;
  chunkIndex: number;
  content: string;
  /** gte-rerank-v2 相关度，越大越相关。旧事件可以没有。 */
  score?: number;
}

export type SsePiece =
  | { kind: 'text'; text: string }
  | { kind: 'citations'; citations: IncomingCitation[] }
  | { kind: 'step'; name: string; status: 'start' | 'end'; query?: string; result?: string; kbIds?: string[] }
  | { kind: 'thinking'; text: string }
  | { kind: 'usage'; elapsedMs?: number; totalTokens?: number; firstTokenMs?: number }
  | { kind: 'error'; message: string }
  | { kind: 'done' };

export function readSse(buffer: string): { pieces: SsePiece[]; rest: string } {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  const pieces: SsePiece[] = [];
  for (const block of blocks) {
    const piece = readBlock(block);
    if (piece) pieces.push(piece);
  }
  return { pieces, rest };
}

function readBlock(block: string): SsePiece | undefined {
  const data = block
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trimStart())
    .join('\n');
  if (!data) return undefined;
  if (data === '[DONE]') return { kind: 'done' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  if (typeof parsed.error === 'string') {
    return { kind: 'error', message: parsed.error };
  }
  const usage = readUsage(parsed.usage);
  if (usage) return usage;
  if (typeof parsed.thinking === 'string' && parsed.thinking) {
    return { kind: 'thinking', text: parsed.thinking };
  }
  const step = readStep(parsed.step);
  if (step) return step;
  const citations = readCitations(parsed.citations);
  if (citations) return { kind: 'citations', citations };
  if (typeof parsed.text === 'string') {
    return { kind: 'text', text: parsed.text };
  }
  return undefined;
}

function readStep(
  value: unknown,
): Extract<SsePiece, { kind: 'step' }> | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.name !== 'string' || !value.name) return undefined;
  if (value.status !== 'start' && value.status !== 'end') return undefined;
  const query = typeof value.query === 'string' ? value.query : undefined;
  const result = typeof value.result === 'string' ? value.result : undefined;
  const kbIds = Array.isArray(value.kbIds)
    ? value.kbIds.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
  return {
    kind: 'step',
    name: value.name,
    status: value.status,
    ...(query ? { query } : {}),
    ...(result ? { result } : {}),
    ...(kbIds.length ? { kbIds } : {}),
  };
}

/** 这一轮的耗时和 Token。没有有效数字时不当成事件。 */
function readUsage(
  value: unknown,
): Extract<SsePiece, { kind: 'usage' }> | undefined {
  if (!isRecord(value)) return undefined;
  const elapsedMs = readCount(value.elapsedMs);
  const totalTokens = readCount(value.totalTokens);
  const firstTokenMs = readCount(value.firstTokenMs);
  if (
    elapsedMs === undefined &&
    totalTokens === undefined &&
    firstTokenMs === undefined
  ) {
    return undefined;
  }
  return {
    kind: 'usage',
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
    ...(firstTokenMs === undefined ? {} : { firstTokenMs }),
  };
}

function readCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

function readCitations(value: unknown): IncomingCitation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const citations: IncomingCitation[] = [];
  for (const [index, item] of value.entries()) {
    if (!isRecord(item)) continue;
    if (typeof item.documentId !== 'string' || typeof item.content !== 'string') {
      continue;
    }
    if (!item.content.trim()) continue;
    const chunkIndex =
      typeof item.chunkIndex === 'number' && Number.isFinite(item.chunkIndex)
        ? item.chunkIndex
        : index;
    const score = readScore(item.score);
    citations.push({
      documentId: item.documentId,
      chunkIndex,
      content: item.content,
      ...(score === undefined ? {} : { score }),
    });
  }
  return citations.length ? citations : undefined;
}

function readScore(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
