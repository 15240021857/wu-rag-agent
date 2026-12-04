import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiCreatedData, ApiOkData, ApiStandardErrors } from '../../../common/swagger/api-response.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../auth/decorators/permissions.decorator.js';
import { UPLOAD_CHUNK_BYTES } from './document-limits.js';
import { DocumentUploadService } from './document-upload.service.js';
import {
  BeginUploadDto,
  ChunkRuleDto,
  DocumentView,
  UploadChunkDto,
  UploadSessionView,
} from './dto/document.dto.js';

const uploadChunk = FileInterceptor('file', {
  limits: { fileSize: UPLOAD_CHUNK_BYTES, files: 1 },
  defParamCharset: 'utf8',
});

/** 大文件分片。10MB 及以下仍走一次上传，不经过这里。 */
@ApiTags('文档管理')
@ApiStandardErrors()
@Controller('rag/documents/uploads')
export class DocumentUploadController {
  constructor(private readonly uploads: DocumentUploadService) {}

  @Post()
  @RequirePermissions('rag:document:create')
  @ApiOperation({ summary: '开始分片上传', operationId: 'beginDocumentUpload' })
  @ApiCreatedData(UploadSessionView)
  begin(@CurrentUser() user: AuthUser, @Body() dto: BeginUploadDto) {
    return this.uploads.begin(user, dto);
  }

  @Post(':id/chunks')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('rag:document:create')
  @UseInterceptors(uploadChunk)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'index'],
      properties: {
        file: { type: 'string', format: 'binary' },
        index: { type: 'integer' },
      },
    },
  })
  @ApiOperation({ summary: '上传一片', operationId: 'uploadDocumentChunk' })
  @ApiOkData(UploadSessionView)
  chunk(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: { buffer?: Buffer } | undefined,
    @Body() dto: UploadChunkDto,
  ) {
    return this.uploads.takeChunk(user, id, dto.index, file?.buffer);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('rag:document:create')
  @ApiOperation({ summary: '分片合并并入库', operationId: 'completeDocumentUpload' })
  @ApiOkData(DocumentView, '上传完成，等待向量化')
  complete(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ChunkRuleDto,
  ) {
    return this.uploads.complete(user, id, dto);
  }
}
