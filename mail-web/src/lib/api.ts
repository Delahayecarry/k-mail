import type { ActionLink } from '../../../shared/action-link'
import type { Appearance } from '../../../shared/appearance.mts'
import type { ImageGrants } from '../../../shared/mail-media.mts'
import type {
  AuthenticationResponseJSON, RegistrationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'

const BASE_URL = import.meta.env.VITE_BASE_URL || '/api'

export function getApiBaseUrl() {
  return new URL(BASE_URL, window.location.origin).href.replace(/\/$/, '')
}

export interface WebsiteConfig {
  /** 登录开关沿用站点设置，0 开启，1 关闭。 */
  passkeyLogin?: number
  passkeyRegister?: number
  passwordLogin?: number
  passkeyMax?: number
  trashRetentionDays?: number
  imageProxy?: number
  register: number
  title: string
  manyEmail?: number
  addEmail?: number
  autoRefresh?: number
  send?: number
  domainList: string[]
  regKey: number
  minEmailPrefix?: number
  r2Domain?: string
  addEmailVerify?: number
  registerVerify?: number
  loginVerify?: number
  regVerifyOpen?: boolean
  addVerifyOpen?: boolean
  loginVerifyOpen?: boolean
  siteKey?: string | null
  background?: string | null
  loginOpacity?: number
  loginDomain?: number
  /** 登录、注册和第三方绑定展示的后缀。空数组表示手输完整地址。 */
  loginDomains?: string[]
  notice?: number
  noticeTitle?: string
  noticeContent?: string
  noticeType?: string
  noticeDuration?: number
  noticePosition?: string
  noticeWidth?: number
  noticeOffset?: number
  linuxdoClientId?: string
  linuxdoSwitch?: number
  githubClientId?: string
  githubSwitch?: number
  googleClientId?: string
  googleSwitch?: number
  projectLink?: boolean
  /** 邮件翻译是否可用（已开启且有可用的翻译服务） */
  translate?: boolean
}

export interface AccountItem {
  accountId: number
  email: string
  name: string
  allReceive: number
  sort: number
  expireTime?: string | null
  isTemp?: number
  createTime?: string
}

export interface LoginSession {
  sessionId: string
  current: boolean
  /** 旧会话只有访问时采集的设备和 IP，不能当作原始登录信息。 */
  legacy: boolean
  observedAt?: string
  device: string
  os: string
  browser: string
  ip: string
  loginAt: string | null
}

export interface UserInfo {
  userId: number
  /** null 表示尚未保存，缺失表示当前无法读取。 */
  appearance?: Appearance | null
  email: string
  name: string
  account: AccountItem
  /** 无邮箱列表权限时，服务端单独返回名下邮箱总数（含主邮箱）。 */
  accountCount?: number
  role: {
    name: string
    roleId: number
    /** 允许的域名，逗号分隔，不含 @；留空表示全部。 */
    availDomain?: string | null
    /** 邮箱数量上限，0 或空表示不限 */
    accountCount?: number | null
    /** 发件次数上限，0 或空表示不限 */
    sendCount?: number | null
    /** day：每日限额；count：总限额；internal：只能发站内；ban：禁止发件 */
    sendType?: string | null
  }
  /** 已用的发件次数（每日限额时为今日） */
  sendCount?: number | string | null
  permKeys: string[]
}

/** 发件附件：content 为不带前缀的 base64 */
export interface OutgoingAttachment {
  filename: string
  content: string
  type: string
}

export interface AttachmentItem {
  attId: number
  filename: string
  key: string
  size: number
}

export interface EmailItem {
  remoteImages?: ImageGrants
  summaryOnly?: boolean
  listText?: string
  actionLink?: ActionLink | null
  attCount?: number
  emailId: number
  sendEmail: string
  name: string
  senderEmail?: string
  accountId: number
  userId: number
  subject: string
  code: string
  text: string
  content: string
  recipient: string
  /** 已发送邮件的抄送 / 密送，JSON 数组 */
  cc?: string | null
  bcc?: string | null
  toEmail: string
  toName?: string
  type: number
  status: number
  /** 发送失败或退信时的原因 */
  message?: string | null
  unread: number
  isStar?: number
  createTime: string
  attList?: AttachmentItem[]
}

export interface TrashEntry {
  trashId: number
  emailId: number
  deletedAt: number
  expiresAt: number
}

export interface TrashEmail extends EmailItem, TrashEntry {
  accountEmail: string
}

export interface MailSender {
  name: string
  domain: string
  /** 该发件人的一个代表地址 */
  sendEmail: string
  count: number
  latestId: number
}

export interface MailShareLink {
  shareId: string
  createdAt: number
  expiresAt: number
}

export interface SharedMailSummary {
  emailId: number
  name: string
  sendEmail: string
  subject: string
  code: string
  toEmail: string
  createTime: string
  listText: string
}

export interface SharedInboxData {
  email: string
  createdAt: number
  expiresAt: number
  list: SharedMailSummary[]
  hasMore: boolean
  nextCursor: number | null
  translate?: boolean
}

export interface SharedMailContent extends Omit<SharedMailSummary, 'listText'> {
  remoteImages?: ImageGrants
  content: string | null
  text: string | null
  attList: AttachmentItem[]
}

export type TranslateFormat = 'text' | 'html'

export interface TranslateResult {
  /** html：按段落翻译、保留排版；text：纯文本译文 */
  format: TranslateFormat
  subject: string
  /** format 为 text 时的正文译文 */
  text?: string
  /** format 为 html 时的段落对照，src 为带占位符的原文 */
  segments?: { src: string; dst: string }[]
  /** 正文过长，只翻译了前一部分 */
  truncated: boolean
  /** 部分段落校验失败，留在原文中 */
  partial?: boolean
  /** 模型没有返回可用的段落译文，本次回退到纯文本 */
  fallback?: boolean
  lang: string
  cached?: boolean
  /** 本次翻译使用的主要模型（仅站点管理员可见，旧缓存可能没有） */
  model?: string
  /** 本次翻译耗时，毫秒；命中缓存时没有 */
  ms?: number
}

export class ApiError extends Error {
  code: number
  constructor(message: string, code = 500) {
    super(message)
    this.code = code
  }
}

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

function expireSession(token: string, silent = false) {
  if (!token || token !== localStorage.getItem('token')) return
  localStorage.removeItem('token')
  if (!silent) onUnauthorized?.()
}

// 只让建立连接时的凭据失效。握手拒绝也可能是通道权限变化，交给 HTTP 复核。
export function handleSessionClose(code: number, token: string) {
  if (code !== 4403 && code !== 4401) return false
  if (code === 4403) expireSession(token)
  else if (token && token === localStorage.getItem('token')) void api.getUserInfo().catch(() => {})
  return true
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
    params?: Record<string, string | number | boolean | undefined | null>
    body?: unknown
    silent?: boolean
    keepalive?: boolean
    signal?: AbortSignal
    timeout?: number
  } = {}
): Promise<T> {
  const { method = 'GET', params, body, silent = false, keepalive } = options
  const url = new URL(`${BASE_URL}${path}`, window.location.origin)

  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v))
      }
    })
  }

  const token = localStorage.getItem('token') || ''
  const lang = localStorage.getItem('kmail_lang') || 'zh'
  const headers: Record<string, string> = {
    'accept-language': lang,
  }
  if (token) {
    headers.Authorization = token
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  const timeout = options.timeout ? AbortSignal.timeout(options.timeout) : undefined
  const resp = await fetch(url.toString(), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    keepalive,
    signal: timeout && options.signal ? AbortSignal.any([options.signal, timeout]) : timeout || options.signal,
  })

  if (!resp.ok) {
    if (resp.status === 401) expireSession(token, silent)
    if (resp.status === 429) {
      const error = await resp.json().catch(() => null)
      throw new ApiError(error?.message || 'HTTP 429', 429)
    }
    throw new ApiError(`HTTP ${resp.status}`, resp.status)
  }

  const json = await resp.json()
  if (json.code === 401) {
    expireSession(token, silent)
    throw new ApiError(json.message || 'Unauthorized', 401)
  }

  if (json.code !== 200) {
    throw new ApiError(json.message || 'Request failed', json.code)
  }

  return json.data as T
}

