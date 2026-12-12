import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { api, type AccountItem, type TrashEmail } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { Checkbox, EmptyState, LoadingBlock } from '../admin/kit'
import { MailListFooter } from '../MailTable'
import { Button, Modal, Select } from '../ui'
import { TrashMailboxFilter, type TrashMailbox } from './TrashMailboxFilter'
import { TrashButtons, TrashReader, TrashRow } from './TrashMessage'
import { WindowedRows } from './WindowedRows'

interface TrashPanelProps {
  lang: Lang
  accounts: AccountItem[]
  canQueryAccounts: boolean
  hasMoreAccounts: boolean
  /** 选中本次删除记录，而非原始邮件 ID。 */
  selectedId: number | null
  onSelect: (id: number | null) => void
  onChange: (kind: 'restore' | 'purge', emailIds: number[]) => void
  onBackgroundChange?: () => void
  revision: number
  retentionDays: number
}

type TrashPage = Awaited<ReturnType<typeof api.getTrash>>
type Confirmation =
  | { kind: 'purge'; items: TrashEmail[] }
  | { kind: 'empty'; count: number; preview: string }

const BATCH_SIZE = 95
const errorText = (err: unknown) => err instanceof Error ? err.message : String(err)
const messageCount = (count: number) => `${count} ${count === 1 ? 'message' : 'messages'}`

