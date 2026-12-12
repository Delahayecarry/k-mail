import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowUpToLine,
  Check,
  CheckCheck,
  CheckSquare,
  FileText,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Inbox,
  Infinity as InfinityIcon,
  Layers,
  LayoutList,
  Link2,
  MoreHorizontal,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  PenSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { toastCopied } from '@/lib/toast'
import { BrandLogo } from '@/components/BrandLogo'
import {
  api,
  type AccountItem,
  type EmailItem,
  type UserInfo,
  type WebsiteConfig,
} from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { updateUiPreferences, useUiPreferences } from '@/lib/preferences'
import { useRealtimeMail } from './workspace/useRealtimeMail'
import { useMailboxes } from './workspace/useMailboxes'
import { WindowedRows } from './workspace/WindowedRows'
import { getMailInsight } from '@/lib/mail-insight'
import {
  cn,
  copyToClipboard,
  formatEmailTime,
  formatRemainingTime,
  fuzzyMatch,
  getMailboxMonogram,
  getMailboxSquircleTone,
  getRemainingProgress,
  isExpired,
  TTL_PRESETS,
} from '@/lib/utils'
import {
  Button,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownLabel,
  DropdownSeparator,
  DropdownSub,
  DropdownSubContent,
  DropdownSubTrigger,
  DropdownTrigger,
} from '@/components/ui'
import { MailReader } from './workspace/MailReader'
import { SearchTools } from './workspace/SearchTools'
import { useTabChanges } from '@/lib/tab-sync'
import { useReadQueue } from './workspace/useReadQueue'
import { translateOwnEmail } from '@/lib/translate'
import { linkSourceOf } from '@/lib/link-guard'
import { showMailToast } from '@/components/MailToast'
import {
  CodeChip,
  LinkChip,
  MailListFooter,
  MailListSkeleton,
  MailTable,
} from '@/components/MailTable'
import { CreateMailboxModal } from '@/components/Modals'
import { DraftsPanel } from '@/components/DraftsPanel'
import { useDrafts, type MailDraft } from '@/lib/drafts'
import { ShareInboxModal } from '@/components/ShareInboxModal'
import { buildReplyPreset, type ComposePreset } from '@/lib/reply'
import { SenderFilter, senderKey, type SenderFilterValue } from '@/components/SenderFilter'
import { DiceIcon } from '@/components/DiceIcon'
import { SenderAvatar } from '@/components/SenderAvatar'
import { describeSendFailure, isSentEmail, parseAddressList, SEND_STATUS } from '@/lib/mail-recipients'
import { WorkspaceTopBar, type TopNavDest } from '@/components/WorkspaceTopBar'
import { ThemeModeSwitch } from '@/components/ThemeModeSwitch'
import { useAddMailboxVerify } from '@/components/auth/useAddMailboxVerify'
import { Checkbox, LoadingBlock } from '@/components/admin/kit'
import { ADMIN_VIEWS, isAdminView, schedulePagePreload, type AdminView } from '@/components/admin/registry'
import { PageBoundary } from '@/components/admin/PageBoundary'
import {
  SYS_SETTING_SECTIONS,
  readSysSectionFromHash,
  type SysSettingSectionId,
} from '@/components/admin/sys-settings/sections'

type NavTab = 'inbox' | 'all' | 'starred' | 'sent' | 'drafts'
type WorkspaceView = 'mail' | AdminView
type MailQuickFilter = 'all' | 'unread' | 'code' | 'attachment'
type MailboxKindFilter = 'all' | 'temp' | 'perm'

const EMAIL_PAGE_SIZE = 30
const ComposeModal = lazy(() => import('./ComposeModal').then(m => ({ default: m.ComposeModal })))
// 切换范围后超过这个时长还没拿到数据，才把淡化的旧列表换成加载骨架；快的时候不闪
const SLOW_LOAD_DELAY_MS = 250
// 最近看过的若干个范围各缓存第一页，切回去时先显示缓存、后台再刷新
const LIST_CACHE_LIMIT = 12

interface ListSnapshot {
  emails: EmailItem[]
  total: number | null
  unreadTotal: number | null
  hasMore: boolean
}

function countMatchingForCacheKey(key: string, items: EmailItem[]): number {
  if (items.length === 0) return 0
  if (key === 'all' || key === 'all:unread') {
    return items.filter((m) => m.type === 0).length
  }
  if (key.startsWith('inbox:')) {
    const parts = key.split(':')
    const accId = Number(parts[1])
    const unified = parts[2] === '1'
    return items.filter((m) => m.type === 0 && (unified || m.accountId === accId)).length
  }
  if (key.startsWith('sent:')) {
    const accId = Number(key.split(':')[1])
    return items.filter((m) => m.type === 1 && m.accountId === accId).length
  }
  return 0
}

interface PendingEmailDelete {
  items: EmailItem[]
  /** 删除时所在的列表（范围 + 搜索词），撤销时还在这个列表才原地放回 */
  listId: string
  removedCount: number
  removedUnread: number
  selectedId: number | null
  drawerOpen: boolean
}

const UNDO_TOAST_MS = 5000

const ADMIN_SQUIRCLE_TONES: Record<AdminView, string> = {
  account: 'bg-gradient-to-b from-[#7C7AFF] to-[#4F46E5]',
  analysis: 'bg-gradient-to-b from-[#38BDF8] to-[#0284C7]',
  users: 'bg-gradient-to-b from-[#34D399] to-[#059669]',
  'all-email': 'bg-gradient-to-b from-[#60A5FA] to-[#2563EB]',
  roles: 'bg-gradient-to-b from-[#F59E0B] to-[#D97706]',
  'reg-keys': 'bg-gradient-to-b from-[#A78BFA] to-[#7C3AED]',
  'sys-settings': 'bg-gradient-to-b from-[#748094] to-[#454E5E]',
}

function readViewFromHash(): WorkspaceView {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  return isAdminView(raw) ? raw : 'mail'
}

const NAV_TABS: readonly NavTab[] = ['inbox', 'all', 'starred', 'sent', 'drafts']

interface MailLocation {
  box: number | null
  tab: NavTab
  mail: number | null
}

/** 邮箱工作台的位置写在地址里：#/?box=邮箱ID&tab=标签&mail=邮件ID，默认值省略 */
function readMailLocationFromHash(): MailLocation {
  if (readViewFromHash() !== 'mail') return { box: null, tab: 'inbox', mail: null }
  const params = new URLSearchParams(window.location.hash.split('?')[1] || '')
  const id = (key: string) => {
    const n = Number(params.get(key))
    return Number.isSafeInteger(n) && n > 0 ? n : null
  }
  const rawTab = params.get('tab') as NavTab | null
  return {
    box: id('box'),
    tab: rawTab && NAV_TABS.includes(rawTab) ? rawTab : 'inbox',
    mail: id('mail'),
  }
}