export const api = {
  getWebsiteConfig: () => request<WebsiteConfig>('/setting/websiteConfig', { timeout: 15000 }),

  login: (email: string, password: string, token?: string) =>
    request<{ token: string }>('/login', {
      method: 'POST',
      body: { email, password, token },
    }),

  register: (form: { email: string; password: string; code?: string; token?: string }) =>
    request<{ regVerifyOpen?: boolean } | undefined>('/register', {
      method: 'POST',
      body: form,
    }),

  logout: () => request('/logout', { method: 'DELETE', silent: true }),

  refreshSession: () => request<{ token: string } | null>('/my/sessions/refresh', { method: 'POST', timeout: 15000 }),

  listSessions: (signal: AbortSignal) => request<LoginSession[]>('/my/sessions', { signal, timeout: 15000 }),

  revokeSessions: (sessionIds: string[]) => request<LoginSession[]>('/my/sessions/revoke', {
    method: 'POST', body: { sessionIds }, timeout: 15000,
  }),

  getUserInfo: () => request<UserInfo>('/my/loginUserInfo', { timeout: 15000 }),

  saveAppearance: (appearance: Appearance, initial: boolean) => request<Appearance>('/my/appearance', {
    method: 'PUT', params: { initial: initial ? 1 : undefined }, body: appearance, keepalive: true, timeout: 5000,
  }),

  getAccounts: (cursor: AccountItem | null, focus: number, signal: AbortSignal,
    options: { kind?: string; q?: string; suggest?: number; lookup?: number } = {}) =>
    request<{
      list: AccountItem[]
      more: boolean
      counts?: { all: number; temp: number }
      selected?: AccountItem
    }>('/account/list', {
      params: { paged: 1, accountId: cursor?.accountId ?? 0, size: cursor ? 100 : 30, lastSort: cursor?.sort, focus, ...options },
      signal, timeout: 20000,
    }),

  addAccount: (email: string, ttlMinutes = 0, token?: string) =>
    request<AccountItem & { addVerifyOpen?: boolean }>('/account/add', {
      method: 'POST',
      body: { email, ttlMinutes, token },
    }),

  addRandomAccount: (params?: {
    domain?: string
    ttlMinutes?: number
    style?: 'readable' | 'random'
    token?: string
  }) =>
    request<AccountItem & { addVerifyOpen?: boolean }>('/account/random', {
      method: 'POST',
      body: params || {},
    }),

  extendAccount: (accountId: number, ttlMinutes: number) =>
    request<AccountItem>('/account/extend', {
      method: 'PUT',
      body: { accountId, ttlMinutes },
    }),

  setAccountTop: (accountId: number, pinned = true) =>
    request('/account/setAsTop', {
      method: 'PUT',
      body: { accountId, pinned },
    }),

  setAccountsTop: (accountIds: number[]) =>
    request('/account/setAsTop', {
      method: 'PUT',
      body: { accountIds },
    }),

  setAccountAllReceive: (accountId: number) =>
    request('/account/setAllReceive', {
      method: 'PUT',
      body: { accountId },
    }),

  deleteAccount: (accountId: number, opts?: { keepalive?: boolean }) =>
    request('/account/delete', {
      method: 'DELETE',
      params: { accountId },
      keepalive: opts?.keepalive,
    }),

  batchDeleteAccounts: (accountIds: number[], opts?: { keepalive?: boolean }) =>
    request<{ deleted: number }>('/account/batchDelete', {
      method: 'DELETE',
      params: { accountIds: accountIds.join(',') },
      keepalive: opts?.keepalive,
    }),

  listMailShares: (accountId: number) =>
    request<MailShareLink[]>('/mail-share/list', { params: { accountId } }),

  createMailShare: (accountId: number, hours: number) =>
    request<MailShareLink & { token: string }>('/mail-share/create', {
      method: 'POST',
      body: { accountId, hours },
    }),

  revokeMailShare: (shareId: string) =>
    request('/mail-share/revoke', {
      method: 'DELETE',
      params: { shareId },
    }),

  getEmails: (params: {
    quick?: string
    signal?: AbortSignal
    accountId: number
    allReceive?: number
    emailId?: number
    size?: number
    type?: number
    searchType?: string
    text?: string
    /** 过滤已读状态：0 仅未读，1 仅已读 */
    unread?: number
    /** 翻页时传 true：不再重复统计总数、未读总数和最新邮件，对应字段返回 null */
    skipMeta?: boolean
    /** 按发件人筛选：显示名称 + 发件域名 */
    sender?: { name: string; domain: string } | null
  }) =>
    request<{
      list: EmailItem[]
      total: number | null
      unreadTotal?: number | null
      latestEmail?: { emailId: number } | null
    }>('/email/list', {
      signal: params.signal, timeout: 30000,
      params: {
        accountId: params.accountId,
        allReceive: params.allReceive ?? 0,
        emailId: params.emailId ?? 0,
        timeSort: 0,
        size: params.size ?? 30,
        type: params.type ?? 0,
        summary: 1,
        quick: params.quick,
        searchType: params.searchType,
        text: params.text,
        unread: params.unread,
        skipMeta: params.skipMeta ? 1 : undefined,
        senderName: params.sender?.name,
        senderDomain: params.sender?.domain,
      },
    }),

  getSenders: (accountId: number, allReceive: number) =>
    request<MailSender[]>('/email/senders', {
      params: { accountId, allReceive },
    }),

  getEmailDetail: (emailId: number, signal: AbortSignal) =>
    request<EmailItem>('/email/detail', { params: { emailId }, signal, timeout: 30000 }),

  getLatestEmails: (emailId: number, accountId: number, allReceive: number, signal: AbortSignal) =>
    request<EmailItem[]>('/email/latest', {
      params: { emailId, accountId, allReceive, forward: 1, summary: 1 },
      signal, timeout: 20000,
    }),

  markRead: (emailIds: number[]) =>
    request('/email/read', {
      method: 'PUT',
      body: { emailIds },
      timeout: 12000,
      keepalive: true,
    }),

  deleteEmails: (emailIds: number[], opts?: { keepalive?: boolean }) =>
    request<{ moved: TrashEntry[] }>('/email/delete', {
      method: 'DELETE',
      params: { emailIds: emailIds.join(',') },
      keepalive: opts?.keepalive,
      timeout: 30000,
    }),

  getTrash: ({ signal, ...params }: {
    before?: number; size?: number; accountId?: number; type?: 0 | 1; text?: string; signal?: AbortSignal
  } = {}) => request<{ list: TrashEmail[]; total: number; hasMore: boolean }>('/email/trash/list', {
    params, signal, timeout: 30000,
  }),

  getTrashDetail: (trashId: number, signal?: AbortSignal) =>
    request<TrashEmail>('/email/trash/detail', { params: { trashId }, signal, timeout: 30000 }),

  restoreTrash: (trashIds: number[]) =>
    request<{ restored: number[] }>('/email/trash/restore', {
      method: 'POST', body: { trashIds }, timeout: 30000,
    }),

  purgeTrash: (trashIds: number[]) =>
    request<{ deleted: number[] }>('/email/trash/purge', {
      method: 'POST', body: { trashIds }, timeout: 30000,
    }),

  previewEmptyTrash: () =>
    request<{ count: number; preview: string }>('/email/trash/empty/preview', { timeout: 30000 }),

  emptyTrash: (preview: string) =>
    request<{ deleted: number; next: string | null }>('/email/trash/empty', {
      method: 'POST', body: { preview }, timeout: 30000,
    }),

  sendEmail: (payload: {
    accountId: number
    name?: string
    receiveEmail: string[]
    subject: string
    content: string
    text: string
    /** 回复时传入，服务端保存原邮件关联，并在渠道支持时附带会话头。 */
    sendType?: 'reply'
    emailId?: number
    ccEmail?: string[]
    bccEmail?: string[]
    attachments?: OutgoingAttachment[]
  }) =>
    request<EmailItem>('/email/send', {
      method: 'POST',
      body: {
        ...payload,
        manyType: null,
        attachments: payload.attachments ?? [],
      },
    }),

  translateEmail: (emailId: number, lang: string, format: TranslateFormat) =>
    request<TranslateResult>('/email/translate', { method: 'POST', body: { emailId, lang, format } }),

  getStarredEmails: (emailId = 0, size = 30, signal?: AbortSignal, text?: string, quick?: string) =>
    request<{ list: EmailItem[]; total: number }>('/star/list', {
      params: { emailId, size, summary: 1, text, searchType: 'advanced', quick },
      signal, timeout: 30000,
    }),

  addStar: (emailId: number) =>
    request('/star/add', { method: 'POST', body: { emailId } }),

  cancelStar: (emailId: number) =>
    request('/star/cancel', { method: 'DELETE', params: { emailId } }),

  /** 第三方登录：用回调 code 换取登录态；token 为空表示首次登录，需要绑定邮箱 */
  oauthLogin: (provider: OAuthProvider, code: string, redirectUri: string) =>
    request<{ token: string | null; userInfo: { oauthUserId: string; [key: string]: unknown } }>(
      `/oauth/${provider === 'linuxdo' ? 'linuxDo' : provider}/login`,
      { method: 'POST', body: { code, redirectUri } }
    ),

  oauthBindUser: (form: { email: string; oauthUserId: string; code?: string }) =>
    request<{ token: string }>('/oauth/bindUser', { method: 'PUT', body: form }),
}

