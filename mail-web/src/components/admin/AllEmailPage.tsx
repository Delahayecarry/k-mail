import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownWideNarrow,
  AtSign,
  CircleUser,
  Copy,
  Eraser,
  Loader2,
  Mail,
  MoreHorizontal,
  Paperclip,
  RotateCw,
  Search,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { toastCopied } from '@/lib/toast'
import { ApiError, http } from '@/lib/api'
import {
  Button, Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownSub,
  DropdownSubContent, DropdownSubTrigger, DropdownTrigger,
} from '@/components/ui'
import { cn, copyToClipboard, formatEmailTime, formatFullDate } from '@/lib/utils'
import {
  Checkbox,
  EmptyState,
  IconAction,
  LoadingBlock,
  PageShell,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TableState,
  pick,
  useConfirm,
  type AdminPageProps,
} from './kit'
import { createAllEmailRealtime } from './all-email/realtime'
import { Highlight, recipientAddresses, StatusBadges, type AdminEmail, type AllEmailListResp } from './all-email/shared'
import { canPullLatest, listParams, useMailFilters, withTerm, type SearchField } from './all-email/filters'
import { ActiveFilters, MailFilterBar } from './all-email/MailFilterBar'
import { ClearEmailModal } from './all-email/ClearEmailModal'
import { EmailDrawer } from './all-email/EmailDrawer'
import { translateAnyEmail } from '@/lib/translate'
import { getMailInsight } from '@/lib/mail-insight'
import { linkSourceOf } from '@/lib/link-guard'
import { LinkChip } from '@/components/MailTable'
import { WindowedRows } from '../workspace/WindowedRows'
import { shareRealtime } from '@/lib/tab-sync'

