import { AgentStatus, DataScope, KnowledgeVisibility } from '@prisma/client';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { AgentService } from './agent.service.js';

const user: AuthUser = {
  id: 'u1',
  username: 'admin',
  companyId: 'c1',
  deptId: 'd1',
  permissions: [],
  dataScope: DataScope.ALL,
};

const now = new Date('2026-12-04T00:00:00.000Z');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    companyId: 'c1',
    ownerId: 'u1',
    name: '企业知识助手',
    description: '回答制度问题',
    status: AgentStatus.PUBLISHED,
    dirty: false,
    visibility: KnowledgeVisibility.PUBLIC,
    prompt: '根据资料回答',
    kbIds: ['kb1'],
    tools: ['search_kb'],
    publishedVisibility: KnowledgeVisibility.PUBLIC,
    publishedPrompt: '根据资料回答',
    publishedKbIds: ['kb1'],
    publishedTools: ['search_kb'],
    deptIds: [],
    userIds: [],
    publishedDeptIds: [],
    publishedUserIds: [],
    updatedAt: now,
    owner: { employeeName: '管理员', nickname: '管理员' },
    company: { defaultAgentId: 'a1' },
    ...overrides,
  };
}

describe('AgentService', () => {
  function setup() {
    const prisma = {
      agent: {
        count: vi.fn(),
        findMany: vi.fn(),
        findFirst: vi.fn(),
        findUniqueOrThrow: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      knowledge: { findMany: vi.fn().mockResolvedValue([{ id: 'kb1' }]) },
      company: { update: vi.fn(), updateMany: vi.fn() },
      $transaction: vi.fn(async (fn: (tx: typeof prisma) => unknown) => fn(prisma)),
    };
    const service = new AgentService(prisma as unknown as PrismaService);
    return { prisma, service };
  }

  it('只查询当前企业的智能体', async () => {
    const { prisma, service } = setup();
    prisma.agent.count.mockResolvedValue(0);
    prisma.agent.findMany.mockResolvedValue([]);

    await service.findPage(user, { pageNum: 1, pageSize: 10 });

    expect(prisma.agent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 'c1' } }),
    );
  });

  it('已发布的智能体不能直接删除', async () => {
    const { prisma, service } = setup();
    prisma.agent.findFirst.mockResolvedValue(row());

    await expect(service.remove(user, 'a1')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.agent.delete).not.toHaveBeenCalled();
  });

  it('草稿不能设为企业默认', async () => {
    const { prisma, service } = setup();
    prisma.agent.findFirst.mockResolvedValue(row({ status: AgentStatus.DRAFT, company: { defaultAgentId: null } }));

    await expect(service.setDefault(user, 'a1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('停用企业默认智能体时清空默认', async () => {
    const { prisma, service } = setup();
    prisma.agent.findFirst.mockResolvedValue(row());
    prisma.agent.update.mockResolvedValue(row({ status: AgentStatus.DISABLED, company: { defaultAgentId: null } }));

    const saved = await service.disable(user, 'a1');

    expect(prisma.company.updateMany).toHaveBeenCalledWith({
      where: { defaultAgentId: 'a1' },
      data: { defaultAgentId: null },
    });
    expect(saved.status).toBe(AgentStatus.DISABLED);
    expect(saved.isDefault).toBe(false);
  });
});
