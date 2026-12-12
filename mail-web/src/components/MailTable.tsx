import { useEffect, useMemo, useRef } from 'react'
import { ArrowDown, Check, KeyRound, Link2, Loader2, Paperclip, Star, Trash2 } from 'lucide-react'
import type { EmailItem } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { ACTION_LINK_LABEL_KEY, getMailInsight, type ActionLink } from '@/lib/mail-insight'
import { SenderAvatar } from '@/components/SenderAvatar'
import { guardLinkClick, linkSourceOf, type LinkSource } from '@/lib/link-guard'
import {
  cn,
  formatClockTime,
  formatFullDate,
  getMailDayGroup,
  getMailboxMonogram,
  getMailboxSquircleTone,
} from '@/lib/utils'
import { Checkbox } from '@/components/admin/kit'
import { WindowedRows } from './workspace/WindowedRows'

export interface MailListFooterProps {
  lang: Lang
  shown: number
  total: number | null
  hasMore: boolean
  loading: boolean
  onLoadMore: () => void
  autoLoad?: boolean
}

/** 列表底部的分页状态：滚动到底自动续载，同时保留一个可点击的按钮 */
export function MailListFooter({
  lang,
  shown,
  total,
  hasMore,
  loading,
  onLoadMore,
  autoLoad = true,
}: MailListFooterProps) {
  const sentinelRef = useRef<HTMLDivElement>(null)
  const onLoadMoreRef = useRef(onLoadMore)
  onLoadMoreRef.current = onLoadMore

  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasMore || !autoLoad) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMoreRef.current()
      },
      { rootMargin: '240px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMore, shown, autoLoad])

  if (shown === 0) return null

  return (
    <div
      ref={sentinelRef}
      className="flex items-center justify-center gap-2.5 px-3 py-3 text-[11.5px] text-fg-3"
    >
      <span className="font-mono tabular-nums">
        {getText(lang, 'shownCount')} {shown}
        {total !== null && total >= shown ? ` / ${total}` : ''}
      </span>
      {hasMore ? (
        <button
          type="button"
          disabled={loading}
          onClick={onLoadMore}
          className="rc-pill-btn h-6.5 px-2.5 text-[11.5px] disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <ArrowDown className="h-3 w-3" />
          )}
          <span>{getText(lang, loading ? 'loadingMore' : 'loadMore')}</span>
        </button>
      ) : (
        <span>· {getText(lang, 'allLoaded')}</span>
      )}
    </div>
  )
}

const SKELETON_WIDTHS = ['w-3/4', 'w-2/3', 'w-5/6', 'w-1/2', 'w-3/5', 'w-4/5', 'w-2/3', 'w-3/4']

/**
 * 列表加载占位：首次进入，或切换邮箱 / 标签页后请求较慢时显示。
 * 顶部是不定进度条，下面是带流光的骨架行，逐行渐隐表示“还有更多”。
 */
