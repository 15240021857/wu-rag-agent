import type { AffairApprover, AffairBox, AffairItem, AffairKind, AffairPayload, AffairSummary } from '@/types/affair'
import { http } from '@/utils/request'

export function fetchAffairKinds() {
  return http<AffairKind[]>({ url: '/affairs/kinds', method: 'GET' })
}

export function fetchAffairSummary() {
  return http<AffairSummary>({ url: '/affairs/summary', method: 'GET' })
}

export function fetchAffairApprovers() {
  return http<AffairApprover[]>({ url: '/affairs/approvers', method: 'GET' })
}

export function fetchAffairs(box: AffairBox, type?: string) {
  return http<AffairItem[]>({
    url: '/affairs',
    method: 'GET',
    params: { box, ...(type ? { type } : {}) },
  })
}

export function fetchAffair(id: string) {
  return http<AffairItem>({ url: `/affairs/${id}`, method: 'GET' })
}

export function createAffair(data: AffairPayload) {
  return http<AffairItem>({ url: '/affairs', method: 'POST', data })
}

export function updateAffair(id: string, data: AffairPayload) {
  return http<AffairItem>({ url: `/affairs/${id}`, method: 'PUT', data })
}

export function decideAffair(id: string, status: 'APPROVED' | 'REJECTED') {
  return http<AffairItem>({ url: `/affairs/${id}/decide`, method: 'POST', data: { status } })
}
