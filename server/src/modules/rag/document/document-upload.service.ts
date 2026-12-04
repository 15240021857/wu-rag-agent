import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/auth.types.js';
import { KnowledgeAccessService } from '../knowledge/knowledge-access.service.js';
import { normalizeUploadName } from './chunks.js';
import { DocumentService } from './document.service.js';
import type { ChunkRuleDto } from './dto/document.dto.js';
import { MAX_DOCUMENT_BYTES } from './document-limits.js';
import {
  createUpload,
  expectedChunkSize,
  mergeUpload,
  openUpload,
  removeUpload,
  saveChunk,
  uploadComplete,
  type UploadMeta,
} from './upload-session.js';

/** 大于 10MB 的文件先按片落到临时目录，齐了再走原来的入库。 */
@Injectable()
export class DocumentUploadService {
  constructor(
    private readonly documents: DocumentService,
    private readonly access: KnowledgeAccessService,
  ) {}

  /** 校验知识库和文件后建档。uploadId 还能对上时直接返回已收到的片，供断点续传。 */
  async begin(
    user: AuthUser,
    input: { knowledgeId: string; fileName: string; fileSize: number; uploadId?: string },
  ) {
    if (input.fileSize > MAX_DOCUMENT_BYTES) throw new BadRequestException('文件过大');
    await this.access.requireReadable(
      input.knowledgeId,
      user,
      '请选择知识库',
      '不能向该知识库添加文档',
    );
    const named = normalizeUploadName(input.fileName);
    const existing = await this.reusable(user, input);
    const meta =
      existing ??
      (await createUpload({
        userId: user.id,
        knowledgeId: input.knowledgeId,
        fileName: named.fileName,
        fileType: named.fileType,
        fileSize: input.fileSize,
      }));
    return this.view(meta);
  }

  /** 收下其中一片。序号和字节数必须和开始时声明的文件一致。 */
  async takeChunk(user: AuthUser, uploadId: string, index: number, body: Buffer | undefined) {
    const meta = await this.requireOwn(user, uploadId);
    const expected = expectedChunkSize(meta, index);
    if (!expected || !body || body.length !== expected) {
      throw new BadRequestException('分片大小不正确');
    }
    const saved = await saveChunk(meta, index, body);
    return this.view(saved);
  }

  /** 片齐了就合并入库，然后删掉临时文件。 */
  async complete(user: AuthUser, uploadId: string, rule: ChunkRuleDto) {
    const meta = await this.requireOwn(user, uploadId);
    if (!(await uploadComplete(meta))) throw new BadRequestException('还有分片没上传');
    const merged = await mergeUpload(meta);
    try {
      return await this.documents.createFromPath(
        user,
        meta.knowledgeId,
        merged,
        meta.fileName,
        rule,
      );
    } finally {
      await removeUpload(meta.uploadId);
    }
  }

  private async reusable(
    user: AuthUser,
    input: { knowledgeId: string; fileName: string; fileSize: number; uploadId?: string },
  ) {
    const meta = await openUpload(input.uploadId);
    if (!meta || meta.userId !== user.id) return null;
    if (meta.knowledgeId !== input.knowledgeId || meta.fileSize !== input.fileSize) return null;
    const named = normalizeUploadName(input.fileName);
    if (meta.fileName !== named.fileName) return null;
    return meta;
  }

  private async requireOwn(user: AuthUser, uploadId: string) {
    const meta = await openUpload(uploadId);
    if (!meta || meta.userId !== user.id) throw new BadRequestException('上传已失效，请重新选择文件');
    await this.access.requireReadable(
      meta.knowledgeId,
      user,
      '请选择知识库',
      '不能向该知识库添加文档',
    );
    return meta;
  }

  private view(meta: UploadMeta) {
    return {
      uploadId: meta.uploadId,
      received: meta.received,
      chunkSize: meta.chunkSize,
    };
  }
}
