import {
  browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import type { PersonalAction, PersonalPasskey, PersonalPasskeys, personalPasskeys } from '@/lib/api'
import type { OAuthProvider } from './oauth'
import type { Lang } from '@/lib/i18n'

export function passkeyAvailability(lang: Lang, origin?: string) {
  const zh = lang === 'zh'
  const { location } = window
  if (!window.isSecureContext || (location.protocol !== 'https:' && location.hostname !== 'localhost')) {
    return { available: false, hint: null }
  }
  if (origin && location.origin !== origin) {
    return { available: false, hint: zh ? `请访问首次绑定的站点 ${origin} 使用通行密钥。` : `Use your passkey on the original site ${origin}.` }
  }
  if (!browserSupportsWebAuthn()) {
    return { available: false, hint: zh ? '当前浏览器不支持通行密钥，请更换浏览器。' : 'This browser does not support passkeys.' }
  }
  return { available: true, hint: null }
}

// 取消系统提示时回到原操作，保留已填写的邮箱等内容。
async function promptDevice<T>(lang: Lang, run: () => Promise<T>) {
  const zh = lang === 'zh'
  try {
    return await run()
  } catch (error) {
    const cause = error instanceof WebAuthnError ? error.cause : error
    const name = cause instanceof Error ? cause.name : ''
    if (name === 'NotAllowedError' || name === 'AbortError') return null
    if (name === 'InvalidStateError') throw new Error(zh
      ? '此设备已有通行密钥，请使用其他设备或密码管理器。'
      : 'A passkey already exists. Try another device or password manager.')
    if (name === 'SecurityError') throw new Error(zh
      ? '请在绑定通行密钥的站点完成验证。' : 'Verify on the site where you added this passkey.')
    throw new Error(zh
      ? '无法使用通行密钥。请检查设备的屏幕锁定或 PIN 设置。'
      : 'Could not use a passkey. Check your screen lock or PIN settings.')
  }
}

export async function authenticatePasskey(lang: Lang, optionsJSON: PublicKeyCredentialRequestOptionsJSON) {
  const response = await promptDevice(lang, () => startAuthentication({ optionsJSON }))
  return response && { challenge: optionsJSON.challenge, response }
}

// 只记住下次登录是否直接请求用户验证，实际要求由服务端按本次身份判定。
const LOGIN_UV_KEY = 'kmail:passkey:requireUV'

export function rememberPasskeyVerification(required: boolean) {
  try {
    if (required) localStorage.setItem(LOGIN_UV_KEY, '1')
    else localStorage.removeItem(LOGIN_UV_KEY)
  } catch { /* 当前浏览器不允许保存偏好 */ }
}

function loginVerification() {
  try {
    if (localStorage.getItem(LOGIN_UV_KEY) === '1') return 'required'
  } catch { /* 使用默认偏好 */ }
  return 'preferred'
}

export async function loginWithPasskey(
  lang: Lang,
  api: Pick<typeof personalPasskeys, 'loginOptions' | 'login'>,
  unchanged: () => boolean,
  authenticate = authenticatePasskey,
) {
  const invalid = () => new Error(lang === 'zh' ? '通行密钥登录失败，请重试。' : 'Passkey sign-in failed. Please try again.')
  const options = await api.loginOptions(loginVerification())
  if (!unchanged()) return null
  const level = options?.userVerification
  if (level !== 'preferred' && level !== 'required') throw invalid()
  const proof = await authenticate(lang, options)
  if (!proof || !unchanged()) return null
  let result = await api.login(proof, level)
  if (!unchanged()) return null

  // 首次登录前不知道账号，仅允许服务端针对刚选中的凭证追加一次强验证。
  if (result && 'retryOptions' in result) {
    const retry = result.retryOptions
    if (level !== 'preferred' || retry?.userVerification !== 'required'
      || !retry.challenge || retry.challenge === proof.challenge
      || retry.allowCredentials?.length !== 1 || retry.allowCredentials[0]?.id !== proof.response.id) throw invalid()
    const verified = await authenticate(lang, retry)
    if (!verified || !unchanged()) return null
    if (verified.response.id !== proof.response.id) throw invalid()
    result = await api.login(verified, retry.userVerification)
    if (!unchanged()) return null
  }
  if (!result || !('token' in result) || typeof result.token !== 'string' || !result.token.trim()) throw invalid()
  return result.token
}

export async function createPasskey(lang: Lang, optionsJSON: PublicKeyCredentialCreationOptionsJSON) {
  const response = await promptDevice(lang, () => startRegistration({ optionsJSON }))
  return response && { challenge: optionsJSON.challenge, response }
}

export type VerificationMethod = 'passkey' | 'password' | OAuthProvider

type PasskeySource = Pick<PersonalPasskey, 'scope' | 'origin'>

export function ownerPasskeyOrigin(list: PasskeySource[]): string {
  return list.find(k => k.scope === 'owner')?.origin ?? list.find(k => k.scope === 'legacy')?.origin ?? list[0]?.origin ?? ''
}

/** 已经绑定过凭证的站长必须先证明原有权限，不能走首绑流程。 */
export function ownerSetupStep(list: PasskeySource[], origin: string): 'initial' | 'ready' | 'migrate' | 'enable' | 'otherSite' {
  if (!list.length) return 'initial'
  for (const [scope, step] of [['owner', 'ready'], ['legacy', 'migrate'], ['login', 'enable']] as const) {
    const matching = list.filter(k => k.scope === scope)
    if (matching.length) return matching.some(k => k.origin === origin) ? step : 'otherSite'
  }
  return 'otherSite'
}

export function canRemovePasskey(
  target: PersonalPasskey, list: PersonalPasskey[], owner: boolean, passwordOff: boolean,
) {
  if (target.scope === 'legacy') return false
  const others = list.filter(k => k.passkeyId !== target.passkeyId && k.origin === target.origin && k.scope !== 'legacy')
  if (owner && !others.some(k => k.scope === 'owner')) return false
  return !passwordOff || others.some(k => !owner || k.lastLoginAt != null)
}

export function verificationMethods(
  action: PersonalAction,
  keys: PersonalPasskeys,
  owner: boolean,
  webAuthnAvailable: boolean,
  origin?: string,
): VerificationMethod[] {
  const allowed = keys.list.some(k =>
    (!owner || (k.scope === 'owner' && k.origin === origin))
    && (action.action !== 'remove' || k.passkeyId !== action.passkeyId))
  const methods: VerificationMethod[] = webAuthnAvailable && allowed ? ['passkey'] : []
  if (owner) {
    if (!keys.list.length && action.action !== 'remove') return ['password']
    return methods
  }
  return [...methods, ...keys.providers, 'password']
}
