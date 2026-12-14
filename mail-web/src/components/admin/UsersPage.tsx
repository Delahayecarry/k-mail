import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Dialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion } from 'motion/react'
import {
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  Filter,
  Fingerprint,
  KeyRound,
  Loader2,
  Mailbox,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRound,
  UserRoundCheck,
  UsersRound,
  X,
} from 'lucide-react'
import dayjs from 'dayjs'
import { toast } from 'sonner'
import { http } from '@/lib/api'
import { cn, copyToClipboard, formatFullDate, getAvatarTone, getInitials } from '@/lib/utils'
import { UserPasskeys } from './UserPasskeys'
import { openAccountSecurity } from './owner-passkey'
import {
  Button,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownSeparator,
  DropdownTrigger,
  Input,
  Modal,
} from '@/components/ui'
import {
  Badge,
  Checkbox,
  Field,
  LoadingBlock,
  PageShell,
  SearchInput,
  Select,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TableState,
  pick,
  useConfirm,
  type AdminPageProps,
} from './kit'

/* ------------------------------------------------------------------ */
/* 文案                                                                */
/* ------------------------------------------------------------------ */

const DICT = {
  zh: {
    title: '用户列表',
    desc: '管理账号、身份权限与登录安全',
    searchByEmail: '搜索邮箱或 #用户 ID',
    allRoles: '全部身份',
    roleStatus: '身份与状态',
    passkeyFilter: '全部 Passkey',
    bound: '已绑定',
    unbound: '未绑定',
    managePasskeys: '管理 Passkey',
    myPasskeys: '前往账户与安全',
    passkeyNote: '站长的通行密钥请在个人设置中管理。',
    sort: '排序方式',
    byActivity: '最近活跃',
    registered: '注册',
    neverActive: '暂无活动',
    copyEmail: '复制邮箱',
    copied: '邮箱已复制',
    copyFailed: '复制失败',
    close: '关闭',
    retry: '重试',
    loadFailed: '用户列表加载失败',
    pageSelect: '选择本页用户',
    search: '搜索',
    all: '全部',
    active: '正常',
    banned: '封禁',
    deleted: '已删除',
    refresh: '刷新',
    resetFilters: '重置筛选',
    newest: '最新注册',
    oldest: '最早注册',
    tabUser: '用户',
    clickToSetRole: '点击修改身份',
    rowHint: '点击行查看详情',
    addUser: '添加用户',
    passwordOff: '密码登录已关闭，暂不能添加密码账号',
    deleteSelected: '删除选中',
    selected: '已选 {n} 项',
    clearSelection: '取消选择',
    tabEmailAddress: '邮箱地址',
    tabReceived: '收件',
    tabSent: '发件',
    tabMailboxes: '邮箱',
    tabRegisteredAt: '注册时间',
    tabStatus: '状态',
    tabRole: '身份',
    tabSetting: '操作',
    countScope: '统计范围',
    countNormal: '正常',
    countDeleted: '已删除',
    noUsers: '没有找到用户',
    total: '共 {n} 条',
    perPage: '{n} 条/页',
    admin: '超级管理员',
    chgPwd: '修改密码',
    perm: '权限身份',
    setRole: '设置身份',
    batchRole: '批量设置身份',
    roleTargets: '将为以下 {n} 位用户设置相同的身份',
    deletedRole: '请先取消选择已删除的用户',
    btnBan: '禁用',
    enable: '启用',
    banUser: '封禁用户',
    enableUser: '启用用户',
    restoreUser: '恢复用户',
    userEmail: '用户邮箱',
    userDetails: '用户详情',
    adminDeleteUser: '删除用户',
    noAction: '无权操作超级管理员',
    changePassword: '修改密码',
    newPassword: '新密码',
    save: '保存',
    cancel: '取消',
    changePerm: '修改权限身份',
    selectRole: '请选择身份',
    emailAccount: '邮箱账号',
    emailPrefix: '邮箱前缀',
    password: '密码',
    add: '添加',
    emptyEmailMsg: '邮箱不能为空',
    notEmailMsg: '输入的邮箱不合法',
    emptyPwdMsg: '密码不能为空',
    pwdLengthMsg: '密码至少六位',
    emptyRole: '身份类型不能为空',
    addSuccessMsg: '添加成功',
    saveSuccessMsg: '保存成功',
    delSuccessMsg: '删除成功',
    restoreSuccessMsg: '恢复成功',
    reSuccessMsg: '重置成功',
    delConfirm: '确认删除 {msg} 吗?',
    delUserDesc: '将永久删除该用户及其所有邮箱、邮件，无法恢复。',
    delUsersConfirm: '确定删除选中的 {n} 个用户吗？',
    delUsersDesc: '将永久删除这些用户及其所有邮箱、邮件，无法恢复。',
    delAccountDesc: '将永久删除该邮箱及其所有邮件，无法恢复。',
    restoreConfirm: '确认要恢复 {msg} 吗？',
    normalRestore: '普通恢复',
    normalRestoreDesc: '恢复用户及其主邮箱',
    allRestore: '完全恢复',
    allRestoreDesc: '同时恢复该用户已删除的所有邮箱与邮件',
    restore: '恢复',
    reSendConfirm: '确认重置 {msg} 的发件次数吗?',
    reset: '重置',
    accountsDesc: '{email} 名下的其他邮箱',
    accountsEmpty: '该用户没有其他邮箱',
    delete: '删除',
    username: '用户名',
    trustLevel: '等级',
    registrationIp: '注册 IP',
    recentIP: '近期 IP',
    recentActivity: '近期活动',
    loginDevice: '登录设备',
    loginSystem: '登录系统',
    browserLogin: '登录浏览器',
    sendEmail: '邮件发送',
    unknown: '未知',
    daily: '每天',
    totalType: '总次数',
    sendBanned: '已禁用',
    sendInternal: '仅站内',
    unauthorized: '无权限',
    unlimited: '无限制',
    basicInfo: '基本信息',
    activity: '登录活动',
  },
  en: {
    title: 'Users',
    desc: 'Manage accounts, roles and sign-in security',
    searchByEmail: 'Search email or #user ID',
    allRoles: 'All roles',
    roleStatus: 'Role & status',
    passkeyFilter: 'All passkeys',
    bound: 'With passkeys',
    unbound: 'No passkeys',
    managePasskeys: 'Manage passkeys',
    myPasskeys: 'Account & security',
    passkeyNote: 'Manage the site owner’s passkeys in personal settings.',
    sort: 'Sort by',
    byActivity: 'Last active',
    registered: 'Joined',
    neverActive: 'No activity',
    copyEmail: 'Copy email',
    copied: 'Email copied',
    copyFailed: 'Could not copy email',
    close: 'Close',
    retry: 'Retry',
    loadFailed: 'Could not load users',
    pageSelect: 'Select users on this page',
    search: 'Search',
    all: 'All',
    active: 'Active',
    banned: 'Banned',
    deleted: 'Deleted',
    refresh: 'Refresh',
    resetFilters: 'Reset filters',
    newest: 'Newest',
    oldest: 'Oldest',
    tabUser: 'User',
    clickToSetRole: 'Click to change role',
    rowHint: 'Click a row for details',
    addUser: 'Add user',
    passwordOff: 'Enable password sign-in to add password accounts.',
    deleteSelected: 'Delete selected',
    selected: '{n} selected',
    clearSelection: 'Clear',
    tabEmailAddress: 'Email address',
    tabReceived: 'Inbox',
    tabSent: 'Sent',
    tabMailboxes: 'Mailboxes',
    tabRegisteredAt: 'Registered at',
    tabStatus: 'Status',
    tabRole: 'Role',
    tabSetting: 'Actions',
    countScope: 'Count scope',
    countNormal: 'Active',
    countDeleted: 'Deleted',
    noUsers: 'No users found',
    total: '{n} total',
    perPage: '{n} / page',
    admin: 'Super admin',
    chgPwd: 'Change password',
    perm: 'Role',
    setRole: 'Set role',
    batchRole: 'Change roles',
    roleTargets: 'Assign the same role to these {n} users',
    deletedRole: 'Deselect deleted users first',
    btnBan: 'Ban',
    enable: 'Enable',
    banUser: 'Ban user',
    enableUser: 'Enable user',
    restoreUser: 'Restore user',
    userEmail: 'User addresses',
    userDetails: 'User details',
    adminDeleteUser: 'Delete user',
    noAction: 'Cannot manage the super admin',
    changePassword: 'Change password',
    newPassword: 'New password',
    save: 'Save',
    cancel: 'Cancel',
    changePerm: 'Change role',
    selectRole: 'Select a role',
    emailAccount: 'Email address',
    emailPrefix: 'Email prefix',
    password: 'Password',
    add: 'Add',
    emptyEmailMsg: 'Email cannot be empty',
    notEmailMsg: 'Invalid email',
    emptyPwdMsg: 'Password cannot be empty',
    pwdLengthMsg: 'Password must be at least 6 characters',
    emptyRole: 'Role cannot be empty',
    addSuccessMsg: 'Added successfully',
    saveSuccessMsg: 'Saved successfully',
    delSuccessMsg: 'Deleted successfully',
    restoreSuccessMsg: 'Restored successfully',
    reSuccessMsg: 'Reset successfully',
    delConfirm: 'Confirm deleting {msg}?',
    delUserDesc: 'This permanently deletes the user with all addresses and emails. It cannot be undone.',
    delUsersConfirm: 'Delete {n} selected users?',
    delUsersDesc: 'This permanently deletes these users with all addresses and emails. It cannot be undone.',
    delAccountDesc: 'This permanently deletes the address and all its emails. It cannot be undone.',
    restoreConfirm: 'Confirm restoring {msg}?',
    normalRestore: 'Normal restore',
    normalRestoreDesc: 'Restore the user and their primary address',
    allRestore: 'Full restore',
    allRestoreDesc: 'Also restore all deleted addresses and emails of this user',
    restore: 'Restore',
    reSendConfirm: 'Reset the send count of {msg}?',
    reset: 'Reset',
    accountsDesc: 'Other addresses owned by {email}',
    accountsEmpty: 'This user has no other addresses',
    delete: 'Delete',
    username: 'Username',
    trustLevel: 'Level',
    registrationIp: 'Registration IP',
    recentIP: 'Recent IP',
    recentActivity: 'Recent activity',
    loginDevice: 'Login device',
    loginSystem: 'Login system',
    browserLogin: 'Browser',
    sendEmail: 'Send email',
    unknown: 'Unknown',
    daily: 'Daily',
    totalType: 'Total',
    sendBanned: 'Banned',
    sendInternal: 'Only internal',
    unauthorized: 'Unauthorized',
    unlimited: 'Unlimited',
    basicInfo: 'Basics',
    activity: 'Login activity',
  },
}

