import type { UserInfo } from '@/lib/api'

/** 与服务端的 hasAvailDomainPerm 一致：空名单不限，非空名单按完整域名匹配。 */
export function creationDomains(domains: string[], availDomain?: string | null) {
  const allowed = new Set((availDomain || '').toLowerCase().split(',').filter(Boolean))
  if (!allowed.size) return domains
  return domains.filter(domain => allowed.has(domain.replace(/^@/, '').toLowerCase()))
}

export interface Quota {
  used: number
  limit: number
  remaining: number
}

export function limitedQuota(used: number, cap?: number | null): Quota | null {
  const limit = Number(cap)
  if (!(limit > 0)) return null
  return { used, limit, remaining: Math.max(0, limit - used) }
}

export type SendQuota = Quota & { daily: boolean }

export function sendingQuota(user: UserInfo, sentSinceLogin: number): SendQuota | null {
  const type = user.role?.sendType
  if (type !== 'day' && type !== 'count') return null
  const quota = limitedQuota((Number(user.sendCount) || 0) + sentSinceLogin, user.role.sendCount)
  return quota && { ...quota, daily: type === 'day' }
}
