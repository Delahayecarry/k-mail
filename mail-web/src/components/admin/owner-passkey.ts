import { useCallback, useEffect, useRef } from 'react'
import { WebAuthnAbortService, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'
import { toast } from 'sonner'
import { ApiError, http, personalPasskeys, type RevokeUserPasskeys } from '@/lib/api'
import type { Lang } from '@/lib/i18n'
import { authenticatePasskey, passkeyAvailability } from '@/components/auth/passkeys'
import type { ApiKey, KeyFields } from './api-keys/model'

export type IssueIntent =
  | ({ action: 'create'; days: number } & KeyFields)
  | ({ action: 'rotate' } & Pick<ApiKey, 'keyId' | 'version'>)

type OwnerIntent = IssueIntent | RevokeUserPasskeys | { action: 'disablePassword' } | { action: 'deleteAccount' }

export function openAccountSecurity() {
  window.location.hash = '#/account?tab=profile'
}

// 验证结果仅交给发起操作的当前页面和会话，不保留通用的「已验证」状态。
export function useOwnerApproval(lang: Lang) {
  const session = useRef(localStorage.getItem('token'))
  const active = useRef(false)
  const prompting = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      if (prompting.current) WebAuthnAbortService.cancelCeremony()
    }
  }, [])

  return useCallback(async (intent: OwnerIntent) => {
    const current = () => active.current && session.current && session.current === localStorage.getItem('token')
    if (!current()) return null
    const { available, hint } = passkeyAvailability(lang)
    if (!available) throw new Error(hint || (lang === 'zh' ? '当前站点无法使用 Passkey。' : 'Passkeys are unavailable on this site.'))
    try {
      const options = intent.action === 'create' || intent.action === 'rotate'
        ? await http.post<PublicKeyCredentialRequestOptionsJSON>('/api-key/passkey/options', intent)
        : await personalPasskeys.options(intent)
      if (!current()) return null
      prompting.current = true
      const proof = await authenticatePasskey(lang, options)
      return current() ? proof : null
    } catch (error) {
      if (!current()) return null
      // 签发页还要关闭编辑弹窗并重新读取凭证状态，由该页面处理 428。
      if (error instanceof ApiError && error.code === 428 && intent.action !== 'create' && intent.action !== 'rotate') {
        toast.error(error.message, {
          action: { label: lang === 'zh' ? '账户与安全' : 'Account & security', onClick: openAccountSecurity },
        })
        return null
      }
      throw error
    } finally {
      prompting.current = false
    }
  }, [lang])
}
