import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  Filter,
  Fingerprint,
  Info,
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
  X,
} from 'lucide-react'
import dayjs from 'dayjs'
import { toast } from 'sonner'
import { http } from '@/lib/api'
import { cn, formatFullDate, getAvatarTone, getInitials } from '@/lib/utils'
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
    desc: '管理所有注册用户：权限身份、状态、邮箱与发件额度',
    searchByEmail: '输入邮箱搜索',
    search: '搜索',
    all: '全部',
    active: '正常',
    banned: '封禁',
    deleted: '已删除',
    sortDesc: '注册时间：新 → 旧',
    sortAsc: '注册时间：旧 → 新',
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
    tabReceived: '收件数量',
    tabSent: '发件数量',
    tabMailboxes: '邮箱数量',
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
    overview: '数据统计',
  },
  en: {
    title: 'Users',
    desc: 'Manage all registered users: roles, status, addresses and send quota',
    searchByEmail: 'Enter email to search',
    search: 'Search',
    all: 'All',
    active: 'Active',
    banned: 'Banned',
    deleted: 'Deleted',
    sortDesc: 'Registered: newest first',
    sortAsc: 'Registered: oldest first',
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
    tabReceived: 'Received',
    tabSent: 'Sent',
    tabMailboxes: 'Addresses',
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
    overview: 'Statistics',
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
  timeSort: number
  status: number
}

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
  const base: Query = { email: '', num: 1, size: 15, timeSort: 0, status: -1 }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return base
    const saved = JSON.parse(raw) as Partial<Query>
    return {
      ...base,
      num: Number(saved.num) > 0 ? Number(saved.num) : 1,
      size: PAGE_SIZES.includes(Number(saved.size)) ? Number(saved.size) : 15,
      timeSort: saved.timeSort ? 1 : 0,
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

  const myType = useMemo(() => {
    const t = (user as unknown as { type?: number }).type
    if (typeof t === 'number') return t
    return user.permKeys?.includes('*') ? 0 : -1
  }, [user])

  const canAdd = hasPerm('user:add')
  const canSetPwd = hasPerm('user:set-pwd')
  const canSetType = hasPerm('user:set-type')
  const canSetStatus = hasPerm('user:set-status')
  const canDelete = hasPerm('user:delete')
  const canResetSend = hasPerm('user:reset-send')

  /* ---------- 列表状态 ---------- */
  const [query, setQuery] = useState<Query>(loadStoredQuery)
  const [emailInput, setEmailInput] = useState('')
  const emailRef = useRef('')
  const [reloadTick, setReloadTick] = useState(0)
  const [users, setUsers] = useState<UserRow[]>([])
  const [total, setTotal] = useState(0)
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
    const { num, size, timeSort, status } = query
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ num, size, timeSort, status }))
  }, [query])

  const loadRoles = useCallback(() => {
    http
      .get<RoleOption[]>('/role/selectUse')
      .then((list) => setRoles(list || []))
      .catch((err: Error) => toast.error(err.message))
  }, [])

  useEffect(() => {
    loadRoles()
  }, [loadRoles])

  useEffect(() => {
    const id = ++reqId.current
    setLoading(true)
    const params: Record<string, string | number> = {
      email: query.email,
      num: query.num,
      size: query.size,
      timeSort: query.timeSort,
    }
    if (query.status === -2) {
      params.isDel = 1
    } else {
      params.status = query.status
    }
    http
      .get<{ list: UserRow[]; total: number }>('/user/list', params)
      .then((data) => {
        if (id !== reqId.current) return
        setUsers(data.list || [])
        setTotal(data.total || 0)
        setSelected(new Set())
      })
      .catch((err: Error) => {
        if (id === reqId.current) toast.error(err.message)
      })
      .finally(() => {
        if (id !== reqId.current) return
        setLoading(false)
        setFirstLoad(false)
      })
  }, [query, reloadTick])

  const reload = () => setReloadTick((n) => n + 1)

  const patchUser = (userId: number, patch: Partial<UserRow>) =>
    setUsers((list) => list.map((u) => (u.userId === userId ? { ...u, ...patch } : u)))

  const toRoleName = (type: number) => {
    if (type === 0) return tt('admin')
    return roles.find((r) => r.roleId === type)?.name ?? ''
  }

  const canOperate = (row: UserRow) => !(row.type === 0 && myType !== 0)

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

  const isFiltered = query.email !== '' || query.status !== -1 || query.timeSort !== 0

  const resetFilters = () => {
    emailRef.current = ''
    setEmailInput('')
    setQuery((q) => ({ ...q, email: '', num: 1, status: -1, timeSort: 0 }))
  }

  const refresh = () => {
    reload()
    loadRoles()
  }

  const selectableIds = users.filter((u) => u.type !== 0).map((u) => u.userId)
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
  const [typeTarget, setTypeTarget] = useState<UserRow | null>(null)
  const [typeValue, setTypeValue] = useState<number | null>(null)
  const [typeSaving, setTypeSaving] = useState(false)
  const openSetType = (row: UserRow) => {
    setTypeValue(row.type)
    setTypeTarget(row)
  }
  const submitType = async () => {
    if (!typeTarget || typeSaving || typeTarget.type === 0) return
    if (typeValue === null || typeValue === undefined) return toast.error(tt('emptyRole'))
    setTypeSaving(true)
    try {
      await http.put('/user/setType', { type: typeValue, userId: typeTarget.userId })
      patchUser(typeTarget.userId, { type: typeValue })
      setTypeTarget(null)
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
  const [detailsId, setDetailsId] = useState<number | null>(null)
  const detailsUser = users.find((u) => u.userId === detailsId) ?? null
  const [accountsUser, setAccountsUser] = useState<UserRow | null>(null)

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
    if (canSetPwd && row.type !== 0)
      items.push(
        <DropdownItem key="pwd" onSelect={() => openSetPwd(row)}>
          <Fingerprint className="h-4 w-4 text-fg-3" />
          {tt('chgPwd')}
        </DropdownItem>
      )
    if (canSetType)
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
    if (items.length) items.push(<DropdownSeparator key="sep1" />)
    items.push(
      <DropdownItem key="accounts" onSelect={() => setAccountsUser(row)}>
        <Mailbox className="h-4 w-4 text-fg-3" />
        {tt('userEmail')}
      </DropdownItem>,
      <DropdownItem key="details" onSelect={() => setDetailsId(row.userId)}>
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
  const colSpan = canDelete ? 9 : 8

  const statusTabs: Array<{ value: number; label: string; dot: string }> = [
    { value: -1, label: tt('all'), dot: '' },
    { value: 0, label: tt('active'), dot: 'bg-emerald-500' },
    { value: 1, label: tt('banned'), dot: 'bg-red-500' },
    { value: -2, label: tt('deleted'), dot: 'bg-fg-3' },
  ]

  const toolbar = (
    <>
      <SearchInput
        value={emailInput}
        onChange={(v) => {
          emailRef.current = v
          setEmailInput(v)
        }}
        onSubmit={submitSearch}
        placeholder={tt('searchByEmail')}
        className="sm:w-72"
      />
      <div className="inline-flex h-9 min-w-0 max-w-full items-center overflow-x-auto rounded-xl bg-surface-2 p-0.5 [scrollbar-width:none] max-sm:flex-1 [&::-webkit-scrollbar]:hidden">
        {statusTabs.map((s) => (
          <button
            key={s.value}
            type="button"
            onClick={() => setQuery((q) => (q.status === s.value ? q : { ...q, status: s.value, num: 1 }))}
            className={cn(
              'inline-flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-2.5 text-[13px] transition-colors cursor-pointer sm:px-3',
              query.status === s.value ? 'bg-surface font-medium text-fg shadow-card' : 'text-fg-3 hover:text-fg'
            )}
          >
            {s.dot && <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />}
            {s.label}
          </button>
        ))}
      </div>
      {isFiltered && (
        <Button variant="ghost" size="sm" className="h-9" onClick={resetFilters}>
          <X className="h-3.5 w-3.5" />
          {tt('resetFilters')}
        </Button>
      )}
      <div className="ml-auto flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-9"
          title={query.timeSort ? tt('sortAsc') : tt('sortDesc')}
          onClick={() => setQuery((q) => ({ ...q, timeSort: q.timeSort ? 0 : 1, num: 1 }))}
        >
          {query.timeSort ? <ArrowUpNarrowWide className="h-4 w-4" /> : <ArrowDownWideNarrow className="h-4 w-4" />}
          <span className="hidden sm:inline">{query.timeSort ? tt('oldest') : tt('newest')}</span>
        </Button>
        <Button variant="ghost" size="icon" title={tt('refresh')} onClick={refresh}>
          <RefreshCw className={cn('h-4 w-4', loading && !firstLoad && 'animate-spin')} />
        </Button>
      </div>
    </>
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
    >
      {canDelete && selected.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl bg-accent-soft px-4 py-2.5 text-[13px] text-accent-ink">
          <span className="font-medium">{fill(tt('selected'), { n: selected.size })}</span>
          <button type="button" className="text-xs underline-offset-2 hover:underline cursor-pointer" onClick={() => setSelected(new Set())}>
            {tt('clearSelection')}
          </button>
          <Button
            variant="danger"
            size="sm"
            className="ml-auto"
            onClick={deleteSelected}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {tt('deleteSelected')}
          </Button>
        </div>
      )}

      <Table className="hidden md:block" tableClassName="table-fixed min-w-[980px]">
        <colgroup>
          {canDelete && <col className="w-[52px]" />}
          <col />
          <col className="w-[92px]" />
          <col className="w-[92px]" />
          <col className="w-[92px]" />
          <col className="w-[148px]" />
          <col className="w-[96px]" />
          <col className="w-[148px]" />
          <col className="w-[116px]" />
        </colgroup>
        <THead>
          {canDelete ? (
            <TH>
              <Checkbox
                checked={allChecked}
                indeterminate={someChecked}
                disabled={selectableIds.length === 0}
                onChange={toggleAll}
              />
            </TH>
          ) : null}
          <TH>{tt('tabUser')}</TH>
          <TH className="text-right">
            <CountHeader
              label={tt('tabReceived')}
              scope={countScopes.receive}
              onChange={(s) => setCountScopes((c) => ({ ...c, receive: s }))}
              tt={tt}
            />
          </TH>
          <TH className="text-right">
            <CountHeader
              label={tt('tabSent')}
              scope={countScopes.send}
              onChange={(s) => setCountScopes((c) => ({ ...c, send: s }))}
              tt={tt}
            />
          </TH>
          <TH className="text-right">
            <CountHeader
              label={tt('tabMailboxes')}
              scope={countScopes.account}
              onChange={(s) => setCountScopes((c) => ({ ...c, account: s }))}
              tt={tt}
            />
          </TH>
          <TH className="pl-8">{tt('tabRole')}</TH>
          <TH>{tt('tabStatus')}</TH>
          <TH>{tt('tabRegisteredAt')}</TH>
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
            const roleEditable = operable && canSetType && row.type !== 0
            return (
              <tr
                key={row.userId}
                onClick={() => {
                  const sel = window.getSelection()
                  if (sel && sel.toString().trim()) return
                  setDetailsId(row.userId)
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
                {canDelete ? (
                  <TD>
                    <span onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={isSelected}
                        disabled={row.type === 0}
                        onChange={(next) => toggleOne(row.userId, next)}
                      />
                    </span>
                  </TD>
                ) : null}
                <TD>
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar row={row} size="md" />
                    <div className="min-w-0">
                      <div
                        className="truncate font-medium text-fg transition-colors group-hover:text-accent"
                        title={row.email}
                      >
                        {row.email}
                      </div>
                      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-fg-3">
                        <span className="shrink-0 tabular-nums">#{row.userId}</span>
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
                <CountCell value={countValue(row, 'receive', countScopes.receive)} />
                <CountCell value={countValue(row, 'send', countScopes.send)} />
                <CountCell value={countValue(row, 'account', countScopes.account)} />
                <TD className="pl-8">
                  <button
                    type="button"
                    disabled={!roleEditable}
                    title={roleEditable ? tt('clickToSetRole') : undefined}
                    onClick={(e) => {
                      e.stopPropagation()
                      openSetType(row)
                    }}
                    className={cn(
                      'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors',
                      row.type === 0
                        ? 'bg-accent-soft text-accent'
                        : 'bg-surface-3 text-fg-2',
                      roleEditable && 'cursor-pointer hover:ring-1 hover:ring-accent/40 hover:text-accent'
                    )}
                  >
                    {row.type === 0 && <Crown className="h-3 w-3 shrink-0" />}
                    <span className="truncate">{toRoleName(row.type) || '—'}</span>
                  </button>
                </TD>
                <TD>{statusBadge(row)}</TD>
                <TD>
                  <div className="whitespace-nowrap tabular-nums text-fg-2" title={formatFullDate(row.createTime)}>
                    {formatMinute(row.createTime)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-fg-3">{fromNow(row.createTime, lang)}</div>
                </TD>
                <TD className="text-right">
                  {operable ? (
                    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <span className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <RowIcon title={tt('userEmail')} onClick={() => setAccountsUser(row)}>
                          <Mailbox className="h-4 w-4" />
                        </RowIcon>
                        <RowIcon title={tt('userDetails')} onClick={() => setDetailsId(row.userId)}>
                          <Info className="h-4 w-4" />
                        </RowIcon>
                      </span>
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
      <div className="space-y-2.5 md:hidden">
        {loading && users.length === 0 ? (
          <LoadingBlock />
        ) : users.length === 0 ? (
          <div className="rc-group py-10 text-center text-[13px] text-fg-3">{tt('noUsers')}</div>
        ) : (
          users.map((row) => {
            const operable = canOperate(row)
            const platform = oauthPlatform(row)
            const isSelected = selected.has(row.userId)
            return (
              <div
                key={row.userId}
                onClick={() => setDetailsId(row.userId)}
                className={cn(
                  'rc-group cursor-pointer p-4 transition-colors active:bg-surface-2/70',
                  isSelected && 'ring-1 ring-accent/40',
                  loading && 'opacity-60'
                )}
              >
                <div className="flex items-center gap-3">
                  {canDelete && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={isSelected}
                        disabled={row.type === 0}
                        onChange={(next) => toggleOne(row.userId, next)}
                      />
                    </span>
                  )}
                  <UserAvatar row={row} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-fg">{row.email}</div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-fg-3">
                      <span className="tabular-nums">#{row.userId}</span>
                      {platform && <span className="font-medium text-violet-600 dark:text-violet-300">{platform}</span>}
                      <span className="truncate">{fromNow(row.createTime, lang)}</span>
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
                  {statusBadge(row)}
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                      row.type === 0 ? 'bg-accent-soft text-accent' : 'bg-surface-3 text-fg-2'
                    )}
                  >
                    {row.type === 0 && <Crown className="h-3 w-3" />}
                    {toRoleName(row.type) || '—'}
                  </span>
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
            <span className="hidden text-fg-3/80 md:inline">{tt('rowHint')}</span>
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
        icon={<Fingerprint className="h-5 w-5" />}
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
        open={Boolean(typeTarget)}
        onOpenChange={(o) => !o && setTypeTarget(null)}
        title={tt('changePerm')}
        description={typeTarget?.email}
        icon={<ShieldCheck className="h-5 w-5" />}
        maxWidth="max-w-sm"
      >
        <div className="space-y-5">
          {typeTarget?.type === 0 ? (
            <Input disabled value={tt('admin')} readOnly />
          ) : (
            <Select<number>
              value={typeValue}
              onChange={setTypeValue}
              options={roles.map((r) => ({ value: r.roleId, label: r.name }))}
              placeholder={tt('selectRole')}
              className="w-full"
            />
          )}
          <ModalFooter
            tt={tt}
            onCancel={() => setTypeTarget(null)}
            onSubmit={submitType}
            loading={typeSaving}
            disabled={typeTarget?.type === 0}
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
      <DetailsModal
        row={detailsUser}
        onClose={() => setDetailsId(null)}
        roleName={detailsUser ? toRoleName(detailsUser.type) : ''}
        statusBadge={detailsUser ? statusBadge(detailsUser) : null}
        canResetSend={canResetSend}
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
    <TD className={cn('text-right tabular-nums', value ? 'font-medium text-fg' : 'text-fg-3/70')}>
      {value}
    </TD>
  )
}

/** 页码按钮：首尾页 + 当前页附近，其余用省略号 */
function PageButtons({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  const items: Array<number | 'gap'> = []
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - page) <= 1) items.push(i)
    else if (items[items.length - 1] !== 'gap') items.push('gap')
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
    onChange((['normal', 'del'] as const).filter((k) => (k === key ? checked : scope.includes(k))))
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

function DetailsModal({
  row,
  onClose,
  roleName,
  statusBadge,
  canResetSend,
  onResetSend,
  tt,
}: {
  row: UserRow | null
  onClose: () => void
  roleName: string
  statusBadge: ReactNode
  canResetSend: boolean
  onResetSend: (row: UserRow) => void
  tt: TT
}) {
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
  const platform = row ? oauthPlatform(row) : null
  const unknown = <span className="text-fg-3">{tt('unknown')}</span>

  return (
    <Modal
      open={Boolean(row)}
      onOpenChange={(o) => !o && onClose()}
      title={tt('userDetails')}
      icon={<UserRound className="h-5 w-5" />}
      maxWidth="max-w-lg"
    >
      {row && (
        <div className="max-h-[70vh] space-y-4 overflow-y-auto">
          <div className="flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3">
            <UserAvatar row={row} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold text-fg" title={row.email}>
                {row.email}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {statusBadge}
                {roleName && <Badge tone="blue">{roleName}</Badge>}
                {platform && <Badge tone="violet">{platform}</Badge>}
              </div>
            </div>
          </div>

          {(row.platform || row.username) && (
            <DetailGroup>
              <DetailItem label={tt('username')}>{row.username || unknown}</DetailItem>
              {row.trustLevel !== null && row.trustLevel !== undefined && (
                <DetailItem label={tt('trustLevel')}>
                  <Badge tone="green">{row.trustLevel}</Badge>
                </DetailItem>
              )}
            </DetailGroup>
          )}

          <DetailGroup title={tt('overview')}>
            <DetailItem label={tt('tabReceived')}>
              {row.receiveEmailCount}
              {row.delReceiveEmailCount > 0 && <span className="ml-1.5 text-fg-3">(+{row.delReceiveEmailCount} {tt('deleted')})</span>}
            </DetailItem>
            <DetailItem label={tt('tabSent')}>
              {row.sendEmailCount}
              {row.delSendEmailCount > 0 && <span className="ml-1.5 text-fg-3">(+{row.delSendEmailCount} {tt('deleted')})</span>}
            </DetailItem>
            <DetailItem label={tt('tabMailboxes')}>
              {row.accountCount}
              {row.delAccountCount > 0 && <span className="ml-1.5 text-fg-3">(+{row.delAccountCount} {tt('deleted')})</span>}
            </DetailItem>
            <DetailItem label={tt('sendEmail')}>
              <span className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums">{sendCountLabel(row)}</span>
                {row.sendAction?.hasPerm && sendTypeLabel(row.sendAction) && (
                  <Badge tone="blue">{sendTypeLabel(row.sendAction)}</Badge>
                )}
                {canResetSend && row.sendAction?.hasPerm && Boolean(row.sendAction.sendCount) && (
                  <Button variant="soft" size="sm" className="h-6 px-2.5" onClick={() => onResetSend(row)}>
                    <RotateCcw className="h-3 w-3" />
                    {tt('reset')}
                  </Button>
                )}
              </span>
            </DetailItem>
          </DetailGroup>

          <DetailGroup title={tt('basicInfo')}>
            <DetailItem label={tt('tabRegisteredAt')}>{formatMinute(row.createTime) || unknown}</DetailItem>
            <DetailItem label={tt('perm')}>{roleName || unknown}</DetailItem>
            <DetailItem label={tt('registrationIp')}>{row.createIp || unknown}</DetailItem>
          </DetailGroup>

          <DetailGroup title={tt('activity')}>
            <DetailItem label={tt('recentIP')}>{row.activeIp || unknown}</DetailItem>
            <DetailItem label={tt('recentActivity')}>
              {row.activeTime ? formatFullDate(row.activeTime).slice(0, 10) : unknown}
            </DetailItem>
            <DetailItem label={tt('loginDevice')}>{row.device || unknown}</DetailItem>
            <DetailItem label={tt('loginSystem')}>{row.os || unknown}</DetailItem>
            <DetailItem label={tt('browserLogin')}>{row.browser || unknown}</DetailItem>
          </DetailGroup>
        </div>
      )}
    </Modal>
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
