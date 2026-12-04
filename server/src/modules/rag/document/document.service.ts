import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ChunkMethod, Prisma, VectorStatus } from '@prisma/client';
import {
  pageArgs,
  toPageResult,
  type PageResult,
} from '../../../common/dto/page.dto.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { rethrowPrisma } from '../../../common/utils/prisma-error.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { KnowledgeAccessService } from '../knowledge/knowledge-access.service.js';
import { knowledgeAccessWhere } from '../knowledge-access.js';
import {
  assertChunks,
  contentTypeOf,
  documentBytes,
  isBinaryFileType,
  normalizeUploadName,
  resolveChunkRule,
  separatorOf,
  storedParsedText,
  type ChunkDraft,
} from './chunks.js';
import { IngestQueue } from './ingest.queue.js';
import { documentObjectKey, OssService } from './oss.service.js';
import {
  DIRECT_UPLOAD_BYTES,
  MAX_DOCUMENT_BYTES,
  UPLOAD_CHUNK_BYTES,
} from './document-limits.js';
import {
  ChunkRuleDto,
  ChunkSettingsDto,
  DocumentDetailView,
  DocumentPreviewView,
  DocumentQueryDto,
  DocumentView,
  PreviewChunkDto,
  type ChunkPreviewView,
} from './dto/document.dto.js';

export { DIRECT_UPLOAD_BYTES, MAX_DOCUMENT_BYTES, UPLOAD_CHUNK_BYTES };
export const DOCUMENT_ACCEPTED_MESSAGE = '上传完成，等待向量化';

/** multer 交给业务层的上传文件，二进制和文本都先留在 buffer 里。 */
export interface DocumentFile {
  originalname: string;
  buffer: Buffer;
}

const documentInclude = {
  knowledge: { select: { name: true } },
  _count: { select: { chunks: true } },
} as const satisfies Prisma.DocumentInclude;

const documentDetailInclude = {
  knowledge: { select: { name: true } },
  _count: { select: { chunks: true } },
  chunks: { orderBy: { index: 'asc' as const } },
} as const satisfies Prisma.DocumentInclude;

type DocumentRow = Prisma.DocumentGetPayload<{
  include: typeof documentInclude;
}>;
type DocumentDetailRow = Prisma.DocumentGetPayload<{
  include: typeof documentDetailInclude;
}>;

/** 重新入库这次仍直接标记就绪，不调用 Python。 */
const readyNow = {
  vectorStatus: VectorStatus.READY,
  ready: true,
  progress: 100,
} as const;

@Injectable()
export class DocumentService {
  private readonly logger = new Logger(DocumentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: KnowledgeAccessService,
    private readonly ingestQueue: IngestQueue,
    private readonly oss: OssService,
  ) {}

  async findPage(
    user: AuthUser,
    query: DocumentQueryDto,
  ): Promise<PageResult<DocumentView>> {
    const where = documentWhere(user, query);
    const [total, rows] = await Promise.all([
      this.prisma.document.count({ where }),
      this.prisma.document.findMany({
        where,
        include: documentInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
    ]);
    return toPageResult(rows.map(toDocumentView), total, query);
  }

  async findOne(user: AuthUser, id: string): Promise<DocumentView> {
    const current = await this.requireDocument(id);
    await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能查看该文档',
    );
    const row = await this.prisma.document.findUniqueOrThrow({
      where: { id },
      include: documentInclude,
    });
    return toDocumentView(row);
  }

  async findDetail(user: AuthUser, id: string): Promise<DocumentDetailView> {
    const current = await this.requireDocument(id);
    await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能查看该文档',
    );
    const row = await this.prisma.document.findUniqueOrThrow({
      where: { id },
      include: documentDetailInclude,
    });
    return toDocumentDetail(row);
  }

