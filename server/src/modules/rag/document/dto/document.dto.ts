import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ChunkMethod, VectorStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../../../common/dto/page.dto.js';
import { BlankToUndefined, Trim } from '../../../../common/dto/transforms.js';

export class DocumentQueryDto extends PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @BlankToUndefined()
  knowledgeId?: string;

  @ApiPropertyOptional({ description: '文件名' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @BlankToUndefined()
  fileName?: string;

  @ApiPropertyOptional({ enum: VectorStatus, enumName: 'VectorStatus' })
  @IsOptional()
  @IsEnum(VectorStatus, { message: '向量化状态不正确' })
  @BlankToUndefined()
  vectorStatus?: VectorStatus;
}

export class ChunkContentDto {
  @ApiProperty()
  @IsString()
  content!: string;
}

export class ChunkSettingsDto {
  @ApiProperty({ enum: ChunkMethod, enumName: 'ChunkMethod' })
  @IsEnum(ChunkMethod, { message: '切分方式不正确' })
  chunkMethod!: ChunkMethod;

  @ApiProperty({ description: '按字符切分时必填，例如 \\n' })
  @IsString()
  @MaxLength(20, { message: '切分字符过长' })
  chunkSeparator!: string;

  @ApiProperty({ minimum: 100, maximum: 4000 })
  @Type(() => Number)
  @IsInt({ message: '最大分片字符数必须是整数' })
  @Min(100, { message: '最大分片字符数需在 100 到 4000 之间' })
  @Max(4000, { message: '最大分片字符数需在 100 到 4000 之间' })
  chunkSize!: number;

  @ApiProperty({ type: [ChunkContentDto] })
  @IsArray()
  @ArrayMinSize(1, { message: '请先生成分片' })
  @ArrayMaxSize(2000, { message: '请先生成分片' })
  @ValidateNested({ each: true })
  @Type(() => ChunkContentDto)
  chunks!: ChunkContentDto[];
}

const selectableMethods = [ChunkMethod.CHAR, ChunkMethod.HEADING] as const;

/** 调整分段、以及按已保存文本预览时提交的切分参数。 */
export class ChunkRuleDto {
  @ApiProperty({ enum: selectableMethods })
  @IsIn(selectableMethods, { message: '切分方式不正确' })
  chunkMethod!: ChunkMethod;

  @ApiProperty({ description: '按字符切分时填写，例如 \\n\\n' })
  @IsString()
  @MaxLength(20, { message: '切分字符过长' })
  chunkSeparator!: string;

  @ApiProperty({ minimum: 100, maximum: 4000 })
  @Type(() => Number)
  @IsInt({ message: '最大分片字符数必须是整数' })
  @Min(100, { message: '最大分片字符数需在 100 到 4000 之间' })
  @Max(4000, { message: '最大分片字符数需在 100 到 4000 之间' })
  chunkSize!: number;
}

/** 上传前预览 txt、md。文件还没入库，正文由前端读出来传给这个接口。 */
export class PreviewChunkDto extends ChunkRuleDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: '文档内容为空' })
  @MaxLength(2_000_000, { message: '文本过长' })
  content!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: '请上传文档' })
  @MaxLength(120)
  @Trim()
  fileName!: string;
}

export class ChunkPreviewView {
  @ApiProperty({ type: () => [DocumentChunkView] })
  chunks!: DocumentChunkView[];
}

export class UploadDocumentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: '请选择知识库' })
  @MaxLength(64)
  @Trim()
  knowledgeId!: string;

  @ApiPropertyOptional({ enum: selectableMethods })
  @IsOptional()
  @IsIn(selectableMethods, { message: '切分方式不正确' })
  chunkMethod?: ChunkMethod;

  @ApiPropertyOptional({ description: '按字符切分时填写，例如 \\n\\n' })
  @IsOptional()
  @IsString()
  @MaxLength(20, { message: '切分字符过长' })
  chunkSeparator?: string;

  @ApiPropertyOptional({ minimum: 100, maximum: 4000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '最大分片字符数必须是整数' })
  @Min(100, { message: '最大分片字符数需在 100 到 4000 之间' })
  @Max(4000, { message: '最大分片字符数需在 100 到 4000 之间' })
  chunkSize?: number;
}

export class DocumentChunkView {
  @ApiProperty()
  index!: number;

  @ApiProperty()
  content!: string;

  @ApiProperty()
  charCount!: number;
}

export class DocumentView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  knowledgeId!: string;

  @ApiProperty()
  knowledgeName!: string;

  @ApiProperty()
  fileName!: string;

  @ApiProperty()
  fileType!: string;

  @ApiProperty()
  size!: number;

  @ApiProperty({ enum: ChunkMethod, enumName: 'ChunkMethod' })
  chunkMethod!: ChunkMethod;

  @ApiProperty()
  chunkSeparator!: string;

  @ApiProperty()
  chunkSize!: number;

  @ApiProperty()
  chunkCount!: number;

  @ApiProperty({ enum: VectorStatus, enumName: 'VectorStatus' })
  vectorStatus!: VectorStatus;

  @ApiProperty()
  ready!: boolean;

  @ApiProperty()
  progress!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string;
}

export class DocumentDetailView extends DocumentView {
  @ApiProperty()
  content!: string;

  @ApiProperty({ type: () => [DocumentChunkView] })
  chunks!: DocumentChunkView[];
}

export class DocumentPreviewView {
  @ApiProperty()
  fileName!: string;

  @ApiProperty()
  fileType!: string;

  @ApiProperty({ enum: ['pdf', 'docx', 'xlsx', 'csv', 'text', 'none'] })
  kind!: 'pdf' | 'docx' | 'xlsx' | 'csv' | 'text' | 'none';

  @ApiProperty({ nullable: true, description: 'PDF 的短期签名地址' })
  url!: string | null;

  @ApiProperty({ nullable: true, description: 'txt、md、csv 的原文' })
  text!: string | null;

  @ApiProperty({ nullable: true, description: '原文下载的短期签名地址' })
  downloadUrl!: string | null;
}

/** 开始一次分片上传，或拿回还没传完的那次。 */
export class BeginUploadDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: '请选择知识库' })
  @MaxLength(64)
  @Trim()
  knowledgeId!: string;

  @ApiProperty({ description: '原始文件名' })
  @IsString()
  @IsNotEmpty({ message: '请上传文档' })
  @MaxLength(180)
  @Trim()
  fileName!: string;

  @ApiProperty({ description: '文件字节数' })
  @Type(() => Number)
  @IsInt({ message: '文件大小不正确' })
  @Min(1, { message: '文档内容为空' })
  @Max(120 * 1024 * 1024, { message: '文件过大' })
  fileSize!: number;

  @ApiPropertyOptional({ description: '上次没传完时带上，用来续传' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Trim()
  uploadId?: string;
}

export class UploadSessionView {
  @ApiProperty()
  uploadId!: string;

  @ApiProperty({ type: [Number], description: '已经收到的分片序号' })
  received!: number[];

  @ApiProperty()
  chunkSize!: number;
}

export class UploadChunkDto {
  @ApiProperty({ description: '从 0 开始的分片序号' })
  @Type(() => Number)
  @IsInt({ message: '分片序号不正确' })
  @Min(0, { message: '分片序号不正确' })
  index!: number;
}