const DICT = {
  zh: {
    title: '全部邮件',
    desc: '查看与管理全站所有用户收发的邮件',
    refresh: '刷新',
    clean: '批量清理',
    live: '实时更新',
    connecting: '正在连接',
    liveOff: '自动刷新已关闭',
    livePaused: '筛选中，手动刷新',
    search: '搜索',
    clearSearch: '清除当前关键词',
    searchBy: '按{field}搜索',
    fieldHint: '切换字段可叠加筛选',
    fAny: '综合搜索',
    anyPlaceholder: '主题、发件人、收发地址或验证码',
    fSubject: '主题',
    fSender: '发件人',
    fSenderAddress: '发件地址',
    fRecipientAddress: '收件地址',
    fUser: '所属用户',
    fAccount: '邮箱地址',
    fContent: '正文',
    sAll: '全部状态',
    sReceive: '已接收',
    sUnread: '未读来信',
    sSend: '已发送',
    sDelete: '已删除',
    sNoone: '无人收件',
    sForward: '转发邮件',
    delivery: '投递结果',
    hasCode: '含验证码',
    hasAttachment: '含附件',
    combined: '组合筛选',
    combinedHint: '同时满足所有条件，匹配方式适用于全部文本字段。',
    apply: '应用筛选',
    clear: '清空',
    removeFilter: '移除筛选：{filter}',
    sortDesc: '最新在前',
    sortAsc: '最早在前',
    allTime: '不限时间',
    today: '今天',
    yesterday: '昨天',
    lastWeek: '近 7 天',
    lastMonth: '近 30 天',
    thisMonth: '本月',
    customDate: '自定义日期',
    rangeHint: '按本地日期，包含起止两天。可只选开始或结束日期。',
    dateFrom: '开始日期',
    dateTo: '结束日期',
    rangeTo: '至',
    reset: '重置',
    count: '共 {n} 封',
    selectAll: '全选',
    selectLoaded: '全选已加载',
    selectFirst: '选前 {n} 封',
    selected: '已选 {n} 封',
    maxSelect: '单次最多选择 95 封',
    deleteSelected: '删除',
    clearSelection: '取消选择',
    colStatus: '状态',
    colFrom: '发件人',
    colSubject: '主题',
    colTo: '收件人',
    colUser: '所属用户',
    colTime: '时间',
    noSubject: '(无主题)',
    codeTag: '验证码',
    copied: '已复制',
    copyFail: '复制失败',
    copyCode: '复制验证码',
    searchUser: '按此用户筛选',
    searchAccount: '按此邮箱筛选',
    searchSender: '按此发件人筛选',
    searchAddress: '按此发件地址筛选',
    searchRecipient: '按此收件地址筛选',
    more: '更多操作',
    delete: '删除',
    delOneConfirm: '确定要永久删除这封邮件吗？',
    delManyConfirm: '确定要永久删除选中的 {n} 封邮件吗？',
    delDesc: '邮件及其附件将被永久删除，无法恢复。',
    delSuccess: '删除成功',
    empty: '没有找到邮件',
    loadFailed: '邮件列表加载失败',
    retry: '重新加载',
    noMore: '没有更多了',
    loadMore: '加载更多',
    stReceived: '已接收',
    stSent: '已发送',
    stDelivered: '已送达',
    stBounced: '已退回',
    stComplained: '被投诉',
    stDelayed: '延迟',
    stSaving: '保存中',
    stNoone: '无人收件',
    stFailed: '发送失败',
    stDeleted: '已删除',
    noUser: '无归属用户',
    cleanTitle: '批量清理邮件',
    cleanDesc: '按条件永久删除全站匹配的邮件，多个条件同时满足才会删除。',
    cSendName: '发件人名称',
    cSubject: '主题',
    cSendEmail: '发件地址',
    cToEmail: '收件地址',
    cRange: '邮件时间',
    cRangeHint: '按本地日期，包含起止两天',
    cMatch: '匹配方式',
    cMatchHint: '作用于上方的文本条件',
    mEq: '完全相等',
    mLeft: '前缀匹配',
    mInclude: '包含',
    cSubmit: '永久删除',
    cPreview: '预览清理范围',
    cBack: '返回修改',
    cAllDates: '不限日期',
    cEmpty: '请至少填写一个清理条件',
    cancel: '取消',
    cleanConfirm: '全站共有 {n} 封邮件符合条件',
    cleanSuccess: '已永久删除 {n} 封邮件',
    cleanProgress: '已删除 {n} 封',
    cleanInterrupted: '清理中断，已确认删除 {n} 封邮件。请重新预览剩余范围。',
    rangeInvalid: '结束日期不能早于开始日期',
    rangeIncomplete: '请同时选择开始与结束日期',
    detailTitle: '邮件详情',
    close: '关闭',
    notFound: '邮件不存在或已被删除',
  },
  en: {
    title: 'All mail',
    desc: 'Browse and manage every message sent or received across the site',
    refresh: 'Refresh',
    clean: 'Bulk cleanup',
    live: 'Live',
    connecting: 'Connecting',
    liveOff: 'Auto refresh off',
    livePaused: 'Filtered · manual refresh',
    search: 'Search',
    clearSearch: 'Clear current keyword',
    searchBy: 'Search by {field}',
    fieldHint: 'Switch fields to combine filters',
    fAny: 'General',
    anyPlaceholder: 'Subject, sender, addresses or code',
    fSubject: 'Subject',
    fSender: 'Sender name',
    fSenderAddress: 'From address',
    fRecipientAddress: 'To address',
    fUser: 'Owner',
    fAccount: 'Mailbox',
    fContent: 'Body',
    sAll: 'All statuses',
    sReceive: 'Received',
    sUnread: 'Unread',
    sSend: 'Sent',
    sDelete: 'Deleted',
    sNoone: 'No recipient',
    sForward: 'Forwarded',
    delivery: 'Delivery status',
    hasCode: 'With code',
    hasAttachment: 'Attachment',
    combined: 'Filters',
    combinedHint: 'All filters must match. The match mode applies to all text fields.',
    apply: 'Apply filters',
    clear: 'Clear',
    removeFilter: 'Remove filter: {filter}',
    sortDesc: 'Newest first',
    sortAsc: 'Oldest first',
    allTime: 'Any time',
    today: 'Today',
    yesterday: 'Yesterday',
    lastWeek: 'Last 7 days',
    lastMonth: 'Last 30 days',
    thisMonth: 'This month',
    customDate: 'Custom dates',
    rangeHint: 'Local dates, both days inclusive. You can leave either date blank.',
    dateFrom: 'Start date',
    dateTo: 'End date',
    rangeTo: 'to',
    reset: 'Reset',
    count: '{n} messages',
    selectAll: 'Select all',
    selectLoaded: 'Select loaded',
    selectFirst: 'Select first {n}',
    selected: '{n} selected',
    maxSelect: 'You can select up to 95 at a time',
    deleteSelected: 'Delete',
    clearSelection: 'Clear selection',
    colStatus: 'Status',
    colFrom: 'From',
    colSubject: 'Subject',
    colTo: 'To',
    colUser: 'Owner',
    colTime: 'Time',
    noSubject: '(No subject)',
    codeTag: 'Code',
    copied: 'Copied',
    copyFail: 'Copy failed',
    copyCode: 'Copy code',
    searchUser: 'Filter by owner',
    searchAccount: 'Filter by mailbox',
    searchSender: 'Filter by sender name',
    searchAddress: 'Filter by sender address',
    searchRecipient: 'Filter by recipient address',
    more: 'More actions',
    delete: 'Delete',
    delOneConfirm: 'Permanently delete this message?',
    delManyConfirm: 'Permanently delete {n} selected messages?',
    delDesc: 'The messages and their attachments will be removed permanently.',
    delSuccess: 'Deleted',
    empty: 'No messages found',
    loadFailed: 'Could not load messages',
    retry: 'Retry',
    noMore: 'No more messages',
    loadMore: 'Load more',
    stReceived: 'Received',
    stSent: 'Sent',
    stDelivered: 'Delivered',
    stBounced: 'Bounced',
    stComplained: 'Complained',
    stDelayed: 'Delayed',
    stSaving: 'Saving',
    stNoone: 'No recipient',
    stFailed: 'Failed',
    stDeleted: 'Deleted',
    noUser: 'No owner',
    cleanTitle: 'Bulk cleanup',
    cleanDesc: 'Permanently delete messages site-wide that match all of the conditions below.',
    cSendName: 'Sender name',
    cSubject: 'Subject',
    cSendEmail: 'Sender address',
    cToEmail: 'Recipient address',
    cRange: 'Message dates',
    cRangeHint: 'Local dates, both days inclusive',
    cMatch: 'Match mode',
    cMatchHint: 'Applies to the text conditions above',
    mEq: 'Exact',
    mLeft: 'Starts with',
    mInclude: 'Contains',
    cSubmit: 'Delete permanently',
    cPreview: 'Preview cleanup',
    cBack: 'Edit filters',
    cAllDates: 'All dates',
    cEmpty: 'Enter at least one cleanup filter',
    cancel: 'Cancel',
    cleanConfirm: 'Matching messages across the site ({n})',
    cleanSuccess: 'Permanently deleted {n} messages',
    cleanProgress: 'Deleted {n} messages',
    cleanInterrupted: 'Cleanup stopped. Confirmed {n} deletions. Preview the remaining matches again.',
    rangeInvalid: 'End date cannot be earlier than start date',
    rangeIncomplete: 'Pick both a start and an end date',
    detailTitle: 'Message details',
    close: 'Close',
    notFound: 'This message no longer exists',
  },
}