  async create(
    user: AuthUser,
    knowledgeId: string,
    file: DocumentFile | undefined,
    rule?: {
      chunkMethod?: ChunkMethod;
      chunkSeparator?: string;
      chunkSize?: number;
    },
  ): Promise<{ message: string; data: DocumentView }> {
    const knowledge = await this.access.requireReadable(
      knowledgeId,
      user,
      '请选择知识库',
      '不能向该知识库添加文档',
    );
    if (!file?.buffer) throw new BadRequestException('请上传文档');
    if (file.buffer.length === 0) throw new BadRequestException('文档内容为空');
    if (file.buffer.length > MAX_DOCUMENT_BYTES) {
      throw new BadRequestException('文件过大');
    }
    const { fileName, fileType } = normalizeUploadName(file.originalname);
    const chunkRule = resolveChunkRule(fileType, rule);
    // 文本先确认是非空 UTF-8。字节只上传 OSS，不再写进 content。
    if (!isBinaryFileType(fileType)) decodeText(file.buffer);
    let savedId = '';
    let objectKey = '';
    try {
      const saved = await this.prisma.document.create({
        data: {
          knowledgeId: knowledge.id,
          fileName,
          fileType,
          size: file.buffer.length,
          content: '',
          chunkMethod: chunkRule.chunkMethod,
          chunkSeparator: chunkRule.chunkSeparator,
          chunkSize: chunkRule.chunkSize,
          vectorStatus: VectorStatus.PROCESSING,
          ready: false,
          progress: 0,
        },
        include: documentInclude,
      });
      savedId = saved.id;
      objectKey = documentObjectKey(knowledge.id, saved.id, fileType);
      await this.oss.put(objectKey, file.buffer, contentTypeOf(fileType));
      await this.prisma.document.update({
        where: { id: saved.id },
        data: { objectKey },
      });
      this.ingestQueue.enqueue(saved.id);
      return {
        message: DOCUMENT_ACCEPTED_MESSAGE,
        data: toDocumentView(saved),
      };
    } catch (error) {
      if (objectKey) {
        await this.oss.remove(objectKey).catch((cleanupError: unknown) => {
          this.logger.error(cleanupError);
        });
      }
      if (savedId) {
        await this.prisma.document
          .delete({ where: { id: savedId } })
          .catch((cleanupError: unknown) => {
            this.logger.error(cleanupError);
          });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        rethrowPrisma(error);
      }
      if (error instanceof BadRequestException) throw error;
      this.logger.error(error);
      throw new BadGatewayException('文件存储失败');
    }
  }

  /** 分片合并后的文件。按路径交给 OSS，不把整个文件放进一个 Buffer。 */
  async createFromPath(
    user: AuthUser,
    knowledgeId: string,
    filePath: string,
    originalName: string,
    rule?: {
      chunkMethod?: ChunkMethod;
      chunkSeparator?: string;
      chunkSize?: number;
    },
  ): Promise<{ message: string; data: DocumentView }> {
    const knowledge = await this.access.requireReadable(
      knowledgeId,
      user,
      '请选择知识库',
      '不能向该知识库添加文档',
    );
    const info = await stat(filePath);
    if (info.size === 0) throw new BadRequestException('文档内容为空');
    if (info.size > MAX_DOCUMENT_BYTES) throw new BadRequestException('文件过大');
    const { fileName, fileType } = normalizeUploadName(originalName);
    if (!isBinaryFileType(fileType)) await assertUtf8File(filePath);
    const chunkRule = resolveChunkRule(fileType, rule);
    let savedId = '';
    let objectKey = '';
    try {
      const saved = await this.prisma.document.create({
        data: {
          knowledgeId: knowledge.id,
          fileName,
          fileType,
          size: info.size,
          content: '',
          chunkMethod: chunkRule.chunkMethod,
          chunkSeparator: chunkRule.chunkSeparator,
          chunkSize: chunkRule.chunkSize,
          vectorStatus: VectorStatus.PROCESSING,
          ready: false,
          progress: 0,
        },
        include: documentInclude,
      });
      savedId = saved.id;
      objectKey = documentObjectKey(knowledge.id, saved.id, fileType);
      await this.oss.put(objectKey, createReadStream(filePath), contentTypeOf(fileType));
      await this.prisma.document.update({
        where: { id: saved.id },
        data: { objectKey },
      });
      this.ingestQueue.enqueue(saved.id);
      return {
        message: DOCUMENT_ACCEPTED_MESSAGE,
        data: toDocumentView(saved),
      };
    } catch (error) {
      if (objectKey) {
        await this.oss.remove(objectKey).catch((cleanupError: unknown) => {
          this.logger.error(cleanupError);
        });
      }
      if (savedId) {
        await this.prisma.document
          .delete({ where: { id: savedId } })
          .catch((cleanupError: unknown) => {
            this.logger.error(cleanupError);
          });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        rethrowPrisma(error);
      }
      if (error instanceof BadRequestException) throw error;
      this.logger.error(error);
      throw new BadGatewayException('文件存储失败');
    }
  }

  /** txt、md 还没入库时的预览。正文由浏览器读出来，切分仍交给 Python。 */
  async previewText(
    _user: AuthUser,
    dto: PreviewChunkDto,
  ): Promise<ChunkPreviewView> {
    const { fileType } = normalizeUploadName(dto.fileName);
    if (isBinaryFileType(fileType)) {
      throw new BadRequestException('这类文件要等解析完成后再预览分块');
    }
    const rule = resolveChunkRule(fileType, dto);
    return {
      chunks: await this.ingestQueue.previewChunks({
        content: dto.content,
        fileName: dto.fileName,
        ...rule,
      }),
    };
  }

