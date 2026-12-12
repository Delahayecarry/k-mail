import {
  browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import type { PersonalPasskeys, SecurityAction } from '@/lib/api'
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

export async function createPasskey(lang: Lang, optionsJSON: PublicKeyCredentialCreationOptionsJSON) {
  const response = await promptDevice(lang, () => startRegistration({ optionsJSON }))
  return response && { challenge: optionsJSON.challenge, response }
}

export type VerificationMethod = 'passkey' | 'password' | OAuthProvider

export function verificationMethods(
  action: SecurityAction,
  keys: PersonalPasskeys,
  owner: boolean,
  webAuthnAvailable: boolean,
): VerificationMethod[] {
  if (action.action === 'password' && owner) return ['password']
  const methods: VerificationMethod[] = []
  if (webAuthnAvailable && keys.list.some(k => action.action !== 'remove' || k.passkeyId !== action.passkeyId)) {
    methods.push('passkey')
  }
  return [...methods, ...keys.providers, 'password']
}
