import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, type AccountItem } from '@/lib/api'

export function useMailboxes(primary: AccountItem, activeId: number, enabled: boolean, kind: string, search: string) {
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), search.trim() ? 240 : 0)
    return () => window.clearTimeout(timer)
  }, [search])
  const [accounts, setAccounts] = useState([primary])
  const [accountsLoaded, setAccountsLoaded] = useState(false)
  const [more, setMore] = useState(false)
  const [focusedOutsidePage, setFocusedOutsidePage] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selectAll, setSelectAll] = useState(false)
  const [failed, setFailed] = useState(false)
  const [remaining, setRemaining] = useState({ all: 0, temp: 0 })
  const pendingAccountDeletesRef = useRef(new Map<number, { acc: AccountItem; index: number }>())
  const focus = useRef(activeId)
  focus.current = activeId
  const cursor = useRef<AccountItem | null>(null)
  const request = useRef<AbortController | null>(null)
  const extra = useRef<number | undefined>(undefined)

  const loadAccounts = useCallback(async (append = false) => {
    if (!enabled) {
      setAccountsLoaded(true)
      return
    }
    if (append && (request.current || !cursor.current)) return
    if (!append) cursor.current = null
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailed(false)
    try {
      const page = await api.getAccounts(append ? cursor.current : null, focus.current, controller.signal, { kind, q: query })
      if (controller.signal.aborted) return
      const { list, selected, counts } = page
      cursor.current = page.more ? list.at(-1)! : null
      if (!append) {
        extra.current = selected?.accountId
        setFocusedOutsidePage(Boolean(selected))
      } else if (list.some(a => a.accountId === extra.current)) {
        setFocusedOutsidePage(false)
      }
      const added = append ? list.filter(a => a.accountId !== extra.current) : selected ? [...list, selected] : list
      const temp = added.filter(a => a.expireTime).length
      setRemaining(prev => {
        const total = counts ?? prev
        return page.more || query || kind !== 'all'
          ? { all: Math.max(0, total.all - added.length), temp: Math.max(0, total.temp - temp) }
          : { all: 0, temp: 0 }
      })
      const visible = added.filter(a => !pendingAccountDeletesRef.current.has(a.accountId))
      setAccounts(prev => {
        if (!append) return visible.length || counts ? visible : [primary]
        const known = new Set(prev.map(a => a.accountId))
        return [...prev, ...visible.filter(a => !known.has(a.accountId))]
      })
      setMore(page.more)
      setAccountsLoaded(true)
    } catch (err) {
      if (!controller.signal.aborted) {
        setFailed(true)
        toast.error(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }, [enabled, primary, kind, query])

  useEffect(() => {
    setSelectAll(false)
    void loadAccounts()
    return () => request.current?.abort()
  }, [loadAccounts])

  // “全选”是唯一需要主动翻完匹配页的操作，可在加载过程中取消。
  useEffect(() => {
    if (selectAll && more && !busy && !failed && query === search.trim()) void loadAccounts(true)
  }, [selectAll, more, busy, failed, query, search, loadAccounts])

  // 从草稿、回复、地址栏或远程发件人选择器定位未加载的邮箱。
  const [resolved, setResolved] = useState<number | null>(null)
  const missing = enabled && accountsLoaded && activeId !== primary.accountId && !accounts.some(a => a.accountId === activeId)
  useEffect(() => {
    if (!missing || busy || activeId === resolved) return
    const controller = new AbortController()
    void api.getAccounts(null, activeId, controller.signal, { lookup: 1 }).then(page => {
      if (controller.signal.aborted) return
      if (page.list[0]) {
        const item = page.list[0]
        setFocusedOutsidePage(true)
        setAccounts(prev => prev.some(a => a.accountId === activeId) ? prev : [...prev, item])
        setRemaining(prev => ({ all: Math.max(0, prev.all - 1), temp: Math.max(0, prev.temp - Number(Boolean(item.expireTime))) }))
      } else setResolved(activeId)
    }).catch(() => { if (!controller.signal.aborted) setResolved(activeId) })
    return () => controller.abort()
  }, [activeId, resolved, missing, busy])

  return { accounts, setAccounts, accountsLoaded, loadAccounts, pendingAccountDeletesRef, selectAll, setSelectAll,
    restoring: missing && activeId !== resolved, remaining, more, busy: busy || query !== search.trim(), failed,
    focusedOutsidePage, retry: () => loadAccounts(Boolean(cursor.current)) }
}
