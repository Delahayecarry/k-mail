import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { Lang } from '@/lib/i18n'
import { Modal } from '@/components/ui'
import { authText } from './texts'
import { Turnstile } from './Turnstile'

/** 表单需要验证时立即挂载。通过验证只解锁当前按钮，不自动提交表单。 */
export function useTurnstileGate({ siteKey, lang, scope }: {
  siteKey?: string | null
  lang: Lang
  scope: 'login' | 'register' | 'mailbox' | null
}) {
  const [token, setToken] = useState('')
  const [attempt, setAttempt] = useState(0)
  useLayoutEffect(() => setToken(''), [scope, siteKey, lang])

  // 凭证只能使用一次。业务请求失败后也要为下一次操作取得新凭证。
  const reset = useCallback(() => {
    setToken('')
    setAttempt(n => n + 1)
  }, [])

  const widget = scope ? (
    <Turnstile key={`${scope}:${attempt}`} siteKey={siteKey} lang={lang}
      onToken={setToken} onExpire={() => setToken('')} />
  ) : null

  return { widget, ready: !scope || !!token, token: scope ? token : '', reset }
}

/** 一键随机邮箱等没有表单的操作：验证通过后继续，取消时返回 null。 */
export function useVerifyDialog({ siteKey, lang }: { siteKey?: string | null; lang: Lang }) {
  const [open, setOpen] = useState(false)
  const resolverRef = useRef<((token: string | null) => void) | null>(null)

  const settle = useCallback((token: string | null) => {
    const resolve = resolverRef.current
    resolverRef.current = null
    setOpen(false)
    resolve?.(token)
  }, [])

  const request = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        settle(null)
        resolverRef.current = resolve
        setOpen(true)
      }),
    [settle]
  )

  const element = (
    <Modal
      open={open}
      onOpenChange={(next) => { if (!next) settle(null) }}
      title={authText(lang, 'verifyTitle')}
      description={authText(lang, 'verifyDesc')}
      icon={<ShieldCheck className="h-5 w-5" />}
      maxWidth="max-w-sm"
    >
      {open && <Turnstile siteKey={siteKey} lang={lang} onToken={settle} />}
    </Modal>
  )

  return { request, element }
}
