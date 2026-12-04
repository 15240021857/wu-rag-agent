import { Injectable } from '@nestjs/common';
import { AgentStatus, MessageRole } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { knowledgeAccessWhere } from '../knowledge-access.js';
import { WorkbenchView } from './dto/workbench.dto.js';
import { lastSevenDays, summarizeMessages } from './workbench.stats.js';

@Injectable()
export class WorkbenchService {
  constructor(private readonly prisma: PrismaService) {}

  /** 工作台数字。智能体按企业统计，知识库和文档按当前用户能看见的范围统计。 */
  async overview(user: AuthUser): Promise<WorkbenchView> {
    const now = new Date();
    const since = startOfShanghaiDay(lastSevenDays(now)[0]);
    const readable = knowledgeAccessWhere(user);
    const [publishedAgents, knowledges, documents, messages] = await Promise.all([
      this.prisma.agent.count({
        where: { companyId: user.companyId, status: AgentStatus.PUBLISHED },
      }),
      this.prisma.knowledge.count({ where: readable }),
      this.prisma.document.count({ where: { knowledge: readable } }),
      this.prisma.chatMessage.findMany({
        where: {
          createdAt: { gte: since },
          conversation: { user: { companyId: user.companyId } },
        },
        select: {
          role: true,
          content: true,
          createdAt: true,
          conversation: {
            select: {
              knowledgeId: true,
              agentId: true,
              knowledge: { select: { name: true } },
              agent: { select: { name: true } },
            },
          },
        },
      }),
    ]);
    const summary = summarizeMessages(
      messages.map((message) => ({
        role: message.role === MessageRole.user ? 'user' : 'assistant',
        content: message.content,
        createdAt: message.createdAt,
        knowledgeId: message.conversation.knowledgeId,
        knowledgeName: message.conversation.knowledge?.name ?? '',
        agentId: message.conversation.agentId,
        agentName: message.conversation.agent?.name ?? '',
      })),
      now,
    );
    return {
      publishedAgents,
      knowledges,
      documents,
      ...summary,
    };
  }
}

/** 上海某日 00:00 对应的 UTC 时间。day 形如 YYYY-MM-DD。 */
function startOfShanghaiDay(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date) - 8 * 60 * 60 * 1000);
}
