import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Mail, Search } from 'lucide-react'
import { api, type AccountItem } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { Button, Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from '../ui'

export type TrashMailbox = Pick<AccountItem, 'accountId' | 'email'> & { name?: string }

interface Props {
  lang: Lang
  accounts: TrashMailbox[]
  remote: boolean
  disabled: boolean
  value: TrashMailbox | null
  onChange: (account: TrashMailbox | null) => void
}

/** 回收站不改变工作台选中的邮箱，邮箱搜索也使用独立游标。 */
export function TrashMailboxFilter({ lang, accounts, remote, disabled, value, onChange }: Props) {
  const zh = lang === 'zh'
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [page, setPage] = useState<{ query: string; list: AccountItem[]; more: boolean }>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const request = useRef<AbortController | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const query = input.trim()
  const all = zh ? '全部邮箱' : 'All mailboxes'
  const placeholder = zh ? '搜索来源邮箱' : 'Search mailboxes'
  const load = useCallback(async (previous: AccountItem[] = []) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailed(false)
    try {
      const result = await api.getAccounts(previous.at(-1) ?? null, 0, controller.signal, { q: query, suggest: 1 })
      if (!controller.signal.aborted) setPage({ query, list: [...previous, ...result.list], more: result.more })
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (request.current === controller) setBusy(false)
    }
  }, [query])

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => search.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => {
    if (!open || !remote) return
    setBusy(true)
    setFailed(false)
    const timer = window.setTimeout(() => void load(), query ? 220 : 0)
    return () => {
      window.clearTimeout(timer)
      request.current?.abort()
      request.current = null
    }
  }, [open, remote, query, load])

  const result = remote && page?.query === query ? page : null
  const list = useMemo(() => {
    if (result) return result.list
    const q = query.toLowerCase()
    return accounts.filter(acc => !q || acc.email.toLowerCase().includes(q) || acc.name?.toLowerCase().includes(q))
  }, [result, accounts, query])

  return (
    <Dropdown open={open} onOpenChange={next => {
      setOpen(next)
      if (!next) {
        setInput('')
        setPage(undefined)
      }
    }}>
      <DropdownTrigger asChild disabled={disabled}>
        <button type="button" className="rc-pill-btn h-8 min-w-0 max-w-full gap-1.5 px-3 text-xs"
          aria-label={(zh ? '来源邮箱，' : 'Mailbox, ') + (value?.email || all)}>
          <Mail className="size-3.5 shrink-0 text-fg-3" />
          <span className="max-w-48 truncate">{value?.email || all}</span>
          <ChevronDown className="size-3.5 shrink-0 text-fg-3" />
        </button>
      </DropdownTrigger>
      <DropdownContent align="start" className="flex max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] w-[min(19rem,90vw)] flex-col">
        <div className="relative shrink-0 px-1 pb-1">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 size-3.5 text-fg-3" />
          <input ref={search} value={input} maxLength={254} placeholder={placeholder} aria-label={placeholder}
            className="h-9 w-full rounded-xl bg-surface-2/75 pl-8 pr-2 text-[13px] text-fg outline-none focus:ring-1 focus:ring-accent/40"
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' || e.key === 'Tab' || e.key === 'ArrowDown') return
              e.stopPropagation()
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && list.length) {
                e.preventDefault()
                onChange(list[0])
                setOpen(false)
                setInput('')
                setPage(undefined)
              }
            }} />
        </div>
        <div className="min-h-0 overflow-y-auto">
          <DropdownItem onSelect={() => onChange(null)}><span className="flex-1">{all}</span>
            {!value && <Check className="size-4 text-accent" />}
          </DropdownItem>
          {list.map(acc => <DropdownItem key={acc.accountId} onSelect={() => onChange(acc)}>
            <span className="min-w-0 flex-1 truncate" title={acc.email}>{acc.email}</span>
            {value?.accountId === acc.accountId && <Check className="size-4 shrink-0 text-accent" />}
          </DropdownItem>)}
          {remote && (failed || busy || result?.more) ? (
            <Button size="sm" variant="ghost" className="w-full" disabled={busy} onClick={() => void load(result?.list)}>
              {failed ? (zh ? '邮箱加载失败，重试' : 'Could not load mailboxes. Retry') :
                getText(lang, busy ? 'loadingMore' : 'loadMore')}
            </Button>
          ) : !list.length && <div className="py-3 text-center text-xs text-fg-3">{getText(lang, 'noMailboxMatch')}</div>}
        </div>
      </DropdownContent>
    </Dropdown>
  )
}
