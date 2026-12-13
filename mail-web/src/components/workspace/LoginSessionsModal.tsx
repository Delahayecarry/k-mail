import { useEffect, useRef, useState } from 'react'
import { Laptop, Loader2, LogOut, MonitorSmartphone, RefreshCw, ShieldCheck, Smartphone, Tablet } from 'lucide-react'
import { toast } from 'sonner'
import { api, ApiError, type LoginSession } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { cn, formatFullDate } from '@/lib/utils'
import { Button, Modal } from '../ui'

function SessionRow({ session, lang, onSignOut, disabled }: {
  session: LoginSession
  lang: Lang
  onSignOut?: () => void
  disabled?: boolean
}) {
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
        {onSignOut && <Button variant="ghost" size="sm" disabled={disabled} onClick={onSignOut}
          className="-mr-1.5 h-7 px-2 hover:bg-red-500/10 hover:text-red-500"
          aria-label={current ? (zh ? '退出当前会话' : 'Sign out here') : (zh ? `退出 ${name} 的会话` : `Sign out of ${name}`)}>
          <LogOut className="size-3.5" />{zh ? '退出' : 'Sign out'}
        </Button>}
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

type Selection = { kind: 'one' | 'pending' | 'others'; rows: LoginSession[] }

export function LoginSessionsModal({ open, onOpenChange, lang, onOpenSecurity, onLogout }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  lang: Lang
  onOpenSecurity: () => void
  onLogout: () => void
}) {
  const zh = lang === 'zh'
  const [sessions, setSessions] = useState<LoginSession[] | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [refresh, setRefresh] = useState(0)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const loadedBy = useRef<string | null>(null)
  const loading = status === 'loading'
  const others = sessions?.filter(row => !row.current) ?? []
  const pending = others.filter(row => row.legacy && !row.observedAt)
  const visible = sessions?.filter(row => !pending.includes(row)) ?? []

  useEffect(() => {
    if (!open) {
      setSessions(null)
      setSelection(null)
      loadedBy.current = null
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
        loadedBy.current = token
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

  async function confirmSignOut() {
    const token = loadedBy.current
    if (submitting || !selection || !token || token !== localStorage.getItem('token')) return
    if (selection.kind === 'one' && selection.rows[0].current) {
      onOpenChange(false)
      onLogout()
      return
    }
    setSubmitting(true)
    try {
      const remaining = await api.revokeSessions(selection.rows.map(row => row.sessionId))
      if (token !== localStorage.getItem('token')) return
      setSessions(remaining)
      toast.success(zh ? `已退出 ${selection.rows.length} 个会话` : 'Selected sessions signed out.')
    } catch (error) {
      if (token !== localStorage.getItem('token')) return
      toast.error(error instanceof ApiError && error.code === 409
        ? (zh ? '会话已变更，请重新选择' : 'Sessions changed. Please select again.')
        : (zh ? '未能确认退出结果，请检查刷新后的列表' : 'Could not confirm sign-out. Check the refreshed list.'))
      setRefresh(n => n + 1)
    } finally {
      setSelection(null)
      setSubmitting(false)
    }
  }

  if (selection) {
    const count = selection.rows.length
    const single = selection.kind === 'one' ? selection.rows[0] : null
    const title = single?.current ? (zh ? '退出当前会话？' : 'Sign out here?')
      : single ? (zh ? '退出这个会话？' : 'Sign out this session?')
      : selection.kind === 'pending' ? (zh ? `退出 ${count} 个待识别会话？` : `Sign out older sessions (${count})?`)
      : (zh ? `退出其他 ${count} 个会话？` : `Sign out other sessions (${count})?`)
    const description = single?.current
      ? (zh ? '此浏览器中的所有标签页都将退出登录。' : 'All tabs in this browser will sign out.')
      : (zh ? '所选会话将失效，保留当前会话。' : 'Selected sessions will need to sign in again. You’ll stay signed in here.')
    return (
      <Modal open={open} onOpenChange={next => { if (!next && !submitting) setSelection(null) }}
        title={title} description={description} icon={<LogOut className="size-5" />} maxWidth="max-w-[440px]">
        {single && <ul><SessionRow session={single} lang={lang} /></ul>}
        {selection.kind === 'others' && pending.length > 0 && (
          <p className="text-xs text-fg-2">{zh ? `包含 ${pending.length} 个待识别的旧会话。` : `Includes ${pending.length} older sessions without device details.`}</p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button size="sm" autoFocus disabled={submitting} onClick={() => setSelection(null)}>{getText(lang, 'cancel')}</Button>
          <Button size="sm" variant="danger" disabled={submitting} onClick={confirmSignOut}>
            {submitting && <Loader2 className="size-3.5 animate-spin" />}{zh ? '确认退出' : 'Confirm sign-out'}
          </Button>
        </div>
      </Modal>
    )
  }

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
            {visible.map(session => <SessionRow key={session.sessionId} session={session} lang={lang}
              disabled={loading} onSignOut={() => setSelection({ kind: 'one', rows: [session] })} />)}
            {pending.length > 0 && (
              <li className="rounded-2xl border border-line px-3.5 py-3 text-xs leading-relaxed text-fg-2">
                <div className="flex items-center justify-between gap-2 font-medium text-fg">
                  {zh ? `另有 ${pending.length} 个旧会话待识别` : `Older sessions without device details (${pending.length})`}
                  <Button size="sm" variant="ghost" disabled={loading}
                    className="-mr-1.5 h-7 px-2 hover:bg-red-500/10 hover:text-red-500"
                    onClick={() => setSelection({ kind: 'pending', rows: pending })}>
                    <LogOut className="size-3.5" />{zh ? `退出这 ${pending.length} 个` : 'Sign out group'}
                  </Button>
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
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => { onOpenChange(false); onOpenSecurity() }}>
          <ShieldCheck className="size-4" />{zh ? '账户与安全' : 'Account security'}
        </Button>
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="icon" className="size-8" disabled={loading} title={getText(lang, 'refresh')}
            aria-label={getText(lang, 'refresh')} onClick={() => setRefresh(n => n + 1)}>
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </Button>
          {others.length > 0 && <Button variant="danger" size="sm" disabled={loading}
            onClick={() => setSelection({ kind: 'others', rows: others })}>
            {zh ? '退出其他会话' : 'Sign out others'}
          </Button>}
        </div>
      </div>
    </Modal>
  )
}
