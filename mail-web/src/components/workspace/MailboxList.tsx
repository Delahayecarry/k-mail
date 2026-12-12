import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AtSign, Check, ChevronRight, Clock, Copy, Layers, MoreHorizontal, Pin, ShieldCheck } from 'lucide-react'
import type { AccountItem } from '@/lib/api'
import type { MailboxLayoutPref } from '@/lib/preferences'
import { getText, type Lang } from '@/lib/i18n'
import { cn, formatRemainingTime, getMailboxMonogram, getMailboxSquircleTone, getRemainingProgress } from '@/lib/utils'
import { Dropdown, DropdownContent, DropdownTrigger } from '../ui'
import { MailListFooter } from '../MailTable'
import { WindowedRows } from './WindowedRows'
import { groupMailboxes, splitEmailAddress, type MailboxMatch } from './mailbox-groups'
import type { useMailboxes } from './useMailboxes'

interface MailboxListProps {
  lang: Lang
  layout: MailboxLayoutPref
  standalone: boolean
  items: MailboxMatch[]
  total: number
  query: string
  filter: string
  directory: Pick<ReturnType<typeof useMailboxes>, 'busy' | 'more' | 'failed' | 'retry' | 'loadAccounts' | 'focusedOutsidePage'>
  activeId: number | null
  copiedId: number | null
  selection: Set<number> | null
  isPrimary: (acc: AccountItem) => boolean
  onSelect: (id: number) => void
  onCopy: (email: string, id: number) => void
  menu: (acc: AccountItem, primary: boolean) => ReactNode
}

function highlight(text: string, hits: Set<number> | null, offset = 0) {
  if (!hits?.size) return text
  const out: ReactNode[] = []
  for (let start = 0; start < text.length;) {
    const marked = hits.has(start + offset)
    let end = start + 1
    while (end < text.length && hits.has(end + offset) === marked) end++
    const part = text.slice(start, end)
    out.push(marked ? <mark key={start} className="rounded-sm bg-amber-300/55 text-inherit dark:bg-amber-400/30">{part}</mark> : part)
    start = end
  }
  return out
}

