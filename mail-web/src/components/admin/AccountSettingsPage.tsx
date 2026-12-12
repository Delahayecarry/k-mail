import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import DOMPurify from 'dompurify'
import {
  AtSign,
  Check,
  ChevronDown,
  Columns2,
  Info,
  Loader2,
  Lock,
  Megaphone,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Pin,
  RotateCcw,
  Search,
  Sun,
  Trash2,
  UserCog,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { http } from '@/lib/api'
import { DEFAULT_THEME_MODE, useTheme, type ThemeMode } from '@/lib/theme'
import {
  ACCENT_SWATCHES,
  GRADIENT_THEMES,
  getAccentPalette,
  resetUiPreferences,
  resolveEffectiveColorTheme,
  updateUiPreferences,
  useUiPreferences,
  type ColorThemePref,
  type FontScalePref,
  type GlassIntensityPref,
  type MailboxLayoutPref,
  type ReaderThemePref,
  type UiDensityPref,
  type VisualStylePref,
} from '@/lib/preferences'
import { cn, getAvatarTone, getInitials } from '@/lib/utils'
import { Button, Input, Modal } from '@/components/ui'
import { PageSkeleton } from './PageBoundary'
import { TelegramIcon } from './account-settings/TelegramIcon'
import { MaterialArtwork } from '@/components/AppearancePopover'
import { Badge, Field, Switch, pick, useConfirm, type AdminPageProps } from './kit'

type StudioSection = 'appearance' | 'reading' | 'profile' | 'telegram'

// Telegram 表单依赖系统设置的弹窗模块，打开外观页时无需下载它们。
const TelegramPush = lazy(() => import('./account-settings/TelegramPush').then(m => ({ default: m.TelegramPush })))
const TelegramBotAdmin = lazy(() => import('./account-settings/TelegramBotAdmin').then(m => ({ default: m.TelegramBotAdmin })))

function readTabFromHash(canTelegram: boolean): StudioSection {
  const q = window.location.hash.split('?')[1] || ''
  const tab = new URLSearchParams(q).get('tab')
  if (tab === 'profile' || tab === 'reading' || tab === 'appearance') return tab
  if (tab === 'telegram' && canTelegram) return tab
  return 'appearance'
}

/** 把当前分组写进地址（不新增历史记录），刷新后停留在同一分组 */
function writeTabToHash(tab: StudioSection) {
  const hash = `#/account?tab=${tab}`
  if (window.location.hash === hash) return
  history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`)
}

const DICT = {
  zh: {
    searchPlaceholder: '搜索设置…',
    noMatch: '未找到匹配的设置分组',
    instantApply: '改动会自动保存并立即生效',
    secAppearance: '外观',
    secAppearanceDesc: '邮箱侧栏布局、主题、强调色、字号与界面材质',
    secReading: '阅读与布局',
    secReadingDesc: '邮件工作台的侧栏与 HTML 邮件显示方式',
    secProfile: '账户与安全',
    secProfileDesc: '用户名、登录密码、站点公告与账户注销',
    secTelegram: 'Telegram 推送',
    secTelegramDesc: '绑定 Telegram，新邮件实时推送到你的 Telegram',
    resetBtn: '恢复默认',
    resetToast: '已恢复默认外观',
    undo: '撤销',

    mailboxLayout: '邮箱侧栏布局',
    layoutPinned: '置顶双行',
    layoutPinnedDesc: '常用邮箱置顶，名称和域名分两行显示',
    layoutDomain: '域名紧凑',
    layoutDomainDesc: '按域名折叠分组，每行显示一个邮箱',

    // 主题
    themeGroup: '主题',
    modeLabel: '明暗模式',
    modeSystem: '跟随系统',
    modeLight: '浅色',
    modeDark: '深色',
    modeDescSystem: '跟随系统切换：浅色时用「{light}」，深色时用「{dark}」',
    modeDescLight: '始终使用浅色主题「{light}」',
    modeDescDark: '始终使用深色主题「{dark}」',
    lightThemes: '浅色主题',
    darkThemes: '深色主题',
    themePickHint: '点选即可预览',
    brandThemes: '灵感主题',
    brandThemesHint: '还原知名产品的配色，选中后强调色自动切到「主题原色」',
    inUse: '使用中',
    selected: '已选',

    // 颜色与文字
    styleGroup: '颜色与文字',
    accentLabel: '强调色',
    accentDesc: '按钮、选中状态和链接使用的颜色',
    densityLabel: '界面密度',
    densityDesc: '控制间距与圆角大小',
    densityComfort: '舒适',
    densityCompact: '紧凑',
    fontScaleLabel: '字号',
    fontSmall: '小',
    fontDefault: '标准',
    fontLarge: '大',

    // 材质
    materialGroup: '界面材质',
    matLiquidName: '液态玻璃',
    matLiquidDesc: '通透的玻璃质感与高光边缘',
    matFrostedName: '柔光磨砂',
    matFrostedDesc: '柔和的磨砂半透明，适合长时间阅读',
    matCrispName: '极简纯色',
    matCrispDesc: '不透明实色表面与清晰分割线',
    intensityLabel: '玻璃透明度',
    intensityDesc: '越通透越能看到背后的光晕，越浓雾文字越清晰',
    intAiry: '通透',
    intBalanced: '均衡',
    intDeep: '浓雾',
    ambientLabel: '背景光晕',
    ambientDesc: '在界面背后显示随主题变化的柔和光晕',
    glassOnlyHint: '透明度与背景光晕仅在「液态玻璃」「柔光磨砂」材质下可调',

    // 语言
    localeGroup: '语言',
    language: '界面语言',

    // Reading & Shortcuts
    readingGroup: '邮件工作台',
    railOpenLabel: '默认展开邮箱侧栏',
    railOpenDesc: '在工作台左侧显示全部邮箱及剩余有效期',
    readerThemeLabel: 'HTML 邮件底色',
    readerThemeDesc: '深色主题下 HTML 邮件正文的显示背景',
    readerAuto: '跟随深色',
    readerLight: '始终白底',

    // Profile
    profile: '个人资料',
    username: '用户名',
    email: '邮箱账号',
    role: '当前角色',
    sendCount: '今日已发送',
    change: '修改',
    save: '保存',
    cancel: '取消',
    emptyName: '用户名不能为空',
    saved: '保存成功',
    password: '登录密码',
    passwordHint: '修改后其他设备上的登录会话将自动失效',
    changePwd: '修改密码',
    currentPwd: '当前密码',
    newPwd: '新密码',
    confirmPwd: '确认新密码',
    emptyPwd: '请输入新密码',
    pwdLength: '密码至少 6 位',
    pwdMismatch: '两次输入的密码不一致',
    notice: '站点公告',
    noticeHint: '查看管理员发布的最新站点公告',
    viewNotice: '查看公告',
    danger: '危险操作',
    deleteAccount: '注销账户',
    deleteHint: '注销后账户及其所有邮箱、邮件将被永久删除且无法恢复',
    deleteConfirmTitle: '确定要注销账户吗？',
    deleteConfirmDesc: '此操作不可撤销，账户下的所有邮箱与邮件都会被永久删除。',
    deleteBtn: '确认注销',
    deleted: '账户已注销',
  },
  en: {
    searchPlaceholder: 'Search settings…',
    noMatch: 'No matching settings section',
    instantApply: 'Changes are saved and applied instantly',
    secAppearance: 'Appearance',
    secAppearanceDesc: 'Mailbox layout, theme, accent color, text size and surface material',
    secReading: 'Reading & Layout',
    secReadingDesc: 'Mailbox rail and how HTML emails are displayed',
    secProfile: 'Account & Security',
    secProfileDesc: 'Username, password, site announcement and account deletion',
    secTelegram: 'Telegram Notifications',
    secTelegramDesc: 'Link Telegram to get new emails pushed to you instantly',
    resetBtn: 'Reset',
    resetToast: 'Appearance reset to defaults',
    undo: 'Undo',

    mailboxLayout: 'Mailbox sidebar layout',
    layoutPinned: 'Pinned, two lines',
    layoutPinnedDesc: 'Keep pinned mailboxes first and show addresses on two lines.',
    layoutDomain: 'Compact by domain',
    layoutDomainDesc: 'Show one row per mailbox in collapsible domain groups.',

    themeGroup: 'Theme',
    modeLabel: 'Color mode',
    modeSystem: 'System',
    modeLight: 'Light',
    modeDark: 'Dark',
    modeDescSystem: 'Follows your system: "{light}" in light mode, "{dark}" in dark mode',
    modeDescLight: 'Always uses the light theme "{light}"',
    modeDescDark: 'Always uses the dark theme "{dark}"',
    lightThemes: 'Light themes',
    darkThemes: 'Dark themes',
    themePickHint: 'Click to preview',
    brandThemes: 'Inspired themes',
    brandThemesHint: 'Recreates well-known product palettes; the accent switches to Theme Default',
    inUse: 'In use',
    selected: 'Selected',

    styleGroup: 'Color & Text',
    accentLabel: 'Accent color',
    accentDesc: 'Used for buttons, selection and links',
    densityLabel: 'Density',
    densityDesc: 'Controls spacing and corner radius',
    densityComfort: 'Comfortable',
    densityCompact: 'Compact',
    fontScaleLabel: 'Text size',
    fontSmall: 'Small',
    fontDefault: 'Default',
    fontLarge: 'Large',

    materialGroup: 'Surface material',
    matLiquidName: 'Liquid Glass',
    matLiquidDesc: 'Clear glass with bright edges',
    matFrostedName: 'Frosted',
    matFrostedDesc: 'Soft satin translucency for long reading',
    matCrispName: 'Crisp Studio',
    matCrispDesc: 'Opaque solid surfaces with sharp hairlines',
    intensityLabel: 'Glass transparency',
    intensityDesc: 'Clearer shows more background glow; deeper keeps text crisper',
    intAiry: 'Clear',
    intBalanced: 'Balanced',
    intDeep: 'Deep',
    ambientLabel: 'Background glow',
    ambientDesc: 'Soft glow behind the interface that follows the theme',
    glassOnlyHint: 'Transparency and background glow are available with Liquid Glass and Frosted',

    localeGroup: 'Language',
    language: 'Interface language',

    readingGroup: 'Mail workbench',
    railOpenLabel: 'Show mailbox rail by default',
    railOpenDesc: 'Show all mailboxes and their remaining time on the left',
    readerThemeLabel: 'HTML email background',
    readerThemeDesc: 'How HTML email bodies are shown in dark themes',
    readerAuto: 'Match dark',
    readerLight: 'Always white',

    profile: 'Profile',
    username: 'Username',
    email: 'Account Email',
    role: 'Role',
    sendCount: 'Sent Today',
    change: 'Edit',
    save: 'Save',
    cancel: 'Cancel',
    emptyName: 'Username cannot be empty',
    saved: 'Saved',
    password: 'Password',
    passwordHint: 'Other signed-in devices will be logged out after changing password',
    changePwd: 'Change Password',
    currentPwd: 'Current password',
    newPwd: 'New password',
    confirmPwd: 'Confirm new password',
    emptyPwd: 'Please enter a new password',
    pwdLength: 'Password must be at least 6 characters',
    pwdMismatch: 'Passwords do not match',
    notice: 'Site Announcement',
    noticeHint: 'View the announcement published by the site administrator',
    viewNotice: 'View',
    danger: 'Danger Zone',
    deleteAccount: 'Delete Account',
    deleteHint: 'Your account, mailboxes, and messages will be permanently deleted',
    deleteConfirmTitle: 'Delete your account?',
    deleteConfirmDesc: 'This cannot be undone. All mailboxes and messages under this account will be deleted.',
    deleteBtn: 'Delete',
    deleted: 'Account deleted',
  },
}

const VISUAL_STYLES: readonly VisualStylePref[] = ['liquidGlass', 'frostedCrystal', 'crispStudio']
const GLASS_INTENSITIES: readonly GlassIntensityPref[] = ['airy', 'balanced', 'deep']

export default function AccountSettingsPage({
  lang,
  user,
  config,
  hasPerm,
  onLogout,
  onChangeLang,
}: AdminPageProps) {
  const tt = pick(lang, DICT)
  const { mode, isDark, setMode, applyColorTheme } = useTheme()
  const uiPrefs = useUiPreferences()
  const { confirm, confirmElement } = useConfirm(lang)

  // 个人绑定看「Telegram 推送」权限；机器人 Token 与全站推送只有能改系统设置的管理员可见
  const canBindTelegram = hasPerm('my:telegram')
  const canManageBot = hasPerm('setting:query') && hasPerm('setting:set')
  const canTelegram = canBindTelegram || canManageBot
  const [telegramVersion, setTelegramVersion] = useState(0)
  const [botVersion, setBotVersion] = useState(0)
  const [section, setSectionState] = useState<StudioSection>(() => readTabFromHash(canTelegram))
  const [searchQuery, setSearchQuery] = useState('')

  const setSection = (next: StudioSection) => {
    setSectionState(next)
    writeTabToHash(next)
  }

  useEffect(() => {
    const onHash = () => setSectionState(readTabFromHash(canTelegram))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [canTelegram])

  // 权限被收回时不再停留在 Telegram 分组
  useEffect(() => {
    if (!canTelegram && section === 'telegram') setSection('appearance')
  }, [canTelegram, section])

  const [name, setName] = useState(user.name)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState(user.name)
  const [savingName, setSavingName] = useState(false)

  const [pwdOpen, setPwdOpen] = useState(false)
  const [pwd, setPwd] = useState('')
  const [pwd2, setPwd2] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)
  const [noticeOpen, setNoticeOpen] = useState(false)

  const noticeHtml = useMemo(
    () => (config.noticeContent ? DOMPurify.sanitize(config.noticeContent) : ''),
    [config.noticeContent]
  )
  const sendCount = (user as unknown as { sendCount?: number }).sendCount

  async function saveName() {
    const next = nameDraft.trim()
    if (!next) {
      toast.error(tt('emptyName'))
      return
    }
    if (next === name) {
      setEditingName(false)
      return
    }
    setSavingName(true)
    try {
      await http.put('/account/setName', { name: next, accountId: user.account.accountId })
      setName(next)
      setEditingName(false)
      toast.success(tt('saved'))
    } catch (err: any) {
      toast.error(err?.message || 'Failed')
    } finally {
      setSavingName(false)
    }
  }

  async function savePassword(currentPassword?: string) {
    if (savingPwd) return
    if (!pwd) return void toast.error(tt('emptyPwd'))
    if (pwd.length < 6) return void toast.error(tt('pwdLength'))
    if (pwd !== pwd2) return void toast.error(tt('pwdMismatch'))
    setSavingPwd(true)
    try {
      await http.put('/my/resetPassword', { password: pwd, currentPassword })
      toast.success(tt('saved'))
      setPwdOpen(false)
      setPwd('')
      setPwd2('')
    } catch (err: any) {
      toast.error(err?.message || 'Failed')
    } finally {
      setSavingPwd(false)
    }
  }

  async function deleteAccount() {
    const ok = await confirm({
      title: tt('deleteConfirmTitle'),
      description: tt('deleteConfirmDesc'),
      confirmText: tt('deleteBtn'),
      danger: true,
    })
    if (!ok) return
    try {
      await http.delete('/my/delete')
      toast.success(tt('deleted'))
      localStorage.removeItem('token')
      onLogout()
    } catch (err: any) {
      toast.error(err?.message || 'Failed')
    }
  }

  const effectiveColorTheme = resolveEffectiveColorTheme(uiPrefs, isDark)
  const lightThemes = GRADIENT_THEMES.filter((item) => item.mode === 'light')
  const darkThemes = GRADIENT_THEMES.filter((item) => item.mode === 'dark')
  const themeName = (id: ColorThemePref) =>
    GRADIENT_THEMES.find((item) => item.id === id)?.shortName[lang] ?? id
  const modeDesc = (
    mode === 'system' ? tt('modeDescSystem') : mode === 'light' ? tt('modeDescLight') : tt('modeDescDark')
  )
    .replace('{light}', themeName(uiPrefs.lightColorTheme))
    .replace('{dark}', themeName(uiPrefs.darkColorTheme))
  // 当前显示的明暗对应的主题组排在前面
  const themeGroups = [
    { key: 'light' as const, label: tt('lightThemes'), items: lightThemes, chosen: uiPrefs.lightColorTheme as ColorThemePref },
    { key: 'dark' as const, label: tt('darkThemes'), items: darkThemes, chosen: uiPrefs.darkColorTheme as ColorThemePref },
  ]
  if (isDark) themeGroups.reverse()

  // 恢复默认会一次清掉所有外观选择，提供撤销
  const resetAppearance = () => {
    const prevPrefs = { ...uiPrefs }
    const prevMode = mode
    resetUiPreferences()
    setMode(DEFAULT_THEME_MODE)
    toast.success(tt('resetToast'), {
      action: {
        label: tt('undo'),
        onClick: () => {
          updateUiPreferences(prevPrefs)
          setMode(prevMode)
        },
      },
    })
  }

  const sections: Array<{
    id: StudioSection
    label: string
    subtitle: string
    icon: React.ComponentType<{ className?: string }>
    squircleClass: string
    keywords: string
  }> = [
    {
      id: 'appearance',
      label: tt('secAppearance'),
      subtitle: tt('secAppearanceDesc'),
      icon: Palette,
      squircleClass: 'bg-gradient-to-b from-[#7C7AFF] to-[#4F46E5]',
      keywords:
        'appearance theme dark light system accent liquid glass frosted crisp density font language mailbox sidebar layout pinned compact domain 外观 主题 深色 浅色 跟随系统 强调色 液态玻璃 磨砂 纯色 密度 字号 语言 邮箱侧栏布局 置顶双行 域名紧凑 分组 折叠',
    },
    {
      id: 'reading',
      label: tt('secReading'),
      subtitle: tt('secReadingDesc'),
      icon: Columns2,
      squircleClass: 'bg-gradient-to-b from-[#38BDF8] to-[#0284C7]',
      keywords:
        'mail layout split stacked list html paper rail 分栏 上下 列表 信纸 富文本 多邮箱侧栏',
    },
    {
      id: 'profile',
      label: tt('secProfile'),
      subtitle: tt('secProfileDesc'),
      icon: UserCog,
      squircleClass: 'bg-gradient-to-b from-[#34D399] to-[#059669]',
      keywords:
        'account profile username email password role announcement delete 账户 个人资料 用户名 密码 角色 公告 注销',
    },
    ...(canTelegram
      ? [
          {
            id: 'telegram' as const,
            label: tt('secTelegram'),
            subtitle: tt('secTelegramDesc'),
            icon: TelegramIcon,
            squircleClass: 'bg-gradient-to-b from-[#37BBFE] to-[#007DBB]',
            keywords: 'telegram tg bot token chat id notification push 推送 机器人 通知 绑定 全站推送',
          },
        ]
      : []),
  ]

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const visibleSections = normalizedQuery
    ? sections.filter(
        (s) =>
          s.label.toLowerCase().includes(normalizedQuery) ||
          s.subtitle.toLowerCase().includes(normalizedQuery) ||
          s.keywords.toLowerCase().includes(normalizedQuery)
      )
    : sections

  useEffect(() => {
    if (
      normalizedQuery &&
      visibleSections.length > 0 &&
      !visibleSections.some((s) => s.id === section)
    ) {
      setSection(visibleSections[0].id)
    }
  }, [normalizedQuery, visibleSections, section])

  const activeSectionMeta = sections.find((s) => s.id === section) ?? sections[0]
  const ActiveSectionIcon = activeSectionMeta.icon
  const isGlassActive = uiPrefs.visualStyle !== 'crispStudio'

  const materialMeta: Record<VisualStylePref, { name: string; desc: string }> = {
    liquidGlass: { name: tt('matLiquidName'), desc: tt('matLiquidDesc') },
    frostedCrystal: { name: tt('matFrostedName'), desc: tt('matFrostedDesc') },
    crispStudio: { name: tt('matCrispName'), desc: tt('matCrispDesc') },
  }

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-transparent md:flex-row">
      {/* 左侧 Raycast 半透明透底设置导航边栏 */}
      <aside className="rc-vibrancy-sidebar flex shrink-0 select-none flex-col border-b border-line md:w-[236px] md:border-b-0">
        <div className="p-3 pb-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3"
              aria-hidden
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tt('searchPlaceholder')}
              className="rc-search-input"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-fg-3 hover:bg-surface-3 hover:text-fg cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* 当前用户标识卡 */}
        <div className="mx-3 mb-2.5 hidden items-center gap-2.5 border-b border-line pb-3 md:flex">
          <span
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold shadow-sm',
              getAvatarTone(user.email)
            )}
          >
            {getInitials(name, user.email)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[12.5px] font-semibold leading-tight text-fg">
                {name || user.email}
              </span>
              {user.role?.name && (
                <span className="rounded bg-accent-soft px-1.5 py-px text-[10px] font-medium text-accent-ink">
                  {user.role.name}
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-fg-3">{tt('instantApply')}</div>
          </div>
        </div>

        <nav
          role="tablist"
          className="admin-nav-strip flex gap-1 overflow-x-auto px-2.5 pb-2.5 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-hidden"
        >
          {visibleSections.map((s) => {
            const Icon = s.icon
            const active = section === s.id
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active}
                onClick={() => setSection(s.id)}
                className="sidebar-nav-item shrink-0 md:w-full"
              >
                <span className={cn('rc-squircle', s.squircleClass)}>
                  <Icon className="h-3.5 w-3.5 text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]" />
                </span>
                <span className="truncate">{s.label}</span>
              </button>
            )
          })}
          {visibleSections.length === 0 && (
            <div className="px-3 py-5 text-center text-xs text-fg-3">{tt('noMatch')}</div>
          )}
        </nav>
      </aside>

      {/* 右侧 Raycast 丝绸内容画布 */}
      <div className="rc-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div key={section} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5 lg:px-10">
          <div className="mx-auto flex w-full max-w-[780px] flex-col gap-6 pb-10">
            {/* 顶部流派横幅卡 */}
            <div className="rc-group flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-3.5">
                <div
                  className={cn(
                    'relative flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_12px_rgba(0,0,0,0.22)]',
                    activeSectionMeta.squircleClass
                  )}
                >
                  <div className="absolute inset-0 bg-gradient-to-tr from-black/30 via-transparent to-white/20" />
                  <ActiveSectionIcon className="relative h-5 w-5 text-white drop-shadow" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-[14px] font-semibold tracking-tight text-fg">
                    {activeSectionMeta.label}
                  </h2>
                  <p className="mt-0.5 line-clamp-1 text-[12px] text-fg-3">
                    {activeSectionMeta.subtitle}
                  </p>
                </div>
              </div>

              {section === 'appearance' && (
                <button
                  type="button"
                  onClick={resetAppearance}
                  className="rc-pill-btn shrink-0 text-[12px]"
                >
                  <RotateCcw className="h-3.5 w-3.5 opacity-75" />
                  <span>{tt('resetBtn')}</span>
                </button>
              )}
            </div>

            {/* ============================================================== */}
            {/* 分组 1：外观工作室 (ModelProbe 同款全量主题与材质控制台)           */}
            {/* ============================================================== */}
            {section === 'appearance' && (
              <div className="flex flex-col gap-6">
                <fieldset className="@container min-w-0">
                  <legend className="mb-2 px-0.5 text-[13px] font-semibold tracking-tight text-fg">
                    {tt('mailboxLayout')}
                  </legend>
                  <div className="grid gap-2.5 @xl:grid-cols-2">
                    {([
                      { id: 'pinned', name: tt('layoutPinned'), hint: tt('layoutPinnedDesc') },
                      { id: 'domain', name: tt('layoutDomain'), hint: tt('layoutDomainDesc') },
                    ] as const).map(({ id, name, hint }) => {
                      const chosen = uiPrefs.mailboxLayout === id
                      return (
                        <label
                          key={id}
                          className={cn(
                            'flex cursor-pointer items-center gap-3 rounded-[var(--card-radius)] border bg-surface p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
                            chosen ? 'border-accent ring-1 ring-accent/30' : 'border-line hover:border-line-strong hover:bg-surface-2'
                          )}
                        >
                          <MailboxLayoutPreview layout={id} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2 text-[13px] font-medium text-fg">
                              {name}
                              <input
                                type="radio"
                                name="mailboxLayout"
                                value={id}
                                aria-label={name}
                                aria-describedby={`mailbox-layout-${id}-hint`}
                                checked={chosen}
                                onChange={() => updateUiPreferences({ mailboxLayout: id })}
                                className="size-4 shrink-0 cursor-pointer"
                              />
                            </span>
                            <span id={`mailbox-layout-${id}-hint`} className="mt-1 block text-[12px] leading-snug text-fg-2">
                              {hint}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>

                {/* 主题：明暗模式 + 浅色 / 深色各选一套 */}
                <SettingsGroup title={tt('themeGroup')}>
                  <div className="rc-row flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-fg">{tt('modeLabel')}</div>
                      <p className="mt-0.5 text-[12px] text-fg-3">{modeDesc}</p>
                    </div>
                    <div className="seg-track">
                      {(
                        [
                          { id: 'system' as ThemeMode, label: tt('modeSystem'), Icon: Monitor },
                          { id: 'light' as ThemeMode, label: tt('modeLight'), Icon: Sun },
                          { id: 'dark' as ThemeMode, label: tt('modeDark'), Icon: Moon },
                        ] as const
                      ).map(({ id, label, Icon }) => (
                        <button
                          key={id}
                          type="button"
                          data-active={mode === id}
                          onClick={() => setMode(id)}
                          className="seg-item"
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {themeGroups.map((group) => (
                    <div key={group.key} className="rc-row flex-col !items-stretch gap-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                          {group.key === 'light' ? (
                            <Sun className="h-3.5 w-3.5 text-fg-3" />
                          ) : (
                            <Moon className="h-3.5 w-3.5 text-fg-3" />
                          )}
                          {group.label}
                        </div>
                        <span className="text-[11.5px] text-fg-3">{tt('themePickHint')}</span>
                      </div>
                      {[false, true].map((brand) => {
                        const items = group.items.filter((item) => !!item.brand === brand)
                        if (!items.length) return null
                        return (
                          <div key={String(brand)} className="flex flex-col gap-2">
                            {brand && (
                              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-0.5">
                                <span className="text-[12px] font-medium text-fg-2">{tt('brandThemes')}</span>
                                <span className="text-[11px] text-fg-3">{tt('brandThemesHint')}</span>
                              </div>
                            )}
                            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7">
                              {items.map((item) => (
                                <ThemeCard
                                  key={item.id}
                                  name={item.shortName[lang]}
                                  gradient={item.swatchGradient}
                                  dark={item.mode === 'dark'}
                                  accentColor={
                                    item.brand
                                      ? getAccentPalette(item.accent)[item.mode === 'dark' ? 'darkHex' : 'lightHex']
                                      : undefined
                                  }
                                  chosen={group.chosen === item.id}
                                  inUse={effectiveColorTheme === item.id}
                                  inUseLabel={tt('inUse')}
                                  onSelect={() => applyColorTheme(item.id)}
                                />
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ))}
                </SettingsGroup>

                {/* 颜色与文字 */}
                <SettingsGroup title={tt('styleGroup')}>
                  <div className="rc-row flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-fg">
                        {tt('accentLabel')}
                        <span className="ml-2 text-[12px] font-normal text-fg-3">
                          {ACCENT_SWATCHES.find((sw) => sw.id === uiPrefs.accentColor)?.name[lang]}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-fg-3">{tt('accentDesc')}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {ACCENT_SWATCHES.map((sw) => {
                        const active = uiPrefs.accentColor === sw.id
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            title={sw.name[lang]}
                            aria-label={sw.name[lang]}
                            aria-pressed={active}
                            onClick={() => updateUiPreferences({ accentColor: sw.id })}
                            className={cn(
                              'relative flex h-7 w-7 items-center justify-center rounded-full shadow-[inset_0_1px_1px_rgba(255,255,255,0.5),0_1px_3px_rgba(0,0,0,0.28)] transition-transform duration-150 hover:scale-110 cursor-pointer',
                              sw.bgClass,
                              active && `ring-2 ring-offset-2 ring-offset-canvas ${sw.ringClass}`
                            )}
                          >
                            {active && <Check className="h-3.5 w-3.5 text-white drop-shadow" strokeWidth={2.5} />}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div className="rc-row flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-fg">{tt('densityLabel')}</div>
                      <p className="mt-0.5 text-[12px] text-fg-3">{tt('densityDesc')}</p>
                    </div>
                    <div className="seg-track">
                      {(['compact', 'comfortable'] as UiDensityPref[]).map((den) => (
                        <button
                          key={den}
                          type="button"
                          data-active={uiPrefs.uiDensity === den}
                          onClick={() => updateUiPreferences({ uiDensity: den })}
                          className="seg-item"
                        >
                          {den === 'compact' ? tt('densityCompact') : tt('densityComfort')}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rc-row flex-wrap">
                    <div className="min-w-0 flex-1 text-[13px] font-medium text-fg">{tt('fontScaleLabel')}</div>
                    <div className="seg-track">
                      {(
                        [
                          { id: 'small' as FontScalePref, label: tt('fontSmall'), size: 'text-[11px]' },
                          { id: 'default' as FontScalePref, label: tt('fontDefault'), size: 'text-[12.5px]' },
                          { id: 'large' as FontScalePref, label: tt('fontLarge'), size: 'text-[14px]' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          data-active={uiPrefs.fontScale === f.id}
                          onClick={() => updateUiPreferences({ fontScale: f.id })}
                          className="seg-item"
                        >
                          <span className={cn('font-semibold opacity-70', f.size)}>Aa</span>
                          <span>{f.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </SettingsGroup>

                {/* 界面材质（含玻璃效果细调） */}
                <SettingsGroup title={tt('materialGroup')}>
                  <div className="rc-row !items-stretch">
                    <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-3">
                      {VISUAL_STYLES.map((st) => {
                        const active = uiPrefs.visualStyle === st
                        return (
                          <button
                            key={st}
                            type="button"
                            aria-pressed={active}
                            onClick={() => updateUiPreferences({ visualStyle: st })}
                            className="group flex flex-col items-center gap-2 text-center cursor-pointer"
                          >
                            <MaterialArtwork style={st} active={active} />
                            <span
                              className={cn(
                                'text-[12.5px] font-medium transition-colors',
                                active ? 'text-accent' : 'text-fg-2 group-hover:text-fg'
                              )}
                            >
                              {materialMeta[st].name}
                            </span>
                            <span className="-mt-1.5 text-[11px] leading-snug text-fg-3">
                              {materialMeta[st].desc}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {isGlassActive ? (
                    <>
                      <div className="rc-row flex-wrap">
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-medium text-fg">{tt('intensityLabel')}</div>
                          <p className="mt-0.5 text-[12px] text-fg-3">{tt('intensityDesc')}</p>
                        </div>
                        <div className="seg-track">
                          {GLASS_INTENSITIES.map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              data-active={uiPrefs.glassIntensity === lvl}
                              onClick={() => updateUiPreferences({ glassIntensity: lvl })}
                              className="seg-item"
                            >
                              {lvl === 'airy' ? tt('intAiry') : lvl === 'balanced' ? tt('intBalanced') : tt('intDeep')}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="rc-row">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-fg">{tt('ambientLabel')}</div>
                          <p className="mt-0.5 text-[12px] text-fg-3">{tt('ambientDesc')}</p>
                        </div>
                        <Switch
                          checked={uiPrefs.ambientGlow}
                          onChange={(checked) => updateUiPreferences({ ambientGlow: checked })}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="rc-row">
                      <p className="flex items-center gap-1.5 text-[12px] text-fg-3">
                        <Info className="h-3.5 w-3.5 shrink-0" />
                        {tt('glassOnlyHint')}
                      </p>
                    </div>
                  )}
                </SettingsGroup>

                {/* 语言 */}
                <SettingsGroup title={tt('localeGroup')}>
                  <div className="rc-row">
                    <div className="text-[13px] font-medium text-fg">{tt('language')}</div>
                    <div className="seg-track">
                      {(
                        [
                          { id: 'zh' as const, label: '简体中文' },
                          { id: 'en' as const, label: 'English' },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          data-active={lang === item.id}
                          onClick={() => onChangeLang(item.id)}
                          className="seg-item px-3.5"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </SettingsGroup>
              </div>
            )}

            {/* ============================================================== */}
            {/* 分组 2：阅读与工作台布局                                          */}
            {/* ============================================================== */}
            {section === 'reading' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h3 className="mb-2 px-0.5 text-[13px] font-semibold tracking-tight text-fg">
                    {tt('readingGroup')}
                  </h3>
                  <div className="rc-group">
                    <div className="rc-row">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-fg">{tt('railOpenLabel')}</div>
                        <p className="mt-0.5 text-[12px] text-fg-3">{tt('railOpenDesc')}</p>
                      </div>
                      <Switch
                        checked={uiPrefs.mailboxRailOpen}
                        onChange={(checked) => updateUiPreferences({ mailboxRailOpen: checked })}
                      />
                    </div>

                    <div className="rc-row flex-wrap">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-fg">
                          {tt('readerThemeLabel')}
                        </div>
                        <p className="mt-0.5 text-[12px] text-fg-3">{tt('readerThemeDesc')}</p>
                      </div>
                      <div className="seg-track">
                        {(
                          [
                            { id: 'auto' as ReaderThemePref, label: tt('readerAuto') },
                            { id: 'lightPaper' as ReaderThemePref, label: tt('readerLight') },
                          ] as const
                        ).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            data-active={uiPrefs.readerTheme === item.id}
                            onClick={() => updateUiPreferences({ readerTheme: item.id })}
                            className="seg-item"
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================== */}
            {/* 分组 3：个人资料与安全                                           */}
            {/* ============================================================== */}
            {section === 'profile' && (
              <div className="flex flex-col gap-6">
                <div>
                  <h3 className="mb-2 px-0.5 text-[13px] font-semibold tracking-tight text-fg">
                    {tt('profile')}
                  </h3>
                  <div className="rc-group">
                    <div className="flex items-center gap-4 border-b border-line px-4 py-4">
                      <span
                        className={cn(
                          'flex h-13 w-13 shrink-0 items-center justify-center rounded-full text-lg font-semibold',
                          getAvatarTone(user.email)
                        )}
                      >
                        {getInitials(name, user.email)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-base font-semibold text-fg">
                          {name || user.email}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-fg-3">
                          <span className="truncate">{user.email}</span>
                          {user.role?.name && <Badge tone="blue">{user.role.name}</Badge>}
                        </div>
                      </div>
                    </div>

                    <div className="rc-row flex-wrap">
                      <span className="text-[13px] font-medium text-fg">{tt('username')}</span>
                      {editingName ? (
                        <div className="flex items-center gap-2 max-sm:w-full">
                          <Input
                            value={nameDraft}
                            onChange={(e) => setNameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void saveName()
                              if (e.key === 'Escape') setEditingName(false)
                            }}
                            autoFocus
                            className="h-8 w-44 text-[13px] max-sm:min-w-0 max-sm:flex-1"
                          />
                          <Button variant="ghost" size="sm" onClick={() => setEditingName(false)}>
                            {tt('cancel')}
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={saveName}
                            disabled={savingName}
                          >
                            {savingName ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            {tt('save')}
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] text-fg-2">{name}</span>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setNameDraft(name)
                              setEditingName(true)
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            {tt('change')}
                          </Button>
                        </div>
                      )}
                    </div>

                    <div className="rc-row">
                      <span className="text-[13px] font-medium text-fg">{tt('email')}</span>
                      <span className="min-w-0 break-all font-mono text-[12.5px] text-fg-2">{user.email}</span>
                    </div>

                    {typeof sendCount === 'number' && (
                      <div className="rc-row">
                        <span className="text-[13px] font-medium text-fg">{tt('sendCount')}</span>
                        <span className="font-mono text-[13px] tabular-nums text-fg-2">
                          {sendCount}
                        </span>
                      </div>
                    )}

                    <div className="rc-row">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-fg">{tt('password')}</div>
                        <p className="mt-0.5 text-[12px] text-fg-3">{tt('passwordHint')}</p>
                      </div>
                      <Button variant="secondary" size="sm" onClick={() => setPwdOpen(true)}>
                        <Lock className="h-3.5 w-3.5" />
                        {tt('changePwd')}
                      </Button>
                    </div>
                  </div>
                </div>

                {noticeHtml && (
                  <div>
                    <h3 className="mb-2 px-0.5 text-[13px] font-semibold tracking-tight text-fg">
                      {tt('notice')}
                    </h3>
                    <div className="rc-group">
                      <div className="rc-row">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-fg">
                            {config.noticeTitle || tt('notice')}
                          </div>
                          <p className="mt-0.5 text-[12px] text-fg-3">{tt('noticeHint')}</p>
                        </div>
                        <Button variant="secondary" size="sm" onClick={() => setNoticeOpen(true)}>
                          <Megaphone className="h-3.5 w-3.5" />
                          {tt('viewNotice')}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {hasPerm('my:delete') && (
                  <div>
                    <h3 className="mb-2 px-0.5 text-[13px] font-semibold tracking-tight text-red-500">
                      {tt('danger')}
                    </h3>
                    <div className="rc-group border-red-500/25">
                      <div className="rc-row">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-fg">
                            {tt('deleteAccount')}
                          </div>
                          <p className="mt-0.5 text-[12px] text-fg-3">{tt('deleteHint')}</p>
                        </div>
                        <Button variant="danger" size="sm" onClick={deleteAccount}>
                          <Trash2 className="h-3.5 w-3.5" />
                          {tt('deleteAccount')}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {section === 'telegram' && canTelegram && (
              <Suspense fallback={<PageSkeleton lang={lang} title={tt('secTelegram')} />}>
                {canBindTelegram && (
                  <TelegramPush
                    key={`push-${telegramVersion}`}
                    lang={lang}
                    confirm={confirm}
                    canEditBot={canManageBot}
                    onBotRenamed={() => setBotVersion((v) => v + 1)}
                  />
                )}
                {canManageBot && (
                  <TelegramBotAdmin
                    key={`bot-${botVersion}`}
                    lang={lang}
                    onChanged={() => setTelegramVersion((v) => v + 1)}
                  />
                )}
              </Suspense>
            )}
          </div>
        </div>
      </div>

      <Modal
        open={pwdOpen}
        onOpenChange={setPwdOpen}
        title={tt('changePwd')}
        description={tt('passwordHint')}
        icon={<Lock className="h-5 w-5" />}
        maxWidth="max-w-sm"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            const current = new FormData(e.currentTarget).get('currentPassword')
            void savePassword(typeof current === 'string' ? current : undefined)
          }}
        >
          {hasPerm('*') && (
            <Field label={tt('currentPwd')}>
              <Input name="currentPassword" type="password" required autoComplete="current-password" autoFocus />
            </Field>
          )}
          <Field label={tt('newPwd')}>
            <Input
              type="password"
              value={pwd}
              onChange={(e) => setPwd(e.target.value)}
              autoComplete="new-password"
              autoFocus={!hasPerm('*')}
            />
          </Field>
          <Field label={tt('confirmPwd')}>
            <Input
              type="password"
              value={pwd2}
              onChange={(e) => setPwd2(e.target.value)}
              autoComplete="new-password"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setPwdOpen(false)}>
              {tt('cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={savingPwd}>
              {savingPwd && <Loader2 className="h-4 w-4 animate-spin" />}
              {tt('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={noticeOpen}
        onOpenChange={setNoticeOpen}
        title={config.noticeTitle || tt('notice')}
        icon={<Megaphone className="h-5 w-5" />}
        maxWidth="max-w-lg"
      >
        <div
          className="max-h-[60vh] overflow-y-auto text-sm leading-relaxed text-fg-2 [&_a]:text-accent [&_a]:underline"
          dangerouslySetInnerHTML={{ __html: noticeHtml }}
        />
      </Modal>

      {confirmElement}
    </div>
  )
}

function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 px-0.5 text-[13px] font-semibold tracking-tight text-fg">{title}</h3>
      <div className="rc-group">{children}</div>
    </section>
  )
}

function MailboxLayoutPreview({ layout }: { layout: MailboxLayoutPref }) {
  const compact = layout === 'domain'
  const Icon = compact ? AtSign : Pin
  return (
    <span aria-hidden="true" className="flex h-[68px] w-[88px] shrink-0 flex-col justify-evenly rounded-lg border border-line bg-surface-2 px-1.5 py-1">
      <span className="flex items-center gap-1 px-1 text-fg-3">
        <Icon className="size-3" />
        <span className={cn('h-[3px] rounded-full bg-fg-3/50', compact ? 'w-8' : 'w-4')} />
        <ChevronDown className="ml-auto size-3" />
      </span>
      {(compact ? [32, 22, 28] : [24, 18]).map((width, i) => (
        <span key={width} className={cn('flex items-center gap-1.5 rounded px-1 py-0.5', i === 0 && 'bg-accent-tint')}>
          <span className={cn(
            compact ? 'size-1.5 rounded-full' : 'size-3.5 rounded',
            i === 0 ? 'bg-accent/80' : 'bg-fg-3/40'
          )} />
          <span className="flex flex-col gap-[3px]">
            <span style={{ width }} className={cn('h-[3px] rounded-full', i === 0 ? 'bg-accent-ink' : 'bg-fg-2/65')} />
            {!compact && <span className="h-[3px] w-10 rounded-full bg-fg-3/35" />}
          </span>
        </span>
      ))}
    </span>
  )
}

/** 主题卡：用主题配色画一个迷你窗口，比单个色块更直观 */
function ThemeCard({
  name,
  gradient,
  dark,
  accentColor,
  chosen,
  inUse,
  inUseLabel,
  onSelect,
}: {
  name: string
  gradient: string
  dark: boolean
  /** 主题自带的强调色；不传则预览当前强调色 */
  accentColor?: string
  chosen: boolean
  inUse: boolean
  inUseLabel: string
  onSelect: () => void
}) {
  const ink = dark ? 'bg-white' : 'bg-slate-900'
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onSelect}
      className={cn(
        'group rounded-[12px] border p-1.5 text-left transition-all duration-150 cursor-pointer',
        chosen
          ? 'border-accent/70 bg-accent-soft shadow-sm'
          : 'border-line bg-surface/50 hover:border-line-strong hover:bg-surface-2/60'
      )}
    >
      <div
        className="relative h-[58px] overflow-hidden rounded-[8px] ring-1 ring-black/10 dark:ring-white/10"
        style={{ background: gradient }}
      >
        <div className={cn('absolute inset-y-1.5 left-1.5 w-[24%] rounded-[4px]', ink, dark ? 'opacity-[0.12]' : 'opacity-[0.07]')} />
        <div className={cn('absolute left-[33%] right-2 top-2 h-[5px] rounded-full', ink, dark ? 'opacity-40' : 'opacity-25')} />
        <div className={cn('absolute left-[33%] right-6 top-[18px] h-[5px] rounded-full', ink, dark ? 'opacity-20' : 'opacity-[0.12]')} />
        <div className={cn('absolute left-[33%] right-9 top-[28px] h-[5px] rounded-full', ink, dark ? 'opacity-20' : 'opacity-[0.12]')} />
        <div
          className="absolute bottom-2 left-[33%] h-[9px] w-7 rounded-[3px] bg-accent"
          style={accentColor ? { backgroundColor: accentColor } : undefined}
        />
        {chosen && (
          <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white shadow">
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </span>
        )}
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-1 px-1 pb-0.5">
        <span className={cn('truncate text-[12px]', chosen ? 'font-semibold text-fg' : 'font-medium text-fg-2 group-hover:text-fg')}>
          {name}
        </span>
        {inUse && <span title={inUseLabel} aria-label={inUseLabel} className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
      </div>
    </button>
  )
}
