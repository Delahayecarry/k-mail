import {
  API_KEY_ROUTES, API_KEY_SCOPES, type ApiKeyScope,
} from '../../../../../shared/api-key-scopes.mts'
import type { PersonalPasskey } from '@/lib/api'
import { ownerPasskeyOrigin, ownerSetupStep } from '../../auth/passkeys.ts'

export {
  API_KEY_DAYS, API_KEY_NAME_LENGTH, API_KEY_ROUTES, API_KEY_SCOPES,
  type ApiKeyScope, type ApiKeyGroup,
} from '../../../../../shared/api-key-scopes.mts'

export interface KeyFields {
  name: string
  scopes: ApiKeyScope[]
}

export interface ApiKey extends KeyFields {
  keyId: string
  version: number
  hint: string
  paused: boolean
  createdAt: number
  expiresAt: number | null
  revokedAt: number | null
  lastUsedAt: number | null
}

// 明文仅存在于创建、轮换返回的临时弹窗中，列表及权限预检只接收 ApiKey。
export interface IssuedKey {
  key: ApiKey
  token: string
}

export const groups = Array.from(new Set(API_KEY_SCOPES.map(s => API_KEY_ROUTES[s].group)), id => ({
  id, scopes: API_KEY_SCOPES.filter(s => API_KEY_ROUTES[s].group === id),
}))

export const presets = {
  readOnly: ['account:query', 'email:query'],
  sendOnly: ['email:send'],
  readSend: ['account:query', 'email:query', 'email:send'],
  inviteLookup: ['reg-key:query', 'reg-key:history'],
} satisfies Record<string, ApiKeyScope[]>

// 模板只替换所属分组的权限，其他分组保留原有勾选。
export function applyPreset(selected: ApiKeyScope[], id: keyof typeof presets) {
  const scopes: ApiKeyScope[] = presets[id]
  const group = API_KEY_ROUTES[scopes[0]].group
  return API_KEY_SCOPES.filter(scope =>
    API_KEY_ROUTES[scope].group === group ? scopes.includes(scope) : selected.includes(scope)
  )
}

export const filters = ['all', 'active', 'paused', 'expired', 'revoked'] as const
export type KeyFilter = typeof filters[number]
export type KeyAction = 'details' | 'preview' | 'edit' | 'clone' | 'pause' | 'resume' | 'rotate' | 'revoke'

// 只统计本站能批准敏感操作的凭证。已有登录或旧版 API 凭证时，引导验证，无需重复注册。
export function ownerPasskeyState(keys: Pick<PersonalPasskey, 'scope' | 'origin'>[], origin: string) {
  const kind = ownerSetupStep(keys, origin)
  if (kind === 'ready') return { kind, count: keys.filter(k => k.scope === 'owner' && k.origin === origin).length } as const
  if (kind === 'otherSite') return { kind, origin: ownerPasskeyOrigin(keys) } as const
  return { kind } as const
}

export function keyStatus(key: ApiKey, now = Date.now()) {
  if (key.revokedAt !== null) return 'revoked'
  if (key.expiresAt !== null && key.expiresAt <= now) return 'expired'
  return key.paused ? 'paused' : 'active'
}

export function preflight(key: ApiKey, scope: ApiKeyScope) {
  if (keyStatus(key) !== 'active') return 401
  return key.scopes.includes(scope) ? 200 : 403
}

export function changeScopes(selected: ApiKeyScope[], targets: ApiKeyScope[], checked: boolean) {
  const next = new Set(selected)
  for (const scope of targets) {
    if (checked) next.add(scope)
    else next.delete(scope)
  }
  return API_KEY_SCOPES.filter(scope => next.has(scope))
}

export function keyActions(key: ApiKey): KeyAction[] {
  const status = keyStatus(key)
  const actions: KeyAction[] = ['details', 'preview']
  if (status === 'active' || status === 'paused') actions.push('edit')
  actions.push('clone')
  if (status === 'active') actions.push('pause', 'rotate')
  if (status === 'paused') actions.push('resume')
  if (status !== 'revoked') actions.push('revoke')
  return actions
}

const samples: Partial<Record<ApiKeyScope, string | Record<string, unknown>>> = {
  'account:query': '?size=10',
  'email:query': '?accountId=<accountId>&size=10',
  'email:send': { accountId: 1, receiveEmail: ['hello@example.com'], subject: 'Hello', content: '<p>Hello</p>' },
  'account:add': { email: 'hello@example.com' },
  'account:delete': '?accountId=<accountId>',
  'email:delete': '?emailIds=<emailIds>',
  'user:query': '?num=1&size=10',
  'user:add': { email: 'user@example.com', password: '<password>' },
  'user:batch-add': { list: [{ email: 'user@example.com', password: '<password>' }] },
  'user:set-status': { userId: '<userId>', status: 1 },
  'user:delete': '?userIds=<userIds>',
  'all-email:query': '?type=receive&size=10',
  'all-email:search': { toEmail: 'user@example.com', num: 1, size: 10 },
  'all-email:delete': '?emailIds=<emailIds>',
  'reg-key:history': '?regKeyId=<regKeyId>',
  'reg-key:add': { code: '<code>', roleId: 1, count: 1, expireTime: '2099-12-30' },
  'reg-key:delete': '?regKeyIds=<regKeyIds>',
}

export function curlExample(base: string, scope: ApiKeyScope) {
  const { method, path } = API_KEY_ROUTES[scope]
  const sample = samples[scope]
  const url = base + path + (typeof sample === 'string' ? sample : '')
  const args = [`curl -X ${method} '${url}'`, '-H "Authorization: $KMAIL_TOKEN"']
  if (typeof sample === 'object') args.push(`-H 'Content-Type: application/json'`, `-d '${JSON.stringify(sample)}'`)
  return args.join(' \\\n  ')
}