/** 改写地址但不新增历史记录，刷新后回到同一个邮箱、标签和邮件 */
function writeMailLocationToHash({ box, tab, mail }: MailLocation) {
  const params = new URLSearchParams()
  if (box) params.set('box', String(box))
  if (tab !== 'inbox') params.set('tab', tab)
  if (mail) params.set('mail', String(mail))
  const query = params.toString()
  const hash = query ? `#/?${query}` : ''
  if (window.location.hash === hash) return
  history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`)
}

export interface WorkspaceProps {
  config: WebsiteConfig
  user: UserInfo
  lang: Lang
  onChangeLang: (lang: Lang) => void
  onLogout: () => void
  onRefreshConfig: () => Promise<void>
}

function splitEmailAddress(email: string): { local: string; domain: string } {
  const atIndex = email.indexOf('@')
  if (atIndex === -1) return { local: email, domain: '' }
  return {
    local: email.slice(0, atIndex),
    domain: email.slice(atIndex),
  }
}

function renderHighlighted(text: string, hits: Set<number> | null, offset: number) {
  if (!hits || hits.size === 0) return text
  const out: React.ReactNode[] = []
  let buffer = ''
  let marked = false
  const flush = (key: number) => {
    if (!buffer) return
    out.push(
      marked ? (
        <mark
          key={key}
          className="rounded-[3px] bg-amber-300/65 px-0.5 text-inherit dark:bg-amber-400/30"
        >
          {buffer}
        </mark>
      ) : (
        buffer
      )
    )
    buffer = ''
  }
  for (let i = 0; i < text.length; i++) {
    const hit = hits.has(offset + i)
    if (hit !== marked) {
      flush(i)
      marked = hit
    }
    buffer += text[i]
  }
  flush(text.length)
  return out
}

export function Workspace({
  config,
  user,
  lang,
  onChangeLang,
  onLogout,
  onRefreshConfig,
}: WorkspaceProps) {
  const t = useCallback((k: Parameters<typeof getText>[1]) => getText(lang, k), [lang])
  const uiPrefs = useUiPreferences()

  const permSet = useMemo(() => new Set(user.permKeys || []), [user.permKeys])
  const hasPerm = useCallback(
    (key: string) => permSet.has(key) || permSet.has('*'),
    [permSet]
  )

  const canAddAccount =
    hasPerm('account:add') && config.addEmail === 0 && config.manyEmail === 0
  const canDeleteAccount = hasPerm('account:delete')
  const canShareAccount = hasPerm('account:share')
  const canDeleteEmail = hasPerm('email:delete')
  const canSendEmail = hasPerm('email:send') && config.send === 0

  // 刷新前所在的邮箱、标签和邮件；没有发信权限时不恢复到已发送 / 草稿箱
  const [initialLocation] = useState<MailLocation>(() => {
    const loc = readMailLocationFromHash()
    if ((loc.tab === 'sent' || loc.tab === 'drafts') && !canSendEmail) return { ...loc, tab: 'inbox', mail: null }
    return loc.tab === 'drafts' ? { ...loc, mail: null } : loc
  })
  const [tab, setTab] = useState<NavTab>(initialLocation.tab)
  const [quickFilter, setQuickFilter] = useState<MailQuickFilter>('all')
  // 发件人筛选只对选中它时的范围生效，切换邮箱 / 标签页后自动失效
  const [senderFilterState, setSenderFilterState] = useState<{
    scope: string
    value: SenderFilterValue
  } | null>(null)
  const [activeAccountId, setActiveAccountId] = useState<number>(
    initialLocation.box ?? user.account.accountId
  )
  const [emails, setEmails] = useState<EmailItem[]>([])
  const emailsRef = useRef(emails)
  emailsRef.current = emails
  const [selectedEmailId, setSelectedEmailId] = useState<number | null>(initialLocation.mail)
  // 全部收件用抽屉显示详情，恢复到某封邮件时直接打开抽屉
  const [drawerOpen, setDrawerOpen] = useState(
    initialLocation.tab === 'all' && initialLocation.mail !== null
  )
  const [loadingEmails, setLoadingEmails] = useState(false)
  // emails 里的数据属于哪个标签页；切换范围后，新数据到达前仍是上一个范围的
  const [listTab, setListTab] = useState<NavTab>(initialLocation.tab)
  const [listPending, setListPending] = useState(true)
  const [listReady, setListReady] = useState(false)
  const [listSlow, setListSlow] = useState(false)
  // 每次换范围后递增，用作卡片列表的 key：整表直接替换，不逐条播放进出场动画
  const [listEpoch, setListEpoch] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMoreEmails, setHasMoreEmails] = useState(false)
  const [emailTotal, setEmailTotal] = useState<number | null>(null)
  const [emailUnreadTotal, setEmailUnreadTotal] = useState<number | null>(null)
  const [freshEmailIds, setFreshEmailIds] = useState<Set<number>>(() => new Set())
  const [searchInput, setSearchInput] = useState('')
  const [composing, setComposing] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchHistory, setSearchHistory] = useState<string[]>([])
  const applySearch = (raw: string) => {
    const q = raw.trim()
    setSearchInput(q)
    setSearchQuery(q)
    if (q) setSearchHistory(prev => [q, ...prev.filter(item => item !== q)].slice(0, 6))
  }
  useEffect(() => {
    if (composing) return
    if (!searchInput.trim()) {
      setSearchQuery('')
      return
    }
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, composing])
  const [searchFocused, setSearchFocused] = useState(false)
  const [wsConnected, setWsConnected] = useState(false)
  const [generatingRandom, setGeneratingRandom] = useState(false)
  const [copiedAddr, setCopiedAddr] = useState(false)
  const [copiedAccountId, setCopiedAccountId] = useState<number | null>(null)
  const [copiedCodeEmailId, setCopiedCodeEmailId] = useState<number | null>(null)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [composeDraft, setComposeDraft] = useState<MailDraft | null>(null)
  const drafts = useDrafts(user.userId)
  const [composePreset, setComposePreset] = useState<ComposePreset | null>(null)
  // 本次登录后新发出的封数，用来实时更新发件额度
  const [sentSinceLogin, setSentSinceLogin] = useState(0)
  const sendQuota = useMemo(() => {
    const limit = Number(user.role?.sendCount) || 0
    const type = user.role?.sendType
    if (!(limit > 0) || (type !== 'day' && type !== 'count')) return null
    return { used: (Number(user.sendCount) || 0) + sentSinceLogin, limit, daily: type === 'day' }
  }, [user.role?.sendCount, user.role?.sendType, user.sendCount, sentSinceLogin])
  const openCompose = useCallback((draft: MailDraft | null = null) => {
    setComposeDraft(draft)
    setComposePreset(null)
    setComposeOpen(true)
  }, [])
  const openReply = useCallback(
    (email: EmailItem) => {
      setComposeDraft(null)
      setComposePreset(buildReplyPreset(email, lang))
      setComposeOpen(true)
    },
    [lang]
  )
  const [shareOpen, setShareOpen] = useState(false)
  const [shareAccount, setShareAccount] = useState<AccountItem | null>(null)
  const [view, setView] = useState<WorkspaceView>(readViewFromHash)
  const [sysSection, setSysSection] = useState<SysSettingSectionId>(readSysSectionFromHash)
  const [sysMenuOpen, setSysMenuOpen] = useState<boolean>(
    () =>
      readViewFromHash() === 'sys-settings' ||
      localStorage.getItem('kmail_sys_menu') === 'open'
  )
  const [adminGroupOpen, setAdminGroupOpen] = useState(
    () => localStorage.getItem('kmail_admin_group') !== 'collapsed'
  )
  const [tick, setTick] = useState(Date.now())

  // 批量多选状态 (ModelProbe 历史记录多选操作同款)
  const [batchMode, setBatchMode] = useState(false)
  const [batchIds, setBatchIds] = useState<Set<number>>(() => new Set())

  // 可拖拽分栏尺寸
  const [splitWidth, setSplitWidth] = useState(uiPrefs.mailSplitWidth)
  const [railWidth, setRailWidth] = useState(uiPrefs.mailboxRailWidth)
  const [isDraggingSplit, setIsDraggingSplit] = useState(false)
  const [isDraggingRail, setIsDraggingRail] = useState(false)

  useEffect(() => {
    setSplitWidth(uiPrefs.mailSplitWidth)
  }, [uiPrefs.mailSplitWidth])

  useEffect(() => {
    setRailWidth(uiPrefs.mailboxRailWidth)
  }, [uiPrefs.mailboxRailWidth])

  const searchInputRef = useRef<HTMLInputElement>(null)
  const mailboxSearchRef = useRef<HTMLInputElement>(null)
  const [mailboxQuery, setMailboxQuery] = useState('')
  const [mailboxSearchOpen, setMailboxSearchOpen] = useState(false)
  const [mailboxFilter, setMailboxFilter] = useState<MailboxKindFilter>('all')
  // 邮箱批量管理：多选后批量删除
  const [mailboxSelecting, setMailboxSelecting] = useState(false)
  const [selectedAccountIds, setSelectedAccountIds] = useState<Set<number>>(() => new Set())
  const latestEmailIdRef = useRef<number>(0)
  const emailRequestRef = useRef(0)
  const listController = useRef<AbortController | null>(null)
  const listPendingRef = useRef(true)
  listPendingRef.current = listPending
  const listCacheRef = useRef(new Map<string, ListSnapshot>())
  // emails 当前对应缓存里的哪个键；为 null 表示这批数据不该写回缓存（搜索结果、加载失败）
  const loadedCacheKeyRef = useRef<string | null>(null)
  const lastScopeIdRef = useRef<string | null>(null)
  const loadingMoreRef = useRef(false)
  const directory = useMailboxes(user.account, activeAccountId, hasPerm('account:query'), mailboxFilter, mailboxQuery)
  const { accounts, setAccounts, accountsLoaded, loadAccounts, pendingAccountDeletesRef, remaining } = directory
  // 删除邮件同理：按每次删除操作记录，撤销时放回原列表
  const pendingEmailDeletesRef = useRef(new Map<number, PendingEmailDelete>())
  const sessionToken = useRef(localStorage.getItem('token'))
  const emailDeleteSeqRef = useRef(0)
  const lastAdminViewRef = useRef<AdminView | null>(null)
  const adminNavRef = useRef<HTMLElement>(null)

  const isCrispOpaque = uiPrefs.visualStyle === 'crispStudio'
  // “全部收件”用表格 + 抽屉详情；其余标签页是左右分栏。
  // 跟随已加载的数据而不是刚点击的标签页，这样切换时旧列表原样保留到新数据到达；
  // 一旦判定为慢加载、旧列表已换成骨架，就提前切到目标标签页的版式
  const tableMode = (listSlow ? tab : listTab) === 'all'
  const inboxLike = listTab === 'inbox' || listTab === 'all'
  const serverUnreadOnly = quickFilter === 'unread' && (tab === 'inbox' || tab === 'all')
  const serverQuick = !serverUnreadOnly && quickFilter !== 'all' ? quickFilter : undefined
  const onlyUnread = quickFilter === 'unread' || /(?:^|\s)is:unread(?:$|\s)/.test(searchQuery)

  const activeAccount = useMemo(
    () =>
      accounts.find((a) => a.accountId === activeAccountId) ||
      user.account,
    [accounts, activeAccountId, user.account]
  )
  // 刷新后要回到的邮箱还在加载：先别按默认邮箱加载列表、改写地址
  const restoringAccount =
    directory.restoring || (!accountsLoaded && !accounts.some((a) => a.accountId === activeAccountId))

  const filteredEmails = useMemo(() => {
    // 仅未读下，点击后立即移除已读项；其余筛选和分页交给服务器。
    return onlyUnread ? emails.filter(e => e.unread === 0) : emails
  }, [emails, onlyUnread])

  const selectedEmail = useMemo(
    () => emails.find((e) => e.emailId === selectedEmailId) || null,
    [emails, selectedEmailId]
  )
  // 小屏阅读邮件时详情占满整个工作区，收起上方的邮箱栏和筛选栏
  const mobileReading = !tableMode && tab !== 'drafts' && Boolean(selectedEmail)

  const unreadCount = useMemo(() => {
    if (!inboxLike) return 0
    if (emailUnreadTotal !== null) return emailUnreadTotal
    return emails.filter((e) => e.unread === 0).length
  }, [emails, emailUnreadTotal, inboxLike])
  const codeEmailCount = quickFilter === 'code' && emailTotal !== null ? emailTotal : emails.filter(e => e.code).length

  const mailboxSearchVisible =
    mailboxSearchOpen || accounts.length + remaining.all >= 4 || mailboxQuery !== ''

  const mailboxCounts = useMemo(() => {
    let temp = 0
    for (const a of accounts) {
      if (a.expireTime) temp++
    }
    const all = accounts.length + remaining.all
    temp += remaining.temp
    return { all, temp, perm: all - temp }
  }, [accounts, remaining])

  const filteredAccounts = useMemo(() => {
    const base =
      mailboxFilter === 'temp'
        ? accounts.filter((a) => Boolean(a.expireTime))
        : mailboxFilter === 'perm'
          ? accounts.filter((a) => !a.expireTime)
          : accounts

    const q = mailboxQuery.trim()
    if (!q) return base.map((acc) => ({ acc, hits: null as Set<number> | null }))
    return base
      .map((acc) => ({ acc, match: fuzzyMatch(acc.email, q) }))
      .filter(
        (r): r is { acc: AccountItem; match: { indices: number[]; score: number } } =>
          r.match !== null
      )
      .sort((a, b) => b.match.score - a.match.score)
      .map(({ acc, match }) => ({ acc, hits: new Set(match.indices) }))
  }, [accounts, mailboxFilter, mailboxQuery])

  useEffect(() => {
    setSelectedAccountIds(new Set())
    directory.setSelectAll(false)
  }, [mailboxFilter, mailboxQuery, mailboxSelecting, directory.setSelectAll])

  const activeEmailParts = useMemo(
    () => splitEmailAddress(activeAccount.email),
    [activeAccount.email]
  )

  useEffect(() => {
    localStorage.setItem('kmail_admin_group', adminGroupOpen ? 'expanded' : 'collapsed')
  }, [adminGroupOpen])

  useEffect(() => {
    localStorage.setItem('kmail_sys_menu', sysMenuOpen ? 'open' : 'closed')
  }, [sysMenuOpen])

  useEffect(() => {
    const currentHashBase = window.location.hash.split('?')[0]
    const target = `#/${view}`
    // 邮箱工作台的地址由下面的 writeMailLocationToHash 维护
    if (view !== 'mail' && currentHashBase !== target) {
      const suffix = view === 'sys-settings' ? `?sec=${sysSection}` : ''
      history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}${target}${suffix}`
      )
      window.dispatchEvent(new Event('kmail:sys-sec'))
    }
    if (view !== 'mail' && view !== 'account') {
      lastAdminViewRef.current = view
    }
    if (view === 'sys-settings') {
      setSysMenuOpen(true)
    }
  }, [view, sysSection])

  // 小屏幕管理导航横向滚动时，把当前页对应的菜单项滚到可见处
  useEffect(() => {
    const strip = adminNavRef.current
    if (!strip || strip.scrollWidth <= strip.clientWidth) return
    const active = strip.querySelector<HTMLElement>('[data-active="true"]')
    if (!active) return
    strip.scrollTo({
      left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2,
      behavior: 'smooth',
    })
  }, [view])

  useEffect(() => {
    if (view !== 'mail' || restoringAccount) return
    writeMailLocationToHash({
      box: activeAccount.accountId === user.account.accountId ? null : activeAccount.accountId,
      tab,
      mail:
        tab === 'drafts' ? null : tab === 'all' ? (drawerOpen ? selectedEmailId : null) : selectedEmailId,
    })
  }, [view, restoringAccount, activeAccount.accountId, user.account.accountId, tab, selectedEmailId, drawerOpen])

  // 浏览器后退、手动改地址时，按地址切换邮箱、标签和邮件
  const applyMailLocationRef = useRef((_loc: MailLocation) => {})
  applyMailLocationRef.current = (loc) => {
    const nextTab = (loc.tab === 'sent' || loc.tab === 'drafts') && !canSendEmail ? 'inbox' : loc.tab
    setActiveAccountId(loc.box ?? user.account.accountId)
    setTab(nextTab)
    setSelectedEmailId(nextTab === 'drafts' ? null : loc.mail)
    setDrawerOpen(nextTab === 'all' && loc.mail !== null)
  }

  useEffect(() => {
    const onHashChange = () => {
      const nextView = readViewFromHash()
      setView(nextView)
      if (nextView === 'mail') applyMailLocationRef.current(readMailLocationFromHash())
      if (nextView === 'sys-settings') {
        setSysSection(readSysSectionFromHash())
        setSysMenuOpen(true)
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const visibleViews = useMemo(
    () => ADMIN_VIEWS.filter((v) => !v.perm || hasPerm(v.perm)),
    [hasPerm]
  )
  useEffect(() => schedulePagePreload(visibleViews), [visibleViews])
  const personalViews = visibleViews.filter((v) => v.group === 'personal')
  const adminViews = visibleViews.filter((v) => v.group === 'admin')
  const activeAdminView =
    view === 'mail' ? null : visibleViews.find((v) => v.id === view) || null

  const activeTopDest: TopNavDest =
    view === 'mail' ? 'mail' : view === 'account' ? 'account' : 'admin'

  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  // 列表范围对应的键（不含搜索词），用于缓存和统计待删除邮件
  const scopeMatchKey =
    tab === 'all'
      ? serverUnreadOnly
        ? 'all:unread'
        : 'all'
      : tab === 'starred'
        ? 'starred'
        : `${tab}:${activeAccount.accountId}:${tab === 'inbox' ? activeAccount.allReceive || 0 : 0}${serverUnreadOnly ? ':unread' : ''}`
  const senderFilterEnabled = tab === 'inbox' || tab === 'all'
  const senderScope = tab === 'all' ? 'all' : `${tab}:${activeAccount.accountId}`
  const senderFilter =
    senderFilterEnabled && senderFilterState?.scope === senderScope ? senderFilterState.value : null
  // 搜索或按发件人筛选时，列表只是当前范围的一部分：不进缓存，待删除邮件按实际出现的条数扣减
  const searchActive = searchQuery.trim() !== '' || senderFilter !== null || Boolean(serverQuick)
  const listId = JSON.stringify([scopeMatchKey, quickFilter, searchQuery, senderFilter && senderKey(senderFilter)])
  const listIdRef = useRef(listId)
  listIdRef.current = listId

  /** 撤销窗口内的邮件还没真正删除，服务端返回时先剔除，总数也相应扣掉 */
  const stripPendingDeletes = useCallback(
    <P extends { list: EmailItem[]; total: number | null; unreadTotal: number | null }>(
      page: P
    ): P => {
      const pending = Array.from(pendingEmailDeletesRef.current.values()).flatMap((p) => p.items)
      if (pending.length === 0) return page
      const ids = new Set(pending.map((m) => m.emailId))
      const hidden = page.list.filter((m) => ids.has(m.emailId))
      const counted = searchActive ? hidden : pending
      const countIn = (items: EmailItem[]) =>
        searchActive ? items.length : countMatchingForCacheKey(scopeMatchKey, items)
      const unreadCounted = counted.filter((m) => m.unread === 0)
      const totalCounted = scopeMatchKey.endsWith(':unread') ? unreadCounted : counted
      return {
        ...page,
        list: hidden.length > 0 ? page.list.filter((m) => !ids.has(m.emailId)) : page.list,
        total: page.total === null ? null : Math.max(0, page.total - countIn(totalCounted)),
        unreadTotal:
          page.unreadTotal === null
            ? null
            : Math.max(0, page.unreadTotal - countIn(unreadCounted)),
      }
    },
    [searchActive, scopeMatchKey]
  )

  const fetchEmailPage = useCallback(
    async (cursor: number, signal?: AbortSignal) => {
      if (tab === 'starred') {
        const res = await api.getStarredEmails(cursor, EMAIL_PAGE_SIZE, signal, searchQuery || undefined, serverQuick)
        const list = res.list || []
        return stripPendingDeletes({
          list,
          total: res.total ?? null,
          unreadTotal: 0 as number | null,
          latestId: 0,
          hasMore: list.length >= EMAIL_PAGE_SIZE,
        })
      }
      const res = await api.getEmails({
        signal,
        accountId: tab === 'all' ? user.account.accountId : activeAccount.accountId,
        allReceive: tab === 'all' ? 1 : activeAccount.allReceive || 0,
        emailId: cursor,
        size: EMAIL_PAGE_SIZE,
        type: tab === 'sent' ? 1 : 0,
        text: searchQuery.trim() || undefined,
        searchType: searchQuery.trim() ? 'advanced' : undefined,
        quick: serverQuick,
        unread: serverUnreadOnly ? 0 : undefined,
        skipMeta: cursor > 0,
        sender: senderFilter,
      })
      const list = res.list || []
      return stripPendingDeletes({
        list,
        total: res.total ?? null,
        unreadTotal: res.unreadTotal ?? null,
        latestId: Math.max(res.latestEmail?.emailId ?? 0, list[0]?.emailId ?? 0),
        hasMore: list.length >= EMAIL_PAGE_SIZE,
      })
    },
    [
      tab,
      activeAccount.accountId,
      activeAccount.allReceive,
      user.account.accountId,
      searchQuery,
      serverQuick,
      serverUnreadOnly,
      senderFilter,
      stripPendingDeletes,
    ]
  )

  const listScopeId = listId
  // 搜索结果不进缓存；收件箱是否开启聚合收信、是否仅看未读会改变列表内容，所以也计入键
  const listCacheKey = searchActive ? null : scopeMatchKey

  /** 已读 / 星标 / 删除要同步到其他范围的缓存，否则切过去会先闪一下旧状态 */
  const patchCachedLists = useCallback(
    (
      patch: (list: EmailItem[], key: string) => EmailItem[],
      meta?: {
        readItems?: EmailItem[]
        deletedItems?: EmailItem[]
      }
    ) => {
      const cache = listCacheRef.current
      const deletedUnread = meta?.deletedItems?.filter((m) => m.unread === 0) ?? []
      for (const [key, snapshot] of cache) {
        let nextTotal = snapshot.total
        let nextUnreadTotal = snapshot.unreadTotal
        if (meta?.deletedItems && meta.deletedItems.length > 0 && nextTotal !== null) {
          nextTotal = Math.max(
            0,
            nextTotal - countMatchingForCacheKey(key, meta.deletedItems)
          )
        }
        if (nextUnreadTotal !== null) {
          const readDelta = meta?.readItems
            ? countMatchingForCacheKey(key, meta.readItems)
            : 0
          const delUnreadDelta = deletedUnread.length
            ? countMatchingForCacheKey(key, deletedUnread)
            : 0
          if (readDelta + delUnreadDelta > 0) {
            nextUnreadTotal = Math.max(0, nextUnreadTotal - readDelta - delUnreadDelta)
          }
        }
        cache.set(key, {
          ...snapshot,
          emails: patch(snapshot.emails, key),
          total: nextTotal,
          unreadTotal: nextUnreadTotal,
        })
      }
    },
    []
  )

  const loadEmails = useCallback(
    async (opts?: { silent?: boolean }) => {
      const requestId = ++emailRequestRef.current
      listController.current?.abort()
      const controller = new AbortController()
      listController.current = controller
      if (!opts?.silent) setLoadingEmails(true)
      try {
        const page = await fetchEmailPage(0, controller.signal)
        if (requestId !== emailRequestRef.current) return
        setEmails(page.list)
        setEmailTotal(page.total)
        setEmailUnreadTotal(page.unreadTotal)
        setHasMoreEmails(page.hasMore)
        setListTab(tab)
        if (listPendingRef.current) setListEpoch((n) => n + 1)
        loadedCacheKeyRef.current = listCacheKey
        latestEmailIdRef.current = Math.max(latestEmailIdRef.current, page.latestId)
      } catch (err: any) {
        if (requestId !== emailRequestRef.current) return
        // 新范围加载失败时不能继续展示上一个范围的邮件
        if (listPendingRef.current) {
          loadedCacheKeyRef.current = null
          setEmails([])
          setEmailTotal(null)
          setEmailUnreadTotal(null)
          setHasMoreEmails(false)
          setListTab(tab)
        }
        if (!opts?.silent) toast.error(err?.message || 'Failed to load emails')
      } finally {
        if (requestId === emailRequestRef.current) {
          setLoadingEmails(false)
          setListPending(false)
          setListReady(true)
        }
      }
    },
    [fetchEmailPage, tab, listCacheKey]
  )

  const loadMoreEmails = useCallback(async () => {
    // 滚动哨兵可能在一次渲染内连续触发，用 ref 而不是 state 挡住重复请求
    if (
      loadingMoreRef.current ||
      loadingEmails ||
      listPending ||
      !hasMoreEmails ||
      emails.length === 0
    ) {
      return
    }
    const requestId = emailRequestRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const page = await fetchEmailPage(emails[emails.length - 1].emailId, listController.current?.signal)
      if (requestId !== emailRequestRef.current) return
      setEmails((prev) => {
        const known = new Set(prev.map((m) => m.emailId))
        return [...prev, ...page.list.filter((m) => !known.has(m.emailId))]
      })
      setHasMoreEmails(page.hasMore)
      if (page.total !== null) setEmailTotal(page.total)
      if (page.unreadTotal !== null) setEmailUnreadTotal(page.unreadTotal)
    } catch (err: any) {
      if (requestId === emailRequestRef.current) {
        toast.error(err?.message || 'Failed to load emails')
      }
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [loadingEmails, listPending, hasMoreEmails, emails, fetchEmailPage])

  // 「仅未读」下当前页都被标为已读但服务端仍有未读时，自动续载下一页
  useEffect(() => {
    if (
      onlyUnread &&
      !listPending &&
      !loadingEmails &&
      !loadingMore &&
      hasMoreEmails &&
      filteredEmails.length === 0 &&
      emails.length > 0
    ) {
      void loadMoreEmails()
    }
  }, [
    onlyUnread,
    listPending,
    loadingEmails,
    loadingMore,
    hasMoreEmails,
    filteredEmails.length,
    emails.length,
    loadMoreEmails,
  ])

  useEffect(() => {
    if (!listPending) {
      setListSlow(false)
      return
    }
    const timer = window.setTimeout(() => setListSlow(true), SLOW_LOAD_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [listPending])

  useEffect(() => () => {
    emailRequestRef.current++
    listController.current?.abort()
  }, [listId])

  // 范围、搜索词变化时重新加载。切换范围不清空列表：
  // 看过的范围先用缓存即时显示再静默刷新；没看过的保留旧内容并淡化，新数据到达后一次性替换
  useEffect(() => {
    setBatchIds(new Set())
    // 草稿箱是本地数据，不请求邮件列表
    if (tab === 'drafts') {
      setListPending(false)
      setLoadingEmails(false)
      return
    }
    if (restoringAccount) return
    const scopeChanged = lastScopeIdRef.current !== listScopeId
    lastScopeIdRef.current = listScopeId

    const cached =
      scopeChanged && listCacheKey ? listCacheRef.current.get(listCacheKey) : undefined
    if (cached) {
      loadedCacheKeyRef.current = listCacheKey
      latestEmailIdRef.current = cached.emails[0]?.emailId ?? 0
      setEmails(cached.emails)
      setEmailTotal(cached.total)
      setEmailUnreadTotal(cached.unreadTotal)
      setHasMoreEmails(cached.hasMore)
      setListTab(tab)
      setListEpoch((n) => n + 1)
      setListPending(false)
      void loadEmails({ silent: true })
      return
    }

    latestEmailIdRef.current = 0
    if (scopeChanged) setListPending(true)
    void loadEmails()
  }, [loadEmails, listScopeId, listCacheKey, tab, restoringAccount])

  // 「全部收件」只在有多个邮箱时出现；恢复到它但邮箱已不够时回到收件箱
  useEffect(() => {
    if (accountsLoaded && tab === 'all' && mailboxCounts.all <= 1) setTab('inbox')
  }, [accountsLoaded, tab, mailboxCounts.all])

  // 刷新前打开的邮件不在第一页（或已被删除）时，取消选中，避免地址里留着打不开的邮件
  const restoredMailRef = useRef(initialLocation.mail)
  useEffect(() => {
    const restored = restoredMailRef.current
    if (restored === null || restoringAccount || listPending || !listReady) return
    restoredMailRef.current = null
    if (selectedEmailId === restored && !emails.some((m) => m.emailId === restored)) {
      setSelectedEmailId(null)
      setDrawerOpen(false)
    }
  }, [restoringAccount, listPending, listReady, emails, selectedEmailId])

  // 把当前列表的第一页同步进缓存（含之后的已读、删除、实时新邮件等变化）
  useEffect(() => {
    const key = loadedCacheKeyRef.current
    if (!key || key !== listCacheKey || listPending) return
    const cache = listCacheRef.current
    cache.delete(key)
    cache.set(key, {
      emails: emails.slice(0, EMAIL_PAGE_SIZE),
      total: emailTotal,
      unreadTotal: emailUnreadTotal,
      hasMore: hasMoreEmails || emails.length > EMAIL_PAGE_SIZE,
    })
    if (cache.size > LIST_CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }, [emails, emailTotal, emailUnreadTotal, hasMoreEmails, listCacheKey, listPending])

  const freshTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(freshTimer.current), [])
  const liveScopeRef = useRealtimeMail(Number(config.autoRefresh) !== 1, {
    userId: user.userId,
    key: listId,
    unified: tab === 'all' || Boolean(activeAccount.allReceive),
    accountId: tab === 'all' ? user.account.accountId : activeAccount.accountId,
    mergeIntoList: tab === 'inbox' || tab === 'all',
    filtered: searchActive || serverUnreadOnly,
    ready: !loadingEmails && !listPending,
    generation: emailRequestRef.current,
    cursor: latestEmailIdRef,
    notify: item => showMailToast(item, lang, mail => markEmailReadRef.current(mail)),
    merge: latest => {
      const known = new Set(emailsRef.current.map(m => m.emailId))
      for (const pending of pendingEmailDeletesRef.current.values()) {
        for (const item of pending.items) known.add(item.emailId)
      }
      const fresh = latest.filter(item => {
        if (known.has(item.emailId)) return false
        known.add(item.emailId)
        return true
      })
      if (!fresh.length) return
      const unread = fresh.filter(item => item.unread === 0).length
      setEmails(prev => [...fresh, ...prev])
      setEmailTotal(prev => prev === null ? null : prev + fresh.length)
      setEmailUnreadTotal(prev => prev === null ? null : prev + unread)
      setFreshEmailIds(new Set(fresh.map(m => m.emailId)))
      window.clearTimeout(freshTimer.current)
      freshTimer.current = window.setTimeout(() => setFreshEmailIds(new Set()), 2600)
    },
    reload: () => {
      if (tab !== 'drafts') void loadEmails({ silent: true })
    },
  }, setWsConnected)

  const publish = useTabChanges(user.userId, event => {
    listCacheRef.current.clear()
    if (event.type === 'accounts') {
      void loadAccounts()
      liveScopeRef.current.reload()
    } else if (event.type === 'sent') {
      if (tab === 'sent') liveScopeRef.current.reload()
    } else if (event.type === 'star') {
      if (tab === 'starred') liveScopeRef.current.reload()
      else setEmails(prev => prev.map(m => m.emailId === event.id ? { ...m, isStar: event.value } : m))
    } else if (event.type === 'read') {
      for (const id of event.ids) readQueue.pending.current.delete(id)
      updateRead(event.ids, true)
    } else if (event.type === 'delete') {
      const ids = new Set(event.ids)
      const removed = emailsRef.current.filter(m => ids.has(m.emailId))
      const unread = removed.filter(m => !m.unread).length
      setEmails(prev => prev.filter(m => !ids.has(m.emailId)))
      setEmailTotal(prev => prev === null ? null : Math.max(0, prev - removed.length))
      setEmailUnreadTotal(prev => prev === null ? null : Math.max(0, prev - unread))
      if (selectedEmailId && ids.has(selectedEmailId)) setSelectedEmailId(null)
    }
  })

  const updateRead = useCallback((ids: number[], read: boolean) => {
    const idSet = new Set(ids)
    const changed = emailsRef.current.filter(m => idSet.has(m.emailId) && m.unread !== Number(read))
    if (!changed.length) return
    const patch = (list: EmailItem[]) => list.map(m => idSet.has(m.emailId) ? { ...m, unread: Number(read) } : m)
    emailsRef.current = patch(emailsRef.current)
    setEmails(patch)
    if (inboxLike) {
      const delta = read ? -changed.length : changed.length
      setEmailUnreadTotal(prev => prev === null ? null : Math.max(0, prev + delta))
    }
    if (read) {
      patchCachedLists((list, key) => key.endsWith(':unread') ? list.filter(m => !idSet.has(m.emailId)) : patch(list),
        { readItems: changed })
    } else listCacheRef.current.clear()
  }, [inboxLike, patchCachedLists])

  const readQueue = useReadQueue(ids => {
    updateRead(ids, true)
    publish({ type: 'read', ids })
  }, ids => {
    updateRead(ids, false)
    listCacheRef.current.clear()
    toast.error(lang === 'zh' ? '已读状态保存失败，已恢复未读' : 'Read status could not be saved. Restored unread status.')
    if (serverUnreadOnly || searchActive) liveScopeRef.current.reload()
  })

  const markEmailRead = (item: EmailItem) => {
    const current = emailsRef.current.find(m => m.emailId === item.emailId) ?? item
    if (current.unread !== 0 || readQueue.pending.current.has(item.emailId)) return
    updateRead([item.emailId], true)
    readQueue.enqueue([item.emailId])
  }
  const markEmailReadRef = useRef(markEmailRead)
  markEmailReadRef.current = markEmailRead

  const handleSelectEmail = useCallback(
    (item: EmailItem) => {
      setSelectedEmailId(item.emailId)
      if (tableMode) {
        setDrawerOpen(true)
      }
      markEmailRead(item)
    },
    [tableMode, markEmailRead]
  )

  const startSplitResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault()
      const startX = e.clientX
      const startW = splitWidth
      let latest = startW
      setIsDraggingSplit(true)

      const onMove = (ev: PointerEvent) => {
        latest = Math.max(260, Math.min(520, Math.round(startW + (ev.clientX - startX))))
        setSplitWidth(latest)
      }
      const onUp = () => {
        setIsDraggingSplit(false)
        updateUiPreferences({ mailSplitWidth: latest })
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },
    [splitWidth]
  )

  const startRailResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault()
      const startX = e.clientX
      const startW = railWidth
      let latest = startW
      setIsDraggingRail(true)

      const onMove = (ev: PointerEvent) => {
        latest = Math.max(208, Math.min(340, Math.round(startW + (ev.clientX - startX))))
        setRailWidth(latest)
      }
      const onUp = () => {
        setIsDraggingRail(false)
        updateUiPreferences({ mailboxRailWidth: latest })
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },
    [railWidth]
  )

  const handleCopyAddress = async (addr = activeAccount.email, accountId?: number) => {
    const ok = await copyToClipboard(addr)
    if (ok) {
      if (addr === activeAccount.email) {
        setCopiedAddr(true)
        window.setTimeout(() => setCopiedAddr(false), 1800)
      }
      if (accountId !== undefined) {
        setCopiedAccountId(accountId)
        window.setTimeout(() => {
          setCopiedAccountId((prev) => (prev === accountId ? null : prev))
        }, 1600)
      }
      toastCopied(`${t('copied')}: ${addr}`)
    }
  }

  const addVerify = useAddMailboxVerify(config, lang)

  const handleQuickRandom = async (ttlMinutes = 1440) => {
    if (generatingRandom) return
    setGeneratingRandom(true)
    try {
      const created = await addVerify.run((token) =>
        api.addRandomAccount({ ttlMinutes, style: 'readable', token })
      )
      if (!created) return
      publish({ type: 'accounts' })
      setAccounts((prev) => [
        created,
        ...prev.filter((a) => a.accountId !== created.accountId),
      ])
      setActiveAccountId(created.accountId)
      setSelectedEmailId(null)
      setTab('inbox')
      setView('mail')
      setMobileMenuOpen(false)
      await copyToClipboard(created.email)
      toast.success(`${t('createdSuccess')} · ${created.email}`)
    } catch (err: any) {
      toast.error(err?.message || 'Failed')
    } finally {
      setGeneratingRandom(false)
    }
  }

  const isPrimaryAccount = useCallback(
    (acc: AccountItem) =>
      acc.accountId === user.account.accountId ||
      acc.email.toLowerCase() === user.email.toLowerCase(),
    [user.account.accountId, user.email]
  )

  useEffect(() => {
    if (!mailboxSelecting || !directory.selectAll || directory.busy || directory.more || directory.failed) return
    setSelectedAccountIds(new Set(filteredAccounts.filter(({ acc }) => !isPrimaryAccount(acc)).map(({ acc }) => acc.accountId)))
    directory.setSelectAll(false)
  }, [mailboxSelecting, directory.selectAll, directory.busy, directory.more, directory.failed, directory.setSelectAll, filteredAccounts, isPrimaryAccount])

  const handleExtendAccount = async (accountId: number, ttlMinutes: number) => {
    const target = accounts.find((a) => a.accountId === accountId)
    if (target && isPrimaryAccount(target) && ttlMinutes > 0) return
    try {
      const updated = await api.extendAccount(accountId, ttlMinutes)
      publish({ type: 'accounts' })
      setAccounts((prev) =>
        prev.map((a) => (a.accountId === accountId ? { ...a, ...updated } : a))
      )
      toast.success(t('extendedSuccess'))
    } catch (err: any) {
      toast.error(err?.message || 'Failed')
    }
  }

  const handlePinAccount = async (acc: AccountItem) => {
    try {
      await api.setAccountTop(acc.accountId)
      publish({ type: 'accounts' })
      await loadAccounts()
      toast.success(t('pinnedSuccess'))
    } catch (err: any) {
      toast.error(err?.message || 'Failed')
    }
  }

  const handleToggleAllReceive = async (acc: AccountItem) => {
    const nextVal = acc.allReceive ? 0 : 1
    setAccounts((prev) =>
      prev.map((a) => ({
        ...a,
        allReceive: a.accountId === acc.accountId ? nextVal : 0,
      }))
    )
    try {
      await api.setAccountAllReceive(acc.accountId)
      publish({ type: 'accounts' })
      toast.success(nextVal ? t('allReceiveEnabled') : t('allReceiveDisabled'))
    } catch (err: any) {
      await loadAccounts()
      toast.error(err?.message || 'Failed')
    }
  }

  const reinsertAccount = (acc: AccountItem, index: number) => {
    setAccounts((prev) => {
      if (prev.some((a) => a.accountId === acc.accountId)) return prev
      const next = [...prev]
      next.splice(Math.min(Math.max(index, 0), next.length), 0, acc)
      return next
    })
  }

  const commitAccountDelete = async (accountId: number, keepalive = false) => {
    const pending = pendingAccountDeletesRef.current.get(accountId)
    if (!pending) return
    pendingAccountDeletesRef.current.delete(accountId)
    try {
      await api.deleteAccount(accountId, { keepalive })
      publish({ type: 'accounts' })
    } catch (err: any) {
      if (keepalive) return
      reinsertAccount(pending.acc, pending.index)
      toast.error(err?.message || 'Failed')
    }
  }

  // 页面关闭或组件卸载（如退出登录）时，把还在撤销窗口内的删除立即提交
  useEffect(() => {
    const pendingAccounts = pendingAccountDeletesRef.current
    const pendingEmails = pendingEmailDeletesRef.current
    const flush = () => {
      if (sessionToken.current !== localStorage.getItem('token')) return
      for (const seq of Array.from(pendingEmails.keys())) {
        void commitEmailDelete(seq, true)
      }
      for (const id of Array.from(pendingAccounts.keys())) {
        void commitAccountDelete(id, true)
      }
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleDeleteAccount = (acc: AccountItem) => {
    if (isPrimaryAccount(acc)) return
    const pending = pendingAccountDeletesRef.current
    if (pending.has(acc.accountId)) return
    const index = accounts.findIndex((a) => a.accountId === acc.accountId)
    const wasActive = activeAccountId === acc.accountId
    pending.set(acc.accountId, { acc, index })

    const remaining = accounts.filter((a) => a.accountId !== acc.accountId)
    setAccounts((prev) => prev.filter((a) => a.accountId !== acc.accountId))
    if (wasActive) {
      setActiveAccountId(remaining[0]?.accountId ?? user.account.accountId)
    }

    const commit = () => void commitAccountDelete(acc.accountId)
    toast.success(t('deletedSuccess'), {
      duration: UNDO_TOAST_MS,
      action: {
        label: t('undo'),
        onClick: () => {
          if (!pending.delete(acc.accountId)) return
          reinsertAccount(acc, index)
          if (wasActive) setActiveAccountId(acc.accountId)
        },
      },
      onAutoClose: commit,
      onDismiss: commit,
    })
  }

  const commitAccountBatchDelete = async (ids: number[]) => {
    const pending = pendingAccountDeletesRef.current
    const entries = ids.flatMap((id) => {
      const entry = pending.get(id)
      return entry ? [entry] : []
    })
    if (entries.length === 0) return
    for (const entry of entries) pending.delete(entry.acc.accountId)
    // 接口单次最多处理 90 个，分批提交；失败的批次放回列表
    for (let i = 0; i < entries.length; i += 90) {
      const chunk = entries.slice(i, i + 90)
      try {
        await api.batchDeleteAccounts(chunk.map((e) => e.acc.accountId))
        publish({ type: 'accounts' })
      } catch (err: any) {
        for (const entry of [...chunk].sort((a, b) => a.index - b.index)) {
          reinsertAccount(entry.acc, entry.index)
        }
        toast.error(err?.message || 'Failed')
      }
    }
  }

  /** 批量删除邮箱：与单个删除一样先从列表移除，Toast 关闭后才提交，期间可撤销 */
  const handleBatchDeleteAccounts = (ids: Iterable<number>) => {
    const idSet = new Set(ids)
    const pending = pendingAccountDeletesRef.current
    const targets = accounts
      .map((acc, index) => ({ acc, index }))
      .filter(
        ({ acc }) =>
          idSet.has(acc.accountId) && !isPrimaryAccount(acc) && !pending.has(acc.accountId)
      )
    if (targets.length === 0) return

    const targetIds = new Set(targets.map((item) => item.acc.accountId))
    for (const item of targets) pending.set(item.acc.accountId, item)
    const prevActiveId = targetIds.has(activeAccountId) ? activeAccountId : null
    const remaining = accounts.filter((a) => !targetIds.has(a.accountId))
    setAccounts((prev) => prev.filter((a) => !targetIds.has(a.accountId)))
    if (prevActiveId !== null) {
      setActiveAccountId(remaining[0]?.accountId ?? user.account.accountId)
    }
    setSelectedAccountIds(new Set())
    setMailboxSelecting(false)

    const commit = () => void commitAccountBatchDelete([...targetIds])
    toast.success(t('mailboxBatchDeleted').replace('{n}', String(targets.length)), {
      duration: UNDO_TOAST_MS,
      action: {
        label: t('undo'),
        onClick: () => {
          // targets 按原顺序排列，依次插回原位置即可还原顺序
          const restored = targets.filter((item) => pending.delete(item.acc.accountId))
          for (const item of restored) reinsertAccount(item.acc, item.index)
          if (prevActiveId !== null && restored.length > 0) setActiveAccountId(prevActiveId)
        },
      },
      onAutoClose: commit,
      onDismiss: commit,
    })
  }

  const toggleAccountSelected = (accountId: number) => {
    setSelectedAccountIds((prev) => {
      const next = new Set(prev)
      if (next.has(accountId)) next.delete(accountId)
      else next.add(accountId)
      return next
    })
  }

  const handleToggleStar = async (item: EmailItem) => {
    const nextStar = item.isStar ? 0 : 1
    setEmails((prev) =>
      prev.map((m) => (m.emailId === item.emailId ? { ...m, isStar: nextStar } : m))
    )
    try {
      if (nextStar) {
        await api.addStar(item.emailId)
      } else {
        await api.cancelStar(item.emailId)
      }
      publish({ type: 'star', id: item.emailId, value: nextStar })
      patchCachedLists((list) =>
        list.map((m) => (m.emailId === item.emailId ? { ...m, isStar: nextStar } : m))
      )
      listCacheRef.current.delete('starred')
      if (!nextStar && tab === 'starred') {
        setEmails((prev) => prev.filter((m) => m.emailId !== item.emailId))
        setEmailTotal(prev => prev === null ? null : Math.max(0, prev - 1))
        if (selectedEmailId === item.emailId) setSelectedEmailId(null)
      }
    } catch {
      setEmails((prev) =>
        prev.map((m) =>
          m.emailId === item.emailId ? { ...m, isStar: item.isStar } : m
        )
      )
    }
  }

  const restoreDeletedEmails = (pending: PendingEmailDelete) => {
    const cache = listCacheRef.current
    if (listIdRef.current !== pending.listId) {
      // 已切到别的列表，各缓存的数量都扣过了，直接丢弃并重新拉取
      cache.clear()
      liveScopeRef.current.reload()
      return
    }
    for (const key of Array.from(cache.keys())) {
      if (key !== loadedCacheKeyRef.current) cache.delete(key)
    }
    setEmails((prev) => {
      const known = new Set(prev.map((m) => m.emailId))
      const back = pending.items.filter((m) => !known.has(m.emailId))
      if (back.length === 0) return prev
      return [...prev, ...back].sort((a, b) => b.emailId - a.emailId)
    })
    if (pending.removedCount > 0) {
      setEmailTotal((prev) => (prev === null ? prev : prev + pending.removedCount))
    }
    if (pending.removedUnread > 0) {
      setEmailUnreadTotal((prev) => (prev === null ? prev : prev + pending.removedUnread))
    }
    if (pending.selectedId !== null) {
      setSelectedEmailId(pending.selectedId)
      if (pending.drawerOpen) setDrawerOpen(true)
    }
  }

  const commitEmailDelete = async (seq: number, keepalive = false) => {
    const pending = pendingEmailDeletesRef.current.get(seq)
    if (!pending) return
    pendingEmailDeletesRef.current.delete(seq)
    try {
      await api.deleteEmails(
        pending.items.map((m) => m.emailId),
        { keepalive }
      )
      publish({ type: 'delete', ids: pending.items.map(item => item.emailId) })
    } catch (err: any) {
      if (keepalive) return
      restoreDeletedEmails(pending)
      toast.error(err?.message || 'Delete failed')
    }
  }

  const deleteEmailsWithUndo = (targets: EmailItem[]) => {
    if (targets.length === 0) return
    const idSet = new Set(targets.map((m) => m.emailId))
    const items = targets.map((m) => emails.find((e) => e.emailId === m.emailId) ?? m)
    const removedUnread = inboxLike ? items.filter((m) => m.unread === 0).length : 0
    const selectedId =
      selectedEmailId !== null && idSet.has(selectedEmailId) ? selectedEmailId : null
    const seq = ++emailDeleteSeqRef.current
    pendingEmailDeletesRef.current.set(seq, {
      items,
      listId,
      removedCount: items.length,
      removedUnread,
      selectedId,
      drawerOpen,
    })

    const dropDeleted = (list: EmailItem[]) => list.filter((m) => !idSet.has(m.emailId))
    setEmails(dropDeleted)
    setEmailTotal((prev) => (prev === null ? prev : Math.max(0, prev - items.length)))
    if (removedUnread > 0) {
      setEmailUnreadTotal((prev) => (prev === null ? prev : Math.max(0, prev - removedUnread)))
    }
    patchCachedLists(dropDeleted, { deletedItems: items })
    if (selectedId !== null) {
      setSelectedEmailId(null)
      setDrawerOpen(false)
    }

    const commit = () => void commitEmailDelete(seq)
    toast.success(
      items.length > 1
        ? t('emailsDeleted').replace('{n}', String(items.length))
        : t('deletedSuccess'),
      {
        duration: UNDO_TOAST_MS,
        action: {
          label: t('undo'),
          onClick: () => {
            const pending = pendingEmailDeletesRef.current.get(seq)
            if (!pending) return
            pendingEmailDeletesRef.current.delete(seq)
            restoreDeletedEmails(pending)
          },
        },
        onAutoClose: commit,
        onDismiss: commit,
      }
    )
  }

  const handleDeleteEmail = (item: EmailItem) => deleteEmailsWithUndo([item])

  const toggleBatchId = (id: number) => {
    setBatchIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleBatchSelectAll = () => {
    const visibleIds = filteredEmails.map((m) => m.emailId)
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => batchIds.has(id))
    if (allSelected) {
      setBatchIds(new Set())
    } else {
      setBatchIds(new Set(visibleIds))
    }
  }

  const handleBatchMarkRead = () => {
    const ids = emails.filter(m => batchIds.has(m.emailId) && m.unread === 0).map(m => m.emailId)
    updateRead(ids, true)
    readQueue.enqueue(ids)
    setBatchIds(new Set())
    setBatchMode(false)
  }

  const handleBatchDelete = () => {
    if (batchIds.size === 0 || !canDeleteEmail) return
    deleteEmailsWithUndo(emails.filter((m) => batchIds.has(m.emailId)))
    setBatchIds(new Set())
    setBatchMode(false)
  }

  const handleCopyCodeDirect = async (e: React.MouseEvent, item: EmailItem) => {
    e.stopPropagation()
    if (!item.code) return
    const ok = await copyToClipboard(item.code)
    if (ok) {
      setCopiedCodeEmailId(item.emailId)
      window.setTimeout(() => {
        setCopiedCodeEmailId((prev) => (prev === item.emailId ? null : prev))
      }, 1600)
      toastCopied(`${t('copied')}: ${item.code}`)
      markEmailRead(item)
    }
  }

  const openView = (next: WorkspaceView) => {
    setView(next)
    setMobileMenuOpen(false)
  }

  const openSysSection = (sec: SysSettingSectionId) => {
    setSysSection(sec)
    setSysMenuOpen(true)
    setView('sys-settings')
    history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}#/sys-settings?sec=${sec}`
    )
    window.dispatchEvent(new Event('kmail:sys-sec'))
    setMobileMenuOpen(false)
  }

  const handleClickSysParent = () => {
    if (view !== 'sys-settings') {
      openSysSection(sysSection)
    } else {
      setSysMenuOpen((v) => !v)
    }
  }

  const openAccountTab = (subTab: 'appearance' | 'profile') => {
    window.location.hash = `#/account?tab=${subTab}`
    setView('account')
    setMobileMenuOpen(false)
  }

  const adminDestination = () =>
    adminViews.find(v => v.id === lastAdminViewRef.current) ?? adminViews[0]

  const preloadTopDest = (dest: TopNavDest) => {
    if (dest === 'account') personalViews.find(v => v.id === 'account')?.preload()
    if (dest === 'admin') adminDestination()?.preload()
  }

  const handleSelectTopDest = (dest: TopNavDest) => {
    if (dest === 'mail') {
      openView('mail')
    } else if (dest === 'account') {
      openAccountTab('appearance')
    } else if (adminViews.length > 0) {
      openView(adminDestination().id)
    }
  }

  const selectTab = (next: NavTab) => {
    setView('mail')
    setTab(next)
    setQuickFilter('all')
    setSelectedEmailId(null)
    setMobileMenuOpen(false)
  }

  const selectAccount = (accountId: number) => {
    setView('mail')
    setActiveAccountId(accountId)
    setTab('inbox')
    setQuickFilter('all')
    setSelectedEmailId(null)
    setMobileMenuOpen(false)
  }

  const navItems: Array<{
    id: NavTab
    label: string
    Icon: typeof Inbox
    squircle: string
    badge?: number
  }> = [
    {
      id: 'inbox',
      label: t('inbox'),
      Icon: Inbox,
      squircle: 'bg-gradient-to-b from-[#3B9EFF] to-[#126DFF]',
      badge: tab === 'inbox' && listTab === 'inbox' ? unreadCount : 0,
    },
    ...(mailboxCounts.all > 1
      ? [
          {
            id: 'all' as NavTab,
            label: t('allMail'),
            Icon: LayoutList,
            squircle: 'bg-gradient-to-b from-[#A78BFA] to-[#6D5AE6]',
            badge: tab === 'all' && listTab === 'all' ? unreadCount : 0,
          },
        ]
      : []),
    {
      id: 'starred',
      label: t('starred'),
      Icon: Star,
      squircle: 'bg-gradient-to-b from-[#FBBF24] to-[#D97706]',
    },
    ...(canSendEmail
      ? [
          {
            id: 'sent' as NavTab,
            label: t('sent'),
            Icon: Send,
            squircle: 'bg-gradient-to-b from-[#34D399] to-[#0D9488]',
          },
          {
            id: 'drafts' as NavTab,
            label: t('drafts'),
            Icon: FileText,
            squircle: 'bg-gradient-to-b from-[#94A3B8] to-[#64748B]',
            badge: drafts.length,
          },
        ]
      : []),
  ]

  void tick

  const sentNavRef = useRef({ view, tab, activeAccountId, hasQuota: false, reload: () => loadEmails({ silent: true }) })
  sentNavRef.current = { view, tab, activeAccountId, hasQuota: Boolean(sendQuota), reload: () => loadEmails({ silent: true }) }

  const renderExtendItems = (accountId: number, onlyPermanent = false) =>
    TTL_PRESETS.filter((p) => !onlyPermanent || p.minutes === 0).map((p) => (
      <DropdownItem
        key={p.minutes}
        onSelect={() => handleExtendAccount(accountId, p.minutes)}
      >
        {p.minutes === 0 ? (
          <InfinityIcon className="h-4 w-4 text-fg-3" />
        ) : (
          <Clock className="h-4 w-4 text-fg-3" />
        )}
        <span>{lang === 'zh' ? p.zh : p.en}</span>
      </DropdownItem>
    ))

  /* ====================================================================== */
  /* 可复用的多邮箱列表块 (同时服务于左侧邮箱轨 & 移动端抽屉)               */
  /* ====================================================================== */
  const renderMailboxListSection = (standaloneScroll = false) => {
    const showFilterPills =
      mailboxFilter !== 'all' || (mailboxCounts.temp > 0 && mailboxCounts.perm > 0)
    const filterScope = standaloneScroll ? 'rail' : 'drawer'
    const canManageMailboxes = canDeleteAccount && mailboxCounts.all > 1
    const selecting = canManageMailboxes && mailboxSelecting
    const expiredIds = filteredAccounts.map(({ acc }) => acc)
      .filter((a) => !isPrimaryAccount(a) && isExpired(a.expireTime))
      .map((a) => a.accountId)
    const selectableIds = filteredAccounts
      .filter(({ acc }) => !isPrimaryAccount(acc))
      .map(({ acc }) => acc.accountId)
    const selectedCount = accounts.filter((a) => selectedAccountIds.has(a.accountId)).length
    const allSelected =
      selectableIds.length > 0 && selectableIds.every((id) => selectedAccountIds.has(id))
    const exitSelecting = () => {
      setMailboxSelecting(false)
      setSelectedAccountIds(new Set())
    }

    return (
      <div className={cn('flex flex-col', standaloneScroll && 'min-h-0 flex-1')}>
        {/* 1. 顶部标题与快捷新建操作簇 */}
        <div
          className={cn(
            'flex shrink-0 items-center justify-between gap-2',
            standaloneScroll ? 'px-3 pb-2 pt-3' : 'px-3 pb-2 pt-1.5'
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[12.5px] font-semibold tracking-tight text-fg">
              {t('mailboxes')}
            </span>
            <span className="inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-full border border-black/[0.05] bg-white/65 px-1.5 font-mono text-[10.5px] font-semibold tabular-nums text-fg-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] dark:border-white/[0.08] dark:bg-white/[0.08] dark:shadow-none">
              {mailboxQuery.trim() || mailboxFilter !== 'all'
                ? `${filteredAccounts.length}/${mailboxCounts.all}`
                : mailboxCounts.all}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {canManageMailboxes && (
              <button
                type="button"
                onClick={() => (selecting ? exitSelecting() : setMailboxSelecting(true))}
                title={selecting ? t('mailboxManageDone') : t('mailboxManage')}
                aria-pressed={selecting}
                className={cn(
                  'inline-flex h-6.5 w-6.5 items-center justify-center rounded-lg border transition-all cursor-pointer',
                  selecting
                    ? 'border-accent/35 bg-accent-soft text-accent'
                    : 'border-transparent text-fg-3 hover:border-line hover:bg-surface/70 hover:text-fg'
                )}
              >
                <CheckSquare className="h-3.5 w-3.5" />
              </button>
            )}
            {mailboxCounts.all > 1 && mailboxCounts.all < 4 && (
              <button
                type="button"
                onClick={() => {
                  if (mailboxSearchVisible && !mailboxQuery) {
                    setMailboxSearchOpen(false)
                  } else {
                    setMailboxSearchOpen(true)
                    window.requestAnimationFrame(() => mailboxSearchRef.current?.focus())
                  }
                }}
                title={t('searchMailbox')}
                className={cn(
                  'inline-flex h-6.5 w-6.5 items-center justify-center rounded-lg border transition-all cursor-pointer',
                  mailboxSearchVisible
                    ? 'border-accent/35 bg-accent-soft text-accent'
                    : 'border-transparent text-fg-3 hover:border-line hover:bg-surface/70 hover:text-fg'
                )}
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            )}
            {canAddAccount && (
              <>
                <button
                  type="button"
                  disabled={generatingRandom}
                  onClick={() => handleQuickRandom(1440)}
                  title={t('randomMailbox')}
                  className="group inline-flex h-6.5 items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft px-2 text-[11px] font-semibold text-accent-ink shadow-2xs transition-all hover:border-accent/55 hover:bg-accent hover:text-white active:scale-[0.97] cursor-pointer disabled:opacity-50"
                >
                  <DiceIcon className="h-3.5 w-3.5" rolling={generatingRandom} />
                  <span>{t('randomMailbox')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(true)
                    setMobileMenuOpen(false)
                  }}
                  title={t('customMailbox')}
                  className="inline-flex h-6.5 w-6.5 items-center justify-center rounded-lg border border-black/[0.07] bg-white/70 text-fg-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] transition-all hover:border-accent/35 hover:bg-white hover:text-fg active:scale-[0.95] dark:border-white/[0.09] dark:bg-white/[0.07] dark:shadow-none dark:hover:bg-white/[0.13] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* 2. 液态磨砂搜索框 */}
        {mailboxSearchVisible && (
          <div className="relative mx-2.5 mb-2 shrink-0">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
            <input
              ref={mailboxSearchRef}
              value={mailboxQuery}
              onChange={(e) => setMailboxQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const first = filteredAccounts[0]
                  if (first) selectAccount(first.acc.accountId)
                } else if (e.key === 'Escape') {
                  if (mailboxQuery) setMailboxQuery('')
                  else {
                    setMailboxSearchOpen(false)
                    e.currentTarget.blur()
                  }
                }
              }}
              placeholder={t('searchMailbox')}
              className="mailbox-search-pill"
            />
            {mailboxQuery && (
              <button
                type="button"
                onClick={() => {
                  setMailboxQuery('')
                  mailboxSearchRef.current?.focus()
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        {/* 3. 全部 / 临时 / 永久 微胶囊筛选器 */}
        {showFilterPills && (
          <div className="mx-2.5 mb-2 grid shrink-0 grid-cols-3 gap-0.5 rounded-[10px] border border-black/[0.05] bg-black/[0.035] p-0.5 dark:border-white/[0.06] dark:bg-white/[0.04]">
            {(
              [
                { id: 'all' as MailboxKindFilter, label: t('mailboxFilterAll'), count: mailboxCounts.all },
                { id: 'temp' as MailboxKindFilter, label: t('mailboxFilterTemp'), count: mailboxCounts.temp },
                { id: 'perm' as MailboxKindFilter, label: t('mailboxFilterPerm'), count: mailboxCounts.perm },
              ] as const
            ).map((f) => {
              const active = mailboxFilter === f.id
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMailboxFilter(f.id)}
                  className={cn(
                    'relative z-10 inline-flex h-[23px] items-center justify-center gap-1 rounded-[8px] px-1.5 text-[11px] transition-colors cursor-pointer select-none',
                    active ? 'font-semibold text-fg' : 'font-medium text-fg-3 hover:text-fg-2'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId={`mb-filter-pill-${filterScope}`}
                      transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                      className="absolute inset-0 -z-10 rounded-[8px] bg-white/95 shadow-[0_1px_2px_rgba(15,23,42,0.08),inset_0_1px_0_#fff] dark:bg-white/[0.13] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_1px_3px_rgba(0,0,0,0.35)]"
                    />
                  )}
                  <span className="truncate">{f.label}</span>
                  <span
                    className={cn(
                      'font-mono text-[10px] tabular-nums',
                      active ? 'text-accent' : 'opacity-65'
                    )}
                  >
                    {f.count}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {/* 批量管理操作条 */}
        {selecting && (
          <div className="mx-2.5 mb-2 shrink-0 rounded-[10px] border border-line bg-surface/70 p-1.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-[11.5px] font-medium tabular-nums text-fg-2">
                {t('mailboxSelected').replace('{n}', String(selectedCount))}
              </span>
              <button
                type="button"
                onClick={exitSelecting}
                className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg cursor-pointer"
              >
                {t('mailboxManageDone')}
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              <button
                type="button"
                disabled={!directory.selectAll && (selectableIds.length === 0 || directory.busy)}
                onClick={() => {
                  if (directory.more || directory.selectAll) {
                    directory.setSelectAll(!directory.selectAll)
                    return
                  }
                  setSelectedAccountIds((prev) => {
                    const next = new Set(prev)
                    for (const id of selectableIds) {
                      if (allSelected) next.delete(id)
                      else next.add(id)
                    }
                    return next
                  })
                }}
                className="inline-flex h-6 items-center rounded-md border border-line px-2 text-[11px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40 cursor-pointer"
              >
                {directory.selectAll ? t('cancel') : allSelected && !directory.more ? t('mailboxSelectNone') : t('mailboxSelectAll')}
              </button>
              {expiredIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedAccountIds(new Set(expiredIds))}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-line px-2 text-[11px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg cursor-pointer"
                >
                  <Clock className="h-3 w-3" />
                  {t('mailboxSelectExpired')}
                  <span className="font-mono text-[10px] tabular-nums text-red-500">{expiredIds.length}</span>
                </button>
              )}
              <button
                type="button"
                disabled={selectedCount === 0 || directory.selectAll}
                onClick={() => handleBatchDeleteAccounts(selectedAccountIds)}
                className="ml-auto inline-flex h-6 items-center gap-1 rounded-md bg-red-500/10 px-2 text-[11px] font-semibold text-red-600 transition-colors hover:bg-red-500/18 disabled:opacity-40 dark:text-red-400 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                {t('mailboxDeleteSelected')}
              </button>
            </div>
          </div>
        )}

        {/* 过期邮箱提示：一键清理 */}
        {!selecting && canDeleteAccount && expiredIds.length > 0 && (
          <div className="mx-2.5 mb-2 flex shrink-0 items-center justify-between gap-2 rounded-[10px] border border-red-500/15 bg-red-500/[0.06] py-1 pl-2.5 pr-1">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-red-600 dark:text-red-400">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {t('mailboxExpiredHint').replace('{n}', String(expiredIds.length))}
              </span>
            </span>
            <button
              type="button"
              onClick={() => handleBatchDeleteAccounts(expiredIds)}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-red-500/12 px-2 text-[11px] font-semibold text-red-600 transition-colors hover:bg-red-500/20 dark:text-red-400 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
              {t('mailboxCleanExpired')}
            </button>
          </div>
        )}

        {/* 4. 邮箱卡片滚动列表（带纵向边缘渐隐遮罩） */}
        <div
          className={cn(
            'space-y-1 px-2',
            standaloneScroll
              ? 'mailbox-scroll-fade min-h-0 flex-1 overflow-y-auto pb-3 pt-0.5'
              : 'pb-4'
          )}
        >
          {/* 移动端抽屉顶部的导航里已有“全部收件”，这里只在独立邮箱轨道中再放一个入口 */}
          {standaloneScroll && mailboxCounts.all > 1 && !mailboxQuery.trim() && !selecting && (
            <div
              data-active={view === 'mail' && tab === 'all'}
              onClick={() => selectTab('all')}
              title={t('allMailDesc')}
              className="mailbox-card group cursor-pointer overflow-hidden px-2.5 py-2"
            >
              <span
                aria-hidden
                className={cn(
                  'pointer-events-none absolute bottom-2.5 left-0 top-2.5 w-[3px] rounded-r-full transition-all duration-200',
                  view === 'mail' && tab === 'all'
                    ? 'bg-accent opacity-100 shadow-[0_0_8px_var(--c-accent)]'
                    : 'bg-fg-3/35 opacity-0 group-hover:opacity-55'
                )}
              />
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br from-violet-500 to-indigo-500 text-white shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.45),0_2px_6px_-1px_rgba(124,58,237,0.4)] transition-transform duration-150 group-hover:scale-[1.03]">
                  <LayoutList className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex h-[20px] items-center justify-between gap-1.5">
                    <span
                      className={cn(
                        'truncate text-[12.5px] leading-4.5 tracking-[-0.01em]',
                        view === 'mail' && tab === 'all'
                          ? 'font-semibold text-fg'
                          : 'font-medium text-fg/90 group-hover:text-fg'
                      )}
                    >
                      {t('allMail')}
                    </span>
                    <span className="shrink-0 rounded-md bg-accent/12 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-3.5 tabular-nums text-accent-ink">
                      {mailboxCounts.all}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] leading-4 text-fg-3">
                    {mailboxCounts.all} {t('mailboxUnit')} · {t('newestFirst')}
                  </div>
                </div>
              </div>
            </div>
          )}

          {filteredAccounts.length === 0 && !directory.more && (
            <div className="px-3 py-7 text-center text-xs text-fg-3">
              {t('noMailboxMatch')}
            </div>
          )}

          <WindowedRows items={filteredAccounts} estimate={58} gap="space-y-1">{({ acc, hits }, idx) => {
            const isCurrent =
              view === 'mail' && tab !== 'all' && acc.accountId === activeAccount.accountId
            const isPrimary = isPrimaryAccount(acc)
            const isUnified = Boolean(acc.allReceive)
            const rem = acc.expireTime ? formatRemainingTime(acc.expireTime, lang) : ''
            const exp = isExpired(acc.expireTime)
            const ttlProg = getRemainingProgress(acc.expireTime, acc.createTime)
            const isCopied = copiedAccountId === acc.accountId
            const parts = splitEmailAddress(acc.email)
            const isChecked = selecting && selectedAccountIds.has(acc.accountId)
            void tick

            return (
              <div
                key={acc.accountId}
                data-active={!selecting && isCurrent}
                role={selecting ? 'checkbox' : undefined}
                aria-checked={selecting ? isChecked : undefined}
                aria-disabled={selecting && isPrimary ? true : undefined}
                title={selecting && isPrimary ? t('mailboxPrimaryLocked') : undefined}
                onClick={() => {
                  if (!selecting) selectAccount(acc.accountId)
                  else if (!isPrimary) toggleAccountSelected(acc.accountId)
                }}
                className={cn(
                  'mailbox-card group overflow-hidden px-2.5 py-2',
                  selecting && isPrimary ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'
                )}
                data-checked={isChecked || undefined}
              >
                {/* 贴边流光选中指示条 */}
                <span
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute bottom-2.5 left-0 top-2.5 w-[3px] rounded-r-full transition-all duration-200',
                    isCurrent && !selecting
                      ? 'bg-accent opacity-100 shadow-[0_0_8px_var(--c-accent)]'
                      : 'bg-fg-3/35 opacity-0 group-hover:opacity-55'
                  )}
                />

                <div className="flex items-center gap-2.5">
                  {/* 双字母 / 语义图标精致圆角徽章 */}
                  <div className="relative shrink-0">
                    {selecting && !isPrimary ? (
                      <div
                        aria-hidden
                        className={cn(
                          'flex h-8 w-8 items-center justify-center rounded-[10px] border transition-colors',
                          isChecked
                            ? 'border-accent bg-accent text-white'
                            : 'border-line-strong bg-surface-2/60 text-transparent group-hover:border-accent/50'
                        )}
                      >
                        <Check className="h-4 w-4" strokeWidth={2.6} />
                      </div>
                    ) : (
                      <div
                        className={cn(
                          'flex h-8 w-8 items-center justify-center rounded-[10px] text-[10.5px] font-bold tracking-tight transition-transform duration-150 group-hover:scale-[1.03]',
                          isUnified
                            ? 'bg-gradient-to-br from-indigo-500 to-cyan-500 text-white shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.45),0_2px_6px_-1px_rgba(99,102,241,0.4)]'
                            : isPrimary
                              ? 'bg-gradient-to-br from-indigo-500/22 via-violet-500/16 to-blue-500/22 text-indigo-700 ring-1 ring-indigo-500/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:from-indigo-400/25 dark:to-violet-500/28 dark:text-indigo-200 dark:ring-indigo-400/30 dark:shadow-none'
                              : cn(
                                  getMailboxSquircleTone(acc.email),
                                  'shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                )
                        )}
                      >
                        {isUnified ? (
                          <Layers className="h-3.5 w-3.5" />
                        ) : isPrimary ? (
                          <ShieldCheck className="h-3.5 w-3.5" />
                        ) : (
                          getMailboxMonogram(parts.local)
                        )}
                      </div>
                    )}
                    {isCurrent && !selecting && (
                      <span
                        aria-hidden
                        className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-slate-900"
                      />
                    )}
                  </div>

                  {/* 双行无遮挡信息区 */}
                  <div className="min-w-0 flex-1">
                    {/* 第一行：前缀 + 角色标签 | 右侧有效期胶囊（悬停平滑切换为操作组，绝不遮挡文字） */}
                    <div className="flex h-[20px] items-center justify-between gap-1.5">
                      <div className="flex min-w-0 flex-1 items-center gap-1">
                        <span
                          className={cn(
                            'truncate text-[12.5px] leading-4.5 tracking-[-0.01em]',
                            isCurrent
                              ? 'font-semibold text-fg'
                              : 'font-medium text-fg/90 group-hover:text-fg'
                          )}
                        >
                          {renderHighlighted(parts.local, hits, 0)}
                        </span>
                        {isUnified ? (
                          <span className="shrink-0 rounded bg-accent/14 px-1 py-px text-[9.5px] font-semibold leading-3.5 text-accent">
                            {t('allReceiveBadge')}
                          </span>
                        ) : isPrimary ? (
                          <span className="shrink-0 rounded bg-indigo-500/12 px-1 py-px text-[9.5px] font-semibold leading-3.5 text-indigo-600 dark:text-indigo-300">
                            {t('primaryBadge')}
                          </span>
                        ) : null}
                      </div>

                      {/* 常态显示 TTL / 永久徽章 */}
                      <div
                        className={cn(
                          'shrink-0 items-center',
                          selecting
                            ? 'inline-flex'
                            : isCopied
                              ? 'hidden'
                              : 'inline-flex group-hover:hidden group-focus-within:hidden group-has-[[data-state=open]]:hidden'
                        )}
                      >
                        {rem ? (
                          <span
                            className={cn(
                              'rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium leading-3.5 tabular-nums',
                              exp || ttlProg?.tone === 'urgent'
                                ? 'bg-red-500/12 text-red-600 dark:text-red-400'
                                : ttlProg?.tone === 'warning'
                                  ? 'bg-amber-500/14 text-amber-700 dark:text-amber-300'
                                  : 'bg-emerald-500/11 text-emerald-700 dark:text-emerald-400'
                            )}
                          >
                            {rem}
                          </span>
                        ) : (
                          <span
                            title={t('permanent')}
                            className="inline-flex items-center rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-emerald-600 dark:text-emerald-400"
                          >
                            <InfinityIcon className="h-3 w-3" />
                          </span>
                        )}
                      </div>

                      {/* 悬停 / 菜单激活 / 刚复制时原地切换为快捷按钮组 */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          'shrink-0 items-center gap-0.5',
                          selecting
                            ? 'hidden'
                            : isCopied
                              ? 'inline-flex'
                              : 'hidden group-hover:inline-flex group-focus-within:inline-flex group-has-[[data-state=open]]:inline-flex'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => handleCopyAddress(acc.email, acc.accountId)}
                          title={t('copyAddress')}
                          className={cn(
                            'inline-flex h-5.5 w-5.5 items-center justify-center rounded-md transition-colors cursor-pointer',
                            isCopied
                              ? 'bg-emerald-500/15 text-emerald-500'
                              : 'text-fg-3 hover:bg-black/[0.06] hover:text-fg dark:hover:bg-white/[0.1]'
                          )}
                        >
                          {isCopied ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>

                        <Dropdown>
                          <DropdownTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex h-5.5 w-5.5 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-black/[0.06] hover:text-fg data-[state=open]:bg-black/[0.07] data-[state=open]:text-fg dark:hover:bg-white/[0.1] dark:data-[state=open]:bg-white/[0.12] cursor-pointer"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                          </DropdownTrigger>
                          <DropdownContent align="start">
                            <DropdownItem
                              onSelect={() => handleCopyAddress(acc.email, acc.accountId)}
                            >
                              <Copy className="h-4 w-4 text-fg-3" />
                              <span>{t('copyAddress')}</span>
                            </DropdownItem>

                            {canShareAccount && (
                              <DropdownItem
                                onSelect={() => {
                                  setShareAccount(acc)
                                  setShareOpen(true)
                                }}
                              >
                                <Link2 className="h-4 w-4 text-fg-3" />
                                <span>{t('shareInbox')}</span>
                              </DropdownItem>
                            )}

                            <DropdownItem onSelect={() => handleToggleAllReceive(acc)}>
                              <Layers
                                className={cn(
                                  'h-4 w-4',
                                  isUnified ? 'text-accent' : 'text-fg-3'
                                )}
                              />
                              <span>
                                {isUnified ? t('cancelAllReceive') : t('toggleAllReceive')}
                              </span>
                            </DropdownItem>

                            {!isPrimary && idx > 0 && (
                              <DropdownItem onSelect={() => handlePinAccount(acc)}>
                                <ArrowUpToLine className="h-4 w-4 text-fg-3" />
                                <span>{t('pinToTop')}</span>
                              </DropdownItem>
                            )}

                            {(!isPrimary || Boolean(acc.expireTime)) && (
                              <DropdownSub>
                                <DropdownSubTrigger>
                                  <Clock className="h-4 w-4 text-fg-3" />
                                  <span>{t('extend')}</span>
                                </DropdownSubTrigger>
                                <DropdownSubContent>
                                  {renderExtendItems(acc.accountId, isPrimary)}
                                </DropdownSubContent>
                              </DropdownSub>
                            )}

                            {canDeleteAccount && !isPrimary && (
                              <>
                                <DropdownSeparator />
                                <DropdownItem danger onSelect={() => handleDeleteAccount(acc)}>
                                  <Trash2 className="h-4 w-4" />
                                  <span>{t('delete')}</span>
                                </DropdownItem>
                              </>
                            )}
                          </DropdownContent>
                        </Dropdown>
                      </div>
                    </div>

                    {/* 第二行：域名 + 悬停时补充展示倒计时（保证悬停操作时也不丢失有效期信息） */}
                    <div className="mt-0.5 flex items-center justify-between gap-1.5 font-mono text-[11px] leading-4 text-fg-3">
                      <span className="truncate">
                        {renderHighlighted(parts.domain, hits, parts.local.length)}
                      </span>
                      {rem && (
                        <span
                          className={cn(
                            'hidden shrink-0 text-[10px] tabular-nums',
                            !selecting && 'group-hover:inline group-has-[[data-state=open]]:inline',
                            exp ? 'text-red-500' : 'text-fg-3/85'
                          )}
                        >
                          {rem}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* ModelProbe 同款底部 2px 实时有效期进度条 */}
                {ttlProg && (
                  <div
                    aria-hidden
                    className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-black/[0.055] dark:bg-white/[0.08]"
                  >
                    <div
                      style={{ width: `${ttlProg.percent}%` }}
                      className={cn(
                        'h-full rounded-full transition-[width] duration-300',
                        ttlProg.tone === 'expired' || ttlProg.tone === 'urgent'
                          ? 'bg-red-500'
                          : ttlProg.tone === 'warning'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500/85'
                      )}
                    />
                  </div>
                )}
              </div>
            )
          }}</WindowedRows>
          {directory.failed ? (
            <button className="rc-pill-btn px-3 py-2 text-xs" onClick={() => void directory.retry()}>
              {lang === 'zh' ? '邮箱加载失败，重试' : 'Retry loading mailboxes'}
            </button>
          ) : directory.more && (
            <MailListFooter lang={lang} shown={filteredAccounts.length} total={mailboxQuery.trim() ? null : mailboxCounts[mailboxFilter]}
              hasMore loading={directory.busy} onLoadMore={() => void loadAccounts(true)} />
          )}
        </div>
      </div>
    )
  }

  const renderAdminSidebarItem = (
    item: (typeof ADMIN_VIEWS)[number],
    opts?: { hideSubOnMobileStrip?: boolean }
  ) => {
    const Icon = item.icon
    const isSys = item.id === 'sys-settings'
    const isCurrentView = view === item.id

    if (!isSys) {
      return (
        <button
          key={item.id}
          type="button"
          data-active={isCurrentView}
          onMouseEnter={item.preload}
          onFocus={item.preload}
          onClick={() => openView(item.id)}
          className="sidebar-nav-item shrink-0 md:w-full"
        >
          <span className={cn('rc-squircle', ADMIN_SQUIRCLE_TONES[item.id])}>
            <Icon className="h-3.5 w-3.5 text-white" />
          </span>
          <span className="truncate">{item.label[lang]}</span>
        </button>
      )
    }

    const parentHighlighted = isCurrentView && !sysMenuOpen

    return (
      <div key={item.id} className="shrink-0 md:w-full">
        <button
          type="button"
          data-active={parentHighlighted}
          onMouseEnter={item.preload}
          onFocus={item.preload}
          onClick={handleClickSysParent}
          className={cn(
            'sidebar-nav-item shrink-0 md:w-full',
            isCurrentView && sysMenuOpen && 'font-semibold text-fg'
          )}
        >
          <span className={cn('rc-squircle', ADMIN_SQUIRCLE_TONES[item.id])}>
            <Icon className="h-3.5 w-3.5 text-white" />
          </span>
          <span className="flex-1 truncate text-left">{item.label[lang]}</span>
          <span
            role="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation()
              setSysMenuOpen((v) => !v)
            }}
            className={cn(
              'hidden rounded p-0.5 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg md:inline-flex',
              !opts?.hideSubOnMobileStrip && 'inline-flex'
            )}
          >
            <ChevronRight
              className={cn(
                'h-3.5 w-3.5 transition-transform duration-150',
                sysMenuOpen && 'rotate-90'
              )}
            />
          </span>
        </button>

        <AnimatePresence initial={false}>
          {sysMenuOpen && (
            <motion.div
              key="sys-sub-nav"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className={cn(
                'overflow-hidden',
                opts?.hideSubOnMobileStrip && 'hidden md:block'
              )}
            >
              <div className="mb-1 ml-[20px] mt-1 space-y-0.5 border-l border-line-strong/75 pl-2">
                {SYS_SETTING_SECTIONS.map((sub) => {
                  const SubIcon = sub.icon
                  const subActive = isCurrentView && sysSection === sub.id
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => openSysSection(sub.id)}
                      className={cn(
                        'group relative flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2.5 text-left text-[12.5px] transition-all duration-150 cursor-pointer',
                        subActive
                          ? 'bg-white/85 font-semibold text-fg shadow-[0_0_0_0.5px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.06)] dark:bg-white/11 dark:text-white dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]'
                          : 'font-medium text-fg-2 hover:bg-black/[0.04] hover:text-fg dark:hover:bg-white/[0.055]'
                      )}
                    >
                      <SubIcon
                        className={cn(
                          'h-3.5 w-3.5 shrink-0 transition-colors',
                          subActive
                            ? 'text-accent'
                            : 'text-fg-3 group-hover:text-fg-2'
                        )}
                      />
                      <span className="truncate">{sub.shortLabel[lang]}</span>
                    </button>
                  )
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    )
  }

  /* ====================================================================== */
  /* 移动端抽屉里的完整导航：文件夹、管理入口与邮箱列表                        */
  /* ====================================================================== */
  const expandedVibrancySidebar = (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="space-y-1 px-2.5 pt-2.5">
        {navItems.map((item) => {
          const active = view === 'mail' && tab === item.id
          const Icon = item.Icon
          return (
            <button
              key={item.id}
              type="button"
              data-active={active}
              onClick={() => selectTab(item.id)}
              className="sidebar-nav-item"
            >
              <span className={cn('rc-squircle', item.squircle)}>
                <Icon className="h-3.5 w-3.5 text-white" />
              </span>
              <span className="flex-1 truncate text-left">{item.label}</span>
              {item.badge ? (
                <span className="rounded-full bg-accent/18 px-1.5 py-px font-mono text-[10.5px] font-semibold tabular-nums text-accent-ink">
                  {item.badge}
                </span>
              ) : null}
            </button>
          )
        })}

        {personalViews.map((item) => {
          const Icon = item.icon
          const active = view === item.id
          return (
            <button
              key={item.id}
              type="button"
              data-active={active}
              onClick={() => openView(item.id)}
              className="sidebar-nav-item"
            >
              <span className={cn('rc-squircle', ADMIN_SQUIRCLE_TONES[item.id])}>
                <Icon className="h-3.5 w-3.5 text-white" />
              </span>
              <span className="truncate">{item.label[lang]}</span>
            </button>
          )
        })}
      </div>

      {adminViews.length > 0 && (
        <div className="mt-3 px-2.5">
          <button
            type="button"
            onClick={() => setAdminGroupOpen((v) => !v)}
            className="mb-1 flex w-full items-center gap-1 px-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-fg-3 cursor-pointer"
          >
            <span>{lang === 'zh' ? '管理中心' : 'Admin'}</span>
            <ChevronRight
              className={cn(
                'h-3 w-3 transition-transform',
                adminGroupOpen && 'rotate-90'
              )}
            />
          </button>
          {adminGroupOpen && (
            <div className="space-y-0.5">
              {adminViews.map((item) => renderAdminSidebarItem(item))}
            </div>
          )}
        </div>
      )}

      <div className="mx-3 my-2.5 h-px shrink-0 bg-line" />
      {renderMailboxListSection(false)}
      </div>
    </div>
  )

  const activeRemaining = activeAccount.expireTime
    ? formatRemainingTime(activeAccount.expireTime, lang)
    : ''
  const activeExpired = isExpired(activeAccount.expireTime)

  // 多邮箱混排的列表里，标出每封邮件落在哪个邮箱
  const showMailboxColumn =
    listTab === 'all' ||
    listTab === 'starred' ||
    (listTab === 'inbox' && Boolean(activeAccount.allReceive))

  const footerShown = quickFilter === 'all' ? emails.length : filteredEmails.length
  const footerTotal = serverUnreadOnly ? emailUnreadTotal : emailTotal

  const emailListFooter = (
    <MailListFooter
      lang={lang}
      shown={footerShown}
      total={footerTotal}
      hasMore={hasMoreEmails}
      loading={loadingMore}
      onLoadMore={() => void loadMoreEmails()}
    />
  )

  const emailListPlaceholder =
    filteredEmails.length === 0 ? (
      <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
        <div className="relative mb-4 flex h-13 w-13 items-center justify-center">
          {wsConnected && emails.length === 0 && (
            <motion.span
              aria-hidden="true"
              animate={{ scale: [1, 1.5], opacity: [0.45, 0] }}
              transition={{ duration: 2.4, repeat: Infinity, ease: 'easeOut' }}
              className="absolute inset-0 rounded-full bg-accent-tint"
            />
          )}
          <div className="relative flex h-13 w-13 items-center justify-center rounded-2xl border border-accent/20 bg-accent-soft text-accent">
            <Inbox className="h-5.5 w-5.5" strokeWidth={1.7} />
          </div>
        </div>
        <h3 className="text-[13px] font-semibold text-fg">
          {emails.length > 0
            ? t('emptyFilterTitle')
            : listTab === 'all'
              ? t('emptyAllMailTitle')
              : t('emptyInboxTitle')}
        </h3>
        <p className="mt-1 max-w-[250px] text-xs leading-relaxed text-fg-3">
          {emails.length > 0
            ? t('emptyFilterDesc')
            : listTab === 'all'
              ? t('emptyAllMailDesc')
              : t('emptyInboxDesc')}
        </p>
      </div>
    ) : null

  /* ====================================================================== */
  /* 邮件列表：全部收件用表格，其余标签页用 ModelProbe 风格卡片               */
  /* ====================================================================== */
  const emailListBody =
    !listReady || listSlow || (listPending && filteredEmails.length === 0) ? (
      <MailListSkeleton variant={tableMode ? 'table' : 'cards'} />
    ) : emailListPlaceholder ? (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">{emailListPlaceholder}</div>
  ) : tableMode ? (
    <MailTable
      emails={filteredEmails}
      lang={lang}
      selectedId={selectedEmailId}
      showMailbox={showMailboxColumn}
      trackUnread={inboxLike}
      batchMode={batchMode}
      batchIds={batchIds}
      copiedCodeId={copiedCodeEmailId}
      freshIds={freshEmailIds}
      canDelete={canDeleteEmail}
      footer={emailListFooter}
      onOpen={handleSelectEmail}
      onToggleBatch={toggleBatchId}
      onCopyCode={handleCopyCodeDirect}
      onToggleStar={handleToggleStar}
      onDelete={handleDeleteEmail}
    />
  ) : (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
      <div key={listEpoch} className="space-y-1.5">
          <WindowedRows items={filteredEmails} estimate={98} gap="space-y-1.5">{(item) => {
            const selected = item.emailId === selectedEmailId
            const unread = item.unread === 0 && inboxLike
            const { summary, link } = getMailInsight(item)
            const attCount = item.attCount ?? item.attList?.length ?? 0
            const batchChecked = batchIds.has(item.emailId)
            // 已发送邮件显示收件人，而不是自己
            const sentTo = isSentEmail(item) ? parseAddressList(item.recipient) : null
            const firstRecipient = sentTo?.[0]
            const sentStatus = sentTo ? SEND_STATUS[Number(item.status)] : undefined

            return (
              <motion.div
                key={item.emailId}
                data-email-id={item.emailId}
                layout={filteredEmails.length <= 60 ? 'position' : false}
                initial={freshEmailIds.has(item.emailId) ? { opacity: 0, y: -4 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() =>
                  batchMode ? toggleBatchId(item.emailId) : handleSelectEmail(item)
                }
                className={cn(
                  'group relative cursor-pointer select-none overflow-hidden rounded-xl border px-3 py-2.5 transition-all duration-150',
                  selected || batchChecked
                    ? 'border-accent/40 bg-accent-soft shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_4px_14px_-6px_var(--c-accent-glow)]'
                    : 'border-line/60 bg-surface/45 hover:border-line-strong hover:bg-surface-2/75'
                )}
              >
                {/* ModelProbe 标志性左侧悬浮内发光药丸指示条 */}
                {!batchMode && (
                  <span
                    aria-hidden
                    className={cn(
                      'pointer-events-none absolute left-[4px] top-1/2 w-[2.5px] -translate-y-1/2 rounded-full transition-all duration-200',
                      selected
                        ? 'h-6 bg-accent opacity-100 shadow-[0_0_8px_var(--c-accent)]'
                        : unread
                          ? 'h-3.5 bg-emerald-400 opacity-95 shadow-[0_0_6px_rgba(52,211,153,0.75)]'
                          : 'h-3.5 bg-fg-3/35 opacity-0 group-hover:opacity-70'
                    )}
                  />
                )}

                <div className="flex items-start gap-2.5 pl-1">
                  {batchMode && (
                    <div className="pt-1" onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={batchChecked}
                        onChange={() => toggleBatchId(item.emailId)}
                      />
                    </div>
                  )}

                  <SenderAvatar
                    name={sentTo ? firstRecipient?.name : item.name}
                    email={sentTo ? firstRecipient?.address ?? item.sendEmail : item.sendEmail}
                    className="h-7.5 w-7.5 rounded-lg text-[11px] font-bold"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="relative flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {sentTo && (
                          <span className="shrink-0 text-[11px] font-medium text-fg-3">{t('sentTo')}</span>
                        )}
                        <span
                          className={cn(
                            'truncate text-[12.5px] leading-4.5',
                            unread
                              ? 'font-semibold text-fg'
                              : 'font-medium text-fg-2'
                          )}
                          title={sentTo ? sentTo.map((r) => r.address).join(', ') : undefined}
                        >
                          {sentTo
                            ? firstRecipient
                              ? firstRecipient.name || firstRecipient.address
                              : item.sendEmail
                            : item.name || item.sendEmail}
                        </span>
                        {sentTo && sentTo.length > 1 && (
                          <span className="shrink-0 text-[11px] text-fg-3">
                            {t('moreRecipients').replace('{n}', String(sentTo.length - 1))}
                          </span>
                        )}
                        {sentStatus && sentStatus.tone !== 'neutral' && sentStatus.tone !== 'success' && (
                          <span
                            title={describeSendFailure(item.message)?.detail || undefined}
                            className={cn(
                              'shrink-0 rounded px-1 py-px text-[10px] font-semibold',
                              sentStatus.tone === 'danger'
                                ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                                : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                            )}
                          >
                            {t(sentStatus.key)}
                          </span>
                        )}
                      </div>

                      <div className="relative flex shrink-0 items-center gap-1.5">
                        {Boolean(item.isStar) && (
                          <Star className="h-3 w-3 fill-amber-400 text-amber-400 transition-opacity group-hover:opacity-0" />
                        )}
                        <span
                          className={cn(
                            'font-mono text-[10.5px] tabular-nums transition-opacity',
                            !batchMode &&
                              'group-hover:opacity-0 group-focus-within:opacity-0',
                            unread ? 'font-semibold text-accent' : 'text-fg-3'
                          )}
                        >
                          {formatEmailTime(item.createTime, lang)}
                        </span>

                        {!batchMode && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="pointer-events-none absolute right-0 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-lg border border-line bg-surface px-1 py-0.5 opacity-0 shadow-sm transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleStar(item)}
                              title={t('starred')}
                              className="rounded p-1 text-fg-3 transition-colors hover:bg-surface-3 hover:text-amber-400 cursor-pointer"
                            >
                              <Star
                                className={cn(
                                  'h-3.5 w-3.5',
                                  Boolean(item.isStar) &&
                                    'fill-amber-400 text-amber-400'
                                )}
                              />
                            </button>
                            {canDeleteEmail && (
                              <button
                                type="button"
                                onClick={() => handleDeleteEmail(item)}
                                title={t('delete')}
                                className="rounded p-1 text-fg-3 transition-colors hover:bg-red-500/15 hover:text-red-500 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div
                      className={cn(
                        'mt-0.5 truncate text-[12.5px] leading-4.5',
                        unread ? 'font-semibold text-fg' : 'text-fg/90'
                      )}
                    >
                      {item.subject || t('noSubject')}
                    </div>

                    {summary && (
                      <p className="mt-0.5 line-clamp-1 text-[11.5px] leading-4 text-fg-3">
                        {summary}
                      </p>
                    )}

                    {/* 底部状态条：验证码 / 链接快捷胶囊 + 附件标记 */}
                    {(item.code || link || attCount > 0) && (
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {item.code && (
                            <CodeChip
                              code={item.code}
                              copied={copiedCodeEmailId === item.emailId}
                              title={t('copyCode')}
                              onCopy={(e) => handleCopyCodeDirect(e, item)}
                            />
                          )}
                          {link && <LinkChip link={link} lang={lang} source={linkSourceOf(item)} />}
                        </div>

                        {attCount > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] text-fg-3">
                            <Paperclip className="h-3 w-3" />
                            <span>{attCount}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {showMailboxColumn && item.toEmail && (
                      <div
                        title={item.toEmail}
                        className="mt-1.5 flex items-center gap-1 font-mono text-[10.5px] leading-4 text-fg-3"
                      >
                        <Inbox className="h-3 w-3 shrink-0" />
                        <span className="truncate">{item.toEmail}</span>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )
          }}</WindowedRows>
      </div>
      {emailListFooter}
    </div>
  )

  // 切换范围后新数据到达前：先保留旧列表并淡化、不响应点击；拖得久了再换成加载骨架
  const emailListContent = (
    <div
      className={cn(
        'flex min-h-0 flex-1 flex-col transition-opacity duration-150',
        listPending && listReady && !listSlow && 'pointer-events-none opacity-55'
      )}
    >
      {emailListBody}
    </div>
  )

  return (
    <div className="app-frame flex h-full w-full flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 主列：全局 TopBar + 悬浮玻璃主岛 */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <WorkspaceTopBar
            title={config.title || 'K-Mail'}
            user={user}
            lang={lang}
            activeDest={activeTopDest}
            hasAdminAccess={adminViews.length > 0}
            unreadCount={unreadCount}
            wsConnected={wsConnected}
            canSendEmail={canSendEmail}
            canAddAccount={canAddAccount}
            generatingRandom={generatingRandom}
            onSelectDest={handleSelectTopDest}
            onPreloadDest={preloadTopDest}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onCompose={() => openCompose()}
            onQuickRandom={() => void handleQuickRandom(1440)}
            onChangeLang={onChangeLang}
            onOpenAccountTab={openAccountTab}
            onLogout={onLogout}
          />

          <main
            className={cn(
              'flex min-h-0 flex-1 overflow-hidden',
              !isCrispOpaque && 'px-2 pb-2 pt-1.5 sm:px-2.5 sm:pb-2.5'
            )}
          >
            <div className="glass-island flex min-h-0 min-w-0 flex-1 overflow-hidden">
              {activeAdminView ? (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:flex-row">
                  {/* 访问管理后台时，左侧展示 Raycast 多彩管理子导航栏（含系统设置二级菜单） */}
                  {activeAdminView.group === 'admin' && adminViews.length > 0 && (
                    <aside
                      ref={adminNavRef}
                      className="admin-nav-strip rc-vibrancy-sidebar relative flex shrink-0 select-none gap-1 overflow-x-auto border-b border-line p-2 md:w-[228px] md:flex-col md:overflow-y-auto md:overflow-x-hidden md:border-b-0 md:p-2.5"
                    >
                      <div className="mb-1 hidden px-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-fg-3 md:block">
                        {t('navAdmin')}
                      </div>
                      {adminViews.map((item) =>
                        renderAdminSidebarItem(item, { hideSubOnMobileStrip: true })
                      )}
                    </aside>
                  )}

                  <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                    <PageBoundary
                      key={activeAdminView.id}
                      view={activeAdminView}
                      lang={lang}
                      onBack={() => openView('mail')}
                      canReload={() =>
                        readViewFromHash() === activeAdminView.id &&
                        !composeOpen && !createOpen && !shareOpen && !generatingRandom &&
                        !pendingEmailDeletesRef.current.size && !pendingAccountDeletesRef.current.size &&
                        !document.querySelector('[role="dialog"], [role="alertdialog"]')
                      }
                    >
                      <activeAdminView.Component
                        lang={lang}
                        user={user}
                        config={config}
                        hasPerm={hasPerm}
                        onRefreshConfig={onRefreshConfig}
                        onLogout={onLogout}
                        onChangeLang={onChangeLang}
                      />
                    </PageBoundary>
                  </div>
                </div>
              ) : (
                /* ========================================================== */
                /* ModelProbe 同款三层邮件工作台 (指标统计栏 + 胶囊过滤栏 + 分栏) */
                /* ========================================================== */
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  {/* 第 1 层：顶部邮箱状态与实时指标横幅 */}
                  <div
                    className={cn(
                      'flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface/35 px-3.5 py-2',
                      mobileReading && 'max-md:hidden'
                    )}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateUiPreferences({
                            mailboxRailOpen: !uiPrefs.mailboxRailOpen,
                          })
                        }
                        title={t('toggleSidebar')}
                        className={cn(
                          'hidden h-7 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors md:inline-flex cursor-pointer',
                          uiPrefs.mailboxRailOpen
                            ? 'border-accent/35 bg-accent-soft text-accent-ink'
                            : 'border-line bg-surface/70 text-fg-2 hover:text-fg'
                        )}
                      >
                        {uiPrefs.mailboxRailOpen ? (
                          <PanelLeftClose className="h-3.5 w-3.5" />
                        ) : (
                          <PanelLeftOpen className="h-3.5 w-3.5" />
                        )}
                         <span className="font-mono text-[11px]">{mailboxCounts.all}</span>
                      </button>

                      {/* 全部收件范围标识 / 当前邮箱一键复制胶囊 */}
                      {tab === 'all' ? (
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-accent/30 bg-accent-soft px-2.5 py-1 text-[12.5px] font-semibold text-accent-ink shadow-xs">
                            <LayoutList className="h-3.5 w-3.5" />
                            <span>{t('allMail')}</span>
                          </span>
                          <span className="hidden truncate text-[11.5px] text-fg-3 sm:inline">
                            {mailboxCounts.all} {t('mailboxUnit')} · {t('newestFirst')}
                          </span>
                        </div>
                      ) : (
                        <div className="flex min-w-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyAddress(activeAccount.email)}
                            title={t('copyAddress')}
                            className="group inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-surface/80 px-2.5 py-1 text-left shadow-xs transition-colors hover:border-accent/45 cursor-pointer"
                          >
                            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" />
                            <span className="truncate font-mono text-[12.5px] font-semibold text-fg">
                              {activeEmailParts.local}
                              <span className="font-normal text-fg-3">
                                {activeEmailParts.domain}
                              </span>
                            </span>
                            {copiedAddr ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3 shrink-0 text-fg-3 transition-colors group-hover:text-accent" />
                            )}
                          </button>

                          {/* 有效期与一键续期胶囊 */}
                          {activeRemaining ? (
                            <Dropdown>
                              <DropdownTrigger asChild>
                                <button
                                  type="button"
                                  className={cn(
                                    'inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer',
                                    activeExpired
                                      ? 'border-red-500/30 bg-red-500/12 text-red-500'
                                      : 'border-amber-500/30 bg-amber-500/12 text-amber-500 hover:bg-amber-500/18'
                                  )}
                                >
                                  <Clock className="h-3 w-3" />
                                  <span className="font-mono tabular-nums">
                                    {activeExpired
                                      ? activeRemaining
                                      : `${t('remaining')} ${activeRemaining}`}
                                  </span>
                                  <ChevronDown className="h-3 w-3 opacity-65" />
                                </button>
                              </DropdownTrigger>
                              <DropdownContent align="start">
                                <DropdownLabel>{t('extend')}</DropdownLabel>
                                {renderExtendItems(
                                  activeAccount.accountId,
                                  isPrimaryAccount(activeAccount)
                                )}
                              </DropdownContent>
                            </Dropdown>
                          ) : (
                            <span className="hidden h-7 shrink-0 items-center gap-1 rounded-full border border-line bg-surface/60 px-2.5 text-[11px] font-medium text-fg-2 sm:inline-flex">
                              <InfinityIcon className="h-3 w-3 text-emerald-500" />
                              <span>{t('permanent')}</span>
                            </span>
                          )}
                        </div>
                      )}

                      {/* ModelProbe 风格实时指标组 */}
                      <div className="hidden items-center gap-4 text-[12px] text-fg-3 lg:flex">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{t('statTotal')}</span>
                          <strong className="font-mono font-semibold tabular-nums text-fg">
                            {emailTotal ?? emails.length}
                          </strong>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span>{t('statUnread')}</span>
                          <strong
                            className={cn(
                              'font-mono font-semibold tabular-nums',
                              unreadCount > 0 ? 'text-emerald-500' : 'text-fg'
                            )}
                          >
                            {unreadCount}
                          </strong>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span>{t('statCodes')}</span>
                          <strong
                            className={cn(
                              'font-mono font-semibold tabular-nums',
                              codeEmailCount > 0 ? 'text-accent' : 'text-fg'
                            )}
                          >
                            {codeEmailCount}
                          </strong>
                        </span>
                      </div>
                    </div>

                    {/* 右侧：随机/自定义邮箱快捷组 */}
                    <div className="flex shrink-0 items-center gap-2">
                      {canAddAccount && (
                        <div className="inline-flex h-7 items-stretch overflow-hidden rounded-full border border-line-strong bg-surface/75">
                          <button
                            type="button"
                            disabled={generatingRandom}
                            onClick={() => handleQuickRandom(1440)}
                            className="group inline-flex items-center gap-1 pl-2.5 pr-2 text-[11.5px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg cursor-pointer disabled:opacity-50"
                          >
                            <DiceIcon className="h-3.5 w-3.5 text-accent" rolling={generatingRandom} />
                            <span>{t('randomMailbox')}</span>
                          </button>
                          <Dropdown>
                            <DropdownTrigger asChild>
                              <button
                                type="button"
                                disabled={generatingRandom}
                                aria-label={t('ttlLabel')}
                                className="inline-flex items-center border-l border-line px-1.5 text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg cursor-pointer"
                              >
                                <ChevronDown className="h-3 w-3" />
                              </button>
                            </DropdownTrigger>
                            <DropdownContent align="end">
                              <DropdownLabel>
                                {t('randomMailbox')} · {t('ttlLabel')}
                              </DropdownLabel>
                              {TTL_PRESETS.map((p) => (
                                <DropdownItem
                                  key={p.minutes}
                                  onSelect={() => handleQuickRandom(p.minutes)}
                                >
                                  {p.minutes === 0 ? (
                                    <InfinityIcon className="h-4 w-4 text-fg-3" />
                                  ) : (
                                    <Clock className="h-4 w-4 text-fg-3" />
                                  )}
                                  <span>{lang === 'zh' ? p.zh : p.en}</span>
                                </DropdownItem>
                              ))}
                              <DropdownSeparator />
                              <DropdownItem onSelect={() => setCreateOpen(true)}>
                                <Plus className="h-4 w-4 text-fg-3" />
                                <span>{t('customMailbox')}</span>
                              </DropdownItem>
                            </DropdownContent>
                          </Dropdown>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 第 2 层：ModelProbe 同款搜索框 + 文件夹胶囊 + 快速筛选胶囊 + 多选/刷新栏 */}
                  <div
                    className={cn(
                      'flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface/20 px-3.5 py-2',
                      mobileReading && 'max-md:hidden'
                    )}
                  >
                    {/* 小屏幕上拆成三行：搜索 + 操作按钮 / 文件夹 / 快速筛选 + 发件人筛选 */}
                    <div className="contents md:flex md:min-w-0 md:flex-1 md:flex-wrap md:items-center md:gap-2">
                      {/* 主搜索框 */}
                      <div className="relative min-w-0 grow basis-40 md:w-[236px] md:flex-none">
                        <Search
                          className={cn(
                            'pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 transition-colors',
                            searchFocused ? 'text-accent' : 'text-fg-3'
                          )}
                        />
                        <input
                          ref={searchInputRef}
                          maxLength={512}
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          onCompositionStart={() => setComposing(true)}
                          onCompositionEnd={() => setComposing(false)}
                          onFocus={() => setSearchFocused(true)}
                          onBlur={() => setSearchFocused(false)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing && tab !== 'drafts') applySearch(searchInput)
                            if (e.key === 'Escape') {
                              if (searchInput) setSearchInput('')
                              else searchInputRef.current?.blur()
                            }
                          }}
                          placeholder={t('searchPlaceholder')}
                          className="rc-search-input h-[30px] rounded-full pl-8 pr-14 text-[12px]"
                        />
                        {tab !== 'drafts' && <SearchTools lang={lang} value={searchInput} history={searchHistory}
                          onApply={applySearch} onClear={() => setSearchHistory([])} />}
                        {searchInput && (
                          <button
                            type="button"
                            onClick={() => setSearchInput('')}
                            className="absolute right-8 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-fg-3 hover:text-fg cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      {/* 收件箱 / 全部收件 / 星标 / 已发送 分段胶囊 */}
                      <div className="seg-track seg-track-scroll max-md:order-2 max-md:w-full">
                        {navItems.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            data-active={tab === item.id}
                            onClick={() => selectTab(item.id)}
                            className="seg-item h-[24px] px-2.5 text-[11.5px]"
                          >
                            <span>{item.label}</span>
                            {item.badge ? (
                              <span className="font-mono text-[10px] font-bold text-accent">
                                {item.badge}
                              </span>
                            ) : null}
                          </button>
                        ))}
                      </div>

                      {/* 全部 / 仅未读 / 验证码 / 含附件 快速过滤胶囊（草稿箱不需要） */}
                      {tab !== 'drafts' && (
                      <div className="seg-track max-md:order-3">
                        {(
                          [
                            { id: 'all' as MailQuickFilter, label: t('filterAll') },
                            { id: 'unread' as MailQuickFilter, label: t('filterUnread') },
                            { id: 'code' as MailQuickFilter, label: t('filterCode') },
                            { id: 'attachment' as MailQuickFilter, label: t('filterAttachment') },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            data-active={quickFilter === f.id}
                            onClick={() => setQuickFilter(f.id)}
                            className="seg-item relative h-[24px] px-2.5 text-[11.5px]"
                          >
                            {f.label}
                            {/* 仅未读：右上角红色数字角标 */}
                            {f.id === 'unread' && unreadCount > 0 && (
                              <motion.span
                                key={unreadCount}
                                initial={{ scale: 0.6, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                transition={{ type: 'spring', stiffness: 600, damping: 22 }}
                                className="pointer-events-none absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[9.5px] font-bold leading-none tabular-nums text-white shadow-[0_0_0_2px_var(--c-surface-solid),0_2px_6px_rgba(244,63,94,0.45)]"
                              >
                                {unreadCount > 99 ? '99+' : unreadCount}
                              </motion.span>
                            )}
                          </button>
                        ))}
                      </div>
                      )}

                      {senderFilterEnabled && (
                        <div className="flex min-w-0 max-md:order-3">
                        <SenderFilter
                          key={senderScope}
                          value={senderFilter}
                          onChange={(value) =>
                            setSenderFilterState(value ? { scope: senderScope, value } : null)
                          }
                          load={() =>
                            api.getSenders(
                              tab === 'all' ? user.account.accountId : activeAccount.accountId,
                              tab === 'all' ? 1 : activeAccount.allReceive || 0
                            )
                          }
                          labels={{
                            trigger: t('senderFilter'),
                            all: t('senderAll'),
                            search: t('senderSearch'),
                            empty: t('senderEmpty'),
                            none: t('senderNone'),
                            clear: t('senderClear'),
                          }}
                        />
                        </div>
                      )}
                    </div>

                    {/* 多选批量操作 & 刷新按钮 */}
                    <div className={cn('ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5 max-md:order-1', tab === 'drafts' && '!hidden')}>
                      {batchMode && (
                        <>
                          <button
                            type="button"
                            onClick={handleBatchSelectAll}
                            className="rc-pill-btn h-7 px-2.5 text-[11.5px]"
                          >
                            <span>{t('batchSelectAll')}</span>
                          </button>
                          {batchIds.size > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={handleBatchMarkRead}
                                className="rc-pill-btn h-7 px-2.5 text-[11.5px]"
                              >
                                <CheckCheck className="h-3.5 w-3.5 text-emerald-500" />
                                <span>{t('batchMarkRead')}</span>
                              </button>
                              {canDeleteEmail && (
                                <button
                                  type="button"
                                  onClick={handleBatchDelete}
                                  className="rc-pill-btn h-7 border-red-500/30 bg-red-500/10 px-2.5 text-[11.5px] text-red-500 hover:bg-red-500/18"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>
                                    {t('batchDelete')} ({batchIds.size})
                                  </span>
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )}

                      {emails.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setBatchMode((v) => !v)
                            setBatchIds(new Set())
                          }}
                          title={batchMode ? t('batchExit') : t('batchSelect')}
                          className={cn(
                            'rc-pill-btn h-7 px-2.5 text-[11.5px]',
                            batchMode && 'border-accent/50 bg-accent-soft text-accent-ink'
                          )}
                        >
                          <CheckSquare className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">{batchMode ? t('batchExit') : t('batchSelect')}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void loadEmails()}
                        title={t('refresh')}
                        className="rc-pill-btn h-7 px-2.5 text-[11.5px]"
                      >
                        <RefreshCw
                          className={cn('h-3.5 w-3.5', loadingEmails && 'animate-spin')}
                        />
                        <span className="hidden sm:inline">{t('refresh')}</span>
                      </button>
                    </div>
                  </div>

                  {/* 第 3 层：左侧可折叠多邮箱轨道 + 右侧邮件工作区 */}
                  <div className="relative flex min-h-0 flex-1 overflow-hidden">
                    {/* 左侧可拖拽调宽多邮箱轨道 */}
                    {uiPrefs.mailboxRailOpen && (
                      <>
                        <aside
                          style={{ width: railWidth }}
                          className="rc-vibrancy-sidebar relative hidden shrink-0 select-none flex-col !border-r-0 md:flex"
                        >
                          {renderMailboxListSection(true)}
                        </aside>
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          onPointerDown={startRailResize}
                          onDoubleClick={() => {
                            setRailWidth(248)
                            updateUiPreferences({ mailboxRailWidth: 248 })
                          }}
                          className={cn(
                            'group/rail relative hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center border-r border-line transition-colors hover:bg-accent/18 md:flex',
                            isDraggingRail && 'bg-accent/35'
                          )}
                        >
                          <span className="h-8 w-0.5 rounded-full bg-transparent transition-colors group-hover/rail:bg-accent" />
                        </div>
                      </>
                    )}

                    {/* 邮件列表与阅读详情区；草稿箱单独展示本地草稿 */}
                    {tab === 'drafts' ? (
                      <DraftsPanel
                        drafts={drafts}
                        userId={user.userId}
                        lang={lang}
                        searchQuery={searchInput}
                        onOpen={(d) => openCompose(d)}
                        onCompose={() => openCompose()}
                      />
                    ) : tableMode ? (
                      /* 全部收件：宽幅表格 + 右侧毛玻璃抽屉详情 */
                      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                          {emailListContent}
                        </div>

                        <AnimatePresence>
                          {drawerOpen && selectedEmail && (
                            <>
                              <motion.div
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                transition={{ duration: 0.16 }}
                                onClick={() => setDrawerOpen(false)}
                                className="absolute inset-0 z-20 bg-black/25 backdrop-blur-[2px]"
                              />
                              <motion.div
                                initial={{ x: '100%' }}
                                animate={{ x: 0 }}
                                exit={{ x: '100%' }}
                                transition={{
                                  type: 'spring',
                                  stiffness: 420,
                                  damping: 38,
                                }}
                                className="rc-frosted-popover absolute inset-y-0 right-0 z-30 flex w-full max-w-2xl flex-col overflow-hidden border-l border-line-strong"
                              >
                                <MailReader
                                  email={selectedEmail}
                                  lang={lang}
                                  canDelete={canDeleteEmail}
                                  alwaysShowBack
                                  onBack={() => setDrawerOpen(false)}
                                  onToggleStar={handleToggleStar}
                                  onDelete={handleDeleteEmail}
                                  onReply={canSendEmail ? openReply : undefined}
                                  onTranslate={config.translate ? translateOwnEmail : undefined}
                                />
                              </motion.div>
                            </>
                          )}
                        </AnimatePresence>
                      </div>
                    ) : (
                      /* 其余标签页：ModelProbe 同款左右可拖拽分栏 */
                      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
                        <section
                          style={
                            {
                              '--mail-split-w': `${splitWidth}px`,
                            } as React.CSSProperties
                          }
                          className={cn(
                            'flex w-full shrink-0 flex-col overflow-hidden lg:w-[var(--mail-split-w)]',
                            selectedEmail && 'hidden lg:flex'
                          )}
                        >
                          {emailListContent}
                        </section>

                        {/* 左右拖拽调节手柄 */}
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          onPointerDown={startSplitResize}
                          onDoubleClick={() =>
                            updateUiPreferences({ mailSplitWidth: 348 })
                          }
                          className={cn(
                            'group relative hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center border-l border-line transition-colors hover:bg-accent/18 lg:flex',
                            isDraggingSplit && 'bg-accent/35'
                          )}
                        >
                          <span className="h-8 w-0.5 rounded-full bg-transparent transition-colors group-hover:bg-accent" />
                        </div>

                        <div
                          className={cn(
                            'flex min-h-0 min-w-0 flex-1 overflow-hidden',
                            !selectedEmail && 'hidden lg:flex'
                          )}
                        >
                          <MailReader
                            email={selectedEmail}
                            lang={lang}
                            canDelete={canDeleteEmail}
                            onBack={() => setSelectedEmailId(null)}
                            onToggleStar={tab === 'sent' ? undefined : handleToggleStar}
                            onDelete={handleDeleteEmail}
                            onReply={canSendEmail ? openReply : undefined}
                            onTranslate={config.translate ? translateOwnEmail : undefined}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </main>
        </div>
      </div>

      {/* ============================ 移动端全功能毛玻璃抽屉 ============================ */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[3px] md:hidden"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 36 }}
              className="rc-frosted-popover fixed inset-y-0 left-0 z-50 flex w-[292px] max-w-[85vw] flex-col rounded-r-3xl pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)] md:hidden"
            >
              <div className="flex h-13 shrink-0 items-center justify-between border-b border-line px-4">
                <div className="flex items-center gap-2.5">
                  <BrandLogo className="h-7.5 w-7.5 rounded-[9px]" />
                  <span className="text-[15px] font-semibold tracking-tight text-fg">
                    {config.title || 'K-Mail'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <X className="h-4.5 w-4.5" />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {expandedVibrancySidebar}
              </div>
              <div className="flex shrink-0 items-center gap-1 border-t border-line px-4 py-2.5">
                <ThemeModeSwitch lang={lang} size="md" />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => openAccountTab('appearance')}
                >
                  <Palette className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => openAccountTab('profile')}
                >
                  <Settings className="h-4 w-4" />
                </Button>
                <span
                  className={cn(
                    'ml-auto inline-flex items-center gap-1.5 text-xs font-medium',
                    wsConnected ? 'text-emerald-500' : 'text-fg-3'
                  )}
                >
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      wsConnected ? 'bg-emerald-400' : 'bg-fg-3'
                    )}
                  />
                  {wsConnected ? t('liveConnected') : t('liveConnecting')}
                </span>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <CreateMailboxModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        domains={config.domainList || []}
        lang={lang}
        minEmailPrefix={config.minEmailPrefix}
        verify={addVerify}
        onCreated={(created) => {
          publish({ type: 'accounts' })
          setAccounts((prev) => [
            created,
            ...prev.filter((a) => a.accountId !== created.accountId),
          ])
          setActiveAccountId(created.accountId)
          setSelectedEmailId(null)
          setTab('inbox')
          setView('mail')
        }}
      />

      <ShareInboxModal
        open={shareOpen}
        onOpenChange={setShareOpen}
        account={shareAccount}
        lang={lang}
      />

      {composeOpen && !accountsLoaded && (
        <div className="fixed inset-0 z-50 grid place-content-center gap-2 bg-black/20">
          {directory.failed && <button className="rc-pill-btn bg-surface px-4 py-2" onClick={() => void directory.retry()}>
            {lang === 'zh' ? '加载失败，重试' : 'Loading failed · Retry'}
          </button>}
          <button className="rc-pill-btn bg-surface px-4 py-2" onClick={() => setComposeOpen(false)}>
            {directory.failed ? (lang === 'zh' ? '取消' : 'Cancel') : (lang === 'zh' ? '正在加载邮箱，点击取消' : 'Loading mailboxes · Cancel')}
          </button>
        </div>
      )}
      {composeOpen && accountsLoaded && <Suspense fallback={<LoadingBlock />}>
      <ComposeModal
        open={composeOpen}
        onOpenChange={setComposeOpen}
        fromAccount={activeAccount}
        remoteAccounts={hasPerm('account:query') && (directory.more || remaining.all > 0)}
        accounts={accounts}
        primaryEmail={user.email}
        userId={user.userId}
        draft={composeDraft}
        preset={composePreset}
        lang={lang}
        quota={sendQuota}
        siteDomains={config.domainList || []}
        internalOnly={user.role?.sendType === 'internal'}
        sendBanned={user.role?.sendType === 'ban'}
        onSent={({ emailId, accountId, count, view: open }) => {
          // 正停在这个邮箱的「已发送」时，刷新列表让刚发出的邮件出现；「查看」可能在几秒后才点，读最新状态
          const nav = sentNavRef.current
          const onSentList = nav.view === 'mail' && nav.tab === 'sent' && nav.activeAccountId === accountId
          if (!open) {
            publish({ type: 'sent' })
            if (nav.hasQuota) setSentSinceLogin((n) => n + count)
            if (onSentList) void nav.reload()
            return
          }
          if (onSentList) {
            setSelectedEmailId(emailId)
            void nav.reload()
            return
          }
          // 打开这封邮件所在邮箱的「已发送」，选中刚发出的邮件
          setView('mail')
          setActiveAccountId(accountId)
          setTab('sent')
          setQuickFilter('all')
          setSelectedEmailId(emailId)
          setMobileMenuOpen(false)
        }}
      />
      </Suspense>}

      {addVerify.dialog}
    </div>
  )
}