type TT = (key: keyof (typeof DICT)['zh']) => string

const fill = (text: string, vars: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''))

/* ------------------------------------------------------------------ */
/* 类型 & 常量                                                         */
/* ------------------------------------------------------------------ */

interface SendAction {
  hasPerm: boolean
  sendType?: string
  sendCount?: number
}

interface UserRow {
  userId: number
  email: string
  type: number
  status: number
  isDel: number
  createTime: string
  sendCount: number
  receiveEmailCount: number
  sendEmailCount: number
  accountCount: number
  passkeyCount?: number
  delReceiveEmailCount: number
  delSendEmailCount: number
  delAccountCount: number
  sendAction: SendAction
  username?: string | null
  trustLevel?: number | null
  avatar?: string | null
  name?: string | null
  platform?: string | null
  createIp?: string | null
  activeIp?: string | null
  activeTime?: string | null
  os?: string | null
  browser?: string | null
  device?: string | null
}

interface RoleOption {
  roleId: number
  name: string
  isDefault?: number
}

interface AccountRow {
  accountId: number
  email: string
  isDel: number
}

interface Query {
  email: string
  num: number
  size: number
  sort: 'newest' | 'oldest' | 'activity'
  status: number
  roleId: number
  passkey: 'all' | 'bound' | 'unbound'
}

type StatusCounts = Record<'all' | 'active' | 'banned' | 'deleted', number>
const initialQuery: Query = { email: '', num: 1, size: 15, sort: 'newest', status: -1, roleId: -1, passkey: 'all' }
type CountKey = 'receive' | 'send' | 'account'
type CountScope = Array<'normal' | 'del'>

const PAGE_SIZES = [10, 15, 20, 25, 30, 50]
const ACCOUNT_PAGE_SIZE = 10
const STORAGE_KEY = 'kmail_admin_user_params'

const OAUTH_PLATFORMS: Record<string, string> = {
  google: 'Google',
  github: 'GitHub',
  linuxdo: 'LinuxDo',
}

function oauthPlatform(row: UserRow): string | null {
  if (row.platform && OAUTH_PLATFORMS[row.platform]) return OAUTH_PLATFORMS[row.platform]
  // 旧数据可能只有 username、无 platform
  if (row.username) return OAUTH_PLATFORMS.linuxdo
  return null
}

function isEmail(email: string) {
  return /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~.-]+@([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/.test(email)
}

function formatMinute(time?: string | null) {
  return formatFullDate(time).slice(0, 16)
}

function loadStoredQuery(): Query {
  const base = initialQuery
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return base
    const saved = JSON.parse(raw) as Partial<Query> & { timeSort?: number }
    return {
      ...base,
      num: Number.isSafeInteger(saved.num) && Number(saved.num) > 0 ? Number(saved.num) : 1,
      size: PAGE_SIZES.includes(Number(saved.size)) ? Number(saved.size) : 15,
      sort: saved.sort === 'oldest' || saved.sort === 'activity' ? saved.sort : saved.timeSort ? 'oldest' : 'newest',
      roleId: Number.isSafeInteger(saved.roleId) && Number(saved.roleId) >= 0 ? Number(saved.roleId) : -1,
      passkey: saved.passkey === 'bound' || saved.passkey === 'unbound' ? saved.passkey : 'all',
      status: [-1, 0, 1, -2].includes(Number(saved.status)) ? Number(saved.status) : -1,
    }
  } catch {
    return base
  }
}

