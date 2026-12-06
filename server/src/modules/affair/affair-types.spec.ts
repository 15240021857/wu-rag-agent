import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { affairKind, readAffairDetail } from './affair-types.js';

describe('affair kinds', () => {
  it('builds a leave title and rejects an end date before the start', () => {
    const leave = affairKind('leave');
    expect(leave).toBeTruthy();
    const detail = readAffairDetail(leave!, {
      leaveKind: '年假',
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      days: 2,
      reason: '回家',
    });
    expect(leave!.present(detail)).toEqual({
      title: '年假 2 天',
      summary: '12-01 至 12-03',
    });
    expect(() =>
      readAffairDetail(leave!, {
        leaveKind: '年假',
        startDate: '2026-12-03',
        endDate: '2026-12-01',
        days: 1,
        reason: '回家',
      }),
    ).toThrow(BadRequestException);
  });

  it('builds a seal title from the file name', () => {
    const seal = affairKind('seal');
    const detail = readAffairDetail(seal!, {
      fileName: '采购合同',
      sealKind: '合同章',
      copies: 2,
      purpose: '对外签署',
    });
    expect(seal!.present(detail)).toEqual({
      title: '采购合同',
      summary: '对外签署，合同章',
    });
  });
});
