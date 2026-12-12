import type { ComponentType } from 'react'
import {
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Mail,
  Megaphone,
  Palette,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import type { Lang } from '@/lib/i18n'

export type SysSettingSectionId =
  | 'general'
  | 'domains'
  | 'custom'
  | 'email'
  | 'push'
  | 'storage'
  | 'turnstile'
  | 'notice'
  | 'ai'
  | 'oauth'
  | 'about'

export interface SysSettingSectionMeta {
  id: SysSettingSectionId
  icon: ComponentType<{ className?: string }>
  squircleClass: string
  label: Record<Lang, string>
  shortLabel: Record<Lang, string>
  desc: Record<Lang, string>
}

export const SYS_SETTING_SECTIONS: readonly SysSettingSectionMeta[] = [
  {
    id: 'general',
    icon: SlidersHorizontal,
    squircleClass: 'bg-gradient-to-b from-[#60A5FA] to-[#2563EB]',
    label: { zh: '基本设置', en: 'General' },
    shortLabel: { zh: '基本设置', en: 'General' },
    desc: { zh: '管理用户注册、登录域名、通行密钥和邮箱地址规则', en: 'Registration, sign-in domains, passkeys, and mailbox rules' },
  },
  {
    id: 'domains',
    icon: Globe,
    squircleClass: 'bg-gradient-to-b from-[#22D3EE] to-[#0891B2]',
    label: { zh: '邮箱域名', en: 'Mail Domains' },
    shortLabel: { zh: '邮箱域名', en: 'Domains' },
    desc: { zh: '管理可以创建邮箱的域名与收信子服务器；在 Cloudflare 配好邮件路由后直接添加', en: 'Manage mailbox domains and receiving sub-servers; add domains once Cloudflare Email Routing is set up' },
  },
  {
    id: 'custom',
    icon: Palette,
    squircleClass: 'bg-gradient-to-b from-[#A78BFA] to-[#7C3AED]',
    label: { zh: '个性化', en: 'Branding' },
    shortLabel: { zh: '个性化', en: 'Branding' },
    desc: { zh: '定制站点全局标题、登录卡片透明度与自定义背景壁纸', en: 'Customize site title, sign-in card translucency, and custom background image' },
  },
  {
    id: 'email',
    icon: Mail,
    squircleClass: 'bg-gradient-to-b from-[#38BDF8] to-[#0284C7]',
    label: { zh: '邮件设置', en: 'Mail Engine' },
    shortLabel: { zh: '邮件设置', en: 'Mail Engine' },
    desc: { zh: '配置邮件收发、发件服务商凭据、黑名单、自动清理和回收站保留天数', en: 'Configure mail delivery, provider credentials, blocklist, auto cleanup, and Trash retention' },
  },
  {
    id: 'push',
    icon: Send,
    squircleClass: 'bg-gradient-to-b from-[#34D399] to-[#0D9488]',
    label: { zh: '邮件推送', en: 'Forward & Push' },
    shortLabel: { zh: '邮件推送', en: 'Mail Push' },
    desc: { zh: '将新收到的邮件实时转发至外部邮箱或 Webhook', en: 'Forward incoming mail in real time to external addresses or Webhooks' },
  },
  {
    id: 'storage',
    icon: HardDrive,
    squircleClass: 'bg-gradient-to-b from-[#818CF8] to-[#4F46E5]',
    label: { zh: '对象存储', en: 'Object Storage' },
    shortLabel: { zh: '对象存储', en: 'Storage' },
    desc: { zh: '管理邮件附件与背景图片的 R2 / S3 兼容对象存储连接', en: 'Manage R2 or S3-compatible object storage for attachments and media' },
  },
  {
    id: 'turnstile',
    icon: ShieldCheck,
    squircleClass: 'bg-gradient-to-b from-[#FBBF24] to-[#D97706]',
    label: { zh: 'Turnstile 人机验证', en: 'Turnstile Bot Guard' },
    shortLabel: { zh: '人机验证', en: 'Turnstile' },
    desc: { zh: '基于 Cloudflare Turnstile 保护注册、登录与创建邮箱接口', en: 'Protect registration, sign-in, and mailbox creation with Cloudflare Turnstile' },
  },
  {
    id: 'notice',
    icon: Megaphone,
    squircleClass: 'bg-gradient-to-b from-[#FB7185] to-[#E11D48]',
    label: { zh: '系统公告', en: 'Announcements' },
    shortLabel: { zh: '系统公告', en: 'Notices' },
    desc: { zh: '配置用户登录成功后弹出的全站通知公告与展示位置', en: 'Configure site-wide announcement popups shown upon user sign-in' },
  },
  {
    id: 'ai',
    icon: Sparkles,
    squircleClass: 'bg-gradient-to-b from-[#C084FC] to-[#9333EA]',
    label: { zh: 'AI 翻译', en: 'AI Translation' },
    shortLabel: { zh: 'AI 翻译', en: 'Translation' },
    desc: { zh: '配置邮件翻译服务：OpenAI 兼容接口或 Workers AI', en: 'Configure email translation with an OpenAI-compatible API or Workers AI' },
  },
  {
    id: 'oauth',
    icon: KeyRound,
    squircleClass: 'bg-gradient-to-b from-[#2DD4BF] to-[#059669]',
    label: { zh: 'OAuth2 登录', en: 'OAuth2 SSO' },
    shortLabel: { zh: 'OAuth2 登录', en: 'OAuth2' },
    desc: { zh: '配置 Google、GitHub 与 LinuxDo 第三方账号一键登录', en: 'Configure third-party single sign-on with Google, GitHub, and LinuxDo' },
  },
  {
    id: 'about',
    icon: Info,
    squircleClass: 'bg-gradient-to-b from-[#94A3B8] to-[#475569]',
    label: { zh: '关于系统', en: 'About' },
    shortLabel: { zh: '关于系统', en: 'About' },
    desc: { zh: '查看当前部署的提交、检查上游仓库的更新，以及访问开源社区与项目文档', en: 'See the deployed commit, check upstream updates, and visit the community and docs' },
  },
]

/** 各模块内的分组标题（同时用于本页目录与设置搜索） */
export const SYS_SUBGROUP_LABELS = {
  zh: {
    access: '注册与登录准入',
    signInMethods: '登录方式',
    mailboxPolicy: '邮箱创建与数据生命周期',
    mailDomains: '域名列表',
    subWorkers: '收信子服务器',
    brand: '站点品牌标识',
    loginCard: '登录页卡片与背景壁纸',
    mailCore: '收发信核心服务',
    delivery: '发件服务商凭据',
    governance: '垃圾拦截与邮件清理',
    pushChannels: '外部实时推送渠道',
    pushScope: '转发范围与过滤规则',
    storageEngine: '存储引擎与 S3 连接',
    turnstilePolicy: '各环节验证触发策略',
    turnstileKeys: 'Cloudflare Turnstile 密钥',
    noticeConfig: '登录后公告弹窗',
    aiTranslate: '邮件翻译',
    translateCache: '翻译缓存',
    oauthProviders: '第三方单点登录提供商',
    versionUpdate: '部署与更新',
    runtimeEnv: '运行环境',
    aboutInfo: '开源社区与支持',
  },
  en: {
    access: 'Registration & Sign-in Access',
    signInMethods: 'Sign-in methods',
    mailboxPolicy: 'Mailbox Rules & Data Lifecycle',
    mailDomains: 'Domain List',
    subWorkers: 'Receiving Sub-servers',
    brand: 'Brand Identity',
    loginCard: 'Sign-in Card & Backdrop',
    mailCore: 'Core Receiving & Sending',
    delivery: 'Delivery Provider Credentials',
    governance: 'Blocklist & Mail Cleanup',
    pushChannels: 'External Push Channels',
    pushScope: 'Forwarding Scope & Rules',
    storageEngine: 'Storage Engine & S3 Connection',
    turnstilePolicy: 'Verification Trigger Policies',
    turnstileKeys: 'Cloudflare Turnstile Keys',
    noticeConfig: 'Sign-in Announcement Popup',
    aiTranslate: 'Email Translation',
    translateCache: 'Translation Cache',
    oauthProviders: 'OAuth2 Identity Providers',
    versionUpdate: 'Deployment & Updates',
    runtimeEnv: 'Runtime Environment',
    aboutInfo: 'Community & Support',
  },
} as const

export type SysSubgroupKey = keyof (typeof SYS_SUBGROUP_LABELS)['zh']

const VALID_IDS = new Set<string>(SYS_SETTING_SECTIONS.map((s) => s.id))

export function isSysSettingSection(val: string | null | undefined): val is SysSettingSectionId {
  return Boolean(val && VALID_IDS.has(val))
}

export function readSysSectionFromHash(): SysSettingSectionId {
  if (typeof window === 'undefined') return 'general'
  const query = window.location.hash.split('?')[1] || ''
  const sec = new URLSearchParams(query).get('sec')
  return isSysSettingSection(sec) ? sec : 'general'
}

/** 页内切换子页：改写 hash（不新增历史记录），并广播 hashchange 让侧边栏高亮同步 */
export function navigateSysSection(sec: SysSettingSectionId) {
  const hash = `#/sys-settings?sec=${sec}`
  if (window.location.hash === hash) return
  history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
  window.dispatchEvent(new Event('kmail:sys-sec'))
}