export interface PersonalPasskey {
  passkeyId: string
  name: string
  origin: string
  createdAt: number
  lastUsedAt: number | null
  /** 仅站长返回。旧登录凭证、原 API 凭证必须显式确认后才可同时用于登录和敏感操作。 */
  scope?: 'owner' | 'login' | 'legacy'
  lastLoginAt?: number | null
}

export type OAuthProvider = 'linuxdo' | 'github' | 'google'

export interface PersonalPasskeys {
  list: PersonalPasskey[]
  providers: OAuthProvider[]
}

export type PersonalAction =
  | { action: 'add'; name: string }
  | { action: 'remove'; passkeyId: string }
  | { action: 'password' }

export type PasskeyUpgrade =
  | { action: 'migrate'; passkeyId: string }
  | { action: 'enable'; passkeyId: string }
export type SecurityAction = PersonalAction | PasskeyUpgrade | { action: 'disablePassword' | 'deleteAccount' }
export type RevokeUserPasskeys = { action: 'revokeUserPasskeys'; userId: number; passkeyIds: string[]; signOut: boolean }
export type AuthenticationProof = { challenge: string; response: AuthenticationResponseJSON }
type LoginVerification = 'preferred' | 'required'
export type IdentityCheck =
  | { password: string }
  | { proof: AuthenticationProof }
  | { oauth: { provider: OAuthProvider; code: string; redirectUri: string } }

