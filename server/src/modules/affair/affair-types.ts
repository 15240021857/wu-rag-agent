import { BadRequestException } from '@nestjs/common';

/** 表单上的一个输入。新增种类时往登记表加一项，页面按这份描述渲染。 */
export interface AffairField {
  key: string;
  label: string;
  input: 'select' | 'date' | 'number' | 'text';
  options?: string[];
  min?: number;
  step?: number;
  integer?: boolean;
  maxLength?: number;
  /** 相同 pair 的相邻字段排在一行。 */
  pair?: string;
}

export interface AffairKind {
  key: string;
  label: string;
  fields: AffairField[];
  /** 入参是已经按字段读好的值。返回列表上的标题和说明。 */
  present(detail: Record<string, string | number>): { title: string; summary: string };
  /** 字段读完后的额外检查。没有这条时只校验各字段自己。 */
  check?(detail: Record<string, string | number>): void;
}

const LEAVE_KINDS = ['年假', '事假', '病假', '调休'];
const SEAL_KINDS = ['公章', '合同章', '财务章'];

/** 办事种类。加报销、出差时在这里追加一项，并给它一个菜单。 */
export const AFFAIR_KINDS: AffairKind[] = [
  {
    key: 'leave',
    label: '请假',
    fields: [
      { key: 'leaveKind', label: '请假类型', input: 'select', options: LEAVE_KINDS },
      { key: 'startDate', label: '开始日期', input: 'date', pair: 'range' },
      { key: 'endDate', label: '结束日期', input: 'date', pair: 'range' },
      { key: 'days', label: '时长（天）', input: 'number', min: 0.5, step: 0.5 },
      { key: 'reason', label: '事由', input: 'text', maxLength: 500 },
    ],
    present(detail) {
      return {
        title: `${detail.leaveKind} ${detail.days} 天`,
        summary: `${String(detail.startDate).slice(5)} 至 ${String(detail.endDate).slice(5)}`,
      };
    },
    check(detail) {
      if (String(detail.endDate) < String(detail.startDate)) {
        throw new BadRequestException('结束日期不能早于开始日期');
      }
    },
  },
  {
    key: 'seal',
    label: '用印',
    fields: [
      { key: 'fileName', label: '文件名称', input: 'text', maxLength: 120 },
      { key: 'sealKind', label: '印章类型', input: 'select', options: SEAL_KINDS, pair: 'seal' },
      { key: 'copies', label: '份数', input: 'number', min: 1, step: 1, integer: true, pair: 'seal' },
      { key: 'purpose', label: '用途', input: 'text', maxLength: 500 },
    ],
    present(detail) {
      return {
        title: String(detail.fileName),
        summary: `${detail.purpose}，${detail.sealKind}`,
      };
    },
  },
];

export function affairKind(key: string) {
  return AFFAIR_KINDS.find((item) => item.key === key);
}

/** 按登记表读表单。未知字段丢掉。缺了或格式不对时抛出中文说明。 */
export function readAffairDetail(kind: AffairKind, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException('请把表单填完整');
  }
  const source = input as Record<string, unknown>;
  const detail: Record<string, string | number> = {};
  for (const field of kind.fields) {
    detail[field.key] = readField(field, source[field.key]);
  }
  kind.check?.(detail);
  return detail;
}

function readField(field: AffairField, raw: unknown): string | number {
  if (field.input === 'number') return readNumber(field, raw);
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw new BadRequestException(`请填写${field.label}`);
  if (field.input === 'select') {
    if (!field.options?.includes(text)) throw new BadRequestException(`${field.label}不正确`);
    return text;
  }
  if (field.input === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
      throw new BadRequestException(`${field.label}不正确`);
    }
    return text;
  }
  if (field.maxLength && text.length > field.maxLength) {
    throw new BadRequestException(`${field.label}过长`);
  }
  return text;
}

function readNumber(field: AffairField, raw: unknown) {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value)) throw new BadRequestException(`请填写${field.label}`);
  if (field.integer && !Number.isInteger(value)) throw new BadRequestException(`${field.label}要是整数`);
  if (field.min !== undefined && value < field.min) {
    throw new BadRequestException(`${field.label}不能小于 ${field.min}`);
  }
  return value;
}

export const AFFAIR_STATUS_LABEL = {
  PENDING: '审批中',
  APPROVED: '已通过',
  REJECTED: '已驳回',
} as const;
