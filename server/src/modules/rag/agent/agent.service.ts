import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AgentStatus, KnowledgeVisibility, Prisma } from '@prisma/client';
import {
  pageArgs,
  toPageResult,
  type PageResult,
} from '../../../common/dto/page.dto.js';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { rethrowPrisma } from '../../../common/utils/prisma-error.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { knowledgeAccessWhere } from '../knowledge-access.js';
import { AgentDraftDto, AgentQueryDto, AgentView } from './dto/agent.dto.js';

/** 新建智能体时带上的提示词，和现有问答页保持同一条规则。 */
export const DEFAULT_AGENT_PROMPT = `- 你是企业知识库助手。根据资料回答，资料没有的兜底回答在资料中没找到相关内容，
- 回答里用资料编号标注依据。
- 如果提问有不明确的地方，要先引导用户补充信息，禁止乱回答，禁止编造信息。
- 只回答用户提问的这个归属者的文件内容，不要透露不属于这个归属者的内容。注意其他归属者的隐私。`;

const agentInclude = {
  owner: { select: { employeeName: true, nickname: true } },
  company: { select: { defaultAgentId: true } },
} as const satisfies Prisma.AgentInclude;

type AgentRow = Prisma.AgentGetPayload<{ include: typeof agentInclude }>;

@Injectable()
export class AgentService {
  constructor(private readonly prisma: PrismaService) {}

