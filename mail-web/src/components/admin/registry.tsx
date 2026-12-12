import { lazy, useState, type ComponentType } from 'react'
import { BarChart3, KeyRound, KeySquare, Mails, Settings2, ShieldCheck, UserCog, Users } from 'lucide-react'
import type { Lang } from '@/lib/i18n'
import type { AdminPageProps } from './kit'
import { createPageLoader } from './page-loader'

export type AdminView = 'account' | 'analysis' | 'users' | 'all-email' | 'roles' | 'reg-keys' | 'api-keys' | 'sys-settings'

export interface AdminViewDef {
  id: AdminView
  /** 访问该页面所需权限；不填表示所有登录用户可见 */
  perm?: string
  /** 'personal' 显示在主导航，'admin' 显示在「管理」分组 */
  group: 'personal' | 'admin'
  icon: ComponentType<{ className?: string }>
  label: Record<Lang, string>
  Component: ComponentType<AdminPageProps>
  preload: () => void
}

function page(importPage: () => Promise<{ default: ComponentType<AdminPageProps> }>) {
  const loader = createPageLoader(importPage)
  const LazyPage = lazy(loader.load)
  return {
    preload: loader.preload,
    Component(props: AdminPageProps) {
      // 已预载时直接渲染，避免闪现加载状态。进入后保持组件类型不变，保留编辑中的表单。
      const [Page] = useState(() => loader.ready ?? LazyPage)
      return <Page {...props} />
    },
  }
}

export const ADMIN_VIEWS: AdminViewDef[] = [
  {
    id: 'account',
    group: 'personal',
    icon: UserCog,
    label: { zh: '外观与设置', en: 'Preferences' },
    ...page(() => import('./AccountSettingsPage')),
  },
  {
    id: 'analysis',
    perm: 'analysis:query',
    group: 'admin',
    icon: BarChart3,
    label: { zh: '数据分析', en: 'Analytics' },
    ...page(() => import('./AnalysisPage')),
  },
  {
    id: 'users',
    perm: 'user:query',
    group: 'admin',
    icon: Users,
    label: { zh: '用户列表', en: 'Users' },
    ...page(() => import('./UsersPage')),
  },
  {
    id: 'all-email',
    perm: 'all-email:query',
    group: 'admin',
    icon: Mails,
    label: { zh: '全部邮件', en: 'All Mail' },
    ...page(() => import('./AllEmailPage')),
  },
  {
    id: 'roles',
    perm: 'role:query',
    group: 'admin',
    icon: ShieldCheck,
    label: { zh: '权限控制', en: 'Roles' },
    ...page(() => import('./RolesPage')),
  },
  {
    id: 'reg-keys',
    perm: 'reg-key:query',
    group: 'admin',
    icon: KeyRound,
    label: { zh: '注册码', en: 'Invite Codes' },
    ...page(() => import('./RegKeysPage')),
  },
  {
    id: 'api-keys',
    perm: '*',
    group: 'admin',
    icon: KeySquare,
    label: { zh: 'API 密钥', en: 'API Keys' },
    ...page(() => import('./ApiKeysPage')),
  },
  {
    id: 'sys-settings',
    perm: 'setting:query',
    group: 'admin',
    icon: Settings2,
    label: { zh: '系统设置', en: 'System Settings' },
    ...page(() => import('./SystemSettingsPage')),
  },
]

export function schedulePagePreload(views: AdminViewDef[]) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (connection?.saveData || connection?.effectiveType?.includes('2g')) return
  const preload = () => {
    if (document.hidden) return
    views.find(v => v.id === 'account')?.preload()
    views.find(v => v.group === 'admin')?.preload()
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(preload, { timeout: 3000 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(preload, 1500)
  return () => window.clearTimeout(id)
}

export function isAdminView(value: string): value is AdminView {
  return ADMIN_VIEWS.some((v) => v.id === value)
}
