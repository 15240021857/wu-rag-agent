import { ConfigService } from '@nestjs/config';
import { AgentStatus, DataScope, KnowledgeVisibility, MessageRole } from '@prisma/client';
import type { Response } from 'express';
import type { AppConfig } from '../../../config/configuration.js';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/auth.types.js';
import type { KnowledgeAccessService } from '../knowledge/knowledge-access.service.js';
import { ChatService } from './chat.service.js';

const user: AuthUser = {
  id: 'u1',
  username: 'admin',
  companyId: 'c1',
  deptId: 'd1',
  permissions: [],
  dataScope: DataScope.ALL,
};

describe('ChatService', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  function setup() {
    const prisma = {
      conversation: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        deleteMany: vi.fn(),
      },
      chatMessage: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn(),
        update: vi.fn(),
      },
      document: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      agent: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
      },
      knowledge: {
        findMany: vi.fn(),
      },
      company: {
        findUnique: vi.fn(),
      },
    };
    const access = { requireReadable: vi.fn() };
    const config = {
      get: vi.fn(() => 'http://rag.test'),
    } as unknown as ConfigService<AppConfig, true>;
    const service = new ChatService(
      prisma as unknown as PrismaService,
      access as unknown as KnowledgeAccessService,
      config,
    );
    return { prisma, access, service };
  }

  function usePublishedAgent(
    prisma: ReturnType<typeof setup>['prisma'],
    prompt: string,
    tools?: string[],
  ) {
    prisma.agent.findFirst.mockResolvedValue({
      id: 'a1',
      companyId: 'c1',
      ownerId: 'u1',
      status: AgentStatus.PUBLISHED,
      publishedVisibility: KnowledgeVisibility.PUBLIC,
      publishedPrompt: prompt,
      publishedKbIds: ['kb1'],
      publishedTools: tools,
      publishedDeptIds: [],
      publishedUserIds: [],
    });
    prisma.knowledge.findMany.mockResolvedValue([{ id: 'kb1' }]);
  }

  it('forwards text and stores the answer after the stream finishes', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '只根据资料回答');
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.kb_ids).toEqual(['kb1']);
      expect(body.system_prompt).toBe('只根据资料回答');
      expect(body.tools).toEqual(['search_kb']);
      expect(body.messages).toEqual([
        { role: MessageRole.user, content: '知识库怎么回答' },
      ]);
      return sseResponse([
        'data: {"text":"根据"}\n\n',
        'data: {"text":"资料"}\n\n',
        'data: [DONE]\n\n',
      ]);
    });
    const res = fakeResponse();

    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '知识库怎么回答' }],
      },
      res,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'http://rag.test/internal/rag/agent',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(res.chunks).toEqual([
      'data: {"text":"根据"}\n\n',
      'data: {"text":"资料"}\n\n',
      'data: {"conversationId":"conv1"}\n\n',
      'data: [DONE]\n\n',
    ]);
    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: '知识库怎么回答',
          agentId: 'a1',
          knowledgeId: 'kb1',
          systemPrompt: '只根据资料回答',
          messages: {
            create: [
              { role: MessageRole.user, content: '知识库怎么回答', sort: 0 },
              { role: MessageRole.assistant, content: '根据资料', sort: 1 },
            ],
          },
        }),
      }),
    );
  });

  it('replaces an owned conversation without reading previous messages', async () => {
    const { prisma, access, service } = setup();
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv1',
      agentId: null,
      knowledgeId: 'kb1',
      systemPrompt: '',
    });
    access.requireReadable.mockResolvedValue({ id: 'kb1', name: '手册' });
    prisma.conversation.update.mockResolvedValue({ id: 'conv1' });
    fetchMock.mockResolvedValue(
      sseResponse(['data: {"text":"新回答"}\n\ndata: [DONE]\n\n']),
    );
    const res = fakeResponse();

    await service.ask(
      user,
      {
        conversationId: 'conv1',
        messages: [
          { role: MessageRole.user, content: '第一问' },
          { role: MessageRole.assistant, content: '旧回答' },
          { role: MessageRole.user, content: '再问一句' },
        ],
      },
      res,
    );

    expect(prisma.conversation.findFirst).toHaveBeenCalledWith({
      where: { id: 'conv1', userId: 'u1' },
      select: {
        id: true,
        agentId: true,
        knowledgeId: true,
        systemPrompt: true,
        debug: true,
      },
    });
    expect(prisma.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: {
            deleteMany: {},
            create: [
              { role: MessageRole.user, content: '第一问', sort: 0 },
              { role: MessageRole.assistant, content: '旧回答', sort: 1 },
              { role: MessageRole.user, content: '再问一句', sort: 2 },
              { role: MessageRole.assistant, content: '新回答', sort: 3 },
            ],
          },
        }),
      }),
    );
    expect(res.chunks.at(-2)).toBe('data: {"conversationId":"conv1"}\n\n');
  });

  it('names citations from the knowledge documents and stores them on the answer', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '');
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });
    prisma.document.findMany.mockResolvedValue([
      { id: 'doc1', fileName: '条款.pdf' },
    ]);
    fetchMock.mockResolvedValue(
      sseResponse([
        'data: {"citations":[{"documentId":"doc1","chunkIndex":0,"content":"等待期 180 天"}]}\n\n',
        'data: {"text":"满 180 天生效[1]"}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const res = fakeResponse();

    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '什么时候生效' }],
      },
      res,
    );

    const named = [
      {
        documentId: 'doc1',
        documentName: '条款.pdf',
        chunkIndex: 0,
        content: '等待期 180 天',
      },
    ];
    expect(res.chunks[0]).toBe(`data: ${JSON.stringify({ citations: named })}\n\n`);
    expect(prisma.document.findMany).toHaveBeenCalledWith({
      where: { knowledgeId: { in: ['kb1'] }, id: { in: ['doc1'] } },
      select: { id: true, fileName: true },
    });
    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: {
            create: [
              { role: MessageRole.user, content: '什么时候生效', sort: 0 },
              {
                role: MessageRole.assistant,
                content: '满 180 天生效[1]',
                sort: 1,
                citations: named,
              },
            ],
          },
        }),
      }),
    );
  });

  it('keeps the rerank score when naming and storing citations', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '');
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });
    prisma.document.findMany.mockResolvedValue([
      { id: 'doc1', fileName: '条款.pdf' },
    ]);
    fetchMock.mockResolvedValue(
      sseResponse([
        'data: {"citations":[{"documentId":"doc1","chunkIndex":0,"content":"等待期 180 天","score":0.82}]}\n\n',
        'data: {"text":"满 180 天生效[1]"}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const res = fakeResponse();

    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '什么时候生效' }],
      },
      res,
    );

    const named = [
      {
        documentId: 'doc1',
        documentName: '条款.pdf',
        chunkIndex: 0,
        content: '等待期 180 天',
        score: 0.82,
      },
    ];
    expect(res.chunks[0]).toBe(`data: ${JSON.stringify({ citations: named })}\n\n`);
    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: {
            create: [
              { role: MessageRole.user, content: '什么时候生效', sort: 0 },
              {
                role: MessageRole.assistant,
                content: '满 180 天生效[1]',
                sort: 1,
                citations: named,
              },
            ],
          },
        }),
      }),
    );
  });

  it('returns a stored score and still reads older citations without one', async () => {
    const { prisma, service } = setup();
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv1',
      title: '生效时间',
      knowledgeId: 'kb1',
      systemPrompt: '',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      knowledge: { name: '手册' },
      messages: [
        {
          role: MessageRole.assistant,
          content: '有分',
          citations: [
            {
              documentId: 'doc1',
              documentName: '条款.pdf',
              chunkIndex: 0,
              content: '等待期 180 天',
              score: 0.82,
            },
          ],
          trace: { queries: ['什么时候生效'] },
        },
        {
          role: MessageRole.assistant,
          content: '旧引用',
          citations: [
            {
              documentId: 'doc2',
              documentName: '手册.md',
              chunkIndex: 0,
              content: '原文',
            },
          ],
        },
      ],
    });

    const detail = await service.findOne(user, 'conv1');

    expect(detail.messages[0]?.citations?.[0]?.score).toBe(0.82);
    expect(detail.messages[0]?.trace).toEqual({ queries: ['什么时候生效'] });
    expect(detail.messages[1]?.citations?.[0]).toEqual({
      documentId: 'doc2',
      documentName: '手册.md',
      chunkIndex: 0,
      content: '原文',
    });
  });

  it('keeps citations already stored on earlier answers', async () => {
    const { prisma, access, service } = setup();
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv1',
      agentId: null,
      knowledgeId: 'kb1',
      systemPrompt: '',
    });
    access.requireReadable.mockResolvedValue({ id: 'kb1', name: '手册' });
    prisma.conversation.update.mockResolvedValue({ id: 'conv1' });
    const stored = [
      {
        documentId: 'doc1',
        documentName: '手册.md',
        chunkIndex: 0,
        content: '原文',
      },
    ];
    prisma.chatMessage.findMany.mockResolvedValue([
      { role: MessageRole.user, content: '第一问', citations: null, trace: null },
      {
        role: MessageRole.assistant,
        content: '旧回答',
        citations: stored,
        trace: { queries: ['第一问的检索'] },
      },
    ]);
    fetchMock.mockResolvedValue(
      sseResponse(['data: {"text":"新回答"}\n\ndata: [DONE]\n\n']),
    );

    await service.ask(
      user,
      {
        conversationId: 'conv1',
        messages: [
          { role: MessageRole.user, content: '第一问' },
          { role: MessageRole.assistant, content: '旧回答' },
          { role: MessageRole.user, content: '再问一句' },
        ],
      },
      fakeResponse(),
    );

    expect(prisma.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: {
            deleteMany: {},
            create: [
              { role: MessageRole.user, content: '第一问', sort: 0 },
              {
                role: MessageRole.assistant,
                content: '旧回答',
                sort: 1,
                citations: stored,
                trace: { queries: ['第一问的检索'] },
              },
              { role: MessageRole.user, content: '再问一句', sort: 2 },
              { role: MessageRole.assistant, content: '新回答', sort: 3 },
            ],
          },
        }),
      }),
    );
  });

  it('sends only the latest six messages and forwards retrieve steps', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '');
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.messages).toHaveLength(6);
      expect(body.messages[0].content).toBe('第2答');
      expect(body.messages.at(-1).content).toBe('第5问');
      return sseResponse([
        'data: {"step":{"name":"retrieve","status":"start","query":"年假怎么算"}}\n\n',
        'data: {"text":"按手册"}\n\n',
        'data: [DONE]\n\n',
      ]);
    });
    const res = fakeResponse();
    const messages = [1, 2, 3, 4].flatMap((n) => [
      { role: MessageRole.user, content: `第${n}问` },
      { role: MessageRole.assistant, content: `第${n}答` },
    ]);
    messages.push({ role: MessageRole.user, content: '第5问' });

    await service.ask(
      user,
      { agentId: 'a1', messages },
      res,
    );

    expect(res.chunks[0]).toBe(
      'data: {"step":{"name":"retrieve","status":"start","query":"年假怎么算"}}\n\n',
    );
    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: expect.objectContaining({
            create: expect.arrayContaining([
              expect.objectContaining({
                content: '按手册',
                role: MessageRole.assistant,
                trace: { queries: ['年假怎么算'] },
              }),
            ]),
          }),
        }),
      }),
    );
  });

  it('stores a clock call without turning it into a search query', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '', ['search_kb', 'clock']);
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.tools).toEqual(['search_kb', 'clock']);
      return sseResponse([
        'data: {"step":{"name":"clock","status":"start"}}\n\n',
        'data: {"text":"现在是 16:12。"}\n\n',
        'data: [DONE]\n\n',
      ]);
    });

    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '现在是什么时间' }],
      },
      fakeResponse(),
    );

    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: expect.objectContaining({
            create: expect.arrayContaining([
              expect.objectContaining({
                content: '现在是 16:12。',
                trace: { queries: [], tools: ['clock'] },
              }),
            ]),
          }),
        }),
      }),
    );
  });

  it('stores the model thinking on the answer trace', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '');
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });
    fetchMock.mockResolvedValue(
      sseResponse([
        'data: {"thinking":"库里要按简历正文查"}\n\n',
        'data: {"text":"没找到"}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '有几份简历' }],
      },
      fakeResponse(),
    );

    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: expect.objectContaining({
            create: expect.arrayContaining([
              expect.objectContaining({
                content: '没找到',
                trace: { queries: [], thinking: '库里要按简历正文查' },
              }),
            ]),
          }),
        }),
      }),
    );
  });

  it('stores elapsed time and tokens from the usage event', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '');
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });
    fetchMock.mockResolvedValue(
      sseResponse([
        'data: {"text":"好"}\n\n',
        'data: {"usage":{"elapsedMs":1300,"totalTokens":128,"firstTokenMs":400}}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const res = fakeResponse();

    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '你好' }],
      },
      res,
    );

    expect(res.chunks).toContain(
      'data: {"usage":{"elapsedMs":1300,"totalTokens":128,"firstTokenMs":400}}\n\n',
    );
    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          messages: expect.objectContaining({
            create: expect.arrayContaining([
              expect.objectContaining({
                content: '好',
                elapsedMs: 1300,
                totalTokens: 128,
                firstTokenMs: 400,
              }),
            ]),
          }),
        }),
      }),
    );
  });

  it('saves feedback only on the caller assistant message', async () => {
    const { prisma, service } = setup();
    prisma.chatMessage.findFirst.mockResolvedValue(null);
    await expect(service.feedback(user, 'm1', { reaction: 'UP' })).rejects.toThrow(
      '消息不存在',
    );

    prisma.chatMessage.findFirst.mockResolvedValue({
      id: 'm1',
      role: MessageRole.user,
    });
    await expect(service.feedback(user, 'm1', { reaction: 'UP' })).rejects.toThrow(
      '只能评价助手回答',
    );

    prisma.chatMessage.findFirst.mockResolvedValue({
      id: 'm1',
      role: MessageRole.assistant,
    });
    prisma.chatMessage.update.mockResolvedValue({
      id: 'm1',
      reaction: 'UP',
      feedback: '准',
    });
    await expect(
      service.feedback(user, 'm1', { reaction: 'UP', feedback: ' 准 ' }),
    ).resolves.toEqual({ id: 'm1', reaction: 'UP', feedback: '准' });
    expect(prisma.chatMessage.findFirst).toHaveBeenCalledWith({
      where: { id: 'm1', conversation: { userId: 'u1' } },
      select: { id: true, role: true },
    });
    expect(prisma.chatMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'm1' },
        data: { reaction: 'UP', feedback: '准' },
      }),
    );
  });

  it('writes the upstream error and does not store the turn', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '');
    fetchMock.mockResolvedValue(
      sseResponse(['data: {"error":"模型不可用"}\n\n']),
    );

    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '你好' }],
      },
      fakeResponse(),
    );

    expect(prisma.conversation.create).not.toHaveBeenCalled();
  });

  it('answers without retrieval when the user cannot read the bound knowledge', async () => {
    const { prisma, service } = setup();
    usePublishedAgent(prisma, '只根据资料回答');
    prisma.knowledge.findMany.mockResolvedValue([]);
    prisma.conversation.create.mockResolvedValue({ id: 'conv1' });

    const res = fakeResponse();
    await service.ask(
      user,
      {
        agentId: 'a1',
        messages: [{ role: MessageRole.user, content: '制度在哪' }],
      },
      res,
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.chunks[0]).toBe(
      'data: {"text":"在资料中没有找到相关内容"}\n\n',
    );
  });

  it('does not reveal another user conversation', async () => {
    const { prisma, service } = setup();
    prisma.conversation.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.remove(user, 'conv-other')).rejects.toThrow(
      '对话不存在',
    );
  });
});

function sseResponse(events: string[]) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(event));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function fakeResponse() {
  let ended = false;
  const chunks: string[] = [];
  const res = {
    chunks,
    setHeader: vi.fn(),
    flushHeaders: vi.fn(),
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
    end() {
      ended = true;
    },
    get writableEnded() {
      return ended;
    },
  };
  return res as typeof res & Response;
}
