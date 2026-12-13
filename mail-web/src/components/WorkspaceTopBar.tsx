import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  BarChart3,
  BookOpen,
  ExternalLink,
  Inbox,
  Languages,
  LogOut,
  Mail,
  Menu,
  MonitorSmartphone,
  Palette,
  PenSquare,
  Send,
  Settings,
  UserCog,
  type LucideIcon,
} from 'lucide-react'
import type { UserInfo } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { PROJECT_DOCS_URL } from '@/lib/project-links'
import { ThemeModeSwitch } from '@/components/ThemeModeSwitch'
import { cn, getAvatarTone, getInitials } from '@/lib/utils'
import {
  Button,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownSeparator,
  DropdownTrigger,
} from '@/components/ui'
import { AppearancePopover } from '@/components/AppearancePopover'
import { BrandLogo } from '@/components/BrandLogo'
import { DiceIcon } from '@/components/DiceIcon'
import { LoginSessionsModal } from './workspace/LoginSessionsModal'
import { limitedQuota, type Quota, type SendQuota } from './workspace/limits'

export type TopNavDest = 'mail' | 'admin' | 'account'

export interface WorkspaceTopBarProps {
  title: string
  user: UserInfo
  lang: Lang
  activeDest: TopNavDest
  hasAdminAccess: boolean
  unreadCount: number
  wsConnected: boolean
  canSendEmail: boolean
  canAddAccount: boolean
  mailboxCount: number | null
  sendQuota: SendQuota | null
  generatingRandom: boolean
  onSelectDest: (dest: TopNavDest) => void
  onPreloadDest: (dest: TopNavDest) => void
  onOpenMobileMenu: () => void
  onCompose: () => void
  onQuickRandom: () => void
  onChangeLang: (lang: Lang) => void
  onOpenAccountTab: (tab: 'appearance' | 'profile') => void
  onLogout: () => void
}

