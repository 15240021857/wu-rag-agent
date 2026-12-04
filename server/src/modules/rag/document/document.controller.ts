import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiExtraModels,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiCreatedData,
  ApiOkData,
  ApiOkEmpty,
  ApiOkPage,
  ApiStandardErrors,
} from '../../../common/swagger/api-response.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../auth/decorators/permissions.decorator.js';
import {
  DocumentService,
  DIRECT_UPLOAD_BYTES,
  type DocumentFile,
} from './document.service.js';
import {
  ChunkPreviewView,
  ChunkRuleDto,
  ChunkSettingsDto,
  DocumentChunkView,
  DocumentDetailView,
  DocumentPreviewView,
  DocumentQueryDto,
  DocumentView,
  PreviewChunkDto,
  UploadDocumentDto,
} from './dto/document.dto.js';

const uploadDocument = FileInterceptor('file', {
  limits: { fileSize: DIRECT_UPLOAD_BYTES, files: 1 },
  defParamCharset: 'utf8',
});

@ApiTags('文档管理')
@ApiStandardErrors()
@Controller('rag/documents')
export class DocumentController {
  constructor(private readonly documentService: DocumentService) {}

  @Get()
  @RequirePermissions('rag:document:query', 'rag:chat:query')
  @ApiOperation({ summary: '文档分页', operationId: 'listDocuments' })
  @ApiOkPage(DocumentView)
  findPage(@CurrentUser() user: AuthUser, @Query() query: DocumentQueryDto) {
    return this.documentService.findPage(user, query);
  }

  @Post()
  @RequirePermissions('rag:document:create')
  @UseInterceptors(uploadDocument)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'knowledgeId'],
      properties: {
        file: { type: 'string', format: 'binary' },
        knowledgeId: { type: 'string' },
        chunkMethod: { type: 'string', enum: ['CHAR', 'HEADING'] },
        chunkSeparator: { type: 'string' },
        chunkSize: { type: 'integer' },
      },
    },
  })
  @ApiOperation({
    summary: '上传文档',
    description:
      '支持 txt、md、markdown、pdf、docx、xlsx、csv、ppt。PDF 含扫描件。',
    operationId: 'createDocument',
  })
  @ApiCreatedData(DocumentView, '上传完成，等待向量化')
  create(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: DocumentFile | undefined,
    @Body() dto: UploadDocumentDto,
  ) {
    return this.documentService.create(user, dto.knowledgeId, file, dto);
  }

  @Post('chunk-preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('rag:document:create')
  @ApiOperation({
    summary: '预览未入库文本的分块',
    description: '只接受 txt、md。切分规则和入库相同。',
    operationId: 'previewChunkText',
  })
  @ApiExtraModels(DocumentChunkView)
  @ApiOkData(ChunkPreviewView)
  previewText(@CurrentUser() user: AuthUser, @Body() dto: PreviewChunkDto) {
    return this.documentService.previewText(user, dto);
  }

  @Get(':id/detail')
  @RequirePermissions('rag:document:query')
  @ApiOperation({ summary: '文档原文和分片', operationId: 'getDocumentDetail' })
  @ApiExtraModels(DocumentChunkView)
  @ApiOkData(DocumentDetailView)
  findDetail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.documentService.findDetail(user, id);
  }

  @Get(':id/preview')
  @RequirePermissions('rag:document:query', 'rag:chat:query')
  @ApiOperation({
    summary: '文档预览',
    description:
      'PDF 返回短期签名地址。docx、xlsx 再请求文件接口取字节。txt、md、csv 直接返回文本。ppt 暂不预览。',
    operationId: 'previewDocument',
  })
  @ApiOkData(DocumentPreviewView)
  preview(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.documentService.preview(user, id);
  }

  @Get(':id/file')
  @RequirePermissions('rag:document:query', 'rag:chat:query')
  @ApiOperation({ summary: '文档原文字节', operationId: 'readDocumentFile' })
  @ApiProduces('application/octet-stream')
  async file(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const file = await this.documentService.readOriginal(user, id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', contentDisposition(file.fileName));
    res.end(file.buffer);
  }

  @Post(':id/chunk-preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('rag:document:update')
  @ApiOperation({
    summary: '预览已保存文档的分块',
    description: 'pdf 等使用解析后保存的 Markdown，不再重新解析。',
    operationId: 'previewDocumentChunks',
  })
  @ApiOkData(ChunkPreviewView)
  previewStored(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ChunkRuleDto,
  ) {
    return this.documentService.previewStored(user, id, dto);
  }

  @Post(':id/rechunk')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('rag:document:update')
  @ApiOperation({
    summary: '按新规则重新切块并更新向量',
    operationId: 'rechunkDocument',
  })
  @ApiOkData(DocumentView, '已开始重新切分')
  rechunk(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ChunkRuleDto,
  ) {
    return this.documentService.rechunk(user, id, dto);
  }

  @Post(':id/vectorize')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('rag:document:update')
  @ApiOperation({
    summary: '按新分片重新入库',
    operationId: 'revectorizeDocument',
  })
  @ApiOkData(DocumentView)
  revectorize(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ChunkSettingsDto,
  ) {
    return this.documentService.revectorize(user, id, dto);
  }

  @Get(':id')
  @RequirePermissions('rag:document:query', 'rag:chat:query')
  @ApiOperation({ summary: '文档详情', operationId: 'getDocument' })
  @ApiOkData(DocumentView)
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.documentService.findOne(user, id);
  }

  @Delete(':id')
  @RequirePermissions('rag:document:delete')
  @ApiOperation({ summary: '删除文档', operationId: 'deleteDocument' })
  @ApiOkEmpty()
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.documentService.remove(user, id);
  }
}

function contentDisposition(fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7E]/g, '_');
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