function countValue(row: UserRow, key: CountKey, scope: CountScope) {
  const [normal, del] =
    key === 'receive'
      ? [row.receiveEmailCount, row.delReceiveEmailCount]
      : key === 'send'
        ? [row.sendEmailCount, row.delSendEmailCount]
        : [row.accountCount, row.delAccountCount]
  return (scope.includes('normal') ? normal || 0 : 0) + (scope.includes('del') ? del || 0 : 0)
}

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export default function UsersPage({ lang, user, config, hasPerm }: AdminPageProps) {
  const tt = pick(lang, DICT) as TT
  const { confirm, confirmElement } = useConfirm(lang)

  const canAdd = hasPerm('user:add')
  const canSetPwd = hasPerm('user:set-pwd')
  const canSetType = hasPerm('user:set-type')
  const canSetStatus = hasPerm('user:set-status')
  const canDelete = hasPerm('user:delete')
  const canSelect = canDelete || canSetType
  const canResetSend = hasPerm('user:reset-send')
  const isOwner = user.permKeys.includes('*')

  /* ---------- 列表状态 ---------- */
  const [query, setQuery] = useState<Query>(loadStoredQuery)
  const [emailInput, setEmailInput] = useState('')
  const emailRef = useRef('')
  const [reloadTick, setReloadTick] = useState(0)
  const [users, setUsers] = useState<UserRow[]>([])
  const [detailsId, setDetailsId] = useState<number | null>(null)
  const [detailsTab, setDetailsTab] = useState<'info' | 'passkeys'>('info')
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<StatusCounts | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [firstLoad, setFirstLoad] = useState(true)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [roles, setRoles] = useState<RoleOption[]>([])
  const [countScopes, setCountScopes] = useState<Record<CountKey, CountScope>>({
    receive: ['normal', 'del'],
    send: ['normal', 'del'],
    account: ['normal', 'del'],
  })
  const reqId = useRef(0)

  useEffect(() => {
    const { num, size, sort, status, roleId, passkey } = query
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ num: query.email ? 1 : num, size, sort, status, roleId, passkey }))
  }, [query])

  const loadRoles = useCallback(() => {
    http
      .get<RoleOption[]>('/role/selectUse')
      .then((list) => {
        setRoles(list || [])
        setQuery(q => q.roleId > 0 && !list?.some(r => r.roleId === q.roleId) ? { ...q, roleId: -1, num: 1 } : q)
      })
      .catch((err: Error) => toast.error(err.message))
  }, [])

  useEffect(() => {
    loadRoles()
  }, [loadRoles])

  useEffect(() => {
    const id = ++reqId.current
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    setSelected(new Set())
    const params: Record<string, string | number> = {
      keyword: query.email,
      num: query.num,
      size: query.size,
      timeSort: query.sort === 'oldest' ? 1 : 0,
    }
    if (query.roleId >= 0) params.roleId = query.roleId
    if (query.passkey !== 'all') params.passkey = query.passkey
    if (query.sort === 'activity') params.sort = 'activity'
    if (query.status === -2) {
      params.isDel = 1
    } else {
      params.status = query.status
    }
    http
      .get<{ list: UserRow[]; total: number; counts: StatusCounts }>('/user/list', params, controller.signal)
      .then((data) => {
        if (id !== reqId.current || controller.signal.aborted) return
        const lastPage = Math.max(1, Math.ceil(data.total / query.size))
        if (query.num > lastPage) {
          setQuery(q => ({ ...q, num: lastPage }))
          return
        }
        setUsers(data.list || [])
        setDetailsId(prev => data.list?.some(row => row.userId === prev) ? prev : null)
        setTotal(data.total || 0)
        setCounts(data.counts ?? null)
      })
      .catch((err: Error) => {
        if (id !== reqId.current || controller.signal.aborted) return
        setUsers([])
        setDetailsId(null)
        setCounts(null)
        setTotal(0)
        setLoadError(err.message || tt('loadFailed'))
      })
      .finally(() => {
        if (id !== reqId.current || controller.signal.aborted) return
        setLoading(false)
        setFirstLoad(false)
      })
    return () => controller.abort()
  }, [query, reloadTick])

  const reload = () => setReloadTick((n) => n + 1)

  const patchUser = (userId: number, patch: Partial<UserRow>) =>
    setUsers((list) => list.map((u) => (u.userId === userId ? { ...u, ...patch } : u)))

  const toRoleName = (type: number) => {
    if (type === 0) return tt('admin')
    return roles.find((r) => r.roleId === type)?.name ?? ''
  }

  const canOperate = (row: UserRow) => row.type !== 0 || isOwner

  /* ---------- 工具栏 ---------- */
  const submitSearch = () =>
    setQuery((q) => {
      const email = emailRef.current.trim()
      return email === q.email ? q : { ...q, email, num: 1 }
    })

  // 输入停顿后自动搜索，回车立即搜索
  useEffect(() => {
    const id = window.setTimeout(submitSearch, 400)
    return () => window.clearTimeout(id)
  }, [emailInput])

  const isFiltered = emailInput !== '' || query.status !== -1 || query.sort !== 'newest' ||
    query.roleId !== -1 || query.passkey !== 'all' || Object.values(countScopes).some(scope => scope.length !== 2)

  const resetFilters = () => {
    emailRef.current = ''
    setEmailInput('')
    setQuery(q => ({ ...initialQuery, size: q.size }))
    setCountScopes({ receive: ['normal', 'del'], send: ['normal', 'del'], account: ['normal', 'del'] })
  }

  const refresh = () => {
    reload()
    loadRoles()
  }

  const selectable = (row: UserRow) => row.type !== 0 && (canDelete || !row.isDel)
  const selectableIds = users.filter(selectable).map(u => u.userId)
  const selectedUsers = users.filter(row => selected.has(row.userId))
  const hasDeleted = selectedUsers.some(row => row.isDel !== 0)
  const allChecked = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id))
  const someChecked = selectableIds.some((id) => selected.has(id))

  const toggleAll = (next: boolean) => setSelected(next ? new Set(selectableIds) : new Set())
  const toggleOne = (userId: number, next: boolean) =>
    setSelected((s) => {
      const copy = new Set(s)
      if (next) copy.add(userId)
      else copy.delete(userId)
      return copy
    })

  const deleteSelected = async () => {
    const ids = [...selected]
    if (ids.length === 0) return
    const ok = await confirm({
      title: fill(tt('delUsersConfirm'), { n: ids.length }),
      description: tt('delUsersDesc'),
      confirmText: tt('delete'),
      danger: true,
    })
    if (!ok) return
    try {
      await http.delete('/user/delete', { userIds: ids.join(',') })
      toast.success(tt('delSuccessMsg'))
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  /* ---------- 行操作 ---------- */
  const deleteOne = async (row: UserRow) => {
    const ok = await confirm({
      title: fill(tt('delConfirm'), { msg: row.email }),
      description: tt('delUserDesc'),
      confirmText: tt('delete'),
      danger: true,
    })
    if (!ok) return
    try {
      await http.delete('/user/delete', { userIds: String(row.userId) })
      toast.success(tt('delSuccessMsg'))
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const toggleStatus = async (row: UserRow) => {
    const status = row.status ? 0 : 1
    try {
      await http.put('/user/setStatus', { status, userId: row.userId })
      patchUser(row.userId, { status })
      reload()
      toast.success(tt('saveSuccessMsg'))
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  // 修改密码
  const [pwdTarget, setPwdTarget] = useState<UserRow | null>(null)
  const [pwdValue, setPwdValue] = useState('')
  const [pwdSaving, setPwdSaving] = useState(false)
  const openSetPwd = (row: UserRow) => {
    setPwdValue('')
    setPwdTarget(row)
  }
  const submitPwd = async () => {
    if (!pwdTarget || pwdSaving) return
    if (!pwdValue) return toast.error(tt('emptyPwdMsg'))
    if (pwdValue.length < 6) return toast.error(tt('pwdLengthMsg'))
    setPwdSaving(true)
    try {
      await http.put('/user/setPwd', { password: pwdValue, userId: pwdTarget.userId })
      setPwdTarget(null)
      toast.success(tt('saveSuccessMsg'))
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setPwdSaving(false)
    }
  }

  // 修改身份
  const [typeTargets, setTypeTargets] = useState<UserRow[]>([])
  const [typeValue, setTypeValue] = useState<number | null>(null)
  const [typeSaving, setTypeSaving] = useState(false)
  const openSetType = (...targets: UserRow[]) => {
    setTypeValue(targets.length === 1 ? targets[0].type : null)
    setTypeTargets(targets)
  }
  const submitType = async () => {
    if (!typeTargets.length || typeSaving || typeTargets.some(row => !row.type || row.isDel)) return
    if (typeValue === null || typeValue === undefined) return toast.error(tt('emptyRole'))
    setTypeSaving(true)
    try {
      const userIds = typeTargets.map(row => row.userId)
      await http.put('/user/setType', { type: typeValue, ...(userIds.length === 1 ? { userId: userIds[0] } : { userIds }) })
      setTypeTargets([])
      toast.success(tt('saveSuccessMsg'))
      // 身份变化会影响发件额度信息，静默刷新一次
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setTypeSaving(false)
    }
  }

  // 恢复用户
  const [restoreTarget, setRestoreTarget] = useState<UserRow | null>(null)
  const [restoreType, setRestoreType] = useState<0 | 1>(0)
  const [restoring, setRestoring] = useState(false)
  const openRestore = (row: UserRow) => {
    setRestoreType(0)
    setRestoreTarget(row)
  }
  const submitRestore = async () => {
    if (!restoreTarget || restoring) return
    setRestoring(true)
    try {
      await http.put('/user/restore', { userId: restoreTarget.userId, type: restoreType })
      patchUser(restoreTarget.userId, { isDel: 0 })
      reload()
      setRestoreTarget(null)
      toast.success(tt('restoreSuccessMsg'))
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setRestoring(false)
    }
  }

  // 添加用户
  const domainList = config.domainList || []
  const [addOpen, setAddOpen] = useState(false)
  const [addForm, setAddForm] = useState({ email: '', suffix: domainList[0] || '', password: '', type: null as number | null })
  const [adding, setAdding] = useState(false)
  const openAdd = () => {
    const def = roles.find((r) => r.isDefault === 1)
    setAddForm((f) => ({
      email: '',
      password: '',
      suffix: f.suffix && domainList.includes(f.suffix) ? f.suffix : domainList[0] || '',
      type: def ? def.roleId : null,
    }))
    setAddOpen(true)
  }
  const submitAdd = async () => {
    if (adding) return
    const prefix = addForm.email.trim()
    if (!prefix) return toast.error(tt('emptyEmailMsg'))
    const email = prefix + addForm.suffix
    if (!isEmail(email)) return toast.error(tt('notEmailMsg'))
    if (!addForm.password) return toast.error(tt('emptyPwdMsg'))
    if (addForm.password.length < 6) return toast.error(tt('pwdLengthMsg'))
    if (!addForm.type) return toast.error(tt('emptyRole'))
    setAdding(true)
    try {
      await http.post('/user/add', { email, password: addForm.password, type: addForm.type })
      setAddOpen(false)
      toast.success(tt('addSuccessMsg'))
      reload()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setAdding(false)
    }
  }

  // 详情 / 邮箱
  const detailsUser = users.find((u) => u.userId === detailsId) ?? null
  const [accountsUser, setAccountsUser] = useState<UserRow | null>(null)
  const showDetails = (row: UserRow, tab: 'info' | 'passkeys' = 'info') => {
    setDetailsId(row.userId)
    setDetailsTab(tab)
  }
  const copyEmail = async (email: string) => {
    if (await copyToClipboard(email)) toast.success(tt('copied'))
    else toast.error(tt('copyFailed'))
  }

  const resetSendCount = async (row: UserRow) => {
    const ok = await confirm({ title: fill(tt('reSendConfirm'), { msg: row.email }), confirmText: tt('reset') })
    if (!ok) return
    try {
      await http.put('/user/resetSendCount', { userId: row.userId })
      patchUser(row.userId, { sendCount: 0 })
      toast.success(tt('reSuccessMsg'))
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  /* ---------- 右键菜单 ---------- */
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; userId: number } | null>(null)
  const ctxUser = ctxMenu ? users.find((u) => u.userId === ctxMenu.userId) ?? null : null

  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    window.addEventListener('wheel', close, { passive: true })
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('wheel', close)
      window.removeEventListener('resize', close)
    }
  }, [ctxMenu])

  const renderMenuItems = (row: UserRow) => {
    const items: ReactNode[] = []
    if (canSetPwd && row.type !== 0 && !row.isDel)
      items.push(
        <DropdownItem key="pwd" onSelect={() => openSetPwd(row)}>
          <KeyRound className="h-4 w-4 text-fg-3" />
          {tt('chgPwd')}
        </DropdownItem>
      )
    if (canSetType && row.type !== 0 && !row.isDel)
      items.push(
        <DropdownItem key="type" onSelect={() => openSetType(row)}>
          <ShieldCheck className="h-4 w-4 text-fg-3" />
          {tt('setRole')}
        </DropdownItem>
      )
    if (row.type !== 0 && canSetStatus) {
      if (row.isDel === 1)
        items.push(
          <DropdownItem key="restore" onSelect={() => openRestore(row)}>
            <RotateCcw className="h-4 w-4 text-fg-3" />
            {tt('restoreUser')}
          </DropdownItem>
        )
      else
        items.push(
          <DropdownItem key="status" onSelect={() => toggleStatus(row)}>
            {row.status ? <RefreshCw className="h-4 w-4 text-fg-3" /> : <Ban className="h-4 w-4 text-fg-3" />}
            {row.status ? tt('enableUser') : tt('banUser')}
          </DropdownItem>
        )
    }
    if (isOwner) items.push(
      <DropdownItem key="keys" onSelect={() => showDetails(row, 'passkeys')}>
        <Fingerprint className="size-4 text-fg-3" />{tt('managePasskeys')}
      </DropdownItem>
    )
    if (items.length) items.push(<DropdownSeparator key="sep1" />)
    items.push(
      <DropdownItem key="copy" onSelect={() => void copyEmail(row.email)}>
        <Copy className="size-4 text-fg-3" />{tt('copyEmail')}
      </DropdownItem>,
      <DropdownItem key="accounts" onSelect={() => setAccountsUser(row)}>
        <Mailbox className="h-4 w-4 text-fg-3" />
        {tt('userEmail')}
      </DropdownItem>,
      <DropdownItem key="details" onSelect={() => showDetails(row)}>
        <UserRound className="h-4 w-4 text-fg-3" />
        {tt('userDetails')}
      </DropdownItem>
    )
    if (row.type !== 0 && canDelete)
      items.push(
        <DropdownSeparator key="sep2" />,
        <DropdownItem key="delete" danger onSelect={() => deleteOne(row)}>
          <Trash2 className="h-4 w-4" />
          {tt('adminDeleteUser')}
        </DropdownItem>
      )
    return items
  }

  /* ---------- 渲染 ---------- */
  const statusBadge = (row: UserRow) => {
    const [tone, dot, label] =
      row.isDel === 1
        ? (['gray', 'bg-fg-3', tt('deleted')] as const)
        : row.status === 1
          ? (['red', 'bg-red-500', tt('banned')] as const)
          : (['green', 'bg-emerald-500', tt('active')] as const)
    return (
      <Badge tone={tone}>
        <span className={cn('h-1.5 w-1.5 rounded-full', dot)} />
        {label}
      </Badge>
    )
  }

  const pages = Math.max(1, Math.ceil(total / query.size))
  const colSpan = canSelect ? 9 : 8

  const statusTabs = [
    { value: -1, key: 'all', Icon: UsersRound, tone: 'bg-accent-soft text-accent-ink' },
    { value: 0, key: 'active', Icon: UserRoundCheck, tone: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
    { value: 1, key: 'banned', Icon: Ban, tone: 'bg-red-500/10 text-red-600 dark:text-red-400' },
    { value: -2, key: 'deleted', Icon: Trash2, tone: 'bg-surface-3 text-fg-2' },
  ] as const
  const passkeyButton = (row: UserRow) => {
    const count = row.passkeyCount
    const label = count == null ? '—' : count ? (lang === 'zh' ? `${count} 把` : String(count)) : tt('unbound')
    return (
      <button type="button" disabled={!isOwner} title={isOwner ? tt('managePasskeys') : undefined}
        aria-label={`${row.email} · Passkey · ${label}`}
        className={cn('inline-flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs tabular-nums transition-colors',
          count ? 'bg-violet-500/10 font-medium text-violet-700 dark:text-violet-300' : 'text-fg-3',
          isOwner && 'cursor-pointer hover:bg-violet-500/15 hover:text-violet-600 dark:hover:text-violet-300')}
        onClick={e => { e.stopPropagation(); showDetails(row, 'passkeys') }}>
        <Fingerprint className="size-4 shrink-0" /><span className="truncate">{label}</span>
      </button>
    )
  }

  const roleButton = (row: UserRow) => {
    const editable = canSetType && row.type !== 0 && row.isDel === 0
    return (
      <button type="button" disabled={!editable}
        title={editable ? tt('clickToSetRole') : toRoleName(row.type)}
        onClick={e => { e.stopPropagation(); openSetType(row) }}
        className={cn('inline-flex min-w-0 max-w-full items-center gap-1 text-left text-[12.5px] font-medium',
          row.type === 0 ? 'text-accent-ink' : 'text-fg-2', editable && 'cursor-pointer hover:text-accent-ink')}>
        {row.type === 0 && <Crown className="size-3.5 shrink-0" />}
        <span className="truncate">{toRoleName(row.type) || '—'}</span>
        {editable && <ChevronRight className="size-3 shrink-0 text-fg-3" />}
      </button>
    )
  }

  const filterStyle = (active: boolean) => active ? 'border-accent/50 bg-accent-soft text-accent-ink' : ''

  const toolbar = (
    <div className="@container w-full min-w-0">
      <div role="group" aria-label={tt('tabStatus')} className="grid grid-cols-4 gap-1.5 @min-[600px]:gap-3">
        {statusTabs.map(({ value, key, Icon, tone }) => {
          const current = query.status === value
          return (
            <button key={key} type="button" aria-pressed={current}
              onClick={() => setQuery(q => q.status === value ? q : { ...q, status: value, num: 1 })}
              className={cn(
                'flex min-w-0 cursor-pointer flex-col items-center gap-0.5 rounded-xl border px-1 py-2 transition-colors',
                '@min-[560px]:flex-row @min-[560px]:gap-2 @min-[560px]:px-3 @min-[700px]:rounded-2xl @min-[700px]:py-3 @min-[700px]:px-4',
                current ? 'border-accent/50 bg-accent-soft text-accent-ink' : 'border-line bg-surface text-fg-2 hover:border-line-strong hover:bg-surface-2'
              )}>
              <span className={cn('hidden size-8 shrink-0 items-center justify-center rounded-xl @min-[560px]:flex', tone)}><Icon className="size-4" /></span>
              <span className="max-w-full truncate text-xs font-medium @min-[700px]:text-[13px]">{tt(key)}</span>
              <span className={cn('max-w-full truncate text-base font-semibold tabular-nums tracking-tight @min-[560px]:ml-auto @min-[700px]:text-xl',
                !current && 'text-fg', loading && 'opacity-60')}>{counts?.[key]?.toLocaleString() ?? '—'}</span>
            </button>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SearchInput
          value={emailInput}
          onChange={v => { emailRef.current = v; setEmailInput(v) }}
          onSubmit={submitSearch}
          placeholder={tt('searchByEmail')}
          className="min-w-0 flex-1 basis-[60%] @min-[670px]:basis-40 @min-[900px]:max-w-sm"
        />
        <div className="order-2 flex w-full min-w-0 gap-2 @min-[670px]:order-none @min-[670px]:w-auto">
          <Select<number> label={tt('tabRole')} value={query.roleId}
            className={cn('flex-1 @max-[670px]:gap-1 @max-[670px]:px-2 @max-[670px]:text-xs @min-[670px]:w-32 @min-[670px]:flex-none @min-[900px]:w-40', filterStyle(query.roleId !== -1))}
            contentClassName="max-w-[min(360px,90vw)]"
            options={[{ value: -1, label: tt('allRoles') }, { value: 0, label: tt('admin') },
              ...roles.map(role => ({ value: role.roleId, label: role.name }))]}
            onChange={roleId => setQuery(q => ({ ...q, roleId, num: 1 }))} />
          <Select<Query['passkey']> label="Passkey" value={query.passkey}
            className={cn('flex-[1.4] @max-[670px]:gap-1 @max-[670px]:px-2 @max-[670px]:text-xs @min-[670px]:w-[162px] @min-[670px]:flex-none', filterStyle(query.passkey !== 'all'))}
            options={[{ value: 'all', label: tt('passkeyFilter') },
              { value: 'bound', label: lang === 'zh' ? '已绑定 Passkey' : tt('bound') },
              { value: 'unbound', label: lang === 'zh' ? '未绑定 Passkey' : tt('unbound') }]}
            onChange={passkey => setQuery(q => ({ ...q, passkey, num: 1 }))} />
          <Select<Query['sort']> label={tt('sort')} value={query.sort} align="end"
            className={cn('flex-1 @max-[670px]:gap-1 @max-[670px]:px-2 @max-[670px]:text-xs @min-[670px]:w-32 @min-[670px]:flex-none', filterStyle(query.sort !== 'newest'))}
            options={[{ value: 'newest', label: tt('newest') }, { value: 'oldest', label: tt('oldest') },
              { value: 'activity', label: tt('byActivity') }]}
            onChange={sort => setQuery(q => ({ ...q, sort, num: 1 }))} />
        </div>
        <div className="ml-auto flex items-center gap-1">
          {isFiltered && (
            <Button variant="ghost" size="sm" className="size-9 px-0 @min-[850px]:w-auto @min-[850px]:px-3"
              title={tt('resetFilters')} aria-label={tt('resetFilters')} onClick={resetFilters}>
              <RotateCcw className="size-4" /><span className="hidden @min-[850px]:inline">{tt('resetFilters')}</span>
            </Button>
          )}
          <Button variant="ghost" size="icon" title={tt('refresh')} aria-label={tt('refresh')} disabled={loading} onClick={refresh}>
            <RefreshCw className={cn('size-4', loading && !firstLoad && 'animate-spin')} />
          </Button>
        </div>
      </div>
    </div>
  )

  return (
    <PageShell
      title={tt('title')}
      description={tt('desc')}
      actions={
        canAdd && config.passwordLogin === 1 ? (
          <span className="text-xs text-fg-3">{tt('passwordOff')}</span>
        ) : canAdd ? (
          <Button variant="primary" onClick={openAdd}>
            <Plus className="h-4 w-4" />
            {tt('addUser')}
          </Button>
        ) : undefined
      }
      toolbar={toolbar}
      bodyClassName="@container"
    >
      {loadError && (
        <div role="alert" className="rc-group flex flex-wrap items-center justify-between gap-3 p-4 text-[13px] text-fg-2">
          {loadError}<Button size="sm" onClick={refresh}>{tt('retry')}</Button>
        </div>
      )}
      {canSelect && selected.size > 0 && (
        <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-accent/20 bg-surface px-4 py-2.5 text-[13px] text-accent-ink shadow-card">
          <span className="font-medium">{fill(tt('selected'), { n: selected.size })}</span>
          <button type="button" className="text-xs underline-offset-2 hover:underline cursor-pointer" onClick={() => setSelected(new Set())}>
            {tt('clearSelection')}
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {canSetType && (
              <Button variant="soft" size="sm" disabled={hasDeleted || loading}
                onClick={() => openSetType(...selectedUsers)}>
                <ShieldCheck className="size-3.5" />{tt('batchRole')}
              </Button>
            )}
            {canDelete && (
              <Button variant="danger" size="sm" disabled={loading} onClick={deleteSelected}>
                <Trash2 className="size-3.5" />{tt('deleteSelected')}
              </Button>
            )}
          </div>
          {canSetType && hasDeleted && <span className="w-full text-xs text-fg-3">{tt('deletedRole')}</span>}
        </div>
      )}

      <Table className={cn('hidden', !loadError && '@min-[760px]:block')} tableClassName="table-fixed min-w-0">
        <colgroup>
          {canSelect && <col className="w-[44px]" />}
          <col />
          <col className="w-[122px] @min-[1060px]:w-[148px]" />
          <col className="w-[108px] @min-[1060px]:w-[132px]" />
          <col className="w-[82px] @min-[1060px]:w-[94px]" />
          <col className="w-[68px] @min-[1060px]:w-[90px]" />
          <col className="w-[88px] @min-[1060px]:w-[94px]" />
          <col className="hidden w-[155px] @min-[940px]:table-column @min-[1060px]:w-[182px]" />
          <col className="w-[92px]" />
        </colgroup>
        <THead>
          {canSelect ? (
            <TH className="pr-0">
              <Checkbox
                label={<span className="sr-only">{tt('pageSelect')}</span>}
                checked={allChecked}
                indeterminate={someChecked}
                disabled={loading || selectableIds.length === 0}
                onChange={toggleAll}
              />
            </TH>
          ) : null}
          <TH className="px-2">{tt('tabUser')}</TH>
          <TH className="px-2">{tt('roleStatus')}</TH>
          <TH className="px-3">Passkey</TH>
          <TH className="px-1 text-right">
            <CountHeader
              label={tt('tabReceived')}
              scope={countScopes.receive}
              onChange={(s) => setCountScopes((c) => ({ ...c, receive: s }))}
              tt={tt}
            />
          </TH>
          <TH className="px-1 text-right">
            <CountHeader
              label={tt('tabSent')}
              scope={countScopes.send}
              onChange={(s) => setCountScopes((c) => ({ ...c, send: s }))}
              tt={tt}
            />
          </TH>
          <TH className="px-1 text-right">
            <CountHeader
              label={tt('tabMailboxes')}
              scope={countScopes.account}
              onChange={(s) => setCountScopes((c) => ({ ...c, account: s }))}
              tt={tt}
            />
          </TH>
          <TH className="hidden pl-5 @min-[940px]:table-cell">{tt('recentActivity')}</TH>
          <TH className="text-right">{tt('tabSetting')}</TH>
        </THead>
        <TBody>
          <TableState
            colSpan={colSpan}
            loading={loading && users.length === 0}
            empty={!loading && users.length === 0}
            emptyText={tt('noUsers')}
          />
          {users.map((row) => {
            const operable = canOperate(row)
            const platform = oauthPlatform(row)
            const isCtx = ctxMenu?.userId === row.userId
            const isSelected = selected.has(row.userId)
            return (
              <tr
                key={row.userId}
                onClick={() => {
                  const sel = window.getSelection()
                  if (sel && sel.toString().trim()) return
                  showDetails(row)
                }}
                onContextMenu={(e) => {
                  if (!operable) return
                  e.preventDefault()
                  setCtxMenu({ x: e.clientX, y: e.clientY, userId: row.userId })
                }}
                className={cn(
                  'group cursor-pointer transition-colors',
                  isCtx
                    ? 'bg-amber-50 dark:bg-amber-500/10'
                    : isSelected
                      ? 'bg-accent-soft'
                      : 'hover:bg-surface-2/70',
                  loading && 'opacity-60'
                )}
              >
                {canSelect ? (
                  <TD className="pr-0">
                    <span onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        label={<span className="sr-only">{row.email}</span>}
                        checked={isSelected}
                        disabled={loading || !selectable(row)}
                        onChange={(next) => toggleOne(row.userId, next)}
                      />
                    </span>
                  </TD>
                ) : null}
                <TD className="px-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <UserAvatar row={row} size="md" />
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-1">
                        <button type="button" className="cursor-pointer truncate text-left text-[13px] font-medium text-fg transition-colors group-hover:text-accent-ink"
                          onClick={e => { e.stopPropagation(); showDetails(row) }} title={row.email}>{row.email}</button>
                        <button type="button" title={tt('copyEmail')} aria-label={`${tt('copyEmail')} ${row.email}`}
                          className="hidden shrink-0 cursor-pointer rounded p-1 text-fg-3 opacity-0 transition-opacity hover:bg-surface-3 hover:text-fg group-hover:opacity-100 focus-visible:opacity-100 @min-[1060px]:block"
                          onClick={e => { e.stopPropagation(); void copyEmail(row.email) }}>
                          <Copy className="size-3" />
                        </button>
                      </div>
                      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-fg-3">
                        <span className="shrink-0 tabular-nums">#{row.userId}</span>
                        <span className="truncate @min-[940px]:hidden" title={formatMinute(row.createTime)}>
                          {tt('registered')} {fromNow(row.createTime, lang)}
                        </span>
                        {platform && (
                          <>
                            <span className="h-2.5 w-px shrink-0 bg-line-strong" />
                            <span className="shrink-0 font-medium text-violet-600 dark:text-violet-300">{platform}</span>
                          </>
                        )}
                        {(row.username || row.name) && (
                          <span className="truncate">@{row.username || row.name}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </TD>
                <TD className="px-2">
                  <div className="flex flex-col items-start gap-1">
                    {roleButton(row)}
                    {statusBadge(row)}
                  </div>
                </TD>
                <TD className="px-1">{passkeyButton(row)}</TD>
                <CountCell value={countValue(row, 'receive', countScopes.receive)} />
                <CountCell value={countValue(row, 'send', countScopes.send)} />
                <TD className="px-2 text-right tabular-nums">
                  <button type="button" disabled={!operable} title={tt('userEmail')}
                    className="rounded-lg px-1.5 py-1 font-medium enabled:cursor-pointer enabled:hover:bg-accent-soft enabled:hover:text-accent-ink"
                    onClick={e => { e.stopPropagation(); setAccountsUser(row) }}>{countValue(row, 'account', countScopes.account)}</button>
                </TD>
                <TD className="hidden pl-5 pr-0 @min-[940px]:table-cell">
                  <div className="truncate tabular-nums text-fg-2" title={formatFullDate(row.activeTime)}>
                    {fromNow(row.activeTime, lang) || tt('neverActive')}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] tabular-nums text-fg-3" title={formatFullDate(row.createTime)}>
                    {tt('registered')} {formatMinute(row.createTime).slice(0, 10)}
                    <span className="hidden @min-[1060px]:inline">{formatMinute(row.createTime).slice(10)}</span>
                  </div>
                </TD>
                <TD className="pl-0 text-right">
                  {operable ? (
                    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <RowIcon title={tt('userEmail')} onClick={() => setAccountsUser(row)}>
                        <Mailbox className="size-4" />
                      </RowIcon>
                      <Dropdown modal={false}>
                        <DropdownTrigger asChild>
                          <button
                            type="button"
                            title={tt('tabSetting')}
                            className="rounded-full p-1.5 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg cursor-pointer data-[state=open]:bg-surface-3 data-[state=open]:text-fg"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </DropdownTrigger>
                        <DropdownContent>
                          <div onClick={(e) => e.stopPropagation()}>{renderMenuItems(row)}</div>
                        </DropdownContent>
                      </Dropdown>
                    </div>
                  ) : (
                    <span className="text-xs text-fg-3" title={tt('noAction')}>
                      —
                    </span>
                  )}
                </TD>
              </tr>
            )
          })}
        </TBody>
      </Table>

      {/* 小屏幕用卡片列表代替表格 */}
      <div className={cn('grid grid-cols-1 gap-3 @min-[640px]:grid-cols-2 @min-[760px]:hidden', loadError && 'hidden')}>
        {canSelect && !!users.length && (
          <Checkbox checked={allChecked} indeterminate={someChecked} onChange={toggleAll} disabled={loading || !selectableIds.length}
            label={tt('pageSelect')} className="col-span-full ml-1 text-xs text-fg-2" />
        )}
        {loading && users.length === 0 ? (
          <div className="col-span-full"><LoadingBlock /></div>
        ) : users.length === 0 ? (
          <div className="rc-group col-span-full py-10 text-center text-[13px] text-fg-3">{tt('noUsers')}</div>
        ) : (
          users.map((row) => {
            const operable = canOperate(row)
            const platform = oauthPlatform(row)
            const isSelected = selected.has(row.userId)
            return (
              <div
                key={row.userId}
                onClick={() => showDetails(row)}
                className={cn(
                  'rc-group cursor-pointer p-4 transition-colors active:bg-surface-2/70',
                  isSelected && 'ring-1 ring-accent/40',
                  loading && 'opacity-60'
                )}
              >
                <div className="flex items-center gap-3">
                  {canSelect && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={isSelected}
                        label={<span className="sr-only">{row.email}</span>}
                        disabled={loading || !selectable(row)}
                        onChange={(next) => toggleOne(row.userId, next)}
                      />
                    </span>
                  )}
                  <UserAvatar row={row} size="md" />
                  <div className="min-w-0 flex-1">
                    <button type="button" className="block max-w-full cursor-pointer truncate font-medium text-fg">{row.email}</button>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-fg-3">
                      <span className="tabular-nums">#{row.userId}</span>
                      {platform && <span className="font-medium text-violet-600 dark:text-violet-300">{platform}</span>}
                      <span className="truncate">{tt('byActivity')} · {fromNow(row.activeTime, lang) || '—'}</span>
                    </div>
                  </div>
                  {operable && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <Dropdown modal={false}>
                        <DropdownTrigger asChild>
                          <button
                            type="button"
                            title={tt('tabSetting')}
                            className="rounded-full p-1.5 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg cursor-pointer data-[state=open]:bg-surface-3"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </DropdownTrigger>
                        <DropdownContent>
                          <div onClick={(e) => e.stopPropagation()}>{renderMenuItems(row)}</div>
                        </DropdownContent>
                      </Dropdown>
                    </span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {roleButton(row)}
                  {statusBadge(row)}
                  <span className="ml-auto">{passkeyButton(row)}</span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
                  {(
                    [
                      ['receive', tt('tabReceived')],
                      ['send', tt('tabSent')],
                      ['account', tt('tabMailboxes')],
                    ] as const
                  ).map(([key, label]) => {
                    const value = countValue(row, key, countScopes[key])
                    return (
                      <div key={key}>
                        <div className={cn('text-[15px] tabular-nums', value ? 'font-semibold text-fg' : 'text-fg-3')}>
                          {value}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-fg-3">{label}</div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })
        )}
      </div>

      {total > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-fg-3">
          <div className="flex items-center gap-3">
            <span>{fill(tt('total'), { n: total })}</span>
            <Select<number>
              value={query.size}
              onChange={(size) => setQuery((q) => ({ ...q, size, num: 1 }))}
              options={PAGE_SIZES.map((n) => ({ value: n, label: fill(tt('perPage'), { n }) }))}
              className="w-28"
            />
            <span className="hidden text-fg-3/80 @min-[760px]:inline">{tt('rowHint')}</span>
          </div>
          <PageButtons page={query.num} pages={pages} onChange={(num) => setQuery((q) => ({ ...q, num }))} />
        </div>
      )}

      {/* 右键菜单 */}
      <Dropdown
        modal={false}
        open={Boolean(ctxMenu && ctxUser)}
        onOpenChange={(open) => {
          if (!open) setCtxMenu(null)
        }}
      >
        <DropdownTrigger asChild>
          <span
            aria-hidden
            className="pointer-events-none fixed h-0 w-0"
            style={{ left: ctxMenu?.x ?? 0, top: ctxMenu?.y ?? 0 }}
          />
        </DropdownTrigger>
        <DropdownContent align="start">{ctxUser ? renderMenuItems(ctxUser) : null}</DropdownContent>
      </Dropdown>

      {/* 修改密码 */}
      <Modal
        open={Boolean(pwdTarget)}
        onOpenChange={(o) => !o && setPwdTarget(null)}
        title={tt('changePassword')}
        description={pwdTarget?.email}
        icon={<KeyRound className="h-5 w-5" />}
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submitPwd()
          }}
          className="space-y-5"
        >
          <Input
            type="password"
            autoFocus
            autoComplete="new-password"
            value={pwdValue}
            onChange={(e) => setPwdValue(e.target.value)}
            placeholder={tt('newPassword')}
          />
          <ModalFooter tt={tt} onCancel={() => setPwdTarget(null)} loading={pwdSaving} submitText={tt('save')} />
        </form>
      </Modal>

      {/* 修改身份 */}
      <Modal
        open={typeTargets.length > 0}
        onOpenChange={o => !o && setTypeTargets([])}
        title={tt(typeTargets.length > 1 ? 'batchRole' : 'changePerm')}
        description={typeTargets.length > 1 ? fill(tt('roleTargets'), { n: typeTargets.length }) : typeTargets[0]?.email}
        icon={<ShieldCheck className="h-5 w-5" />}
        maxWidth="max-w-sm"
      >
        <div className="space-y-5">
          {typeTargets.length > 1 && (
            <ul className="max-h-44 divide-y divide-line overflow-y-auto rounded-xl bg-surface-2 px-3 text-xs">
              {typeTargets.map(row => (
                <li key={row.userId} className="flex justify-between gap-2 py-2.5">
                  <span className="truncate" title={row.email}>{row.email}</span>
                  <span className="max-w-[40%] shrink-0 truncate text-fg-3">{toRoleName(row.type)}</span>
                </li>
              ))}
            </ul>
          )}
          <Select<number>
            value={typeValue} disabled={typeSaving}
            onChange={setTypeValue}
            options={roles.map((r) => ({ value: r.roleId, label: r.name }))}
            placeholder={tt('selectRole')}
            className="w-full"
          />
          <ModalFooter
            tt={tt}
            onCancel={() => setTypeTargets([])}
            onSubmit={submitType}
            loading={typeSaving}
            disabled={!typeValue || typeTargets.every(row => row.type === typeValue)}
            submitText={tt('save')}
          />
        </div>
      </Modal>

      {/* 恢复用户 */}
      <Modal
        open={Boolean(restoreTarget)}
        onOpenChange={(o) => !o && setRestoreTarget(null)}
        title={tt('restoreUser')}
        description={restoreTarget ? fill(tt('restoreConfirm'), { msg: restoreTarget.email }) : undefined}
        icon={<RotateCcw className="h-5 w-5" />}
        maxWidth="max-w-md"
      >
        <div className="space-y-5">
          <div className="grid gap-2">
            {([0, 1] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setRestoreType(v)}
                className={cn(
                  'flex items-start gap-3 rounded-2xl border px-4 py-3 text-left transition-colors cursor-pointer',
                  restoreType === v ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-2'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                    restoreType === v ? 'border-accent bg-accent text-white' : 'border-line-strong'
                  )}
                >
                  {restoreType === v && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-fg">
                    {v === 0 ? tt('normalRestore') : tt('allRestore')}
                  </span>
                  <span className="mt-0.5 block text-xs text-fg-3">
                    {v === 0 ? tt('normalRestoreDesc') : tt('allRestoreDesc')}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <ModalFooter
            tt={tt}
            onCancel={() => setRestoreTarget(null)}
            onSubmit={submitRestore}
            loading={restoring}
            submitText={tt('restore')}
          />
        </div>
      </Modal>

      {/* 添加用户 */}
      <Modal
        open={addOpen}
        onOpenChange={setAddOpen}
        title={tt('addUser')}
        icon={<UserPlus className="h-5 w-5" />}
        maxWidth="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submitAdd()
          }}
          className="space-y-4"
        >
          <Field label={tt('emailAccount')}>
            <div className="flex gap-2">
              <Input
                autoFocus
                value={addForm.email}
                onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                placeholder={tt('emailPrefix')}
                autoComplete="off"
                className="min-w-0 flex-1"
              />
              <Select<string>
                value={addForm.suffix}
                onChange={(suffix) => setAddForm((f) => ({ ...f, suffix }))}
                options={domainList.map((d) => ({ value: d, label: d }))}
                className="max-w-[48%] shrink-0 h-10"
              />
            </div>
          </Field>
          <Field label={tt('password')}>
            <Input
              type="password"
              autoComplete="new-password"
              value={addForm.password}
              onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
              placeholder={tt('password')}
            />
          </Field>
          <Field label={tt('perm')}>
            <Select<number>
              value={addForm.type}
              onChange={(type) => setAddForm((f) => ({ ...f, type }))}
              options={roles.map((r) => ({ value: r.roleId, label: r.name }))}
              placeholder={tt('selectRole')}
              className="w-full h-10"
            />
          </Field>
          <div className="pt-1">
            <ModalFooter tt={tt} onCancel={() => setAddOpen(false)} loading={adding} submitText={tt('add')} />
          </div>
        </form>
      </Modal>

      {/* 用户邮箱 */}
      <AccountsModal
        target={accountsUser}
        onClose={() => setAccountsUser(null)}
        canDelete={canDelete}
        confirm={confirm}
        onChanged={reload}
        tt={tt}
      />

      {/* 用户详情 */}
      <DetailsDrawer
        row={detailsUser}
        lang={lang}
        tab={detailsTab}
        setTab={setDetailsTab}
        isOwner={isOwner}
        onPasskeysChanged={reload}
        onCopy={copyEmail}
        onAccounts={detailsUser && canOperate(detailsUser) ? () => {
          setDetailsId(null)
          setAccountsUser(detailsUser)
        } : undefined}
        onRole={detailsUser && canSetType && detailsUser.type !== 0 && !detailsUser.isDel ? () => {
          setDetailsId(null)
          openSetType(detailsUser)
        } : undefined}
        onClose={() => setDetailsId(null)}
        roleName={detailsUser ? toRoleName(detailsUser.type) : ''}
        statusBadge={detailsUser ? statusBadge(detailsUser) : null}
        canResetSend={canResetSend && Boolean(detailsUser && canOperate(detailsUser))}
        onResetSend={resetSendCount}
        tt={tt}
      />

      {confirmElement}
    </PageShell>
  )
}

/* ------------------------------------------------------------------ */
/* 子组件                                                              */
/* ------------------------------------------------------------------ */

function fromNow(time: string | null | undefined, lang: 'zh' | 'en') {
  if (!time) return ''
  const d = dayjs.utc(time).local()
  return d.isValid() ? d.locale(lang === 'zh' ? 'zh-cn' : 'en').fromNow() : ''
}

function CountCell({ value }: { value: number }) {
  return (
    <TD className={cn('px-3 text-right tabular-nums', value ? 'font-medium text-fg' : 'text-fg-3/70')}>
      {value}
    </TD>
  )
}

/** 页码按钮：首尾页 + 当前页附近，其余用省略号 */
function PageButtons({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  const items: Array<number | 'gap'> = []
  let last = 0
  for (const i of new Set([1, page - 1, page, page + 1, pages])) {
    if (i < 1 || i > pages) continue
    if (i > last + 1) items.push('gap')
    items.push(i)
    last = i
  }
  const btn = 'flex h-8 min-w-8 items-center justify-center rounded-lg px-2 tabular-nums transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-40'
  return (
    <div className="flex items-center gap-1">
      <button type="button" className={cn(btn, 'hover:bg-surface-2')} disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      {items.map((it, i) =>
        it === 'gap' ? (
          <span key={`gap-${i}`} className="px-1 text-fg-3">
            …
          </span>
        ) : (
          <button
            key={it}
            type="button"
            aria-current={it === page ? 'page' : undefined}
            onClick={() => onChange(it)}
            className={cn(btn, it === page ? 'bg-accent font-medium text-white' : 'text-fg-2 hover:bg-surface-2')}
          >
            {it}
          </button>
        )
      )}
      <button type="button" className={cn(btn, 'hover:bg-surface-2')} disabled={page >= pages} onClick={() => onChange(page + 1)}>
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}

function RowIcon({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="rounded-full p-1.5 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg cursor-pointer"
    >
      {children}
    </button>
  )
}

function UserAvatar({ row, size }: { row: UserRow; size: 'sm' | 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false)
  const cls = size === 'sm' ? 'h-7 w-7 text-xs' : size === 'md' ? 'h-9 w-9 text-[13px]' : 'h-12 w-12 text-lg'
  if (row.avatar && !broken) {
    return (
      <img
        src={row.avatar}
        alt=""
        onError={() => setBroken(true)}
        className={cn('shrink-0 rounded-full object-cover', cls)}
      />
    )
  }
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full font-semibold',
        getAvatarTone(row.email),
        cls
      )}
    >
      {getInitials(row.name || row.username, row.email)}
    </span>
  )
}

function ModalFooter({
  tt,
  onCancel,
  onSubmit,
  loading,
  disabled,
  submitText,
}: {
  tt: TT
  onCancel: () => void
  /** 不传则按钮为 type="submit" */
  onSubmit?: () => void
  loading?: boolean
  disabled?: boolean
  submitText: string
}) {
  return (
    <div className="flex justify-end gap-2">
      <Button variant="ghost" onClick={onCancel}>
        {tt('cancel')}
      </Button>
      <Button
        variant="primary"
        type={onSubmit ? 'button' : 'submit'}
        onClick={onSubmit}
        disabled={loading || disabled}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        {submitText}
      </Button>
    </div>
  )
}

/** 数量列表头：可选择统计「正常 / 已删除」 */
function CountHeader({
  label,
  scope,
  onChange,
  tt,
}: {
  label: string
  scope: CountScope
  onChange: (scope: CountScope) => void
  tt: TT
}) {
  const filtered = scope.length !== 2
  const toggle = (key: 'normal' | 'del', checked: boolean) => {
    const next = (['normal', 'del'] as const).filter((k) => (k === key ? checked : scope.includes(k)))
    if (next.length) onChange(next)
  }
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            title={tt('countScope')}
            className={cn(
              'rounded-md p-0.5 transition-colors hover:bg-surface-3 cursor-pointer',
              filtered ? 'text-accent' : 'text-fg-3'
            )}
          >
            <Filter className="h-3 w-3" fill={filtered ? 'currentColor' : 'none'} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownContent align="start" className="min-w-[150px]">
          <div className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-fg-3">{tt('countScope')}</div>
          {(['normal', 'del'] as const).map((key) => (
            <DropdownMenu.CheckboxItem
              key={key}
              checked={scope.includes(key)}
              onCheckedChange={(c) => toggle(key, c === true)}
              onSelect={(e) => e.preventDefault()}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-normal text-fg outline-none cursor-pointer select-none focus:bg-surface-2"
            >
              <span
                className={cn(
                  'flex h-4 w-4 items-center justify-center rounded border',
                  scope.includes(key) ? 'border-accent bg-accent text-white' : 'border-line-strong'
                )}
              >
                <DropdownMenu.ItemIndicator>
                  <Check className="h-3 w-3" strokeWidth={3} />
                </DropdownMenu.ItemIndicator>
              </span>
              {key === 'normal' ? tt('countNormal') : tt('countDeleted')}
            </DropdownMenu.CheckboxItem>
          ))}
        </DropdownContent>
      </DropdownMenu.Root>
    </span>
  )
}

function AccountsModal({
  target,
  onClose,
  canDelete,
  confirm,
  onChanged,
  tt,
}: {
  target: UserRow | null
  onClose: () => void
  canDelete: boolean
  confirm: (opts: { title: string; description?: string; confirmText?: string; danger?: boolean }) => Promise<boolean>
  onChanged: () => void
  tt: TT
}) {
  const [num, setNum] = useState(1)
  const [list, setList] = useState<AccountRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [tick, setTick] = useState(0)
  const reqId = useRef(0)
  const userId = target?.userId

  useEffect(() => {
    setNum(1)
    setList([])
    setTotal(0)
  }, [userId])

  useEffect(() => {
    if (!userId) return
    const id = ++reqId.current
    setLoading(true)
    http
      .get<{ list: AccountRow[]; total: number }>('/user/allAccount', { userId, num, size: ACCOUNT_PAGE_SIZE })
      .then((data) => {
        if (id !== reqId.current) return
        setList(data.list || [])
        setTotal(data.total || 0)
      })
      .catch((err: Error) => {
        if (id === reqId.current) toast.error(err.message)
      })
      .finally(() => {
        if (id === reqId.current) setLoading(false)
      })
  }, [userId, num, tick])

  const remove = async (account: AccountRow) => {
    const ok = await confirm({
      title: fill(tt('delConfirm'), { msg: account.email }),
      description: tt('delAccountDesc'),
      confirmText: tt('delete'),
      danger: true,
    })
    if (!ok) return
    try {
      await http.delete('/user/deleteAccount', { accountId: account.accountId })
      toast.success(tt('delSuccessMsg'))
      setTick((n) => n + 1)
      onChanged()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const pages = Math.max(1, Math.ceil(total / ACCOUNT_PAGE_SIZE))

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(o) => !o && onClose()}
      title={tt('userEmail')}
      description={target ? fill(tt('accountsDesc'), { email: target.email }) : undefined}
      icon={<Mailbox className="h-5 w-5" />}
      maxWidth="max-w-lg"
    >
      <div className="relative min-h-[240px] overflow-hidden rounded-2xl border border-line">
        {loading && list.length === 0 ? (
          <div className="flex h-[240px] items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-fg-3" />
          </div>
        ) : list.length === 0 ? (
          <div className="flex h-[240px] flex-col items-center justify-center gap-2 text-fg-3">
            <Mailbox className="h-6 w-6" strokeWidth={1.6} />
            <span className="text-[13px]">{tt('accountsEmpty')}</span>
          </div>
        ) : (
          <ul className={cn('max-h-[360px] divide-y divide-line overflow-y-auto', loading && 'opacity-60')}>
            {list.map((acc) => (
              <li key={acc.accountId} className="flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1 truncate text-[13px] text-fg" title={acc.email}>
                  {acc.email}
                </span>
                {acc.isDel === 1 ? (
                  <Badge tone="gray">{tt('deleted')}</Badge>
                ) : (
                  <Badge tone="green">{tt('active')}</Badge>
                )}
                {canDelete && (
                  <button
                    type="button"
                    title={tt('delete')}
                    onClick={() => remove(acc)}
                    className="rounded-full p-1.5 text-fg-3 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {total > ACCOUNT_PAGE_SIZE && (
        <div className="mt-3 flex items-center justify-end gap-1 text-xs">
          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={loading || num <= 1} onClick={() => setNum((n) => n - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-16 text-center tabular-nums text-fg-2">
            {num} / {pages}
          </span>
          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={loading || num >= pages} onClick={() => setNum((n) => n + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </Modal>
  )
}

function DetailsDrawer({
  row,
  lang,
  tab,
  setTab,
  isOwner,
  onPasskeysChanged,
  onCopy,
  onAccounts,
  onRole,
  onClose,
  roleName,
  statusBadge,
  canResetSend,
  onResetSend,
  tt,
}: {
  row: UserRow | null
  lang: 'zh' | 'en'
  tab: 'info' | 'passkeys'
  setTab: (tab: 'info' | 'passkeys') => void
  isOwner: boolean
  onPasskeysChanged: () => void
  onCopy: (email: string) => void
  onAccounts?: () => void
  onRole?: () => void
  onClose: () => void
  roleName: string
  statusBadge: ReactNode
  canResetSend: boolean
  onResetSend: (row: UserRow) => void
  tt: TT
}) {
  const platform = row ? oauthPlatform(row) : null

  return (
    <Dialog.Root open={!!row} onOpenChange={open => !open && onClose()}>
      <AnimatePresence>
        {row && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="fixed inset-0 z-50 bg-slate-900/25 backdrop-blur-[2px] dark:bg-black/55" />
            </Dialog.Overlay>
            <Dialog.Content forceMount aria-describedby={undefined}
              className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[500px] focus:outline-none sm:p-2">
              <motion.div initial={{ x: 48, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 48, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 440, damping: 38 }}
                className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface shadow-pop sm:rounded-2xl">
                <div className="shrink-0 border-b border-line bg-surface-2/40 px-4 pb-4 pt-3 sm:px-5">
                  <div className="flex items-center justify-between">
                    <Dialog.Title className="text-[13px] font-semibold">{tt('userDetails')} <span className="ml-1 font-normal text-fg-3">#{row.userId}</span></Dialog.Title>
                    <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label={tt('close')}><X className="size-4" /></Button></Dialog.Close>
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <UserAvatar row={row} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="break-all text-[15px] font-semibold">{row.email}</span>
                        <RowIcon title={tt('copyEmail')} onClick={() => onCopy(row.email)}><Copy className="size-3.5" /></RowIcon>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {statusBadge}
                        {roleName && <Badge className="max-w-full" tone="blue"><span className="truncate">{roleName}</span></Badge>}
                        {platform && <Badge tone="violet">{platform}</Badge>}
                      </div>
                    </div>
                  </div>
                  {isOwner && (
                    <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-surface-3/70 p-1">
                      {(['info', 'passkeys'] as const).map(id => (
                        <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}
                          className={cn('flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[13px] transition-colors',
                            tab === id ? 'bg-surface font-medium text-fg shadow-card' : 'text-fg-3 hover:text-fg')}>
                          {id === 'info' ? <><UserRound className="size-4" />{tt('basicInfo')}</> :
                            <><Fingerprint className="size-4" />Passkey · {row.passkeyCount ?? '—'}</>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div key={tab} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-5 sm:px-5">
                  {isOwner && tab === 'passkeys' ? row.type === 0 ? (
                    <div className="rc-group flex flex-col items-center gap-3 p-6 text-center">
                      <ShieldCheck className="size-7 text-accent" />
                      <p className="text-[13px] text-fg-2">{tt('passkeyNote')}</p>
                      <Button variant="soft" onClick={() => { onClose(); openAccountSecurity() }}>{tt('myPasskeys')}</Button>
                    </div>
                  ) : (
                    <UserPasskeys key={row.userId} userId={row.userId} email={row.email} lang={lang} onChanged={onPasskeysChanged} />
                  ) : <>
                    <div className="flex flex-wrap gap-2">
                      {onAccounts && <Button size="sm" onClick={onAccounts}><Mailbox className="size-3.5" />{tt('userEmail')}</Button>}
                      {onRole && <Button size="sm" onClick={onRole}><ShieldCheck className="size-3.5" />{tt('setRole')}</Button>}
                      {isOwner && <Button size="sm" variant="soft" onClick={() => setTab('passkeys')}>
                        <Fingerprint className="size-3.5" />{tt('managePasskeys')}
                      </Button>}
                    </div>
                    <UserOverview row={row} tt={tt} roleName={roleName} canResetSend={canResetSend} onResetSend={onResetSend} />
                  </>}
                </div>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  )
}

function UserOverview({ row, tt, roleName, canResetSend, onResetSend }: {
  row: UserRow
  tt: TT
  roleName: string
  canResetSend: boolean
  onResetSend: (row: UserRow) => void
}) {
  const unknown = <span className="text-fg-3">{tt('unknown')}</span>
  const sendTypeLabel = (a: SendAction) => {
    if (a.sendType === 'day') return tt('daily')
    if (a.sendType === 'count') return tt('totalType')
    if (a.sendType === 'ban') return tt('sendBanned')
    if (a.sendType === 'internal') return tt('sendInternal')
    return ''
  }
  const sendCountLabel = (r: UserRow) => {
    if (!r.sendAction?.hasPerm) return tt('unauthorized')
    if (!r.sendAction.sendCount) return tt('unlimited')
    return `${r.sendCount ?? 0} / ${r.sendAction.sendCount}`
  }
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {([
          ['tabReceived', row.receiveEmailCount, row.delReceiveEmailCount],
          ['tabSent', row.sendEmailCount, row.delSendEmailCount],
          ['tabMailboxes', row.accountCount, row.delAccountCount],
        ] as const).map(([key, amount, deleted]) => (
          <div key={key} className="rounded-xl bg-surface-2 p-3">
            <div className="text-xs text-fg-3">{tt(key)}</div>
            <div className="mt-1 text-lg font-semibold tabular-nums">{amount}</div>
            {deleted > 0 && <span className="text-[11px] text-fg-3">{tt('deleted')} +{deleted}</span>}
          </div>
        ))}
      </div>

      <DetailGroup title={tt('basicInfo')}>
        {(row.platform || row.username) && <DetailItem label={tt('username')}>{row.username || unknown}</DetailItem>}
        {row.trustLevel != null && <DetailItem label={tt('trustLevel')}><Badge tone="green">{row.trustLevel}</Badge></DetailItem>}
        <DetailItem label={tt('tabRegisteredAt')}>{formatMinute(row.createTime) || unknown}</DetailItem>
        <DetailItem label={tt('perm')}>{roleName || unknown}</DetailItem>
        <DetailItem label={tt('registrationIp')}>{row.createIp || unknown}</DetailItem>
        <DetailItem label={tt('sendEmail')}>
          <span className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums">{sendCountLabel(row)}</span>
            {row.sendAction?.hasPerm && sendTypeLabel(row.sendAction) && (
              <Badge tone="blue">{sendTypeLabel(row.sendAction)}</Badge>
            )}
            {canResetSend && row.sendAction?.hasPerm && Boolean(row.sendAction.sendCount) && (
              <Button variant="soft" size="sm" className="h-6 px-2.5" onClick={() => onResetSend(row)}>
                <RotateCcw className="size-3" />
                {tt('reset')}
              </Button>
            )}
          </span>
        </DetailItem>
      </DetailGroup>
      <DetailGroup title={tt('activity')}>
        <DetailItem label={tt('recentIP')}>{row.activeIp || unknown}</DetailItem>
        <DetailItem label={tt('recentActivity')}>{formatFullDate(row.activeTime) || unknown}</DetailItem>
        <DetailItem label={tt('loginDevice')}>{row.device || unknown}</DetailItem>
        <DetailItem label={tt('loginSystem')}>{row.os || unknown}</DetailItem>
        <DetailItem label={tt('browserLogin')}>{row.browser || unknown}</DetailItem>
      </DetailGroup>
    </>
  )
}

function DetailGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div>
      {title && <div className="mb-1.5 px-1 text-xs font-medium text-fg-3">{title}</div>}
      <div className="divide-y divide-line rounded-2xl border border-line">{children}</div>
    </div>
  )
}

function DetailItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4 px-4 py-2.5 text-[13px]">
      <span className="w-28 shrink-0 text-fg-3">{label}</span>
      <span className="min-w-0 flex-1 break-all text-fg">{children}</span>
    </div>
  )
}