  /** 调整分段里的预览。pdf 用已经保存的 Markdown，不再调用解析。 */
  async previewStored(
    user: AuthUser,
    id: string,
    dto: ChunkRuleDto,
  ): Promise<ChunkPreviewView> {
    const current = await this.requireDocument(id);
    await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能调整该文档',
    );
    const text = await this.splittableText(current);
    const rule = resolveChunkRule(current.fileType, dto);
    return {
      chunks: await this.ingestQueue.previewChunks({
        content: text,
        fileName: current.fileName,
        ...rule,
      }),
    };
  }

  /** 按新规则重新切块并更新向量。弹窗可以关掉，列表里看处理状态。 */
  async rechunk(
    user: AuthUser,
    id: string,
    dto: ChunkRuleDto,
  ): Promise<{ message: string; data: DocumentView }> {
    const current = await this.requireDocument(id);
    await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能调整该文档',
    );
    if (current.vectorStatus === VectorStatus.PROCESSING) {
      throw new BadRequestException('文档正在处理，请稍后再调整分段');
    }
    await this.splittableText(current);
    const rule = resolveChunkRule(current.fileType, dto);
    try {
      const saved = await this.prisma.document.update({
        where: { id },
        data: {
          chunkMethod: rule.chunkMethod,
          chunkSeparator: rule.chunkSeparator,
          chunkSize: rule.chunkSize,
          vectorStatus: VectorStatus.PROCESSING,
          ready: false,
          progress: 0,
        },
        include: documentInclude,
      });
      this.ingestQueue.enqueue(id);
      return { message: '已开始重新切分', data: toDocumentView(saved) };
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  async revectorize(
    user: AuthUser,
    id: string,
    dto: ChunkSettingsDto,
  ): Promise<DocumentView> {
    const current = await this.requireDocument(id);
    const knowledge = await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能重新向量化该文档',
    );
    const chunks = dto.chunks.map((item) => item.content);
    const draft = chunkDraft(dto, chunks);
    assertChunks(current.content, draft);
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.document.update({
          where: { id },
          data: {
            chunkMethod: dto.chunkMethod,
            chunkSeparator: separatorOf(draft),
            chunkSize: dto.chunkSize,
            ...readyNow,
            chunks: {
              deleteMany: {},
              create: toChunkRows(chunks),
            },
          },
          include: documentInclude,
        });
        await tx.knowledge.update({
          where: { id: knowledge.id },
          data: { updatedAt: new Date() },
        });
        return updated;
      });
      return toDocumentView(saved);
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  async preview(user: AuthUser, id: string): Promise<DocumentPreviewView> {
    const current = await this.requireDocument(id);
    await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能查看该文档',
    );
    const downloadUrl = current.objectKey
      ? this.oss.downloadUrl(current.objectKey, current.fileName)
      : null;
    const base = {
      fileName: current.fileName,
      fileType: current.fileType,
      downloadUrl,
    };
    if (current.fileType === 'ppt' || !canPreview(current)) {
      return { ...base, kind: 'none', url: null, text: null };
    }
    if (current.fileType === 'pdf' && current.objectKey) {
      return {
        ...base,
        kind: 'pdf',
        url: this.oss.previewUrl(current.objectKey),
        text: null,
      };
    }
    if (current.fileType === 'docx' || current.fileType === 'xlsx') {
      return { ...base, kind: current.fileType, url: null, text: null };
    }
    const text = await this.originalText(current);
    return {
      ...base,
      kind: current.fileType === 'csv' ? 'csv' : 'text',
      url: null,
      text,
    };
  }

  /** 前端预览 docx、xlsx 时拉取原文字节。权限和预览接口相同。 */
  async readOriginal(user: AuthUser, id: string) {
    const current = await this.requireDocument(id);
    await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能查看该文档',
    );
    return {
      buffer: await this.originalBytes(current),
      fileName: current.fileName,
      contentType: contentTypeOf(current.fileType),
    };
  }

  async remove(user: AuthUser, id: string): Promise<null> {
    const current = await this.requireDocument(id);
    await this.access.requireReadable(
      current.knowledgeId,
      user,
      '知识库不存在',
      '不能删除该文档',
    );
    // 先删向量和 OSS 对象。任一步失败都保留文档，用户可以再删一次。
    await this.ingestQueue.deleteVectors(current.knowledgeId, id);
    if (current.objectKey) {
      try {
        await this.oss.remove(current.objectKey);
      } catch (error) {
        this.logger.error(error);
        throw new BadGatewayException('文件删除失败');
      }
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.document.delete({ where: { id } });
        await tx.knowledge.update({
          where: { id: current.knowledgeId },
          data: { updatedAt: new Date() },
        });
      });
    } catch (error) {
      rethrowPrisma(error);
    }
    return null;
  }

  private async requireDocument(id: string) {
    const current = await this.prisma.document.findUnique({
      where: { id },
      select: {
        id: true,
        knowledgeId: true,
        content: true,
        objectKey: true,
        fileName: true,
        fileType: true,
        vectorStatus: true,
      },
    });
    if (!current) throw new NotFoundException('文档不存在');
    return current;
  }

  /** 调整分段用的正文。txt、md 读原文；pdf 等只读已经保存的 Markdown。 */
  private async splittableText(current: {
    content: string;
    objectKey: string | null;
    fileName: string;
    fileType: string;
  }) {
    const parsed = storedParsedText(
      current.fileType,
      current.content,
      current.objectKey,
    );
    if (parsed) return parsed;
    if (!isBinaryFileType(current.fileType)) {
      if (current.objectKey || current.content) {
        return this.originalText(current);
      }
    }
    throw new BadRequestException(
      '解析结果还没有保存。请等处理完成，或重新上传后再调整分段。',
    );
  }

  private async originalText(current: StoredDocument) {
    const bytes = await this.originalBytes(current);
    return decodeStoredText(bytes);
  }

  private async originalBytes(current: StoredDocument) {
    if (current.objectKey) return this.oss.read(current.objectKey);
    if (current.content) return documentBytes(current.fileType, current.content);
    throw new NotFoundException('文件不存在');
  }
}

