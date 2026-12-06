import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AffairStatus } from '@prisma/client';
import { IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { Trim } from '../../../common/dto/transforms.js';
import { AFFAIR_KINDS } from '../affair-types.js';

const kindKeys = AFFAIR_KINDS.map((item) => item.key);

export class AffairFieldView {
  @ApiProperty()
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ enum: ['select', 'date', 'number', 'text'] })
  input!: 'select' | 'date' | 'number' | 'text';

  @ApiPropertyOptional({ type: [String] })
  options?: string[];

  @ApiPropertyOptional()
  min?: number;

  @ApiPropertyOptional()
  step?: number;

  @ApiPropertyOptional()
  integer?: boolean;

  @ApiPropertyOptional()
  maxLength?: number;

  @ApiPropertyOptional()
  pair?: string;
}

export class AffairKindView {
  @ApiProperty()
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ type: () => [AffairFieldView] })
  fields!: AffairFieldView[];
}

export class AffairPayloadDto {
  @ApiProperty({ enum: kindKeys })
  @IsIn(kindKeys, { message: '申请类型不正确' })
  type!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(64)
  @Trim()
  approverId!: string;

  @ApiProperty({ description: '类型专有字段，键由种类登记表决定' })
  @IsObject({ message: '请把表单填完整' })
  detail!: Record<string, unknown>;
}

export class AffairQueryDto {
  @ApiProperty({ enum: ['approve', 'mine', 'all'] })
  @IsIn(['approve', 'mine', 'all'], { message: '列表范围不正确' })
  box!: 'approve' | 'mine' | 'all';

  @ApiPropertyOptional({ enum: kindKeys })
  @IsOptional()
  @IsIn(kindKeys, { message: '申请类型不正确' })
  type?: string;
}

export class AffairDecideDto {
  @ApiProperty({ enum: [AffairStatus.APPROVED, AffairStatus.REJECTED] })
  @IsIn([AffairStatus.APPROVED, AffairStatus.REJECTED], { message: '审批结果不正确' })
  status!: 'APPROVED' | 'REJECTED';
}

export class AffairApproverView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  deptName!: string;
}

export class AffairSummaryView {
  @ApiProperty({ description: '待我审批的条数' })
  pendingForMe!: number;

  @ApiProperty({ description: '我提交的条数' })
  mine!: number;

  @ApiProperty({ description: '我提交且仍在审批中的条数' })
  minePending!: number;
}

export class AffairView {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  type!: string;

  @ApiProperty()
  typeLabel!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  summary!: string;

  @ApiProperty({ enum: AffairStatus })
  status!: AffairStatus;

  @ApiProperty()
  statusLabel!: string;

  @ApiProperty()
  applicantName!: string;

  @ApiProperty()
  deptName!: string;

  @ApiProperty()
  approverId!: string;

  @ApiProperty()
  approverName!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty()
  canEdit!: boolean;

  @ApiProperty()
  canDecide!: boolean;

  @ApiProperty({ type: 'object', additionalProperties: true })
  detail!: Record<string, string | number>;
}