  /** 只列出当前企业的智能体。别的企业即使知道 id 也看不到。 */
  async findPage(
    user: AuthUser,
    query: AgentQueryDto,
  ): Promise<PageResult<AgentView>> {
    const where: Prisma.AgentWhereInput = {
      companyId: user.companyId,
      ...(query.name
        ? { name: { contains: query.name, mode: 'insensitive' } }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.agent.count({ where }),
      this.prisma.agent.findMany({
        where,
        include: agentInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
    ]);
    return toPageResult(
      rows.map((row) => toAgentView(row)),
      total,
      query,
    );
  }

  /** 编排页读取草稿。输入智能体 id，输出草稿字段。 */
  async findOne(user: AuthUser, id: string): Promise<AgentView> {
    return toAgentView(await this.requireOwn(user, id));
  }

  /** 创建一个草稿。还没有线上配置，员工问答用不了。 */
  async create(user: AuthUser, dto: AgentDraftDto): Promise<AgentView> {
    await this.assertKnowledges(user, dto.kbIds);
    await this.assertAudience(user, dto.deptIds, dto.userIds);
    try {
      const saved = await this.prisma.agent.create({
        data: {
          ...draftData(dto),
          companyId: user.companyId,
          ownerId: user.id,
          status: AgentStatus.DRAFT,
          dirty: false,
        },
        include: agentInclude,
      });
      return toAgentView(saved);
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  /** 保存草稿。已发布的智能体不会立刻改线上配置，只标成有未发布修改。 */
  async saveDraft(
    user: AuthUser,
    id: string,
    dto: AgentDraftDto,
  ): Promise<AgentView> {
    const current = await this.requireOwn(user, id);
    await this.assertKnowledges(user, dto.kbIds);
    await this.assertAudience(user, dto.deptIds, dto.userIds);
    try {
      const saved = await this.prisma.agent.update({
        where: { id: current.id },
        data: {
          ...draftData(dto),
          dirty: draftDiffers(current, dto),
        },
        include: agentInclude,
      });
      return toAgentView(saved);
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  /** 把当前草稿抄到线上快照，状态改为已发布。 */
  async publish(user: AuthUser, id: string): Promise<AgentView> {
    const current = await this.requireOwn(user, id);
    if (!current.name.trim()) {
      throw new BadRequestException('请填写智能体名称');
    }
    try {
      const saved = await this.prisma.agent.update({
        where: { id: current.id },
        data: {
          status: AgentStatus.PUBLISHED,
          dirty: false,
          publishedVisibility: current.visibility,
          publishedPrompt: current.prompt,
          publishedKbIds: current.kbIds,
          publishedTools: current.tools,
          publishedDeptIds: current.deptIds,
          publishedUserIds: current.userIds,
        },
        include: agentInclude,
      });
      return toAgentView(saved);
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  /** 停用已发布的智能体。如果它是企业默认，默认一并清空。 */
  async disable(user: AuthUser, id: string): Promise<AgentView> {
    const current = await this.requireOwn(user, id);
    if (current.status !== AgentStatus.PUBLISHED) {
      throw new BadRequestException('只有已发布的智能体可以停用');
    }
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        await tx.company.updateMany({
          where: { defaultAgentId: current.id },
          data: { defaultAgentId: null },
        });
        return tx.agent.update({
          where: { id: current.id },
          data: { status: AgentStatus.DISABLED },
          include: agentInclude,
        });
      });
      return toAgentView(saved);
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  /** 重新启用。线上快照不变，草稿若有差异仍显示未发布修改。 */
  async enable(user: AuthUser, id: string): Promise<AgentView> {
    const current = await this.requireOwn(user, id);
    if (current.status !== AgentStatus.DISABLED) {
      throw new BadRequestException('只有已停用的智能体可以启用');
    }
    try {
      const saved = await this.prisma.agent.update({
        where: { id: current.id },
        data: {
          status: AgentStatus.PUBLISHED,
          dirty: draftDiffers(current, {
            prompt: current.prompt,
            visibility: current.visibility,
            kbIds: current.kbIds,
            tools: current.tools,
            deptIds: current.deptIds,
            userIds: current.userIds,
          }),
        },
        include: agentInclude,
      });
      return toAgentView(saved);
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  /** 设为企业默认。只能是本企业已发布的智能体，问答里切换不会写回这里。 */
  async setDefault(user: AuthUser, id: string): Promise<AgentView> {
    const current = await this.requireOwn(user, id);
    if (current.status !== AgentStatus.PUBLISHED) {
      throw new BadRequestException('请先发布，再设为企业默认');
    }
    try {
      await this.prisma.company.update({
        where: { id: user.companyId },
        data: { defaultAgentId: current.id },
      });
      const saved = await this.prisma.agent.findUniqueOrThrow({
        where: { id: current.id },
        include: agentInclude,
      });
      return toAgentView(saved);
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  /** 删除草稿或已停用的智能体。已发布的必须先停用。 */
  async remove(user: AuthUser, id: string): Promise<null> {
    const current = await this.requireOwn(user, id);
    if (current.status === AgentStatus.PUBLISHED) {
      throw new ConflictException('请先停用，再删除');
    }
    try {
      await this.prisma.agent.delete({ where: { id: current.id } });
      return null;
    } catch (error) {
      rethrowPrisma(error);
    }
  }

  private async requireOwn(user: AuthUser, id: string): Promise<AgentRow> {
    const row = await this.prisma.agent.findFirst({
      where: { id, companyId: user.companyId },
      include: agentInclude,
    });
    if (!row) throw new NotFoundException('智能体不存在');
    return row;
  }

  /** 草稿里的知识库必须是当前用户能看见的，避免绑到别的企业的资料。 */
  private async assertKnowledges(user: AuthUser, kbIds: string[]) {
    if (!kbIds.length) return;
    const found = await this.prisma.knowledge.findMany({
      where: { AND: [{ id: { in: kbIds } }, knowledgeAccessWhere(user)] },
      select: { id: true },
    });
    if (found.length !== kbIds.length) {
      throw new BadRequestException('有知识库不存在或当前账号看不见');
    }
  }

  /** 部门和用户必须属于当前企业。公开范围也可以带上空名单。 */
  private async assertAudience(user: AuthUser, deptIds: string[], userIds: string[]) {
    if (deptIds.length) {
      const found = await this.prisma.dept.findMany({
        where: { id: { in: deptIds }, companyId: user.companyId },
        select: { id: true },
      });
      if (found.length !== deptIds.length) {
        throw new BadRequestException('有部门不在当前企业');
      }
    }
    if (userIds.length) {
      const found = await this.prisma.user.findMany({
        where: { id: { in: userIds }, companyId: user.companyId },
        select: { id: true },
      });
      if (found.length !== userIds.length) {
        throw new BadRequestException('有用户不在当前企业');
      }
    }
  }
}

function draftData(dto: AgentDraftDto) {
  return {
    name: dto.name,
    description: dto.description,
    prompt: dto.prompt,
    visibility: dto.visibility,
    kbIds: dto.kbIds,
    tools: dto.tools,
    deptIds: dto.deptIds,
    userIds: dto.userIds,
  };
}

/** 草稿还没发布过时不算“有未发布修改”。 */
function draftDiffers(
  row: AgentRow,
  draft: {
    prompt: string;
    visibility: KnowledgeVisibility;
    kbIds: string[];
    tools: string[];
    deptIds: string[];
    userIds: string[];
  },
) {
  if (row.status === AgentStatus.DRAFT || row.publishedPrompt === null) {
    return false;
  }
  return (
    row.publishedPrompt !== draft.prompt ||
    row.publishedVisibility !== draft.visibility ||
    !sameIds(row.publishedKbIds, draft.kbIds) ||
    !sameIds(row.publishedTools, draft.tools) ||
    !sameIds(row.publishedDeptIds, draft.deptIds) ||
    !sameIds(row.publishedUserIds, draft.userIds)
  );
}

function sameIds(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const has = new Set(left);
  return right.every((id) => has.has(id));
}

function toAgentView(row: AgentRow): AgentView {
  const liveKbIds =
    row.status === AgentStatus.DRAFT ? row.kbIds : row.publishedKbIds;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    dirty: row.dirty,
    isDefault: row.company.defaultAgentId === row.id,
    ownerName: row.owner.employeeName || row.owner.nickname,
    visibility: row.visibility,
    prompt: row.prompt,
    kbIds: row.kbIds,
    tools: row.tools,
    deptIds: row.deptIds,
    userIds: row.userIds,
    kbCount: liveKbIds.length,
    updatedAt: row.updatedAt.toISOString(),
  };
}
