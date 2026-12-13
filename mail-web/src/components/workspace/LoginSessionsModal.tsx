import { useEffect, useState } from 'react'
import { Laptop, Loader2, MonitorSmartphone, RefreshCw, ShieldCheck, Smartphone, Tablet } from 'lucide-react'
import { api, type LoginSession } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { cn, formatFullDate } from '@/lib/utils'
import { Button, Modal } from '../ui'

function SessionRow({ session, lang }: { session: LoginSession; lang: Lang }) {
  const zh = lang === 'zh'
  const { current, legacy, device, os, browser, ip, loginAt, observedAt } = session
  const tablet = /tablet|ipad/i.test(device)
  const phone = /mobile|iphone/i.test(device) || /Android|iOS/i.test(os)
  const Icon = tablet ? Tablet : phone ? Smartphone : device || os ? Laptop : MonitorSmartphone
  const model = device.replace(/ \((mobile|tablet)\)$/i, '')
  const name = model === 'Desktop' ? (zh ? '电脑' : 'Desktop')
    : model === 'mobile' ? (zh ? '手机' : 'Phone')
    : model === 'tablet' ? (zh ? '平板电脑' : 'Tablet')
    : model || (zh ? '未知设备' : 'Unknown device')
  const missing = zh ? '未记录' : 'Not recorded'
  const ipLabel = !legacy ? (zh ? '登录 IP' : 'Sign-in IP')
    : current ? (zh ? '当前 IP' : 'Current IP') : (zh ? '访问 IP' : 'Access IP')

  return (
    <li className={cn('rounded-2xl border p-3.5 [overflow-wrap:anywhere]',
      current ? 'border-accent/25 bg-accent-soft/60' : 'border-line bg-surface-2/50')}>
      <div className="flex items-center gap-2.5">
        <Icon aria-hidden className={cn('size-5 shrink-0', current ? 'text-accent-ink' : 'text-fg-2')} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] font-semibold text-fg">{name}</span>
            {current && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent-ink">
              {zh ? '当前会话' : 'This session'}
            </span>}
          </div>
          {(os || browser) && <div className="mt-0.5 text-xs text-fg-2">{[os, browser].filter(Boolean).join(' · ')}</div>}
        </div>
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[1fr_auto]">
        <div className="grid grid-cols-[4.5rem_1fr] items-baseline sm:block">
          <dt className="text-fg-3">{ipLabel}</dt>
          <dd className="mt-0.5 select-text font-mono text-fg" dir="ltr">{ip || missing}</dd>
        </div>
        <div className="grid grid-cols-[4.5rem_1fr] items-baseline sm:block">
          <dt className="text-fg-3">{zh ? '登录时间' : 'Signed in'}</dt>
          <dd className="mt-0.5 tabular-nums text-fg">{formatFullDate(loginAt) || missing}</dd>
        </div>
      </dl>
      {!current && observedAt && <p className="mt-2 text-xs tabular-nums text-fg-3">
        {zh ? '设备和 IP 记录于 ' : 'Device and IP recorded on '}{formatFullDate(observedAt)}
      </p>}
    </li>
  )
}

export function LoginSessionsModal({ open, onOpenChange, lang, onOpenSecurity }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  lang: Lang
  onOpenSecurity: () => void
}) {
  const zh = lang === 'zh'
  const [sessions, setSessions] = useState<LoginSession[] | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [refresh, setRefresh] = useState(0)
  const loading = status === 'loading'
  const visible = sessions?.filter(row => row.current || !row.legacy || row.observedAt) ?? []
  const pending = (sessions?.length ?? 0) - visible.length

  useEffect(() => {
    if (!open) {
      setSessions(null)
      setStatus('loading')
      return
    }
    const controller = new AbortController()
    const token = localStorage.getItem('token')
    const active = () => !controller.signal.aborted && token === localStorage.getItem('token')
    setStatus('loading')
    api.listSessions(controller.signal)
      .then(list => {
        if (!active()) return
        setSessions(list)
        setStatus('ready')
      })
      .catch(() => {
        if (!active()) return
        setSessions(null)
        setStatus('failed')
      })
    return () => controller.abort()
  }, [open, refresh])

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={getText(lang, 'loginDevices')}
      description={sessions
        ? (zh ? `已识别 ${visible.length} 个登录会话` : `${visible.length} recognized session${visible.length === 1 ? '' : 's'}`)
        : (zh ? '当前账号的有效会话' : 'Active sessions for your account')}
      icon={<MonitorSmartphone className="size-5" />} maxWidth="max-w-[480px]">
      <div aria-live="polite" aria-busy={loading}>
        {status === 'failed' ? (
          <p className="py-5 text-center text-sm text-fg-2">{zh ? '无法加载登录设备，请重试。' : 'Could not load devices. Please try again.'}</p>
        ) : sessions?.length ? (
          <ul className="max-h-[55dvh] space-y-2 overflow-y-auto overscroll-contain" tabIndex={0}>
            {visible.map((session, index) => <SessionRow key={index} session={session} lang={lang} />)}
            {pending > 0 && (
              <li className="rounded-2xl border border-line px-3.5 py-3 text-xs leading-relaxed text-fg-2">
                <div className="font-medium text-fg">
                  {zh ? `另有 ${pending} 个旧会话待识别` : `${pending} older session${pending === 1 ? '' : 's'} without device details`}
                </div>
                <p className="mt-1">{zh
                  ? '同一设备可能有多个会话。用原浏览器重新打开工作台后，会自动补充设备和访问 IP。'
                  : 'One device can have several sessions. Reopening the workspace in the original browser records its device and IP.'}</p>
              </li>
            )}
          </ul>
        ) : (
          <div className="flex justify-center py-8 text-sm text-fg-3">
            {loading ? <Loader2 className="size-5 animate-spin" /> : zh ? '暂无登录设备' : 'No signed-in devices'}
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => { onOpenChange(false); onOpenSecurity() }}>
          <ShieldCheck className="size-4" />{zh ? '账户与安全' : 'Account security'}
        </Button>
        <Button size="sm" disabled={loading} onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />{getText(lang, 'refresh')}
        </Button>
      </div>
    </Modal>
  )
}
