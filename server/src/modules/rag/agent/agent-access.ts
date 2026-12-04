import { KnowledgeVisibility } from '@prisma/client';

/** 已发布智能体是否对这个用户可见。作者始终可见。 */
export function publishedAgentVisible(
  agent: {
    ownerId: string;
    publishedVisibility: KnowledgeVisibility | null;
    publishedDeptIds: string[];
    publishedUserIds: string[];
  },
  user: { id: string; deptId: string },
) {
  if (agent.ownerId === user.id) return true;
  if (agent.publishedVisibility === KnowledgeVisibility.PUBLIC) return true;
  if (agent.publishedVisibility !== KnowledgeVisibility.CUSTOM) return false;
  return (
    agent.publishedUserIds.includes(user.id) ||
    agent.publishedDeptIds.includes(user.deptId)
  );
}