export type AllEmailT = (key: keyof typeof DICT.zh) => string

// 跨用户汇总时 HTML 模板占比高，缩小首屏和滚动分页；实时补拉仍按服务端 50 封的游标协议。
const PAGE_SIZE = 25
const MAX_SELECT = 95

export default function AllEmailPage({ lang, config, hasPerm, user }: AdminPageProps) {
  const tt = useMemo(() => pick(lang, DICT), [lang]) as AllEmailT
  const { confirm, confirmElement } = useConfirm(lang)
  const canDelete = hasPerm('all-email:delete')

  const controls = useMailFilters()
  const { filters: search, getDraft, apply, toggleSort } = controls
  const { terms, timeSort } = search

  const [items, setItems] = useState<AdminEmail[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [freshIds, setFreshIds] = useState<Set<number>>(new Set())
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [wsConnected, setWsConnected] = useState(false)

  // 详情抽屉
  const [openRow, setOpenRow] = useState<AdminEmail | null>(null)
  const [detail, setDetail] = useState<AdminEmail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const fullCache = useRef(new Map<number, AdminEmail>())
  const detailReq = useRef(0)
  const detailController = useRef<AbortController | null>(null)
  const listController = useRef<AbortController | null>(null)
  const pulling = useRef(false)
  const pullPending = useRef(false)
  const scheduleRef = useRef<() => void>(() => {})

  const itemsRef = useRef(items)
  itemsRef.current = items
  const searchRef = useRef(search)
  searchRef.current = search
  const hasMoreRef = useRef(hasMore)
  hasMoreRef.current = hasMore
  const loadingRef = useRef(loading)
  loadingRef.current = loading
  const seqRef = useRef(0)
  const loadingMoreRef = useRef(false)
  const firstLoadRef = useRef(true)
  const latestIdRef = useRef<number | null>(null)
  const realtimeRef = useRef<ReturnType<typeof createAllEmailRealtime> | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  /* ---------------------------- 列表加载 ---------------------------- */

  const load = useCallback(async (reset: boolean) => {
    if (!reset && (loadingMoreRef.current || !hasMoreRef.current || firstLoadRef.current || loadingRef.current)) return
    const seq = reset ? ++seqRef.current : seqRef.current
    const s = searchRef.current
    const cursor = reset ? 0 : itemsRef.current[itemsRef.current.length - 1]?.emailId ?? 0

    if (reset) {
      listController.current?.abort()
      listController.current = new AbortController()
      fullCache.current.clear()
      setLoadError(null)
      setLoading(true)
      loadingRef.current = true
    } else {
      loadingMoreRef.current = true
      setLoadingMore(true)
    }

    try {
      const data = await http.get<AllEmailListResp>('/allEmail/list', {
        emailId: cursor,
        size: PAGE_SIZE,
        summary: 1,
        skipMeta: reset ? undefined : 1,
        ...listParams(s),
      }, listController.current?.signal)
      if (seq !== seqRef.current) return
      const list = data?.list || []
      if (reset) {
        setItems(list)
        setSelected(new Set())
      } else {
        setItems((prev) => {
          const ids = new Set(prev.map((e) => e.emailId))
          return [...prev, ...list.filter((e) => !ids.has(e.emailId))]
        })
      }
      const more = list.length >= PAGE_SIZE && (!reset || data.total == null || data.total > list.length)
      setHasMore(more)
      hasMoreRef.current = more
      if (reset) {
        setTotal(Number(data?.total) || 0)
        latestIdRef.current = canPullLatest(s) ? (s.timeSort ? data.latestEmail : list[0])?.emailId ?? 0 : null
      }
      firstLoadRef.current = false
    } catch (err) {
      if (seq !== seqRef.current || listController.current?.signal.aborted) return
      const message = (err as Error).message
      if (reset && firstLoadRef.current) {
        // 新筛选失败时不能展示旧范围的邮件，也不能误报为空收件箱。
        setLoadError(message)
        setItems([])
        setTotal(0)
        setSelected(new Set())
        setHasMore(false)
        hasMoreRef.current = false
        latestIdRef.current = null
      } else {
        toast.error(message)
      }
    } finally {
      if (reset) {
        if (seq === seqRef.current) {
          setLoading(false)
          loadingRef.current = false
          if (pullPending.current) scheduleRef.current()
        }
      } else {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [])

  useEffect(() => {
    firstLoadRef.current = true
    setSelected(prev => prev.size ? new Set() : prev)
    void load(true)
    return () => {
      seqRef.current++
      listController.current?.abort()
    }
  }, [search, load])
  useEffect(() => () => detailController.current?.abort(), [])

  // 滚动到底部自动加载更多
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasMore || loading) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void load(false)
      },
      { rootMargin: '0px 0px 400px 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [items.length, hasMore, loading, load])

  // 删除后列表不足一页时补齐
  const refillIfNeeded = useCallback(() => {
    window.setTimeout(() => {
      if (itemsRef.current.length < PAGE_SIZE && hasMoreRef.current) void load(false)
    }, 0)
  }, [load])

  /* ---------------------------- 实时新邮件 ---------------------------- */

  const pullLatest = useCallback(async () => {
    const latestId = latestIdRef.current
    if (pulling.current || firstLoadRef.current || loadingRef.current) {
      pullPending.current = true
      return
    }
    pullPending.current = false
    if (latestId === null) return
    const s = searchRef.current
    if (!canPullLatest(s)) return
    const curSort = s.timeSort
    const curSeq = seqRef.current
    pulling.current = true
    try {
      const list = await http.get<AdminEmail[]>('/allEmail/latest', {
        emailId: latestId, forward: 1, summary: 1,
      }, listController.current?.signal)
      if (!list?.length) return
      if (searchRef.current !== s || seqRef.current !== curSeq) return

      const cursor = Math.max(...list.map(e => e.emailId))
      if (cursor <= latestId) return
      latestIdRef.current = cursor
      if (list.length === 50) pullPending.current = true

      const existing = new Set(itemsRef.current.map((e) => e.emailId))
      const incoming = list.filter((e) => !existing.has(e.emailId))
      if (!incoming.length) return

      const canAppend = !hasMoreRef.current
      setItems((prev) => {
        const next = [...prev]
        if (curSort) {
          if (canAppend) {
            next.push(...[...incoming].sort((a, b) => a.emailId - b.emailId))
          }
          return next
        }
        for (const e of [...incoming].sort((a, b) => b.emailId - a.emailId)) {
          if (next.some((x) => x.emailId === e.emailId)) continue
          const idx = next.findIndex((x) => x.emailId < e.emailId)
          if (idx !== -1) next.splice(idx, 0, e)
          else if (canAppend) next.push(e)
        }
        return next
      })
      setTotal((n) => n + incoming.length)

      const ids = incoming.map((e) => e.emailId)
      setFreshIds((prev) => new Set([...prev, ...ids]))
      window.setTimeout(() => {
        setFreshIds((prev) => {
          const next = new Set(prev)
          ids.forEach((id) => next.delete(id))
          return next
        })
      }, 2500)
    } catch (err) {
      if (seqRef.current !== curSeq) return
      if (err instanceof ApiError && (err.code === 401 || err.code === 403)) {
        realtimeRef.current?.stop()
      }
      console.error(err)
    } finally {
      pulling.current = false
      if (pullPending.current) scheduleRef.current()
    }
  }, [])

  const autoRefresh = Number(config.autoRefresh) !== 1 && canPullLatest(search)

  useEffect(() => {
    if (!autoRefresh) {
      setWsConnected(false)
      return
    }
    let pullTimer: number | null = null
    // 短时间内多条推送合并成一次补拉
    const schedulePull = () => {
      if (pullTimer) return
      pullTimer = window.setTimeout(() => {
        pullTimer = null
        void pullLatest()
      }, 150)
    }
    scheduleRef.current = schedulePull
    const client = createAllEmailRealtime()
    const stop = shareRealtime(`admin:${user.userId}`, {
      enabled: true, onMail: schedulePull, onResume: schedulePull, onStatusChange: setWsConnected,
    }, options => {
      realtimeRef.current = client
      client.start({ onMessage: () => options.onMail({}), onReconnect: () => options.onResume?.(), onStatusChange: options.onStatusChange })
      return client.stop
    })
    return () => {
      scheduleRef.current = () => {}
      if (pullTimer) window.clearTimeout(pullTimer)
      stop()
      realtimeRef.current = null
    }
  }, [autoRefresh, pullLatest, user.userId])

  /* ---------------------------- 筛选 ---------------------------- */

  const quickSearch = (field: SearchField, value: string) => {
    apply(withTerm(getDraft(), field, value), field)
  }

  const refresh = () => {
    const current = getDraft()
    if (current !== search) {
      apply(current)
      return
    }
    void load(true)
    realtimeRef.current?.retryNow()
  }

  /* ---------------------------- 选择 ---------------------------- */

  const toggleOne = (id: number) => {
    if (!selected.has(id) && selected.size >= MAX_SELECT) {
      toast.info(tt('maxSelect'))
      return
    }
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const visibleSelectedCount = items.filter((e) => selected.has(e.emailId)).length
  const allChecked = items.length > 0 && (visibleSelectedCount === items.length || visibleSelectedCount >= MAX_SELECT)
  const someChecked = visibleSelectedCount > 0 && !allChecked

  const toggleAll = (next: boolean) => {
    if (!next) {
      setSelected(new Set())
      return
    }
    setSelected(new Set(items.slice(0, MAX_SELECT).map((e) => e.emailId)))
  }

  const selectAllLabel = items.length > MAX_SELECT
    ? tt('selectFirst').replace('{n}', String(MAX_SELECT))
    : tt(hasMore ? 'selectLoaded' : 'selectAll')
  const selectAllProps = {
    checked: allChecked,
    indeterminate: someChecked,
    disabled: !items.length || loading,
    onChange: toggleAll,
  }

  /* ---------------------------- 删除 ---------------------------- */

  const removeLocal = (ids: number[]) => {
    const set = new Set(ids)
    setItems((prev) => prev.filter((e) => !set.has(e.emailId)))
    setSelected((prev) => {
      const next = new Set(prev)
      ids.forEach((id) => next.delete(id))
      return next
    })
    setTotal((n) => Math.max(0, n - ids.length))
    ids.forEach((id) => fullCache.current.delete(id))
    refillIfNeeded()
  }

  const deleteEmails = async (ids: number[]) => {
    if (!ids.length) return false
    const ok = await confirm({
      title: ids.length === 1 ? tt('delOneConfirm') : tt('delManyConfirm').replace('{n}', String(ids.length)),
      description: tt('delDesc'),
      confirmText: tt('delete'),
      danger: true,
    })
    if (!ok) return false
    try {
      await http.delete('/allEmail/delete', { emailIds: ids.join(',') })
      toast.success(tt('delSuccess'))
      removeLocal(ids)
      return true
    } catch (err) {
      toast.error((err as Error).message)
      return false
    }
  }

  /* ---------------------------- 详情 ---------------------------- */

  const openEmail = async (row: AdminEmail) => {
    const id = row.emailId
    detailController.current?.abort()
    const req = ++detailReq.current
    setOpenRow(row)
    const cached = fullCache.current.get(id)
    if (cached && (!cached.remoteImages || cached.remoteImages.expiresAt > Date.now() + 5000)) {
      setDetail({ ...row, ...cached })
      setDetailLoading(false)
      return
    }
    setDetail(null)
    setDetailLoading(true)
    try {
      detailController.current = new AbortController()
      const data = await http.get<AllEmailListResp>('/allEmail/list', {
        detailId: id,
        skipMeta: 1,
        size: 1,
        full: 1,
        timeSort: 0,
        type: 'all',
      }, detailController.current.signal)
      if (req !== detailReq.current) return
      const full = data?.list?.[0]
      if (full && full.emailId === id) {
        const merged = { ...row, ...full, summaryOnly: false, attList: full.attList || [] }
        if (fullCache.current.size >= 12) fullCache.current.delete(fullCache.current.keys().next().value!)
        fullCache.current.set(id, merged)
        setDetail(merged)
      } else {
        setDetail(null)
      }
    } catch (err) {
      if (req === detailReq.current) toast.error((err as Error).message)
    } finally {
      if (req === detailReq.current) setDetailLoading(false)
    }
  }

  const closeDetail = () => {
    detailReq.current++
    detailController.current?.abort()
    setOpenRow(null)
    setDetail(null)
    setDetailLoading(false)
  }

  const onRowClick = (row: AdminEmail) => {
    const sel = window.getSelection()
    if (sel && sel.toString().trim()) return
    // 已有勾选时，点击行切换勾选（与旧版一致）
    if (selected.size > 0) {
      toggleOne(row.emailId)
      return
    }
    void openEmail(row)
  }

  const copyCode = async (code: string) => {
    const ok = await copyToClipboard(code)
    if (ok) toastCopied(`${tt('copied')}: ${code}`)
    else toast.error(tt('copyFail'))
  }

  /* ---------------------------- 渲染 ---------------------------- */

  const colCount = 7
  const nextSortLabel = tt(timeSort ? 'sortDesc' : 'sortAsc')
  const senderKeyword = terms.senderAddress || terms.account || terms.any
  const recipientKeyword = terms.recipientAddress || terms.account || terms.any

  const renderRecipients = (addresses: string[]) => {
    const match = recipientKeyword && addresses.find(address => address.toLowerCase().includes(recipientKeyword.toLowerCase()))
    return <>
      <span className="truncate" title={addresses.join(', ')}>
        <Highlight text={match || addresses[0] || '—'} keyword={recipientKeyword} />
      </span>
      {addresses.length > 1 && <span className="shrink-0 text-xs text-fg-3">+{addresses.length - 1}</span>}
    </>
  }

  const rowMenu = (row: AdminEmail, recipients: string[], mobile = false) => {
    const mailbox = Number(row.type) === 0 ? row.toEmail : row.sendEmail
    return (
      <Dropdown open={mobile ? undefined : menuFor === row.emailId}
        onOpenChange={mobile ? undefined : open => setMenuFor(open ? row.emailId : null)}>
        <DropdownTrigger asChild>
          <button type="button" title={tt('more')} aria-label={tt('more')}
            className="cursor-pointer rounded-full p-1.5 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg">
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownTrigger>
        <DropdownContent>
          {row.code && <>
            <DropdownItem onSelect={() => void copyCode(row.code)}>
              <Copy className="size-4 text-fg-3" />{tt('copyCode')}
            </DropdownItem>
            <DropdownSeparator />
          </>}
          {row.sendEmail && <DropdownItem onSelect={() => quickSearch('senderAddress', row.sendEmail)}>
            <AtSign className="size-4 text-fg-3" />{tt('searchAddress')}
          </DropdownItem>}
          {recipients.length === 1 && <DropdownItem onSelect={() => quickSearch('recipientAddress', recipients[0])}>
            <Mail className="size-4 text-fg-3" />{tt('searchRecipient')}
          </DropdownItem>}
          {recipients.length > 1 && <DropdownSub>
            <DropdownSubTrigger><Mail className="size-4 text-fg-3" />{tt('searchRecipient')}</DropdownSubTrigger>
            <DropdownSubContent className="max-w-[min(20rem,80vw)]">
              {recipients.map((address, index) => <DropdownItem key={index} onSelect={() => quickSearch('recipientAddress', address)}>
                <span className="truncate" title={address}>{address}</span>
              </DropdownItem>)}
            </DropdownSubContent>
          </DropdownSub>}
          {row.name && <DropdownItem onSelect={() => quickSearch('sender', row.name)}>
            <Search className="size-4 text-fg-3" />{tt('searchSender')}
          </DropdownItem>}
          {mailbox && <DropdownItem onSelect={() => quickSearch('account', mailbox)}>
            <AtSign className="size-4 text-fg-3" />{tt('searchAccount')}
          </DropdownItem>}
          {row.userEmail && <DropdownItem onSelect={() => quickSearch('user', row.userEmail!)}>
            <CircleUser className="size-4 text-fg-3" />{tt('searchUser')}
          </DropdownItem>}
          {canDelete && <>
            <DropdownSeparator />
            <DropdownItem danger onSelect={() => void deleteEmails([row.emailId])}>
              <Trash2 className="size-4" />{tt('delete')}
            </DropdownItem>
          </>}
        </DropdownContent>
      </Dropdown>
    )
  }

  const liveBadge = autoRefresh ? (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
        wsConnected ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-surface-2 text-fg-3'
      )}
    >
      <span className="relative flex h-2 w-2">
        {wsConnected && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
        <span className={cn('relative inline-flex h-2 w-2 rounded-full', wsConnected ? 'bg-emerald-500' : 'bg-fg-3')} />
      </span>
      {wsConnected ? tt('live') : tt('connecting')}
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full bg-surface-2 px-2.5 py-1 text-xs text-fg-3">
      {tt(Number(config.autoRefresh) === 1 ? 'liveOff' : 'livePaused')}
    </span>
  )

  const failure = loadError && (
    <EmptyState title={tt('loadFailed')} description={loadError}
      action={<Button size="sm" onClick={refresh}><RotateCw className="size-3.5" />{tt('retry')}</Button>} />
  )

  return (
    <PageShell
      title={tt('title')}
      description={tt('desc')}
      actions={
        <>
          {liveBadge}
          <Button variant="secondary" size="sm" onClick={refresh} disabled={loading}>
            <RotateCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            {tt('refresh')}
          </Button>
          {canDelete && (
            <Button variant="secondary" size="sm" onClick={() => setClearOpen(true)}>
              <Eraser className="h-3.5 w-3.5" />
              {tt('clean')}
            </Button>
          )}
        </>
      }
      toolbar={<MailFilterBar controls={controls} tt={tt} lang={lang} />}
    >
      <div className="@container mb-3 flex min-h-8 flex-wrap items-center gap-2">
        <Checkbox {...selectAllProps} label={selectAllLabel} className="min-h-11 shrink-0 font-medium md:hidden" />
        {visibleSelectedCount > 0 ? (
          <div className="flex flex-wrap items-center gap-1 rounded-full bg-accent-soft py-1 pl-2.5 pr-1 text-[13px] text-accent-ink max-md:ml-auto md:gap-2 md:pl-3.5">
            <span role="status" className="font-medium">{tt('selected').replace('{n}', String(visibleSelectedCount))}</span>
            {canDelete && (
              <Button
                variant="ghost"
                size="sm"
                className="text-red-600 hover:bg-red-50 max-md:px-2 md:h-7 dark:text-red-400 dark:hover:bg-red-500/10"
                onClick={() => void deleteEmails(items.filter((e) => selected.has(e.emailId)).map((e) => e.emailId))}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {tt('deleteSelected')}
              </Button>
            )}
            <Button variant="ghost" size="sm" className="max-md:px-2 md:h-7" onClick={() => toggleAll(false)}>
              <span className="@max-[380px]:sr-only">{tt('clearSelection')}</span>
              <span aria-hidden className="hidden @max-[380px]:inline">{tt('cancel')}</span>
            </Button>
          </div>
        ) : (
          <span role="status" className="shrink-0 text-xs tabular-nums text-fg-2">
            {!loading && !loadError ? tt('count').replace('{n}', total.toLocaleString()) : ''}
          </span>
        )}
        <ActiveFilters controls={controls} tt={tt} lang={lang} selecting={visibleSelectedCount > 0} />
      </div>

      <Table className="hidden md:block" tableClassName="table-fixed min-w-[960px]">
        <colgroup>
          <col className="w-[52px]" />
          <col className="w-[112px]" />
          <col className="w-[18%]" />
          <col />
          <col className="w-[20%]" />
          <col className="w-[104px]" />
          <col className="w-[88px]" />
        </colgroup>
        <THead>
          <TH>
            <Checkbox {...selectAllProps} label={<span className="sr-only">{selectAllLabel}</span>} />
          </TH>
          <TH>{tt('colStatus')}</TH>
          <TH>{tt('colFrom')}</TH>
          <TH>{tt('colSubject')}</TH>
          <TH>{tt('colTo')}</TH>
          <TH className="text-right">
            <button type="button" title={nextSortLabel} onClick={toggleSort}
              className="inline-flex cursor-pointer items-center gap-1 hover:text-accent-ink">
              {tt('colTime')}
              <ArrowDownWideNarrow className={cn('size-3', timeSort === 1 && 'rotate-180')} />
            </button>
          </TH>
          <TH />
        </THead>
        <TBody>
          {failure ? <tr><TD colSpan={colCount}>{failure}</TD></tr>
            : <TableState colSpan={colCount} loading={loading} empty={!loading && items.length === 0} emptyText={tt('empty')} />}
        </TBody>
        {!loading && <WindowedRows items={items} columns={colCount} estimate={69}>{(row) => {
              const isSelected = selected.has(row.emailId)
              const recipients = recipientAddresses(row)
              const { link } = getMailInsight(row)
              return (
                <tr
                  key={row.emailId}
                  onClick={() => onRowClick(row)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenuFor(row.emailId)
                  }}
                  className={cn(
                    'group cursor-pointer transition-colors duration-500',
                    isSelected || menuFor === row.emailId || openRow?.emailId === row.emailId
                      ? 'bg-accent-soft'
                      : freshIds.has(row.emailId)
                        ? 'bg-accent-tint'
                        : 'hover:bg-surface-2/70'
                  )}
                >
                  <TD>
                    <span onClick={(e) => e.stopPropagation()}>
                      <Checkbox checked={isSelected} onChange={() => toggleOne(row.emailId)} />
                    </span>
                  </TD>
                  <TD>
                    <StatusBadges email={row} tt={tt} />
                  </TD>
                  <TD>
                    <div className="truncate font-medium text-fg">
                      <Highlight text={row.name || row.sendEmail} keyword={row.name ? terms.sender || terms.any : senderKeyword} />
                    </div>
                    <div className="truncate text-xs text-fg-3">
                      <Highlight text={row.sendEmail} keyword={senderKeyword} />
                    </div>
                  </TD>
                  <TD>
                    <div className="flex min-w-0 items-center gap-1.5">
                      {row.code && (
                        <button
                          type="button"
                          title={tt('copyCode')}
                          onClick={(e) => {
                            e.stopPropagation()
                            void copyCode(row.code)
                          }}
                          className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-ink transition-colors hover:bg-accent-tint cursor-pointer"
                        >
                          {tt('codeTag')} <Highlight text={row.code} keyword={terms.code || terms.any} />
                        </button>
                      )}
                      {link && (
                        <span className="flex min-w-0 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <LinkChip link={link} lang={lang} source={linkSourceOf(row)} />
                        </span>
                      )}
                      <span className={cn('truncate font-medium', row.subject ? 'text-fg' : 'text-fg-3')}>
                        {row.subject ? <Highlight text={row.subject} keyword={terms.subject || terms.any} /> : tt('noSubject')}
                      </span>
                      {!!row.attCount && <Paperclip className="size-3.5 shrink-0 text-fg-3" aria-label={tt('hasAttachment')} />}
                    </div>
                    {(row.listText || row.text) && (
                      <div className="mt-0.5 truncate text-xs text-fg-3">
                        <Highlight text={row.listText || row.text} keyword={terms.content} />
                      </div>
                    )}
                  </TD>
                  <TD>
                    <div className="flex min-w-0 items-center gap-1 text-fg-2">
                      <AtSign className="h-3.5 w-3.5 shrink-0 text-fg-3" />
                      {renderRecipients(recipients)}
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-fg-3">
                      <CircleUser className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {row.userEmail ? <Highlight text={row.userEmail} keyword={terms.user} /> : tt('noUser')}
                      </span>
                    </div>
                  </TD>
                  <TD className="truncate whitespace-nowrap text-right text-xs tabular-nums text-fg-3">
                    <span title={formatFullDate(row.createTime)}>{formatEmailTime(row.createTime, lang)}</span>
                  </TD>
                  <TD>
                    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                      {canDelete && (
                        <span className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <IconAction title={tt('delete')} danger onClick={() => void deleteEmails([row.emailId])}>
                            <Trash2 className="h-4 w-4" />
                          </IconAction>
                        </span>
                      )}
                      {rowMenu(row, recipients)}
                    </div>
                  </TD>
                </tr>
              )
            }}</WindowedRows>}
      </Table>

      {/* 小屏幕用卡片列表代替表格 */}
      <div className="space-y-2.5 md:hidden">
        {loading ? (
          <LoadingBlock />
        ) : failure || (items.length === 0 ? (
          <div className="rc-group py-10 text-center text-[13px] text-fg-3">{tt('empty')}</div>
        ) : (
          <WindowedRows items={items} estimate={147} gap="space-y-2.5">{(row) => {
            const isSelected = selected.has(row.emailId)
            const recipients = recipientAddresses(row)
            const { link } = getMailInsight(row)
            return (
              <div
                key={row.emailId}
                onClick={() => onRowClick(row)}
                className={cn(
                  'rc-group cursor-pointer p-4 transition-colors active:bg-surface-2/70',
                  (isSelected || openRow?.emailId === row.emailId) && 'ring-1 ring-accent/40',
                  freshIds.has(row.emailId) && 'bg-accent-tint'
                )}
              >
                <div className="flex items-start gap-3">
                  <span className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                    <Checkbox checked={isSelected} onChange={() => toggleOne(row.emailId)} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-medium text-fg">
                        <Highlight text={row.name || row.sendEmail} keyword={row.name ? terms.sender || terms.any : senderKeyword} />
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-fg-3" title={formatFullDate(row.createTime)}>
                        {formatEmailTime(row.createTime, lang)}
                      </span>
                    </div>
                    {row.name && senderKeyword && <div className="truncate text-xs text-fg-3">
                      <Highlight text={row.sendEmail} keyword={senderKeyword} />
                    </div>}
                    <div className="mt-1 flex min-w-0 items-center gap-1.5">
                      {row.code && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            void copyCode(row.code)
                          }}
                          className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-ink cursor-pointer"
                        >
                          <Highlight text={row.code} keyword={terms.code || terms.any} />
                        </button>
                      )}
                      {link && (
                        <span className="flex min-w-0 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <LinkChip link={link} lang={lang} source={linkSourceOf(row)} />
                        </span>
                      )}
                      <span className={cn('truncate text-[13px]', row.subject ? 'text-fg' : 'text-fg-3')}>
                        {row.subject ? <Highlight text={row.subject} keyword={terms.subject || terms.any} /> : tt('noSubject')}
                      </span>
                      {!!row.attCount && <Paperclip className="size-3.5 shrink-0 text-fg-3" aria-label={tt('hasAttachment')} />}
                    </div>
                    {(row.listText || row.text) && (
                      <div className="mt-0.5 line-clamp-2 text-xs text-fg-3">
                        <Highlight text={row.listText || row.text} keyword={terms.content} />
                      </div>
                    )}
                    <div className="mt-2.5 flex min-w-0 items-center gap-2">
                      <StatusBadges email={row} tt={tt} />
                      <span className="flex min-w-0 items-center gap-1 text-[11px] text-fg-3">
                        <AtSign className="h-3 w-3 shrink-0" />
                        {renderRecipients(recipients)}
                      </span>
                      <span className="ml-auto shrink-0" onClick={e => e.stopPropagation()}>{rowMenu(row, recipients, true)}</span>
                    </div>
                    {terms.user && <div className="truncate text-xs text-fg-3">
                      <Highlight text={row.userEmail} keyword={terms.user} />
                    </div>}
                  </div>
                </div>
              </div>
            )
          }}</WindowedRows>
        ))}
      </div>

      {!loading && items.length > 0 && (
        <div ref={sentinelRef} className="flex items-center justify-center py-5 text-xs text-fg-3">
          {hasMore ? (
            loadingMore ? (
              <Loader2 className="h-4 w-4 animate-spin text-fg-3" />
            ) : (
              <Button variant="ghost" size="sm" onClick={() => void load(false)}>
                {tt('loadMore')}
              </Button>
            )
          ) : (
            <span>{tt('noMore')}</span>
          )}
        </div>
      )}

      <EmailDrawer
        open={Boolean(openRow)}
        onOpenChange={(o) => {
          if (!o) closeDetail()
        }}
        row={openRow}
        email={detail}
        loading={detailLoading}
        lang={lang}
        tt={tt}
        canDelete={canDelete}
        onDelete={async (email) => {
          if (await deleteEmails([email.emailId])) closeDetail()
        }}
        onTranslate={config.translate ? translateAnyEmail : undefined}
      />

      {canDelete && (
        <ClearEmailModal open={clearOpen} onOpenChange={setClearOpen} tt={tt} onCleared={() => {
          setClearOpen(false)
          void load(true)
        }} />
      )}

      {confirmElement}
    </PageShell>
  )
}
