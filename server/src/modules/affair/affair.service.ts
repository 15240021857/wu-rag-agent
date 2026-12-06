import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AffairStatus, Prisma, Status } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  AFFAIR_KINDS,
  AFFAIR_STATUS_LABEL,
  affairKind,
  readAffairDetail,
} from './affair-types.js';
import type { AffairPayloadDto, AffairQueryDto } from './dto/affair.dto.js';

const personSelect = {
  select: {
    id: true,
    employeeName: true,
    nickname: true,
    username: true,
    dept: { select: { name: true } },
  },
} as const;

const affairInclude = {
  applicant: personSelect,
  approver: personSelect,
} as const satisfies Prisma.AffairInclude;

type AffairRow = Prisma.AffairGetPayload<{ include: typeof affairInclude }>;

@Injectable()
export class AffairService {
  constructor(private readonly prisma: PrismaService) {}

  /** 给表单用的种类说明。页面按字段渲染，不把请假、用印写死在组件里。 */
  kinds() {
    return AFFAIR_KINDS.map((item) => ({
      key: item.key,
      label: item.label,
      fields: item.fields,
    }));
  }

  /** 同一企业里可选的审批人。不含自己。 */
  async approvers(user: AuthUser) {
    const rows = await this.prisma.user.findMany({
      where: {
        companyId: user.companyId,
        status: Status.NORMAL,
        id: { not: user.id },
      },
      select: {
        id: true,
        employeeName: true,
        nickname: true,
        username: true,
        dept: { select: { name: true } },
      },
      orderBy: [{ employeeName: 'asc' }, { id: 'asc' }],
    });
    return rows.map((item) => ({
      id: item.id,
      name: displayName(item),
      deptName: item.dept.name,
    }));
  }

  /** 工作台第一排。待我审批只算审批中，我的申请含已通过和已驳回。 */
  async summary(user: AuthUser) {
    const [pendingForMe, mine, minePending] = await Promise.all([
      this.prisma.affair.count({
        where: { approverId: user.id, status: AffairStatus.PENDING },
      }),
      this.prisma.affair.count({ where: { applicantId: user.id } }),
      this.prisma.affair.count({
        where: { applicantId: user.id, status: AffairStatus.PENDING },
      }),
    ]);
    return { pendingForMe, mine, minePending };
  }

  async list(user: AuthUser, query: AffairQueryDto) {
    const rows = await this.prisma.affair.findMany({
      where: {
        companyId: user.companyId,
        ...(query.type ? { type: query.type } : {}),
        ...(query.box === 'approve'
          ? { approverId: user.id, status: AffairStatus.PENDING }
          : {}),
        ...(query.box === 'mine' ? { applicantId: user.id } : {}),
      },
      include: affairInclude,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return rows.map((row) => toView(row, user.id));
  }

  async findOne(user: AuthUser, id: string) {
    return toView(await this.requireOwnCompany(user, id), user.id);
  }

  async create(user: AuthUser, dto: AffairPayloadDto) {
    const drafted = this.draft(dto);
    await this.requireApprover(user, dto.approverId);
    const saved = await this.prisma.affair.create({
      data: {
        companyId: user.companyId,
        type: dto.type,
        title: drafted.title,
        summary: drafted.summary,
        status: AffairStatus.PENDING,
        applicantId: user.id,
        approverId: dto.approverId,
        detail: drafted.detail,
      },
      include: affairInclude,
    });
    return toView(saved, user.id);
  }

  /** 本人且还在审批中、或已被驳回，才能改。改完重新进入审批中。 */
  async update(user: AuthUser, id: string, dto: AffairPayloadDto) {
    const current = await this.requireOwnCompany(user, id);
    if (!canEdit(current, user.id)) throw new BadRequestException('这条申请不能编辑');
    if (dto.type !== current.type) throw new BadRequestException('不能改申请类型');
    const drafted = this.draft(dto);
    await this.requireApprover(user, dto.approverId);
    const saved = await this.prisma.affair.update({
      where: { id },
      data: {
        title: drafted.title,
        summary: drafted.summary,
        approverId: dto.approverId,
        detail: drafted.detail,
        status: AffairStatus.PENDING,
      },
      include: affairInclude,
    });
    return toView(saved, user.id);
  }

  /** 审批人在审批中时通过或驳回。 */
  async decide(user: AuthUser, id: string, status: 'APPROVED' | 'REJECTED') {
    const current = await this.requireOwnCompany(user, id);
    if (!canDecide(current, user.id)) throw new BadRequestException('这条申请不能审批');
    const saved = await this.prisma.affair.update({
      where: { id },
      data: { status },
      include: affairInclude,
    });
    return toView(saved, user.id);
  }

  private draft(dto: AffairPayloadDto) {
    const kind = affairKind(dto.type);
    if (!kind) throw new BadRequestException('申请类型不正确');
    const detail = readAffairDetail(kind, dto.detail);
    return { detail, ...kind.present(detail) };
  }

  private async requireApprover(user: AuthUser, approverId: string) {
    if (!approverId || approverId === user.id) {
      throw new BadRequestException('请选择其他同事审批');
    }
    const found = await this.prisma.user.findFirst({
      where: { id: approverId, companyId: user.companyId, status: Status.NORMAL },
      select: { id: true },
    });
    if (!found) throw new BadRequestException('审批人不在当前企业');
  }

  private async requireOwnCompany(user: AuthUser, id: string) {
    const row = await this.prisma.affair.findFirst({
      where: { id, companyId: user.companyId },
      include: affairInclude,
    });
    if (!row) throw new NotFoundException('申请不存在');
    return row;
  }
}

function canEdit(row: AffairRow, userId: string) {
  return (
    row.applicantId === userId &&
    (row.status === AffairStatus.PENDING || row.status === AffairStatus.REJECTED)
  );
}

function canDecide(row: AffairRow, userId: string) {
  return row.approverId === userId && row.status === AffairStatus.PENDING;
}

function toView(row: AffairRow, userId: string) {
  const kind = affairKind(row.type);
  const detail = readStoredDetail(row.detail);
  return {
    id: row.id,
    type: row.type,
    typeLabel: kind?.label ?? row.type,
    title: row.title,
    summary: row.summary,
    status: row.status,
    statusLabel: AFFAIR_STATUS_LABEL[row.status],
    applicantName: displayName(row.applicant),
    deptName: row.applicant.dept.name,
    approverId: row.approverId,
    approverName: displayName(row.approver),
    updatedAt: row.updatedAt.toISOString(),
    canEdit: canEdit(row, userId),
    canDecide: canDecide(row, userId),
    detail,
  };
}

function displayName(person: { employeeName: string; nickname: string; username: string }) {
  return person.employeeName || person.nickname || person.username;
}

function readStoredDetail(value: Prisma.JsonValue): Record<string, string | number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const detail: Record<string, string | number> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' || typeof item === 'number') detail[key] = item;
  }
  return detail;
}