export function WorkspaceTopBar({
  title,
  user,
  lang,
  activeDest,
  hasAdminAccess,
  unreadCount,
  wsConnected,
  canSendEmail,
  canAddAccount,
  mailboxCount,
  sendQuota,
  generatingRandom,
  onSelectDest,
  onPreloadDest,
  onOpenMobileMenu,
  onCompose,
  onQuickRandom,
  onChangeLang,
  onOpenAccountTab,
  onLogout,
}: WorkspaceTopBarProps) {
  const t = useCallback((k: Parameters<typeof getText>[1]) => getText(lang, k), [lang])
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const mailboxQuota = canAddAccount && mailboxCount !== null
    ? limitedQuota(mailboxCount, user.role?.accountCount)
    : null
  const sendingEnabled = canSendEmail && user.role?.sendType !== 'ban'
  const sending = sendingEnabled ? sendQuota : null

  const navItems = [
    { id: 'mail' as TopNavDest, label: t('navMail'), Icon: Inbox, badge: unreadCount },
    ...(hasAdminAccess
      ? [{ id: 'admin' as TopNavDest, label: t('navAdmin'), Icon: BarChart3 }]
      : []),
    { id: 'account' as TopNavDest, label: t('navAppearance'), Icon: Palette },
  ]

  // ModelProbe 同款居中导航胶囊滑动激活指示器测量
  const navRef = useRef<HTMLElement | null>(null)
  const tabRefs = useRef<Partial<Record<TopNavDest, HTMLButtonElement | null>>>({})
  const hasMeasuredRef = useRef(false)
  const [indicator, setIndicator] = useState<{
    left: number
    width: number
    ready: boolean
    animated: boolean
  }>({ left: 0, width: 0, ready: false, animated: false })

  const syncIndicator = useCallback(
    (allowAnimation: boolean) => {
      const activeEl = tabRefs.current[activeDest]
      if (!activeEl) return
      const width = activeEl.offsetWidth
      const left = activeEl.offsetLeft
      if (width <= 0) return
      const animated = allowAnimation && hasMeasuredRef.current
      hasMeasuredRef.current = true
      setIndicator((prev) =>
        prev.left === left &&
        prev.width === width &&
        prev.ready &&
        prev.animated === animated
          ? prev
          : { left, width, ready: true, animated }
      )
    },
    [activeDest]
  )

  useLayoutEffect(() => {
    syncIndicator(true)
  }, [syncIndicator, lang, unreadCount, hasAdminAccess])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const navEl = navRef.current
    if (!navEl) return
    const observer = new ResizeObserver(() => syncIndicator(false))
    observer.observe(navEl)
    for (const item of navItems) {
      const btn = tabRefs.current[item.id]
      if (btn) observer.observe(btn)
    }
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncIndicator, hasAdminAccess])

  return (
    <header className="app-topbar flex h-[52px] shrink-0 select-none items-center justify-between gap-2 px-3 sm:px-4 md:grid md:grid-cols-[minmax(auto,1fr)_auto_minmax(auto,1fr)] md:gap-3">
      {/* 左侧：品牌 Logo + 实时 WebSocket 状态胶囊 */}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          title={t('toggleSidebar')}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-surface-3/80 hover:text-fg md:hidden cursor-pointer"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>

        <button
          type="button"
          onClick={() => onSelectDest('mail')}
          className="flex min-w-0 items-center gap-2 text-left cursor-pointer"
        >
          <BrandLogo className="h-7.5 w-7.5 rounded-[9px]" />
          <span className="truncate text-[14px] font-semibold tracking-tight text-fg">
            {title}
          </span>
        </button>

        {/* WebSocket 实时状态微光胶囊 */}
        <span
          className={cn(
            'glass-capsule ml-1 hidden h-6.5 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium xl:inline-flex',
            wsConnected ? 'text-emerald-500' : 'text-fg-3'
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              wsConnected
                ? 'bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.85)]'
                : 'bg-fg-3'
            )}
          />
          <span>{wsConnected ? t('liveConnected') : t('liveConnecting')}</span>
        </span>
      </div>

      {/* 中间：ModelProbe 风格悬浮玻璃导航胶囊 */}
      <nav
        ref={navRef}
        aria-label="Primary"
        className="topbar-nav glass-capsule relative hidden shrink-0 items-center gap-0.5 justify-self-center rounded-full p-[3px] md:inline-flex"
      >
        {indicator.ready && (
          <span
            aria-hidden
            data-animated={indicator.animated ? 'true' : 'false'}
            className="topbar-nav-indicator"
            style={{
              width: `${indicator.width}px`,
              transform: `translate3d(${indicator.left}px, 0, 0)`,
            }}
          />
        )}

        {navItems.map(({ id, label, Icon, badge }) => {
          const active = activeDest === id
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el
              }}
              type="button"
              aria-current={active ? 'page' : undefined}
              data-active={active}
              onMouseEnter={() => onPreloadDest(id)}
              onFocus={() => onPreloadDest(id)}
              onClick={() => onSelectDest(id)}
              className="topbar-nav-item whitespace-nowrap"
            >
              <Icon
                className={cn(
                  'h-3.5 w-3.5 shrink-0 transition-transform duration-200',
                  active ? 'scale-105 text-accent' : 'text-fg-3'
                )}
                strokeWidth={active ? 2.1 : 1.8}
              />
              <span>{label}</span>
              {badge && badge > 0 ? (
                <span className="rounded-full bg-accent/18 px-1.5 py-px font-mono text-[10px] font-semibold tabular-nums text-accent-ink">
                  {badge > 99 ? '99+' : badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </nav>

      {/* 右侧：主操作胶囊按钮 (ModelProbe +新建验真 同款) + 系统控制玻璃胶囊 + 用户菜单 */}
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        {canSendEmail ? (
          <Button
            variant="primary"
            size="sm"
            onClick={onCompose}
            className="h-8 shrink-0 gap-1.5 whitespace-nowrap px-3 text-[12px]"
          >
            <PenSquare className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('compose')}</span>
          </Button>
        ) : canAddAccount ? (
          <Button
            variant="primary"
            size="sm"
            disabled={generatingRandom}
            onClick={onQuickRandom}
            className="group h-8 shrink-0 gap-1.5 whitespace-nowrap px-3 text-[12px]"
          >
            <DiceIcon className="h-4 w-4" rolling={generatingRandom} />
            <span className="hidden sm:inline">{t('newMailbox')}</span>
          </Button>
        ) : null}

        {/* 右上角快捷外观 / 语言 / 明暗玻璃胶囊 */}
        <div className="glass-capsule inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full px-1">
          <AppearancePopover
            lang={lang}
            onOpenFullStudio={() => onOpenAccountTab('appearance')}
          />

          <button
            type="button"
            onClick={() => onChangeLang(lang === 'zh' ? 'en' : 'zh')}
            title={t('language')}
            className="hidden h-6.5 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-fg-2 transition-colors hover:bg-surface-3/80 hover:text-fg sm:inline-flex cursor-pointer"
          >
            <Languages className="h-3.5 w-3.5" />
            <span className="font-mono text-[10.5px]">{lang === 'zh' ? '中' : 'EN'}</span>
          </button>

          <ThemeModeSwitch lang={lang} />
        </div>

        {/* 用户头像下拉 */}
        <Dropdown>
          <DropdownTrigger asChild>
            <button
              type="button"
              title={user.email}
              className="rounded-full p-0.5 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 cursor-pointer"
            >
              <span
                className={cn(
                  'flex h-7.5 w-7.5 items-center justify-center rounded-full text-xs font-semibold shadow-sm',
                  getAvatarTone(user.email)
                )}
              >
                {getInitials(user.name, user.email)}
              </span>
            </button>
          </DropdownTrigger>
          <DropdownContent align="end" className="w-[272px] max-w-[calc(100vw-20px)]">
            <div className="flex items-center gap-3 px-3 pb-2.5 pt-2">
              <span
                className={cn(
                  'flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                  getAvatarTone(user.email)
                )}
              >
                {getInitials(user.name, user.email)}
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold text-fg">
                  {user.name || user.role?.name || t('account')}
                </div>
                <div className="truncate font-mono text-[11px] text-fg-3">{user.email}</div>
              </div>
            </div>
            <dl className="mx-1 mb-1.5 space-y-3 rounded-xl border border-line bg-surface-2/60 p-2.5 text-xs tabular-nums">
              <QuotaRow
                icon={Mail}
                label={t('quotaMailboxesCreated')}
                used={mailboxCount}
                quota={mailboxQuota}
                remainingText={t('quotaMailboxesLeft')}
                fallback={canAddAccount ? t('quotaUnlimited') : t('quotaCreateDisabled')}
              />
              <QuotaRow
                icon={Send}
                label={sending ? t(sending.daily ? 'quotaSentToday' : 'quotaSentTotal') : t('quotaSending')}
                quota={sending}
                remainingText={t('quotaSendsLeft')}
                fallback={t(!sendingEnabled ? 'quotaSendDisabled' : user.role?.sendType === 'internal' ? 'quotaInternalOnly' : 'quotaUnlimited')}
              />
            </dl>
            <DropdownItem onSelect={() => onOpenAccountTab('appearance')}>
              <Palette className="h-4 w-4 text-accent" />
              <span>{t('appearanceQuick')}</span>
            </DropdownItem>
            <DropdownItem onSelect={() => onOpenAccountTab('profile')}>
              <UserCog className="h-4 w-4 text-fg-3" />
              <span>{t('account')}</span>
            </DropdownItem>
            <DropdownItem onSelect={() => setSessionsOpen(true)}>
              <MonitorSmartphone className="h-4 w-4 text-fg-3" />
              <span>{t('loginDevices')}</span>
            </DropdownItem>
            {hasAdminAccess && (
              <DropdownItem onSelect={() => onSelectDest('admin')}>
                <Settings className="h-4 w-4 text-fg-3" />
                <span>{t('navAdmin')}</span>
              </DropdownItem>
            )}
            <DropdownItem asChild>
              <a href={PROJECT_DOCS_URL} target="_blank" rel="noopener noreferrer">
                <BookOpen className="h-4 w-4 text-fg-3" />
                <span>{t('projectDocs')}</span>
                <ExternalLink className="ml-auto h-3.5 w-3.5 text-fg-3" />
              </a>
            </DropdownItem>
            <DropdownSeparator />
            <DropdownItem danger onSelect={onLogout}>
              <LogOut className="h-4 w-4" />
              <span>{t('signOut')}</span>
            </DropdownItem>
          </DropdownContent>
        </Dropdown>
        <LoginSessionsModal open={sessionsOpen} onOpenChange={setSessionsOpen} lang={lang}
          onLogout={onLogout} onOpenSecurity={() => onOpenAccountTab('profile')} />
      </div>
    </header>
  )
}

function QuotaRow({ icon: Icon, label, quota, used = quota?.used, remainingText, fallback }: {
  icon: LucideIcon
  label: string
  quota: Quota | null
  used?: number | null
  remainingText: string
  fallback: string
}) {
  const exhausted = quota?.remaining === 0
  const status = quota ? remainingText.replace('{n}', String(quota.remaining)) : fallback
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <dt className="flex items-center gap-1.5 text-fg-2">
        <Icon aria-hidden className="h-3.5 w-3.5 text-fg-3" />
        {label}
        {used !== undefined && (
          <span className="font-medium text-fg">
            {used ?? '—'}{quota && <span className="text-fg-3"> / {quota.limit}</span>}
          </span>
        )}
      </dt>
      <dd className={cn('ml-auto font-medium', exhausted ? 'text-amber-600 dark:text-amber-400' : 'text-accent-ink')}>
        {used === null ? '—' : status}
      </dd>
      {quota && (
        <div aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-line-strong">
          <div
            className={cn('h-full rounded-full', exhausted ? 'bg-amber-500' : 'bg-accent')}
            style={{ width: `${Math.min(100, quota.used / quota.limit * 100)}%` }}
          />
        </div>
      )}
    </div>
  )
}
