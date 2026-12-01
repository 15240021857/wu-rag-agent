import { ConfigService } from '@nestjs/config';
import { VectorStatus } from '@prisma/client';
import type { AppConfig } from '../../../config/configuration.js';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import { IngestQueue } from './ingest.queue.js';
import type { OssService } from './oss.service.js';

describe('IngestQueue', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  function setup() {
    const docs = new Map<
      string,
      {
        id: string;
        knowledgeId: string;
        fileName: string;
        fileType: string;
        content: string;
        objectKey: string | null;
        vectorStatus: VectorStatus;
      }
    >();
    const prisma = {
      document: {
        findMany: vi.fn(),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          return docs.get(where.id) ?? null;
        }),
        update: vi.fn(),
      },
      knowledge: { update: vi.fn() },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
    };
    const config = {
      get: vi.fn(() => 'http://rag.test/'),
    } as unknown as ConfigService<AppConfig, true>;
    const oss = {
      ingestUrl: vi.fn(
        (key: string) => `https://oss.example/${key}?signature=1`,
      ),
    };
    const queue = new IngestQueue(
      prisma as unknown as PrismaService,
      config,
      oss as unknown as OssService,
    );
    return { prisma, docs, oss, queue };
  }

  function processing(id: string, content: string) {
    return {
      id,
      knowledgeId: 'kb1',
      fileName: `${id}.md`,
      fileType: 'md',
      content,
      objectKey: null,
      vectorStatus: VectorStatus.PROCESSING,
    };
  }

  it('marks the document ready after Python accepts the file', async () => {
    const { prisma, docs, queue } = setup();
    docs.set('doc1', processing('doc1', '# 标题'));
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (String(url).includes('deleteDocVectors')) {
        return new Response('{}', { status: 200 });
      }
      expect(url).toBe('http://rag.test/internal/rag/ingestDocFile');
      const body = init.body as FormData;
      expect(body.get('name')).toBe('doc1.md');
      expect(body.get('kb_id')).toBe('kb1');
      expect(body.get('doc_id')).toBe('doc1');
      const file = body.get('file');
      expect(file).toBeInstanceOf(File);
      expect((file as File).name).toBe('doc1.md');
      expect(await (file as File).text()).toBe('# 标题');
      return new Response('{}', { status: 200 });
    });

    queue.enqueue('doc1');
    await queue.whenIdle();

    expect(prisma.document.update).toHaveBeenCalledWith({
      where: { id: 'doc1' },
      data: {
        vectorStatus: VectorStatus.READY,
        ready: true,
        progress: 100,
      },
    });
    expect(prisma.knowledge.update).toHaveBeenCalledWith({
      where: { id: 'kb1' },
      data: { updatedAt: expect.any(Date) },
    });
  });

  it('sends a signed url when the file is in oss', async () => {
    const { docs, oss, queue } = setup();
    docs.set('doc1', {
      ...processing('doc1', ''),
      fileName: '条款.pdf',
      fileType: 'pdf',
      objectKey: 'rag/kb1/doc1/source.pdf',
    });
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (String(url).includes('deleteDocVectors')) {
        return new Response('{}', { status: 200 });
      }
      const body = init.body as FormData;
      expect(body.get('file')).toBeNull();
      expect(body.get('file_url')).toBe(
        'https://oss.example/rag/kb1/doc1/source.pdf?signature=1',
      );
      expect(body.get('name')).toBe('条款.pdf');
      return new Response('{}', { status: 200 });
    });

    queue.enqueue('doc1');
    await queue.whenIdle();

    expect(oss.ingestUrl).toHaveBeenCalledWith('rag/kb1/doc1/source.pdf');
  });

  it('sends the original pdf bytes instead of the stored base64', async () => {
    const raw = Buffer.from('%PDF-1.4 scanned');
    const { docs, queue } = setup();
    docs.set('doc1', {
      id: 'doc1',
      knowledgeId: 'kb1',
      fileName: '条款.PDF',
      fileType: 'pdf',
      content: raw.toString('base64'),
      objectKey: null,
      vectorStatus: VectorStatus.PROCESSING,
    });
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (String(url).includes('deleteDocVectors')) {
        return new Response('{}', { status: 200 });
      }
      const body = init.body as FormData;
      expect(body.get('name')).toBe('条款.pdf');
      const file = body.get('file');
      expect(file).toBeInstanceOf(File);
      expect((file as File).name).toBe('条款.pdf');
      expect((file as File).type).toBe('application/pdf');
      const sent = Buffer.from(await (file as File).arrayBuffer());
      expect(sent.equals(raw)).toBe(true);
      return new Response('{}', { status: 200 });
    });

    queue.enqueue('doc1');
    await queue.whenIdle();
  });

  it('marks the document failed when Python is unavailable and continues', async () => {
    const { prisma, docs, queue } = setup();
    docs.set('a', processing('a', '甲'));
    docs.set('b', processing('b', '乙'));
    let ingestCalls = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('deleteDocVectors')) {
        return new Response('{}', { status: 200 });
      }
      ingestCalls += 1;
      if (ingestCalls === 1) throw new Error('down');
      return new Response(null, { status: 200 });
    });

    queue.enqueue('a');
    queue.enqueue('b');
    await queue.whenIdle();

    expect(prisma.document.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'a' },
      data: {
        vectorStatus: VectorStatus.FAILED,
        ready: false,
        progress: 0,
      },
    });
    expect(prisma.document.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'b' },
      data: {
        vectorStatus: VectorStatus.READY,
        ready: true,
        progress: 100,
      },
    });
    expect(prisma.knowledge.update).toHaveBeenCalledTimes(1);
  });

  it('requeues documents still processing when the module starts', async () => {
    const { prisma, docs, queue } = setup();
    docs.set('a', processing('a', '甲'));
    docs.set('b', processing('b', '乙'));
    prisma.document.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    const seen: string[] = [];
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (String(url).includes('deleteDocVectors')) {
        return new Response('{}', { status: 200 });
      }
      const docId = (init.body as FormData).get('doc_id');
      if (typeof docId !== 'string') throw new Error('缺少 doc_id');
      seen.push(docId);
      return new Response(null, { status: 503 });
    });

    await queue.onModuleInit();
    await queue.whenIdle();

    expect(prisma.document.findMany).toHaveBeenCalledWith({
      where: { vectorStatus: VectorStatus.PROCESSING },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(seen).toEqual(['a', 'b']);
    expect(prisma.document.update).toHaveBeenCalledTimes(2);
    expect(prisma.knowledge.update).not.toHaveBeenCalled();
  });

  it('asks Python to delete vectors for one document', async () => {
    const { queue } = setup();
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));

    await queue.deleteVectors('kb1', 'doc1');

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe(
      'http://rag.test/internal/rag/deleteDocVectors?kb_id=kb1&doc_id=doc1',
    );
    expect(init.method).toBe('DELETE');
  });

  it('drops the new vectors when the document disappears during ingest', async () => {
    const { prisma, docs, queue } = setup();
    docs.set('doc1', processing('doc1', '# 标题'));
    fetchMock.mockImplementation(async (url: string | URL) => {
      const target = String(url);
      if (target.includes('ingestDocFile')) {
        docs.delete('doc1');
        return new Response('{}', { status: 200 });
      }
      expect(target).toBe(
        'http://rag.test/internal/rag/deleteDocVectors?kb_id=kb1&doc_id=doc1',
      );
      return new Response('{}', { status: 200 });
    });

    queue.enqueue('doc1');
    await queue.whenIdle();

    expect(prisma.document.update).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
