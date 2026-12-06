import { readSse } from './retrieve.js';

describe('readSse', () => {
  it('joins text pieces and recognizes the terminal marker', () => {
    const first = readSse('data: {"text":"你"}\n\ndata: {"te');
    const second = readSse(`${first.rest}xt":"好"}\n\ndata: [DONE]\n\n`);

    expect(first.pieces).toEqual([{ kind: 'text', text: '你' }]);
    expect(second.pieces).toEqual([
      { kind: 'text', text: '好' },
      { kind: 'done' },
    ]);
    expect(
      [...first.pieces, ...second.pieces]
        .filter((piece) => piece.kind === 'text')
        .map((piece) => piece.text)
        .join(''),
    ).toBe('你好');
  });

  it('reads an error event and leaves an unfinished block buffered', () => {
    const parsed = readSse('data: {"error":"模型不可用"}\n\ndata: {"text":');

    expect(parsed.pieces).toEqual([{ kind: 'error', message: '模型不可用' }]);
    expect(parsed.rest).toBe('data: {"text":');
  });

  it('reads thinking text and the knowledge base ids on a step', () => {
    const parsed = readSse(
      'data: {"thinking":"先按姓名检索"}\n\ndata: {"step":{"name":"retrieve","status":"start","query":"吴振华的简历","kbIds":["kb1"]}}\n\n',
    );

    expect(parsed.pieces).toEqual([
      { kind: 'thinking', text: '先按姓名检索' },
      {
        kind: 'step',
        name: 'retrieve',
        status: 'start',
        query: '吴振华的简历',
        kbIds: ['kb1'],
      },
    ]);
  });

  it('reads usage and keeps a tool result on the step', () => {
    const parsed = readSse(
      'data: {"usage":{"elapsedMs":1300,"totalTokens":128,"firstTokenMs":400}}\n\ndata: {"step":{"name":"retrieve","status":"end","result":"没有检索到资料"}}\n\n',
    );

    expect(parsed.pieces).toEqual([
      { kind: 'usage', elapsedMs: 1300, totalTokens: 128, firstTokenMs: 400 },
      { kind: 'step', name: 'retrieve', status: 'end', result: '没有检索到资料' },
    ]);
  });

  it('reads a retrieve step without treating it as answer text', () => {
    const parsed = readSse(
      'data: {"step":{"name":"retrieve","status":"start","query":"年假怎么算"}}\n\n',
    );

    expect(parsed.pieces).toEqual([
      {
        kind: 'step',
        name: 'retrieve',
        status: 'start',
        query: '年假怎么算',
      },
    ]);
  });

  it('keeps a rerank score and still reads citations without one', () => {
    const parsed = readSse(
      'data: {"citations":[{"documentId":"d1","chunkIndex":0,"content":"原文","score":0.82},{"documentId":"d2","chunkIndex":1,"content":"旧引用"},{"documentId":"d3","chunkIndex":2,"content":"坏分","score":"high"}]}\n\n',
    );

    expect(parsed.pieces).toEqual([
      {
        kind: 'citations',
        citations: [
          { documentId: 'd1', chunkIndex: 0, content: '原文', score: 0.82 },
          { documentId: 'd2', chunkIndex: 1, content: '旧引用' },
          { documentId: 'd3', chunkIndex: 2, content: '坏分' },
        ],
      },
    ]);
  });

  it('reads citation events and skips incomplete items', () => {
    const parsed = readSse(
      'data: {"citations":[{"documentId":"d1","chunkIndex":0,"content":"原文"},{"content":"缺文档"}]}\n\n',
    );

    expect(parsed.pieces).toEqual([
      {
        kind: 'citations',
        citations: [{ documentId: 'd1', chunkIndex: 0, content: '原文' }],
      },
    ]);
  });
});
