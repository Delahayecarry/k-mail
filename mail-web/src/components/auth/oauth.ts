import type { OAuthProvider, SecurityAction, WebsiteConfig } from '@/lib/api'

export type { OAuthProvider }

const OAUTH_KEYS: OAuthProvider[] = ['linuxdo', 'github', 'google']
const STORAGE_KEY = 'oauthProvider'

function isProvider(v: unknown): v is OAuthProvider {
  return typeof v === 'string' && (OAUTH_KEYS as string[]).includes(v)
}

/** 与 mail-vue 一致：回调地址固定为 `${origin}/login`，OAuth 应用里配置的回调地址无需改动 */
export function getOAuthRedirectUri(): string {
  return `${window.location.origin}/login`
}

/** 展示顺序与 mail-vue 一致；开关值 0 表示开启 */
export function getEnabledProviders(config: WebsiteConfig): OAuthProvider[] {
  const order: OAuthProvider[] = ['google', 'github', 'linuxdo']
  return order.filter((p) => config[`${p}Switch`] === 0)
}

function redirect(provider: OAuthProvider, config: WebsiteConfig, state: string) {
  const clientId = config[`${provider}ClientId`] || ''
  const redirectUri = encodeURIComponent(getOAuthRedirectUri())
  const urls: Record<OAuthProvider, string> = {
    linuxdo: `https://connect.linux.do/oauth2/authorize?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=openid+profile+email&state=${state}`,
    github: `https://github.com/login/oauth/authorize?client_id=${clientId}&redirect_uri=${redirectUri}&scope=user:email&state=${state}`,
    google: `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=openid+profile+email&state=${state}`,
  }
  window.location.href = urls[provider]
}

export function startOAuth(provider: OAuthProvider, config: WebsiteConfig) {
  sessionStorage.removeItem(REAUTH_KEY)
  sessionStorage.setItem(STORAGE_KEY, provider)
  redirect(provider, config, provider)
}

export interface OAuthCallback {
  provider: OAuthProvider
  code: string
}

let consumed = false

/** 解析 OAuth 回调：URL 带 code，且 state（或 sessionStorage）是已知的提供方 */
export function peekOAuthCallback(): OAuthCallback | null {
  if (consumed) return null
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  if (!code) return null
  const state = params.get('state')
  const stored = sessionStorage.getItem(STORAGE_KEY)
  const provider = isProvider(state) ? state : !state && isProvider(stored) ? stored : null
  return provider ? { provider, code } : null
}

function cleanUrl() {
  // mail-web 没有路由，回到根路径即可
  const path = window.location.pathname === '/login' ? '/' : window.location.pathname
  window.history.replaceState({}, '', window.location.origin + path)
}

/** 取出回调参数并清理地址栏（仅生效一次，避免 StrictMode 下重复用 code 换 token） */
export function consumeOAuthCallback(): OAuthCallback | null {
  const cb = peekOAuthCallback()
  if (!cb) return null
  consumed = true
  sessionStorage.removeItem(STORAGE_KEY)
  cleanUrl()
  return cb
}

/** 已登录时丢弃残留的回调参数 */
export function discardOAuthCallback() {
  if (consumeOAuthCallback()) return
  if (window.location.pathname === '/login') cleanUrl()
}

// 重新授权复用已配置的 /login 回调地址，不能把授权码交给普通登录或注册流程。
const REAUTH_KEY = 'kmail:passkey:reauth'
const REAUTH_PREFIX = 'kmail-passkey-'
const REAUTH_TTL = 5 * 60_000

interface ReauthRequest {
  state: string
  userId: number
  provider: OAuthProvider
  action: SecurityAction
  expiresAt: number
}

async function digest(token: string, request: ReauthRequest) {
  const bytes = new TextEncoder().encode(JSON.stringify([token, request]))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
}

export async function startReauthorization(
  provider: OAuthProvider, config: WebsiteConfig, userId: number, action: SecurityAction
) {
  const token = localStorage.getItem('token')
  if (!token) return
  const request = { state: REAUTH_PREFIX + crypto.randomUUID(), userId, provider, action, expiresAt: Date.now() + REAUTH_TTL }
  const binding = await digest(token, request)
  if (localStorage.getItem('token') !== token) return
  sessionStorage.removeItem(STORAGE_KEY)
  sessionStorage.setItem(REAUTH_KEY, JSON.stringify({ request, binding }))
  redirect(provider, config, request.state)
}

interface ReauthResult {
  request: ReauthRequest
  binding: string
  code: string
}

let reauthorization: ReauthResult | null | undefined

/** 启动时先从地址栏移除授权码。只在当前页面内暂存，绝不写入浏览器存储。 */
export function captureReauthorization() {
  if (window.location.pathname !== '/login') return
  const params = new URLSearchParams(window.location.search)
  const state = params.get('state')
  if (!state?.startsWith(REAUTH_PREFIX) && !sessionStorage.getItem(REAUTH_KEY)) return
  consumed = true
  reauthorization = null
  window.history.replaceState(null, '', '/#/account?tab=profile')
  const pending = sessionStorage.getItem(REAUTH_KEY)
  sessionStorage.removeItem(REAUTH_KEY)
  sessionStorage.removeItem(STORAGE_KEY)
  const code = params.get('code')
  if (!pending || !code || !state?.startsWith(REAUTH_PREFIX)) return
  try {
    const { request, binding } = JSON.parse(pending)
    if (request.state === state && isProvider(request.provider)) reauthorization = { request, binding, code }
  } catch {
    // 无效或已清理的本地记录视作取消。
  }
}

export async function takeReauthorization(userId: number) {
  const pending = reauthorization
  reauthorization = undefined
  if (!pending) return pending
  const { request, binding, code } = pending
  const token = localStorage.getItem('token')
  if (!token || request.userId !== userId || !(request.expiresAt > Date.now())) return null
  if (binding !== await digest(token, request) || localStorage.getItem('token') !== token) return null
  return { action: request.action, oauth: { provider: request.provider, code, redirectUri: getOAuthRedirectUri() } }
}
