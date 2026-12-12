import { useEffect, useState } from 'react'
import dayjs from 'dayjs'
import { ArrowLeft, Clock, Inbox, Paperclip, RotateCcw, Send, Star, Trash2 } from 'lucide-react'
import { api, ApiError, type TrashEmail } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { isSentEmail, sentRecipients } from '@/lib/mail-recipients'
import { cn } from '@/lib/utils'
import { Button } from '../ui'
import { Checkbox, EmptyState, LoadingBlock } from '../admin/kit'
import { EmailDetail } from '../EmailDetail'
import { SenderAvatar } from '../SenderAvatar'

export interface TrashActions {
  lang: Lang
  busy: boolean
  onRestore: (items: TrashEmail[]) => void
  onPurge: (items: TrashEmail[]) => void
}

export function TrashButtons({ lang, busy, onRestore, onPurge, items, compact }: TrashActions & {
  items: TrashEmail[]
  compact?: boolean
}) {
  const restore = lang === 'zh' ? '恢复' : 'Restore'
  const purge = lang === 'zh' ? '永久删除' : 'Delete forever'
  return <>
    <Button variant={compact ? 'ghost' : 'soft'} size="sm" disabled={busy}
      title={restore} aria-label={restore} onClick={() => onRestore(items)}
      className={compact ? 'w-8 px-0' : 'px-2.5'}>
      <RotateCcw className="size-3.5" />{!compact && restore}
    </Button>
    <Button variant={compact ? 'ghost' : 'danger'} size="sm" disabled={busy}
      title={purge} aria-label={purge} onClick={() => onPurge(items)}
      className={compact ? 'w-8 px-0 hover:bg-red-500/10 hover:text-red-500' : 'px-2.5'}>
      <Trash2 className="size-3.5" />{!compact && purge}
    </Button>
  </>
}

function Remaining({ email, lang, now }: { email: TrashEmail; lang: Lang; now: number }) {
  const ms = email.expiresAt - now
  const day = 86_400_000
  const zh = lang === 'zh'
  const amount = ms >= day ? Math.ceil(ms / day) : ms >= 3_600_000 ? Math.ceil(ms / 3_600_000) : Math.ceil(ms / 60_000)
  const unit = ms >= day ? (zh ? '天' : 'd') : ms >= 3_600_000 ? (zh ? '小时' : 'h') : (zh ? '分钟' : 'm')
  const date = dayjs(email.expiresAt).format('YYYY-MM-DD HH:mm')
  return <span className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] tabular-nums',
    ms < day ? 'text-red-600 dark:text-red-400' : ms < 3 * day ? 'text-amber-700 dark:text-amber-400' : 'text-fg-3')}
    title={(zh ? '到期时间 ' : 'Expires ') + date}>
    <Clock className="size-3" aria-hidden />
    {ms <= 0 ? (zh ? '已到期' : 'Expired') : zh ? `剩 ${amount} ${unit}` : `${amount}${unit} left`}
  </span>
}