// 统一使用账户通行密钥。各操作独立获取挑战，只在对应的请求中提交验证结果。
export const personalPasskeys = {
  loginOptions: (userVerification: LoginVerification) => request<PublicKeyCredentialRequestOptionsJSON>('/login/passkey/options', {
    method: 'POST', body: { userVerification }, timeout: 15000,
  }),
  login: (proof: AuthenticationProof, userVerification: LoginVerification) => request<{ token: string }>('/login/passkey', {
    method: 'POST', body: { proof, userVerification }, timeout: 30000,
  }),
  list: (signal: AbortSignal) => request<PersonalPasskeys>('/my/passkey/list', { signal, timeout: 15000 }),
  options: (action: SecurityAction | RevokeUserPasskeys) => request<PublicKeyCredentialRequestOptionsJSON>('/my/passkey/options', {
    method: 'POST', body: action, timeout: 15000,
  }),
  upgrade: ({ action, passkeyId }: PasskeyUpgrade, proof: AuthenticationProof, password?: string) =>
    request<PersonalPasskeys>(`/my/passkey/${action}`, {
      method: 'POST', body: { passkeyId, proof, password }, timeout: 30000,
    }),
  registerOptions: (name: string, auth: IdentityCheck) =>
    request<PublicKeyCredentialCreationOptionsJSON>('/my/passkey/registerOptions', {
      method: 'POST', body: { name, ...auth }, timeout: 30000,
    }),
  register: (name: string, proof: { challenge: string; response: RegistrationResponseJSON }) =>
    request<PersonalPasskeys>('/my/passkey/register', { method: 'POST', body: { name, proof }, timeout: 30000 }),
  rename: (passkeyId: string, name: string) =>
    request<PersonalPasskeys>('/my/passkey/rename', { method: 'POST', body: { passkeyId, name }, timeout: 15000 }),
  remove: (passkeyId: string, auth: IdentityCheck) =>
    request<PersonalPasskeys>('/my/passkey/remove', { method: 'POST', body: { passkeyId, ...auth }, timeout: 30000 }),
  changePassword: (password: string, auth: IdentityCheck | { password: string; proof: AuthenticationProof }) => request('/my/resetPassword', {
    method: 'PUT', body: { password, ...('password' in auth
      ? { currentPassword: auth.password, proof: 'proof' in auth ? auth.proof : undefined }
      : auth) }, timeout: 30000,
  }),
  deleteAccount: (proof: AuthenticationProof) => request('/my/delete', {
    method: 'DELETE', body: { proof }, timeout: 30000,
  }),
}

