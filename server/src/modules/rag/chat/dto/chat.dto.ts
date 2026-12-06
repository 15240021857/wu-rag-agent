import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MessageRole } from '@prisma/client';
import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { BlankToUndefined, Trim } from '../../../../common/dto/transforms.js';

export class ChatMessageDto {
  @ApiProperty({ enum: MessageRole, enumName: 'MessageRole' })
  @IsEnum(MessageRole, { message: '消息角色不正确' })
  role!: MessageRole;

  @ApiProperty({ maxLength: 4000 })
  @IsString()
  @MaxLength(4000, { message: '单条消息不能超过 4000 字' })
  content!: string;
}

export class ConversationQueryDto {
  @ApiPropertyOptional({ description: '只看某个智能体的历史。不传则是全部。' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @BlankToUndefined()
  agentId?: string;

  @ApiPropertyOptional({ description: '为 true 时只返回编排页的调试对话' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  debug?: boolean;
}

/** 提问只提交智能体和消息。提示词、知识库由服务端按已发布配置决定。 */
export class ChatPayloadDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @BlankToUndefined()
  conversationId?: string;

  @ApiPropertyOptional({ description: '新对话必填。已有对话以创建时的智能体为准。' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @BlankToUndefined()
  @Trim()
  agentId?: string;

  @ApiPropertyOptional({ description: '编排页调试。使用草稿，不进入员工历史。' })
  @IsOptional()
  @IsBoolean()
  debug?: boolean;

  @ApiProperty({ type: [ChatMessageDto] })
  @IsArray()
  @ArrayMinSize(1, { message: '请输入问题' })
  @ArrayMaxSize(40, { message: '请输入问题' })
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages!: ChatMessageDto[];
}

export class CitationView {
  @ApiProperty()
  documentId!: string;

  @ApiProperty()
  documentName!: string;

  @ApiProperty()
  chunkIndex!: number;

  @ApiProperty()
  content!: string;

  @ApiPropertyOptional({ description: 'gte-rerank-v2 相关度，越大越相关' })
  score?: number;
}

/** 助手消息上记下的检索问句和用过的工具。没有检索过时 queries 为空。 */
export class MessageTraceView {
  @ApiProperty({ type: [String] })
  queries!: string[];

  @ApiPropertyOptional({ type: [String], description: '本轮调用过的工具，如 clock' })
  tools?: string[];

  @ApiPropertyOptional({ description: '模型这一轮的思考。没有就不返回。' })
  thinking?: string;
}

export class ChatMessageView {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: MessageRole, enumName: 'MessageRole' })
  role!: MessageRole;

  @ApiProperty()
  content!: string;

  @ApiPropertyOptional({ type: () => [CitationView] })
  citations?: CitationView[];

  @ApiPropertyOptional({ type: () => MessageTraceView })
  trace?: MessageTraceView;

  @ApiPropertyOptional({ description: '消息写入时间。旧数据可能没有。' })
  createdAt?: string;

  @ApiPropertyOptional({ description: '这一轮耗时，毫秒' })
  elapsedMs?: number;

  @ApiPropertyOptional({ description: '这一轮总 Token' })
  totalTokens?: number;

  @ApiPropertyOptional({ description: '第一段正文出现前的毫秒' })
  firstTokenMs?: number;

  @ApiPropertyOptional({ enum: ['UP', 'DOWN'], nullable: true })
  reaction?: 'UP' | 'DOWN' | null;

  @ApiPropertyOptional()
  feedback?: string;
}

/** 点赞或点踩。reaction 传 null 表示取消。feedback 可空。 */
export class MessageFeedbackDto {
  @ApiPropertyOptional({ enum: ['UP', 'DOWN'], nullable: true })
  @IsOptional()
  @IsIn(['UP', 'DOWN'], { message: '评价不正确' })
  reaction?: 'UP' | 'DOWN' | null;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '反馈不能超过 500 字' })
  feedback?: string;
}

export class ChatAgentOptionView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class ChatOptionsView {
  @ApiProperty({ description: '本企业默认智能体。没有可用默认时为空字符串。' })
  defaultAgentId!: string;

  @ApiProperty({ type: () => [ChatAgentOptionView] })
  agents!: ChatAgentOptionView[];
}

export class ConversationSummaryView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  agentId!: string;

  @ApiProperty()
  agentName!: string;

  @ApiProperty()
  knowledgeId!: string;

  @ApiProperty()
  knowledgeName!: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string;
}

export class ConversationDetailView extends ConversationSummaryView {
  @ApiProperty()
  systemPrompt!: string;

  @ApiProperty({ type: [String], description: '这个对话实际挂上的工具名' })
  tools!: string[];

  @ApiProperty({ type: [String], description: '这一轮实际检索的知识库 id' })
  knowledgeIds!: string[];

  @ApiProperty({ type: () => [ChatMessageView] })
  messages!: ChatMessageView[];
}