export function TrashRow({ item, checked, onCheck, onOpen, now, ...actions }: TrashActions & {
  item: TrashEmail
  checked: boolean
  onCheck: () => void
  onOpen: () => void
  now: number
}) {
  const { lang, busy } = actions
  const zh = lang === 'zh'
  const sent = isSentEmail(item)
  const recipients = sent ? sentRecipients(item) : null
  const contact = recipients?.to[0] ?? recipients?.cc[0] ?? recipients?.bcc[0]
  const address = sent ? contact?.address || item.toEmail : item.sendEmail
  const name = sent ? contact?.name : item.name
  const Icon = sent ? Send : Inbox
  const subject = item.subject || getText(lang, 'noSubject')
  const mailbox = item.accountEmail || (sent ? item.sendEmail : item.toEmail)
  const expired = now >= item.expiresAt
  return (
    <div className={cn('group flex min-w-0 items-center gap-2 border-b border-line/80 px-3 @2xl:gap-3 @2xl:px-5',
      checked ? 'bg-accent-soft' : 'hover:bg-surface-2/55 focus-within:bg-surface-2/55')}>
      <Checkbox checked={checked} disabled={busy || expired} onChange={onCheck}
        label={<span className="sr-only">{zh ? '选择' : 'Select'} {subject}</span>} className="shrink-0 gap-0 py-3" />
      <button type="button" onClick={onOpen} disabled={busy || expired}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default">
        <SenderAvatar name={name} email={address} className="hidden size-8 shrink-0 rounded-[10px] text-xs font-semibold @sm:flex" />
        <span className="grid min-w-0 flex-1 gap-x-3 gap-y-1 @3xl:grid-cols-[minmax(8rem,1fr)_minmax(0,2.3fr)_minmax(8rem,1fr)_auto] @3xl:items-center">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold text-fg" title={address}>
              {sent && (zh ? '致 ' : 'To ')}{name || address || '—'}
            </span>
            {!!item.isStar && <Star className="size-3 shrink-0 fill-amber-400 text-amber-500" aria-label={getText(lang, 'starred')} />}
            <span className="ml-auto @3xl:hidden"><Remaining email={item} now={now} lang={lang} /></span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium text-fg" title={subject}>{subject}</span>
              {item.listText && <span className="mt-0.5 hidden truncate text-xs text-fg-3 @3xl:block">{item.listText}</span>}
            </span>
            {!!item.attCount && <Paperclip className="size-3.5 shrink-0 text-fg-3" aria-label={getText(lang, 'attachments')} />}
          </span>
          <span className="flex min-w-0 items-center gap-1 text-[11.5px] text-fg-2 @3xl:flex-wrap">
            <Icon className="size-3 shrink-0" />
            <span>{getText(lang, sent ? 'sent' : 'inbox')}</span>
            <span className="min-w-0 flex-1 truncate @3xl:basis-full" title={mailbox}>{mailbox}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-fg-3 @3xl:hidden">
              {dayjs(item.deletedAt).format('MM-DD HH:mm')}
            </span>
          </span>
          <span className="hidden flex-col items-end gap-1 @3xl:flex">
            <span className="text-[11.5px] tabular-nums text-fg-2" title={dayjs(item.deletedAt).format('YYYY-MM-DD HH:mm:ss')}>
              {dayjs(item.deletedAt).format('MM-DD HH:mm')}
            </span>
            <Remaining email={item} now={now} lang={lang} />
          </span>
        </span>
      </button>
      <div className="hidden shrink-0 items-center @xl:flex">
        <TrashButtons {...actions} busy={busy || expired} items={[item]} compact />
      </div>
    </div>
  )
}

/** 直接按本次删除记录取详情，绝不读正常工作台里的正文缓存，也不触发标记已读。 */
export function TrashReader({ trashId, onBack, onUnavailable, now, ...actions }: TrashActions & {
  trashId: number
  now: number
  onBack: () => void
  onUnavailable: () => void
}) {
  const { lang, busy } = actions
  const zh = lang === 'zh'
  const [email, setEmail] = useState<TrashEmail | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    void api.getTrashDetail(trashId, controller.signal).then(result => {
      if (!controller.signal.aborted) setEmail(result)
    }).catch(err => {
      if (controller.signal.aborted) return
      if (err instanceof ApiError && err.code === 404) return onUnavailable()
      setError(err instanceof Error ? err.message : String(err))
    })
    return () => controller.abort()
  }, [trashId, attempt, onUnavailable])

  const expired = !!email && now >= email.expiresAt
  useEffect(() => {
    if (!email) return
    const left = email.expiresAt - Date.now()
    if (expired || left <= 0) {
      onUnavailable()
      return
    }
    // 列表每 30 秒更新一次，最后一分钟内按精确的到期时间关闭正文。
    if (left > 60_000) return
    const timer = window.setTimeout(onUnavailable, left)
    return () => window.clearTimeout(timer)
  }, [email, now, expired, onUnavailable])
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2 @xl:px-5">
      <Button size="sm" variant="ghost" onClick={onBack} disabled={busy}>
        <ArrowLeft className="size-4" />{zh ? '返回' : 'Back'}
      </Button>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {email && !expired && <TrashButtons {...actions} items={[email]} />}
      </div>
      {email && !expired && <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-2 text-[11.5px] tabular-nums text-fg-2">
        <span className="max-w-full truncate">{email.accountEmail} · {getText(lang, isSentEmail(email) ? 'sent' : 'inbox')}</span>
        <span>{zh ? '移入回收站 ' : 'Moved to trash '}{dayjs(email.deletedAt).format('YYYY-MM-DD HH:mm')}</span>
        <span>{zh ? '到期于 ' : 'Expires '}{dayjs(email.expiresAt).format('YYYY-MM-DD HH:mm')}</span>
        <Remaining email={email} now={now} lang={lang} />
      </div>}
    </div>
    {expired || error ? (
      <div className="min-h-0 flex-1 overflow-y-auto" role="alert">
        <EmptyState icon={<Trash2 className="size-6" />}
          title={expired ? (zh ? '邮件已到期' : 'This message has expired') : (zh ? '无法打开邮件' : 'Could not open this message')}
          description={error}
          action={!expired && <Button size="sm" onClick={() => setAttempt(a => a + 1)}>{zh ? '重试' : 'Retry'}</Button>} />
      </div>
    ) : email ? <EmailDetail email={email} lang={lang} canDelete={false} /> : <LoadingBlock className="flex-1" />}
  </div>
}
