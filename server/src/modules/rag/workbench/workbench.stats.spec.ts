import { lastSevenDays, shanghaiDay, summarizeMessages, type WorkbenchMessage } from './workbench.stats.js';

function message(partial: Partial<WorkbenchMessage> & Pick<WorkbenchMessage, 'role' | 'createdAt'>): WorkbenchMessage {
  return {
    content: '回答',
    knowledgeId: 'kb1',
    knowledgeName: '制度库',
    agentId: 'a1',
    agentName: '企业知识助手',
    ...partial,
  };
}

describe('workbench stats', () => {
  it('uses the Shanghai calendar day', () => {
    expect(shanghaiDay(new Date('2026-12-03T16:30:00.000Z'))).toBe('2026-12-04');
    expect(shanghaiDay(new Date('2026-12-03T15:30:00.000Z'))).toBe('2026-12-03');
  });

  it('summarizes seven days, today, misses and rankings', () => {
    const now = new Date('2026-12-04T02:00:00.000Z');
    const summary = summarizeMessages(
      [
        message({ role: 'user', createdAt: new Date('2026-12-03T02:00:00.000Z'), knowledgeId: 'kb1', agentId: 'a1' }),
        message({ role: 'user', createdAt: new Date('2026-12-04T01:00:00.000Z'), knowledgeId: 'kb1', agentId: 'a2', agentName: '项目助手' }),
        message({ role: 'user', createdAt: new Date('2026-12-04T01:10:00.000Z'), knowledgeId: 'kb2', knowledgeName: '合同库', agentId: 'a1' }),
        message({ role: 'assistant', createdAt: new Date('2026-12-04T01:11:00.000Z'), content: '在资料中没有找到相关内容' }),
        message({ role: 'assistant', createdAt: new Date('2026-12-04T01:12:00.000Z'), content: '可以请假' }),
      ],
      now,
    );

    expect(lastSevenDays(now).at(-1)).toBe('2026-12-04');
    expect(summary.days).toHaveLength(7);
    expect(summary.days.at(-1)).toBe('12-04');
    expect(summary.questionCounts.at(-1)).toBe(2);
    expect(summary.questionCounts.at(-2)).toBe(1);
    expect(summary.todayQuestions).toBe(2);
    expect(summary.todayTokens).toBe(0);
    expect(summary.tokenCounts.every((item) => item === 0)).toBe(true);
    expect(summary.noAnswerRate).toBe(50);
    expect(summary.knowledgeRank).toEqual([
      { name: '制度库', count: 2 },
      { name: '合同库', count: 1 },
    ]);
    expect(summary.agentRank[0]).toEqual({ name: '企业知识助手', count: 2 });
  });
});
