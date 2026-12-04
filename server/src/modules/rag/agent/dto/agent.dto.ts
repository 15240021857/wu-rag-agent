import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AgentStatus, KnowledgeVisibility } from '@prisma/client';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PageQueryDto } from '../../../../common/dto/page.dto.js';
import { Trim } from '../../../../common/dto/transforms.js';

/** 编排页可以勾选的工具。检索查知识库，当前时间由问答里的 clock 回答。 */
export const AGENT_TOOLS = ['search_kb', 'clock'] as const;

export class AgentQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: '名称' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  name?: string;
}

/** 保存草稿时提交的编排内容。发布时服务端把这份内容抄成线上快照。 */
export class AgentDraftDto {
  @ApiProperty({ maxLength: 40 })
  @IsString()
  @IsNotEmpty({ message: '请填写智能体名称' })
  @MaxLength(40, { message: '名称不能超过 40 个字' })
  @Trim()
  name!: string;

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MaxLength(200, { message: '描述不能超过 200 个字' })
  @Trim()
  description!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(4000, { message: '系统提示词不能超过 4000 个字' })
  prompt!: string;

  @ApiProperty({ enum: KnowledgeVisibility, enumName: 'KnowledgeVisibility' })
  @IsEnum(KnowledgeVisibility, { message: '可见范围不正确' })
  visibility!: KnowledgeVisibility;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  kbIds!: string[];

  @ApiProperty({ type: [String], enum: AGENT_TOOLS })
  @IsArray()
  @ArrayUnique()
  @IsIn(AGENT_TOOLS, { each: true, message: '工具不在可选范围内' })
  tools!: string[];

  @ApiProperty({ type: [String], description: '指定部门。本企业公开时可以为空。' })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  deptIds!: string[];

  @ApiProperty({ type: [String], description: '用户白名单。本企业公开时可以为空。' })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  userIds!: string[];
}

export class AgentView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ enum: AgentStatus, enumName: 'AgentStatus' })
  status!: AgentStatus;

  @ApiProperty({ description: '已发布后草稿和线上配置不一致' })
  dirty!: boolean;

  @ApiProperty({ description: '当前企业把这个智能体当作新对话的默认项' })
  isDefault!: boolean;

  @ApiProperty()
  ownerName!: string;

  @ApiProperty({ enum: KnowledgeVisibility, enumName: 'KnowledgeVisibility' })
  visibility!: KnowledgeVisibility;

  @ApiProperty()
  prompt!: string;

  @ApiProperty({ type: [String] })
  kbIds!: string[];

  @ApiProperty({ type: [String] })
  tools!: string[];

  @ApiProperty({ type: [String] })
  deptIds!: string[];

  @ApiProperty({ type: [String] })
  userIds!: string[];

  @ApiProperty({ description: '卡片上展示的知识库数量，优先用已发布快照' })
  kbCount!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string;
}