export function MailListSkeleton({ variant }: { variant: 'cards' | 'table' }) {
  return (
    <div
      role="status"
      aria-busy="true"
      className="mail-skeleton relative min-h-0 flex-1 overflow-hidden"
    >
      <div aria-hidden className="mail-skeleton-progress" />
      {variant === 'table' ? (
        <div className="pt-7">
          {SKELETON_WIDTHS.map((width, i) => (
            <div
              key={i}
              style={{ opacity: 1 - i * 0.11 }}
              className="flex h-[42px] items-center gap-3 border-b border-line/60 px-4"
            >
              <span className="skeleton-shimmer h-6.5 w-6.5 shrink-0 rounded-lg" />
              <span className="skeleton-shimmer h-3 w-24 shrink-0 rounded-full" />
              <span className="min-w-0 flex-1">
                <span className={cn('skeleton-shimmer block h-3 rounded-full', width)} />
              </span>
              <span className="skeleton-shimmer hidden h-5 w-20 shrink-0 rounded-full sm:block" />
              <span className="skeleton-shimmer h-3 w-10 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-1.5 px-2 py-2">
          {SKELETON_WIDTHS.slice(0, 6).map((width, i) => (
            <div
              key={i}
              style={{ opacity: 1 - i * 0.15 }}
              className="flex gap-2.5 rounded-xl border border-line/60 bg-surface/45 px-3 py-2.5"
            >
              <span className="skeleton-shimmer h-7.5 w-7.5 shrink-0 rounded-lg" />
              <span className="min-w-0 flex-1 space-y-2 pt-0.5">
                <span className="flex justify-between gap-4">
                  <span className="skeleton-shimmer h-3 w-28 rounded-full" />
                  <span className="skeleton-shimmer h-3 w-9 rounded-full" />
                </span>
                <span className={cn('skeleton-shimmer block h-3 rounded-full', width)} />
                <span className="skeleton-shimmer block h-2.5 w-11/12 rounded-full" />
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function splitAddress(address: string) {
  const at = address.indexOf('@')
  return at === -1
    ? { local: address, domain: '' }
    : { local: address.slice(0, at), domain: address.slice(at) }
}

export function CodeChip({
  code,
  copied,
  title,
  onCopy,
}: {
  code: string
  copied: boolean
  title: string
  onCopy: (e: React.MouseEvent) => void
}) {
  return (
    <button
      type="button"
      onClick={onCopy}
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider transition-all active:scale-95 cursor-pointer',
        copied
          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-500'
          : 'border-accent/30 bg-surface text-accent-ink hover:border-accent/60 hover:bg-accent-soft'
      )}
    >
      {copied ? <Check className="h-2.5 w-2.5" /> : <KeyRound className="h-2.5 w-2.5" />}
      <span>{code}</span>
    </button>
  )
}

export function LinkChip({ link, lang, source }: { link: ActionLink; lang: Lang; source?: LinkSource }) {
  const label = getText(lang, ACTION_LINK_LABEL_KEY[link.kind])
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => guardLinkClick(e, link.url, source)}
      title={`${label} · ${link.hostname}`}
      className="inline-flex min-w-0 shrink items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 transition-all hover:border-sky-500/60 hover:bg-sky-500/18 active:scale-95 dark:text-sky-300"
    >
      <Link2 className="h-2.5 w-2.5 shrink-0" />
      <span className="truncate">{label}</span>
    </a>
  )
}

function MailboxTag({ address, compact = false }: { address: string; compact?: boolean }) {
  const parts = splitAddress(address)
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" title={address}>
      {!compact && (
        <span
          className={cn(
            'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] text-[8px] font-bold tracking-tight',
            getMailboxSquircleTone(address)
          )}
        >
          {getMailboxMonogram(parts.local)}
        </span>
      )}
      <span className="truncate font-mono text-[11px] leading-4">
        <span className="text-fg-2">{parts.local}</span>
        <span className="text-fg-3">{parts.domain}</span>
      </span>
    </span>
  )
}

export interface MailTableProps {
  emails: EmailItem[]
  lang: Lang
  selectedId: number | null
  /** 多邮箱混排时显示每封邮件落在哪个邮箱 */
  showMailbox: boolean
  /** 当前列表是否区分已读 / 未读（已发送、星标不区分） */
  trackUnread: boolean
  batchMode: boolean
  batchIds: Set<number>
  copiedCodeId: number | null
  freshIds: Set<number>
  canDelete: boolean
  footer?: React.ReactNode
  onOpen: (item: EmailItem) => void
  onToggleBatch: (emailId: number) => void
  onCopyCode: (e: React.MouseEvent, item: EmailItem) => void
  onToggleStar?: (item: EmailItem) => void
  onDelete: (item: EmailItem) => void
}

/**
 * 宽幅邮件表格：按天分组、最新在上。
 * 容器够宽时是对齐的单行表格，变窄后自动折叠为紧凑的多行条目。
 */
export function MailTable({
  emails,
  lang,
  selectedId,
  showMailbox,
  trackUnread,
  batchMode,
  batchIds,
  copiedCodeId,
  freshIds,
  canDelete,
  footer,
  onOpen,
  onToggleBatch,
  onCopyCode,
  onToggleStar,
  onDelete,
}: MailTableProps) {
  const t = (k: Parameters<typeof getText>[1]) => getText(lang, k)

  const groups = useMemo(() => {
    const out: Array<{ key: string; label: string; items: EmailItem[] }> = []
    for (const item of emails) {
      const day = getMailDayGroup(item.createTime, lang)
      const last = out[out.length - 1]
      if (last && last.key === day.key) last.items.push(item)
      else out.push({ ...day, items: [item] })
    }
    return out
  }, [emails, lang])

  const gridTemplateColumns = [
    batchMode ? '1.125rem' : null,
    'minmax(7rem, 0.7fr)',
    'minmax(0, 2fr)',
    'clamp(9.75rem, 21cqw, 14rem)',
    showMailbox ? 'minmax(8rem, 0.9fr)' : null,
    '4.25rem',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div
        style={{ gridTemplateColumns }}
        className="sticky top-0 z-10 hidden h-7 items-center gap-x-3 border-b border-line bg-[color-mix(in_srgb,var(--c-surface-solid)_96%,transparent)] px-4 text-[10.5px] font-semibold uppercase tracking-wider text-fg-3 backdrop-blur-md @3xl:grid"
      >
        {batchMode && <span />}
        <span className="pl-[46px]">{t('from')}</span>
        <span>{t('subject')}</span>
        <span>{t('colCodeLink')}</span>
        {showMailbox && <span>{t('deliveredTo')}</span>}
        <span className="inline-flex items-center justify-end gap-0.5" title={t('newestFirst')}>
          {t('colTime')}
          <ArrowDown className="h-2.5 w-2.5" />
        </span>
      </div>

      {groups.map((group) => (
        <section key={group.key}>
          <div className="sticky top-0 z-[5] flex h-6.5 items-center gap-2 border-b border-line/70 bg-[color-mix(in_srgb,var(--c-surface-solid)_94%,transparent)] px-4 text-[11px] font-semibold text-fg-2 backdrop-blur-md @3xl:top-7">
            <span>{group.label}</span>
            <span className="rounded-full bg-surface-3/80 px-1.5 font-mono text-[10px] font-medium tabular-nums leading-4 text-fg-3">
              {group.items.length}
            </span>
          </div>

          <WindowedRows items={group.items} estimate={50}>{(item) => {
            const selected = item.emailId === selectedId
            const checked = batchIds.has(item.emailId)
            const unread = trackUnread && item.unread === 0
            const { summary, link } = getMailInsight(item)
            const sender = item.name || item.sendEmail
            const subject = item.subject || t('noSubject')
            const attCount = item.attCount ?? item.attList?.length ?? 0
            const starred = Boolean(item.isStar)
            const clock = formatClockTime(item.createTime)

            const chips = (
              <>
                {item.code && (
                  <CodeChip
                    code={item.code}
                    copied={copiedCodeId === item.emailId}
                    title={t('copyCode')}
                    onCopy={(e) => onCopyCode(e, item)}
                  />
                )}
                {link && <LinkChip link={link} lang={lang} source={linkSourceOf(item)} />}
                {attCount > 0 && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10.5px] text-fg-3">
                    <Paperclip className="h-3 w-3" />
                    {attCount}
                  </span>
                )}
              </>
            )

            const actions = !batchMode && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-none absolute right-0 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-lg border border-line bg-surface px-1 py-0.5 opacity-0 shadow-sm transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
              >
                {onToggleStar && (
                  <button
                    type="button"
                    onClick={() => onToggleStar(item)}
                    title={t('starred')}
                    className="rounded p-1 text-fg-3 transition-colors hover:bg-surface-3 hover:text-amber-400 cursor-pointer"
                  >
                    <Star
                      className={cn('h-3.5 w-3.5', starred && 'fill-amber-400 text-amber-400')}
                    />
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => onDelete(item)}
                    title={t('moveToTrash')}
                    className="rounded p-1 text-fg-3 transition-colors hover:bg-red-500/15 hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )

            const timeCell = (
              <div className="relative flex shrink-0 items-center justify-end gap-1.5">
                {starred && (
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400 transition-opacity group-hover:opacity-0" />
                )}
                <span
                  title={formatFullDate(item.createTime)}
                  className={cn(
                    'font-mono text-[11px] tabular-nums transition-opacity',
                    !batchMode && 'group-hover:opacity-0 group-focus-within:opacity-0',
                    unread ? 'font-semibold text-accent' : 'text-fg-3'
                  )}
                >
                  {clock}
                </span>
                {actions}
              </div>
            )

            const checkbox = batchMode && (
              <div onClick={(e) => e.stopPropagation()}>
                <Checkbox checked={checked} onChange={() => onToggleBatch(item.emailId)} />
              </div>
            )

            const avatar = (
              <SenderAvatar
                name={item.name}
                email={item.sendEmail}
                className="h-6.5 w-6.5 rounded-lg text-[10.5px] font-bold"
              />
            )

            return (
              <div
                key={item.emailId}
                tabIndex={0}
                data-email-id={item.emailId}
                data-fresh={freshIds.has(item.emailId)}
                onClick={() => (batchMode ? onToggleBatch(item.emailId) : onOpen(item))}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    if (batchMode) onToggleBatch(item.emailId)
                    else onOpen(item)
                  }
                }}
                className={cn(
                  'mail-row group relative cursor-pointer select-none border-b border-line/60 outline-none transition-colors duration-150 focus-visible:bg-accent-soft',
                  selected || checked ? 'bg-accent-soft' : 'hover:bg-surface-2/70'
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute left-0 top-1/2 w-[2.5px] -translate-y-1/2 rounded-r-full transition-all duration-200',
                    selected ? 'h-6 bg-accent opacity-100' : 'h-3.5 opacity-0'
                  )}
                />

                {/* 宽容器：列对齐的单行表格 */}
                <div
                  style={{ gridTemplateColumns }}
                  className="hidden min-h-[42px] items-center gap-x-3 px-4 py-1 @3xl:grid"
                >
                  {checkbox}
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        unread && 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]'
                      )}
                    />
                    {avatar}
                    <span
                      className={cn(
                        'truncate text-[12.5px]',
                        unread ? 'font-semibold text-fg' : 'font-medium text-fg-2'
                      )}
                    >
                      {sender}
                    </span>
                  </div>
                  <div className="min-w-0 truncate text-[12.5px]">
                    <span className={unread ? 'font-semibold text-fg' : 'text-fg/90'}>
                      {subject}
                    </span>
                    {summary && <span className="text-fg-3"> — {summary}</span>}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">{chips}</div>
                  {showMailbox && <MailboxTag address={item.toEmail} />}
                  {timeCell}
                </div>

                {/* 窄容器：折叠为多行条目 */}
                <div className="flex items-start gap-2.5 px-3 py-2.5 @3xl:hidden">
                  {checkbox && <div className="pt-1">{checkbox}</div>}
                  <div className="relative shrink-0">
                    {avatar}
                    {unread && (
                      <span
                        aria-hidden
                        className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-[var(--c-surface-solid)]"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'truncate text-[12.5px] leading-4.5',
                          unread ? 'font-semibold text-fg' : 'font-medium text-fg-2'
                        )}
                      >
                        {sender}
                      </span>
                      {timeCell}
                    </div>
                    <div
                      className={cn(
                        'mt-0.5 truncate text-[12.5px] leading-4.5',
                        unread ? 'font-semibold text-fg' : 'text-fg/90'
                      )}
                    >
                      {subject}
                    </div>
                    {summary && (
                      <p className="mt-0.5 line-clamp-1 text-[11.5px] leading-4 text-fg-3">
                        {summary}
                      </p>
                    )}
                    {(item.code || link || attCount > 0 || showMailbox) && (
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">{chips}</div>
                        {showMailbox && <MailboxTag address={item.toEmail} compact />}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          }}</WindowedRows>
        </section>
      ))}

      {footer}
    </div>
  )
}