type StoredDocument = {
  objectKey: string | null;
  content: string;
  fileType: string;
};

function canPreview(current: StoredDocument) {
  if (current.fileType === 'pdf') return Boolean(current.objectKey);
  return Boolean(current.objectKey || current.content);
}

function decodeText(buffer: Buffer) {
  const text = decodeStoredText(buffer);
  if (!text.trim()) throw new BadRequestException('文档内容为空');
  return text;
}

/** 流式检查 UTF-8。只记有没有正文，不把整篇留在内存里。 */
async function assertUtf8File(filePath: string) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const stream = createReadStream(filePath);
  let sawText = false;
  let checkedBom = false;
  try {
    for await (const piece of stream) {
      let bytes = Buffer.isBuffer(piece) ? piece : Buffer.from(piece);
      if (!checkedBom) {
        checkedBom = true;
        if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
          bytes = bytes.subarray(3);
        }
      }
      const text = decoder.decode(bytes, { stream: true });
      if (text.trim()) sawText = true;
    }
    decoder.decode();
  } catch {
    throw new BadRequestException('文档编码需为 UTF-8');
  }
  if (!sawText) throw new BadRequestException('文档内容为空');
}

function decodeStoredText(buffer: Buffer) {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new BadRequestException('文档编码需为 UTF-8');
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

function documentWhere(
  user: AuthUser,
  query: DocumentQueryDto,
): Prisma.DocumentWhereInput {
  const fileName = query.fileName?.trim();
  return {
    knowledge: knowledgeAccessWhere(user),
    ...(query.knowledgeId ? { knowledgeId: query.knowledgeId } : {}),
    ...(fileName
      ? { fileName: { contains: fileName, mode: 'insensitive' } }
      : {}),
    ...(query.vectorStatus ? { vectorStatus: query.vectorStatus } : {}),
  };
}

function toChunkRows(chunks: string[]) {
  return chunks.map((content, index) => ({
    index: index + 1,
    content,
    charCount: content.length,
  }));
}

function chunkDraft(dto: ChunkSettingsDto, chunks: string[]): ChunkDraft {
  return {
    chunkMethod: dto.chunkMethod,
    chunkSeparator: dto.chunkSeparator,
    chunkSize: dto.chunkSize,
    chunks,
  };
}

function toDocumentFields(row: DocumentRow) {
  return {
    id: row.id,
    knowledgeId: row.knowledgeId,
    knowledgeName: row.knowledge.name,
    fileName: row.fileName,
    fileType: row.fileType,
    size: row.size,
    chunkMethod: row.chunkMethod,
    chunkSeparator: row.chunkSeparator,
    chunkSize: row.chunkSize,
    chunkCount: row._count.chunks,
    vectorStatus: row.vectorStatus,
    ready: row.ready,
    progress: row.progress,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDocumentView(row: DocumentRow): DocumentView {
  return toDocumentFields(row);
}

function toDocumentDetail(row: DocumentDetailRow): DocumentDetailView {
  return {
    ...toDocumentFields(row),
    content: row.content,
    chunks: row.chunks.map((item) => ({
      index: item.index,
      content: item.content,
      charCount: item.charCount,
    })),
  };
}
