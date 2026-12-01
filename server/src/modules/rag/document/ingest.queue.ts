import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VectorStatus } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { AppConfig } from '../../../config/configuration.js';
import {
  contentTypeOf,
  documentBytes,
  storedParsedText,
  toIngestFileName,
} from './chunks.js';
import { OssService } from './oss.service.js';

@Injectable()
export class IngestQueue implements OnModuleInit {
  private readonly logger = new Logger(IngestQueue.name);
  private readonly pending: string[] = [];
  private readonly queued = new Set<string>();
  private pump: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly oss: OssService,
  ) {}

  async onModuleInit() {
    const rows = await this.prisma.document.findMany({
      where: { vectorStatus: VectorStatus.PROCESSING },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const row of rows) this.enqueue(row.id);
  }

  /** 按知识库和文档 id 删除 Milvus 向量。连不上或删除失败时抛错，调用方不要继续删业务数据。 */
  async deleteVectors(knowledgeId: string, documentId: string) {
    const base = this.ragBase();
    const url = new URL(`${base}/internal/rag/deleteDocVectors`);
    url.searchParams.set('kb_id', knowledgeId);
    url.searchParams.set('doc_id', documentId);
    let response: Response;
    try {
      response = await fetch(url, { method: 'DELETE' });
    } catch (error) {
      this.logger.error(error);
      throw new BadGatewayException('向量服务不可用');
    }
    await response.arrayBuffer().catch(() => undefined);
    if (!response.ok) {
      this.logger.error(`delete vectors failed: ${response.status}`);
      throw new BadGatewayException('向量删除失败');
    }
  }

  /** 按和入库相同的规则预览分块，不写向量。 */
  async previewChunks(input: {
    content: string;
    fileName: string;
    chunkMethod: string;
    chunkSeparator: string;
    chunkSize: number;
  }) {
    const body = new FormData();
    body.set('content', input.content);
    body.set('name', toIngestFileName(input.fileName));
    this.appendChunkRule(body, input);
    const payload = await this.postRag('/internal/rag/previewChunks', body);
    if (!payload) throw new BadGatewayException('切分失败');
    if (!payload.chunks.length) throw new BadRequestException('没有可切分的文本');
    return payload.chunks.map((content, index) => ({
      index: index + 1,
      content,
      charCount: content.length,
    }));
  }

  enqueue(documentId: string) {
    if (this.queued.has(documentId)) return;
    this.queued.add(documentId);
    this.pending.push(documentId);
    this.pump = this.pump
      .catch((error: unknown) => {
        this.logger.error(error);
      })
      .then(() => this.runNext());
  }

  whenIdle(): Promise<void> {
    return this.pump;
  }

  private async runNext() {
    const id = this.pending.shift();
    if (!id) return;
    try {
      await this.ingest(id);
    } catch (error) {
      this.logger.error(error);
    } finally {
      this.queued.delete(id);
    }
  }

  private async ingest(id: string) {
    const current = await this.prisma.document.findUnique({
      where: { id },
      select: {
        id: true,
        knowledgeId: true,
        fileName: true,
        fileType: true,
        content: true,
        objectKey: true,
        vectorStatus: true,
        chunkMethod: true,
        chunkSeparator: true,
        chunkSize: true,
      },
    });
    if (!current || current.vectorStatus !== VectorStatus.PROCESSING) return;

    try {
      await this.deleteVectors(current.knowledgeId, current.id);
    } catch (error) {
      this.logger.error(error);
      await this.markFailed(current.id);
      return;
    }

    // pdf 等已经解析过时，content 里是 Markdown，直接重切，不再调用 MinerU。
    const parsed = storedParsedText(
      current.fileType,
      current.content,
      current.objectKey,
    );
    const payload = parsed
      ? await this.postText(current, parsed)
      : await this.postFile(current);
    if (!payload) {
      await this.markFailed(current.id);
      return;
    }

    // 请求发出后文档可能已被删除，这时向量刚写进去，要再清一次。
    const stillThere = await this.prisma.document.findUnique({
      where: { id: current.id },
      select: { id: true },
    });
    if (!stillThere) {
      await this.deleteVectors(current.knowledgeId, current.id).catch(
        (error: unknown) => {
          this.logger.error(error);
        },
      );
      return;
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.document.update({
          where: { id: current.id },
          data: {
            vectorStatus: VectorStatus.READY,
            ready: true,
            progress: 100,
            ...(payload.content !== undefined
              ? { content: payload.content }
              : {}),
          },
        });
        if (payload.chunks.length) {
          await tx.documentChunk.deleteMany({ where: { documentId: current.id } });
          await tx.documentChunk.createMany({
            data: payload.chunks.map((content, index) => ({
              documentId: current.id,
              index: index + 1,
              content,
              charCount: content.length,
            })),
          });
        }
        await tx.knowledge.update({
          where: { id: current.knowledgeId },
          data: { updatedAt: new Date() },
        });
      });
    } catch (error) {
      this.logger.error(error);
      await this.markFailed(current.id);
    }
  }

  private async markFailed(id: string) {
    try {
      await this.prisma.document.update({
        where: { id },
        data: {
          vectorStatus: VectorStatus.FAILED,
          ready: false,
          progress: 0,
        },
      });
    } catch (error) {
      this.logger.error(error);
    }
  }

  private async postFile(current: IngestDocument) {
    const fileName = toIngestFileName(current.fileName);
    const body = new FormData();
    if (current.objectKey) {
      // 新文档在 OSS。把 30 分钟签名地址交给 Python，MinerU 自己去拉取。
      body.set('file_url', this.oss.ingestUrl(current.objectKey));
    } else if (current.content) {
      // 旧文档的正文还在库里，继续按原字节上传。
      const bytes = documentBytes(current.fileType, current.content);
      body.set(
        'file',
        new File([new Uint8Array(bytes)], fileName, {
          type: contentTypeOf(current.fileType),
        }),
      );
    } else {
      return null;
    }
    body.set('name', fileName);
    body.set('kb_id', current.knowledgeId);
    body.set('doc_id', current.id);
    this.appendChunkRule(body, current);
    return this.postRag('/internal/rag/ingestDocFile', body);
  }

  private async postText(current: IngestDocument, content: string) {
    const body = new FormData();
    body.set('content', content);
    body.set('name', toIngestFileName(current.fileName));
    body.set('kb_id', current.knowledgeId);
    body.set('doc_id', current.id);
    this.appendChunkRule(body, current);
    return this.postRag('/internal/rag/ingestText', body);
  }

  private appendChunkRule(
    body: FormData,
    rule: { chunkMethod: string; chunkSeparator: string; chunkSize: number },
  ) {
    body.set('chunk_method', rule.chunkMethod || 'HEADING');
    body.set('chunk_separator', rule.chunkSeparator || '');
    body.set('chunk_size', String(rule.chunkSize || 1024));
  }

  private async postRag(path: string, body: FormData): Promise<IngestPayload | null> {
    let response: Response;
    try {
      response = await fetch(`${this.ragBase()}${path}`, {
        method: 'POST',
        body,
      });
    } catch (error) {
      this.logger.error(error);
      return null;
    }
    const raw = await response.text().catch(() => '');
    if (!response.ok) {
      this.logger.error(`rag ${path} failed: ${response.status} ${raw.slice(0, 200)}`);
      return null;
    }
    return readIngestPayload(raw);
  }

  private ragBase() {
    return this.config.get('ragBaseUrl', { infer: true }).replace(/\/$/, '');
  }
}

type IngestDocument = {
  id: string;
  knowledgeId: string;
  fileName: string;
  fileType: string;
  content: string;
  objectKey: string | null;
  chunkMethod: string;
  chunkSeparator: string;
  chunkSize: number;
};

type IngestPayload = {
  content?: string;
  chunks: string[];
};

function readIngestPayload(raw: string): IngestPayload {
  if (!raw.trim()) return { chunks: [] };
  try {
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== 'object') return { chunks: [] };
    const record = body as Record<string, unknown>;
    const content = typeof record.content === 'string' ? record.content : undefined;
    return { content, chunks: readChunkContents(record.docs_chunks ?? record.chunks) };
  } catch {
    return { chunks: [] };
  }
}

function readChunkContents(value: unknown) {
  if (!Array.isArray(value)) return [];
  const chunks: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      if (item.trim()) chunks.push(item);
      continue;
    }
    if (
      item &&
      typeof item === 'object' &&
      'content' in item &&
      typeof item.content === 'string' &&
      item.content.trim()
    ) {
      chunks.push(item.content);
    }
  }
  return chunks;
}
