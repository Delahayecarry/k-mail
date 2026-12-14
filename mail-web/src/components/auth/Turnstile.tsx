import { useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, RotateCw, ShieldCheck } from 'lucide-react'
import type { Lang } from '@/lib/i18n'
import { useTheme } from '@/lib/theme'
import { authText, type AuthTextKey } from './texts'
import { loadTurnstile, type TurnstileApi } from './turnstile-script'

interface TurnstileProps {
  siteKey?: string | null
  lang: Lang
  onToken: (token: string) => void
  onExpire?: () => void
}

function failureHint(code?: string): AuthTextKey {
  if (code === '110200') return 'verifyDomain'
  if (code === '110100' || code === '110110') return 'verifyKey'
  if (code === '200500') return 'verifyNetwork'
  return 'verifyFailed'
}

export function Turnstile({ siteKey, lang, onToken, onExpire }: TurnstileProps) {
  const { isDark } = useTheme()
  const hostRef = useRef<HTMLDivElement>(null)
  const callbacks = useRef({ onToken, onExpire })
  callbacks.current = { onToken, onExpire }
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<AuthTextKey | null>(null)
  const [status, setStatus] = useState<'verifyLoading' | 'verifyWaiting' | 'verifyPassed' | 'verifyRefreshing'>('verifyLoading')
  const [hasWidget, setHasWidget] = useState(false)

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    callbacks.current.onExpire?.()
    setHasWidget(false)
    setStatus('verifyLoading')
    if (!siteKey) {
      setError('verifyKey')
      return
    }
    setError(null)
    let disposed = false
    let api: TurnstileApi | undefined
    let widgetId: string | undefined
    // Managed 组件有自己的状态栏。仅在脚本加载中或 Invisible 模式下补充状态。
    const observer = new ResizeObserver(() => setHasWidget(host.clientHeight > 0))
    observer.observe(host)
    const fail = (reason: AuthTextKey) => {
      if (disposed) return
      callbacks.current.onExpire?.()
      setError(reason)
    }

    loadTurnstile().then((loaded) => {
      if (disposed) return
      api = loaded
      setStatus('verifyWaiting')
      const el = document.createElement('div')
      host.replaceChildren(el)
      widgetId = api.render(el, {
        sitekey: siteKey,
        theme: isDark ? 'dark' : 'light',
        language: lang === 'zh' ? 'zh-cn' : 'en',
        size: host.clientWidth > 0 && host.clientWidth < 300 ? 'compact' : 'flexible',
        retry: 'never',
        callback: token => {
          if (disposed) return
          setError(null)
          setStatus('verifyPassed')
          callbacks.current.onToken(token)
        },
        'expired-callback': () => {
          if (disposed) return
          callbacks.current.onExpire?.()
          setStatus('verifyRefreshing')
        },
        'timeout-callback': () => fail('verifyTimeout'),
        'error-callback': code => {
          fail(failureHint(code))
          return true
        },
      })
    }).catch(() => fail(api ? 'verifyFailed' : 'verifyNetwork'))

    return () => {
      disposed = true
      observer.disconnect()
      if (widgetId != null) {
        try {
          api?.remove(widgetId)
        } catch {
          // 组件异常或已被 SDK 移除时，仍需清理挂载点。
        }
      }
      host.replaceChildren()
    }
  }, [siteKey, isDark, lang, attempt])

  return (
    <div className="w-full min-w-0">
      <div ref={hostRef} hidden={!!error} className="w-full [&_iframe]:max-w-full" />
      {error ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2.5 text-xs leading-relaxed text-red-600 dark:text-red-400">
          <AlertCircle className="size-4 shrink-0" />
          <span className="flex-1">{authText(lang, error)}</span>
          <button type="button" className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium hover:underline"
            onClick={() => siteKey ? setAttempt(n => n + 1) : window.location.reload()}>
            <RotateCw className="size-3.5" />{authText(lang, siteKey ? 'verifyRetry' : 'verifyReload')}
          </button>
        </div>
      ) : !hasWidget && (
        <div role="status" className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-surface-2/70 px-3 text-xs text-fg-2">
          {status === 'verifyPassed'
            ? <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
            : <Loader2 className="size-4 animate-spin" />}
          {authText(lang, status)}
        </div>
      )}
    </div>
  )
}