export function TrashPanel({
  lang, accounts, canQueryAccounts, hasMoreAccounts, selectedId, onSelect, onChange, onBackgroundChange, revision, retentionDays,
}: TrashPanelProps) {
  const zh = lang === 'zh'
  const [mailbox, setMailbox] = useState<TrashMailbox | null>(null)
  const [type, setType] = useState<'all' | 0 | 1>('all')
  const [input, setInput] = useState('')
  const [page, setPage] = useState<TrashPage | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [checked, setChecked] = useState<Set<number>>(() => new Set())
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [progress, setProgress] = useState('')
  const [now, setNow] = useState(Date.now)
  const [reload, setReload] = useState(0)
  const session = useRef(localStorage.getItem('token'))
  const sameSession = () => session.current === localStorage.getItem('token')
  const scroll = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | null>(null)
  const mutating = useRef(false)
  const mounted = useRef(false)
  const query = input.trim()
  const accountId = mailbox?.accountId
  const filtered = Boolean(query || mailbox || type !== 'all')
  const refresh = () => setReload(n => n + 1)
  const busy = Boolean(progress)
  const onUnavailable = useCallback(() => {
    setConfirmation(null)
    onSelect(null)
    setReload(n => n + 1)
    toast.info(zh ? '邮件已恢复、已到期或已被永久删除。' : 'This message was restored, expired or permanently deleted.')
  }, [onSelect, zh])
  const retry = zh ? '重试' : 'Retry'
  const empty = zh ? '清空回收站' : 'Empty trash'
  const forever = zh ? '永久删除' : 'Delete forever'
  const resetFilters = () => {
    setInput('')
    setType('all')
    setMailbox(null)
  }

  useEffect(() => {
    mounted.current = true
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      mounted.current = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  const load = useCallback(async (before?: number) => {
    if (before && request.current) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const result = await api.getTrash({
        accountId, before, type: type === 'all' ? undefined : type,
        text: query || undefined, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setPage(prev => {
        if (!prev || !before) return result
        const known = new Set(prev.list.map(m => m.trashId))
        return { ...result, list: [...prev.list, ...result.list.filter(m => !known.has(m.trashId))] }
      })
      setNow(Date.now())
    } catch (err) {
      if (!controller.signal.aborted) setError(errorText(err))
    } finally {
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }, [accountId, type, query])

  useEffect(() => {
    setPage(null)
    setChecked(new Set())
    setConfirmation(null)
    setError('')
    scroll.current?.scrollTo({ top: 0 })
    const timer = window.setTimeout(() => void load(), query ? 260 : 0)
    return () => {
      window.clearTimeout(timer)
      request.current?.abort()
      request.current = null
    }
  }, [load, query, revision, reload])

  const items = page?.list ?? []
  const sources = useMemo(() => {
    if (canQueryAccounts) return accounts
    // 没有邮箱目录权限时，只提供当前已知的来源，不额外请求邮箱列表。
    const known = new Map<number, TrashMailbox>(accounts.map(a => [a.accountId, a]))
    if (mailbox) known.set(mailbox.accountId, mailbox)
    for (const { accountId, accountEmail } of page?.list ?? []) {
      if (!known.has(accountId)) known.set(accountId, { accountId, email: accountEmail })
    }
    return [...known.values()]
  }, [accounts, canQueryAccounts, page, mailbox])
  const available = items.filter(item => item.expiresAt > now)
  const selected = available.filter(item => checked.has(item.trashId))
  const allSelected = selected.length > 0 && selected.length === available.length
  const toggle = (id: number) => setChecked(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const removedText = (count: number) => zh ? `已永久删除 ${count} 封邮件` : `Permanently deleted ${messageCount(count)}`
  const restoredText = (count: number) => zh ? `已将 ${count} 封邮件恢复至原位置` : `Restored ${messageCount(count)}`

  function publish(kind: 'restore' | 'purge', ids: number[]) {
    if (!sameSession()) return
    onChange(kind, ids)
    // 已确认的批量操作在切换标签后继续。此时用户可能已经重新打开了回收站。
    if (!mounted.current) onBackgroundChange?.()
  }

  // 仅在服务端确认成功后移除行。中途失败时，未提交的部分仍可选中重试。
  async function change(kind: 'restore' | 'purge', targets: TrashEmail[]) {
    if (mutating.current || !targets.length || !sameSession()) return
    mutating.current = true
    setConfirmation(null)
    const confirmed: number[] = []
    let stale = false
    const resultText = kind === 'restore' ? restoredText : removedText
    try {
      for (let i = 0; i < targets.length && sameSession(); i += BATCH_SIZE) {
        const batch = targets.slice(i, i + BATCH_SIZE)
        const ids = batch.map(item => item.trashId)
        if (mounted.current) setProgress((kind === 'restore' ? (zh ? '正在恢复' : 'Restoring') : (zh ? '正在删除' : 'Deleting')) + ` · ${i} / ${targets.length}`)
        const done = kind === 'restore' ? (await api.restoreTrash(ids)).restored : (await api.purgeTrash(ids)).deleted
        confirmed.push(...done)
        if (done.length !== batch.length) stale = true
        if (!mounted.current || !sameSession()) continue
        const gone = new Set(ids)
        setPage(prev => {
          if (!prev) return null
          const list = prev.list.filter(item => !gone.has(item.trashId))
          return { ...prev, list, total: Math.max(0, prev.total - (prev.list.length - list.length)) }
        })
        setChecked(prev => new Set([...prev].filter(id => !gone.has(id))))
      }
      if (!sameSession()) return
      if (mounted.current && targets.some(item => item.trashId === selectedId)) onSelect(null)
      if (stale) {
        toast.info(`${resultText(confirmed.length)} · ${zh ? '部分邮件已到期或状态已变化' : 'Some messages expired or changed'}`)
        if (mounted.current) refresh()
      } else {
        toast.success(resultText(confirmed.length))
        // 从直链进入时，选中的邮件不一定在当前已加载的页中。
        if (mounted.current && ((page?.hasMore && items.length === targets.length)
          || (selectedId && !items.some(item => item.trashId === selectedId)))) refresh()
      }
    } catch (err) {
      if (sameSession()) toast.error((confirmed.length ? resultText(confirmed.length) + ' · ' : '') + errorText(err))
    } finally {
      mutating.current = false
      if (mounted.current) setProgress('')
      if (confirmed.length) publish(kind, confirmed)
    }
  }

  async function previewEmpty() {
    if (mutating.current || filtered || !sameSession()) return
    mutating.current = true
    setProgress(zh ? '正在统计所有邮箱的回收站…' : 'Counting messages across all mailboxes…')
    try {
      const result = await api.previewEmptyTrash()
      if (!mounted.current || !sameSession()) return
      if (!result.count) refresh()
      else setConfirmation({ kind: 'empty', ...result })
    } catch (err) {
      if (mounted.current) toast.error(errorText(err))
    } finally {
      mutating.current = false
      if (mounted.current) setProgress('')
    }
  }

  async function emptyTrash(snapshot: Extract<Confirmation, { kind: 'empty' }>) {
    if (mutating.current || filtered || !sameSession()) return
    mutating.current = true
    setConfirmation(null)
    let next: string | null = snapshot.preview
    let deleted = 0
    try {
      while (next && sameSession()) {
        if (mounted.current) setProgress((zh ? '正在清空' : 'Emptying trash') + ` · ${deleted} / ${snapshot.count}`)
        const result = await api.emptyTrash(next)
        deleted += result.deleted
        next = result.next
      }
      if (sameSession()) toast.success(removedText(deleted))
    } catch (err) {
      if (sameSession()) toast.error((deleted ? removedText(deleted) + ' · ' : '') + errorText(err))
    } finally {
      mutating.current = false
      if (mounted.current) {
        setProgress('')
        refresh()
      }
      if (deleted) publish('purge', [])
    }
  }

  const actions = {
    lang,
    busy: busy || loading,
    onRestore: (rows: TrashEmail[]) => void change('restore', rows),
    onPurge: (rows: TrashEmail[]) => setConfirmation({ kind: 'purge', items: rows }),
  }
  const clearAll = confirmation?.kind === 'empty'
  const deleteCount = confirmation?.kind === 'purge' ? confirmation.items.length : confirmation?.count ?? 0
  const single = confirmation?.kind === 'purge' && deleteCount === 1 ? confirmation.items[0] : null
  const resetLabel = zh ? '清除筛选' : 'Clear filters'
  const searchLabel = zh ? '搜索回收站' : 'Search trash'
  const loadMore = () => {
    if (!mutating.current && page?.hasMore && items.length) void load(items.at(-1)?.trashId)
  }
  const showing = selectedId === null
  return (
    <section className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label={zh ? '回收站' : 'Trash'}>
      {busy && <div role="status" className="flex shrink-0 items-center justify-center gap-2 bg-accent-soft px-3 py-2 text-xs text-accent-ink">
        <Loader2 className="size-3.5 animate-spin" />{progress}
      </div>}
      {!showing && <TrashReader key={selectedId + ':' + revision} trashId={selectedId} now={now}
        onBack={() => onSelect(null)} onUnavailable={onUnavailable} {...actions} />}
      <div className={cn('min-h-0 min-w-0 flex-1 flex-col', showing ? 'flex' : 'hidden')}>
        <div className="shrink-0 space-y-2 border-b border-line px-3 py-2.5 @xl:px-5 @xl:py-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
              {zh ? '已删除邮件' : 'Deleted messages'}
              {page && <span className="rounded-md bg-surface-3 px-1.5 py-px text-[11px] tabular-nums text-fg-2">{page.total}</span>}
            </h2>
            <span className="order-last w-full text-xs text-fg-2 @4xl:order-none @4xl:w-auto">
              {zh ? `新删除的邮件保留 ${retentionDays} 天，临时邮箱到期会提前清除。`
                : `Newly deleted messages stay for ${retentionDays} ${retentionDays === 1 ? 'day' : 'days'} or until the mailbox expires.`}
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <Button size="sm" variant="ghost" aria-label={getText(lang, 'refresh')} title={getText(lang, 'refresh')}
                disabled={busy || loading} className="w-8 p-0" onClick={refresh}>
                <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              </Button>
              {!filtered && !selected.length && <Button variant="danger" size="sm" disabled={busy || loading || !page?.total} onClick={previewEmpty}>
                {empty}
              </Button>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative min-w-0 basis-full @2xl:flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-fg-3" />
              <input type="text" className="rc-search-input h-8 w-full rounded-full px-8 text-[13px]" disabled={busy}
                value={input} maxLength={512} placeholder={searchLabel} aria-label={searchLabel}
                onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setInput('') }} />
              {input && <button type="button" aria-label={zh ? '清除搜索' : 'Clear search'} disabled={busy}
                className="absolute right-1 top-1/2 -translate-y-1/2 cursor-pointer rounded-full p-1.5 text-fg-3 hover:bg-surface-3" onClick={() => setInput('')}>
                <X className="size-3.5" />
              </button>}
            </div>
            {(canQueryAccounts || sources.length > 1) && <TrashMailboxFilter lang={lang} accounts={sources}
              remote={canQueryAccounts && hasMoreAccounts} disabled={busy} value={mailbox} onChange={setMailbox} />}
            <Select<'all' | 0 | 1> value={type} onChange={setType} disabled={busy} className="h-8 gap-2 rounded-full text-xs"
              options={[
                { value: 'all', label: zh ? '全部类型' : 'All types' },
                { value: 0, label: zh ? '收件' : 'Received' },
                { value: 1, label: zh ? '发件' : 'Sent' },
              ]} />
            {filtered && <Button size="sm" disabled={busy} variant="ghost" onClick={resetFilters}>{resetLabel}</Button>}
          </div>
        </div>
        {!!items.length && (
          <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface/35 px-3 py-1 @2xl:px-5">
            <Checkbox checked={allSelected} indeterminate={!!selected.length && !allSelected} disabled={busy || !available.length}
              label={<span className="text-xs text-fg-2">{selected.length ? (zh ? `已选 ${selected.length}` : `${selected.length} selected`)
                : (zh ? '全选已加载' : 'Select loaded')}</span>}
              onChange={check => setChecked(new Set(check ? available.map(item => item.trashId) : []))} />
            {selected.length ? <div className="ml-auto flex gap-1.5"><TrashButtons {...actions} items={selected} /></div> :
              <span className="ml-auto text-[11.5px] text-fg-3">{zh ? '按删除时间倒序' : 'Recently deleted first'}</span>}
          </div>
        )}
        <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto" aria-busy={loading}>
          {items.length ? <>
            <WindowedRows items={items} estimate={71}>{item =>
              <TrashRow key={item.trashId} item={item} checked={checked.has(item.trashId)}
                onCheck={() => toggle(item.trashId)} onOpen={() => onSelect(item.trashId)} now={now} {...actions} />
            }</WindowedRows>
            {error ? <div role="alert" className="flex flex-wrap items-center justify-center gap-2 p-3 text-xs text-fg-2">
              {error}<Button size="sm" onClick={loadMore}>{retry}</Button>
            </div> : <MailListFooter lang={lang} shown={items.length} total={page?.total ?? null}
              hasMore={!!page?.hasMore} loading={loading || busy} autoLoad={showing && !busy} onLoadMore={loadMore} />}
          </> : error ? (
            <div role="alert"><EmptyState title={zh ? '回收站加载失败' : 'Could not load trash'} icon={<AlertCircle className="size-6" />}
              description={error} action={<Button size="sm" onClick={refresh}>{retry}</Button>} /></div>
          ) : !page || loading ? <LoadingBlock /> : (
            <EmptyState icon={filtered ? <Search className="size-6" /> : <Trash2 className="size-6" />}
              title={filtered ? (zh ? '没有符合条件的邮件' : 'No matching messages') : (zh ? '回收站是空的' : 'Trash is empty')}
              description={!filtered ? (zh ? '删除的邮件会暂时保存在这里。' : 'Deleted messages appear here temporarily.') : undefined}
              action={filtered && <Button size="sm" onClick={resetFilters}>{resetLabel}</Button>} />
          )}
        </div>
      </div>
      <Modal open={Boolean(confirmation)} onOpenChange={open => { if (!open) setConfirmation(null) }}
        icon={<Trash2 className="size-5" />} maxWidth="max-w-sm"
        title={clearAll ? (zh ? '清空所有邮箱的回收站？' : 'Empty trash for all mailboxes?') :
          (zh ? `永久删除 ${deleteCount} 封邮件？` : `Permanently delete ${messageCount(deleteCount)}?`)}
        description={zh ? `将永久删除${clearAll ? '所有邮箱回收站中的' : '选中的'} ${deleteCount} 封邮件及其附件。此操作无法撤销。`
          : `${messageCount(deleteCount)} and all associated attachments will be deleted forever. This cannot be undone.`}>
        {single && <div className="mb-4 rounded-xl bg-surface-2 px-3 py-2 text-xs">
          <div className="truncate font-medium text-fg">{single.subject || getText(lang, 'noSubject')}</div>
          <div className="mt-1 truncate text-fg-2">{single.accountEmail}</div>
        </div>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmation(null)}>{zh ? '取消' : 'Cancel'}</Button>
          <Button variant="danger" disabled={busy || !deleteCount} onClick={() => {
            if (confirmation?.kind === 'empty') void emptyTrash(confirmation)
            else if (confirmation) void change('purge', confirmation.items)
          }}>{clearAll ? empty : forever}</Button>
        </div>
      </Modal>
    </section>
  )
}
