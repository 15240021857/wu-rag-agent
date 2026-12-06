export interface AffairField {
  key: string
  label: string
  input: 'select' | 'date' | 'number' | 'text'
  options?: string[]
  min?: number
  step?: number
  integer?: boolean
  maxLength?: number
  pair?: string
}

export interface AffairKind {
  key: string
  label: string
  fields: AffairField[]
}

export type AffairStatus = 'PENDING' | 'APPROVED' | 'REJECTED'
export type AffairBox = 'approve' | 'mine' | 'all'

export interface AffairApprover {
  id: string
  name: string
  deptName: string
}

export interface AffairSummary {
  pendingForMe: number
  mine: number
  minePending: number
}

export interface AffairItem {
  id: string
  type: string
  typeLabel: string
  title: string
  summary: string
  status: AffairStatus
  statusLabel: string
  applicantName: string
  deptName: string
  approverId: string
  approverName: string
  updatedAt: string
  canEdit: boolean
  canDecide: boolean
  detail: Record<string, string | number>
}

export interface AffairPayload {
  type: string
  approverId: string
  detail: Record<string, string | number>
}