type Params = Record<string, string | number | boolean | undefined | null>

/** 通用请求封装，供管理后台等页面直接调用后端接口 */
export const http = {
  get: <T = unknown>(path: string, params?: Params, signal?: AbortSignal) => request<T>(path, { params, signal }),
  post: <T = unknown>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: body ?? {} }),
  put: <T = unknown>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: body ?? {} }),
  delete: <T = unknown>(path: string, params?: Params) => request<T>(path, { method: 'DELETE', params }),
}

export function getAssetUrl(key: string): string {
  if (!key) return ''
  if (key.startsWith('http://') || key.startsWith('https://')) return key
  const base = BASE_URL.replace(/\/api\/?$/, '')
  return `${base}/oss/${key.replace(/^\/+/, '')}`
}

/**
 * 分享页免登录访问：不带登录 token，不发 Referer；分享 token 放在请求体里。
 * 失败时抛出 ApiError，code 为 404 表示链接已失效。
 */
async function shareRequest<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const resp = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    headers: {
      'Content-Type': 'application/json',
      'accept-language': localStorage.getItem('kmail_lang') || 'zh',
    },
    body: JSON.stringify(body),
  })
  if (!resp.ok) throw new ApiError(`HTTP ${resp.status}`, resp.status)
  const json = await resp.json()
  if (json.code !== 200) throw new ApiError(json.message || 'Request failed', json.code)
  return json.data as T
}

export const shareApi = {
  read: (token: string, cursor: { before?: number; after?: number } = {}) =>
    shareRequest<SharedInboxData>('/mail-share/read', { token, ...cursor }),
  content: (token: string, emailId: number) =>
    shareRequest<SharedMailContent>('/mail-share/content', { token, emailId }),
  translate: (token: string, emailId: number, lang: string, format: TranslateFormat) =>
    shareRequest<TranslateResult>('/mail-share/translate', { token, emailId, lang, format }),
}