export function MailboxList({
  lang, layout, standalone, items, total, query, filter, directory, activeId,
  copiedId, selection, isPrimary, onSelect, onCopy, menu,
}: MailboxListProps) {
  const t = (key: Parameters<typeof getText>[1]) => getText(lang, key)
  const compact = layout === 'domain'
  const searching = Boolean(query.trim())
  const groups = useMemo(() => groupMailboxes(items, layout, isPrimary, searching), [items, layout, isPrimary, searching])
  const [folded, setFolded] = useState<Set<string>>(() => new Set())
  const scroll = useRef<HTMLDivElement>(null)
  const allowFold = !selection && !searching && filter === 'all'
  // 折叠分组或定位到首屏外的邮箱会让页脚直接进入视口，此时只按按钮翻页。
  const manualPaging = directory.focusedOutsidePage || (allowFold && groups.some(g => folded.has(g.key)))
  const activeGroup = useMemo(() => groups.find(g => g.items.some(({ acc }) => acc.accountId === activeId))?.key, [groups, activeId])

  useLayoutEffect(() => {
    if (standalone) scroll.current?.scrollTo({ top: 0 })
  }, [standalone, layout, query, filter])

  // 创建邮箱、从地址栏恢复邮箱或切换布局时，当前邮箱可能位于视口外。
  useLayoutEffect(() => {
    if (activeGroup === undefined || !allowFold) return
    setFolded(prev => {
      if (!prev.has(activeGroup)) return prev
      const next = new Set(prev)
      next.delete(activeGroup)
      return next
    })
    if (!standalone) return
    const frame = requestAnimationFrame(() => {
      const list = scroll.current
      const row = list?.querySelector<HTMLElement>('.mailbox-card[data-active="true"]')
      if (!list || !row) return
      const rect = row.getBoundingClientRect()
      const bounds = list.getBoundingClientRect()
      if (rect.top < bounds.top + 32 || rect.bottom > bounds.bottom) {
        list.scrollTop += rect.top - bounds.top - 36
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [activeId, activeGroup, layout, allowFold, standalone])

  const toggleGroup = (key: string) => setFolded(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  function renderAccount({ acc, hits }: MailboxMatch) {
    const id = acc.accountId
    const primary = isPrimary(acc)
    const unified = Boolean(acc.allReceive)
    const checked = selection?.has(id)
    const copied = copiedId === id
    const { local, domain } = splitEmailAddress(acc.email)
    const remaining = formatRemainingTime(acc.expireTime, lang)
    const progress = getRemainingProgress(acc.expireTime, acc.createTime)
    const role = unified ? t('allReceiveBadge') : primary ? t('primaryBadge') : ''
    const locked = Boolean(selection && primary)
    return (
      <div
        key={id}
        className="mailbox-card"
        data-active={!selection && activeId === id}
        data-checked={checked}
        data-copied={copied}
      >
        <button
          type="button"
          className="mailbox-address"
          disabled={locked}
          role={selection ? 'checkbox' : undefined}
          aria-checked={checked}
          aria-current={!selection && activeId === id ? 'true' : undefined}
          aria-label={[acc.email, role, remaining || t('permanent')].filter(Boolean).join(' · ')}
          title={locked ? t('mailboxPrimaryLocked') : acc.email + ' · ' + (remaining || t('permanent'))}
          onClick={() => onSelect(id)}
        >
          {selection && !primary ? (
            <span aria-hidden className="mailbox-checkbox">{checked && <Check size={13} />}</span>
          ) : (
            <span aria-hidden className={cn('mailbox-avatar', primary && !compact
              ? 'bg-violet-500/15 text-violet-700 ring-1 ring-violet-500/20 dark:text-violet-200'
              : getMailboxSquircleTone(domain.slice(1).toLowerCase()))}>
              {compact ? <span className="size-2 rounded-full bg-current" /> :
                unified ? <Layers size={16} /> : primary ? <ShieldCheck size={16} /> : getMailboxMonogram(local)}
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="mailbox-prefix truncate">{highlight(local, hits)}</span>
              {role && <span className={cn('mailbox-role', unified && 'text-accent-ink')}>{role}</span>}
              {compact && !primary && acc.sort > 0 && <Pin aria-label={t('pinnedMailboxes')} className="size-3 shrink-0 text-fg-3" />}
            </span>
            {!compact && <span className="mailbox-domain truncate">{highlight(domain, hits, local.length)}</span>}
          </span>
          {remaining && (
            <span className="mailbox-ttl" data-tone={progress?.tone}>
              <Clock size={12} aria-hidden />{remaining}
            </span>
          )}
        </button>
        {!selection && (
          <div className="mailbox-tools">
            <button type="button" title={t('copyAddress')} aria-label={t('copyAddress') + ' ' + acc.email}
              className="mailbox-icon mailbox-copy" onClick={() => onCopy(acc.email, id)}>
              {copied ? <Check size={15} className="text-emerald-500" /> : <Copy size={14} />}
            </button>
            <Dropdown>
              <DropdownTrigger asChild>
                <button type="button" className="mailbox-icon" aria-label={t('mailboxActions') + ' ' + acc.email}>
                  <MoreHorizontal size={16} />
                </button>
              </DropdownTrigger>
              <DropdownContent align="end">{menu(acc, primary)}</DropdownContent>
            </Dropdown>
          </div>
        )}
      </div>
    )
  }

  return (
    <div ref={scroll} className={cn('mailbox-list px-2 pb-3', standalone && 'min-h-0 flex-1 overflow-y-auto')}>
      {groups.map(group => {
        const { key, domain, items: matches } = group
        const first = matches[0]
        const collapsed = allowFold && folded.has(key)
        const label = domain !== undefined
          ? highlight(domain.slice(1), first.hits, first.acc.email.length - domain.length + 1)
          : key === 'pinned' ? t('pinnedMailboxes') : t('otherMailboxes')
        const partial = directory.more && (key !== 'pinned' || !groups.some(g => g.key === 'others'))
        return (
          <section key={key} className="mailbox-section">
            {key !== 'matches' && (
              <button
                type="button" className="mailbox-heading"
                disabled={!allowFold} aria-expanded={allowFold ? !collapsed : undefined}
                onClick={() => toggleGroup(key)} title={domain}
              >
                {compact ? <AtSign size={13} /> : key === 'pinned' ? <Pin size={13} /> : null}
                <span className="truncate">{label}</span>
                <span className="mailbox-group-count" title={partial ? t('shownCount') : undefined}>
                  {matches.length}{partial && '+'}
                </span>
                {allowFold && <ChevronRight size={13} className={cn('ml-auto transition-transform', !collapsed && 'rotate-90')} />}
              </button>
            )}
            {!collapsed && (
              <WindowedRows items={matches} estimate={compact ? 36 : 52} windowed={items.length > 60}
                keepIndex={key === activeGroup ? matches.findIndex(({ acc }) => acc.accountId === activeId) : -1}>
                {renderAccount}
              </WindowedRows>
            )}
          </section>
        )
      })}
      {!items.length && !directory.more && !directory.failed && (
        <div role="status" className="px-3 py-7 text-center text-xs text-fg-3">
          {directory.busy ? t('loadingMore') : t('noMailboxMatch')}
        </div>
      )}
      {directory.failed ? (
        <button className="rc-pill-btn px-3 py-2 text-xs" onClick={() => void directory.retry()}>
          {lang === 'zh' ? '邮箱加载失败，重试' : 'Retry loading mailboxes'}
        </button>
      ) : directory.more && (
        <MailListFooter lang={lang} shown={items.length} total={searching ? null : total}
          hasMore loading={directory.busy} onLoadMore={() => void directory.loadAccounts(true)}
          autoLoad={!directory.busy && !manualPaging} />
      )}
    </div>
  )
}
