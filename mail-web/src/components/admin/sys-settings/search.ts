import type { Lang } from '@/lib/i18n'
import { DICT, type DictKey } from './dict'
import {
  SYS_SETTING_SECTIONS,
  SYS_SUBGROUP_LABELS,
  type SysSettingSectionId,
  type SysSubgroupKey,
} from './sections'

type Text = DictKey | { zh: string; en: string }

/** 可搜索的设置项；id 与页面中 SysRow 的 id 一一对应 */
export interface SearchEntry {
  id: string
  section: SysSettingSectionId
  group: SysSubgroupKey
  label: Text
  hint?: Text
  /** 额外检索词（中英混合，不展示） */
  keywords?: string
}

const oauth = (key: string, name: string): SearchEntry => ({
  id: `oauth-${key}`,
  section: 'oauth',
  group: 'oauthProviders',
  label: { zh: `${name} 登录`, en: `${name} sign-in` },
  keywords: 'oauth oauth2 sso client id secret 客户端 单点登录 第三方',
})

export const SEARCH_ENTRIES: SearchEntry[] = [
  { id: 'register', section: 'general', group: 'access', label: 'websiteReg', hint: 'websiteRegHint', keywords: 'register signup' },
  { id: 'loginDomain', section: 'general', group: 'access', label: 'loginDomain', hint: 'loginDomainHint' },
  { id: 'loginDomains', section: 'general', group: 'access', label: 'loginDomains', hint: 'loginDomainsHint', keywords: '登录域名 登录页域名 默认域名 邮箱后缀 下拉框 login domain dropdown default signup oauth' },
  { id: 'regKey', section: 'general', group: 'access', label: 'regKey', hint: 'regKeyHint', keywords: 'invite 邀请码' },
  { id: 'passkeyLogin', section: 'general', group: 'signInMethods', label: 'passkeyLogin', hint: 'passkeyLoginHint', keywords: 'passkey webauthn 无密码 指纹 面容 登录 passwordless touch id face id' },
  { id: 'passkeyRegister', section: 'general', group: 'signInMethods', label: 'passkeyRegister', hint: 'passkeyRegisterHint', keywords: 'passkey 添加 绑定 register' },
  { id: 'passkeyMax', section: 'general', group: 'signInMethods', label: 'passkeyMax', hint: 'passkeyMaxHint', keywords: 'passkey 数量 配额 限制 quota limit' },
  { id: 'passwordLogin', section: 'general', group: 'signInMethods', label: 'passwordLogin', hint: 'passwordLoginHint', keywords: '密码登录 password sign-in' },
  { id: 'addEmail', section: 'general', group: 'mailboxPolicy', label: 'addAccount', hint: 'addAccountHint' },
  { id: 'manyEmail', section: 'general', group: 'mailboxPolicy', label: 'multipleEmail', hint: 'multipleEmailDesc' },
  { id: 'syncDelete', section: 'general', group: 'mailboxPolicy', label: 'syncDelete', hint: 'syncDeleteDesc', keywords: 'purge 永久删除' },
  { id: 'mailDomains', section: 'domains', group: 'mailDomains', label: 'mailDomains', hint: 'mailDomainsHint', keywords: 'domain 域名 cloudflare email routing mx' },
  { id: 'subWorkers', section: 'domains', group: 'subWorkers', label: 'subWorkers', hint: 'subWorkersHint', keywords: 'sub worker sub-server 子服务器 子 worker 多账号 收信 分流 mail-sub-worker' },
  { id: 'emailPrefix', section: 'general', group: 'mailboxPolicy', label: 'emailPrefix', hint: 'emailPrefixHint' },

  { id: 'title', section: 'custom', group: 'brand', label: 'websiteTitle', hint: 'websiteTitleHint', keywords: 'title 标题' },
  { id: 'loginOpacity', section: 'custom', group: 'loginCard', label: 'loginBoxOpacity', hint: 'loginBoxOpacityHint' },
  { id: 'loginPreview', section: 'custom', group: 'loginCard', label: 'loginPreview', hint: 'loginPreviewHint', keywords: 'preview 预览 登录页 login' },
  { id: 'background', section: 'custom', group: 'loginCard', label: 'loginBackground', hint: 'loginBackgroundHint', keywords: 'wallpaper 壁纸 图片' },

  { id: 'receive', section: 'email', group: 'mailCore', label: 'receiveEmail', hint: 'receiveEmailHint', keywords: 'receive' },
  { id: 'autoRefresh', section: 'email', group: 'mailCore', label: 'autoRefresh', hint: 'autoRefreshDesc', keywords: 'realtime websocket 实时' },
  { id: 'imageProxy', section: 'email', group: 'mailCore', label: 'imageProxy', hint: 'imageProxyHint', keywords: 'proxy 远程图片 外链 隐私' },
  { id: 'imageMaxMb', section: 'email', group: 'mailCore', label: 'imageMaxMb', hint: 'imageMaxHint', keywords: '图片大小 MB' },
  { id: 'send', section: 'email', group: 'mailCore', label: 'sendEmail', hint: 'sendEmailHint', keywords: 'send' },
  { id: 'noRecipient', section: 'email', group: 'mailCore', label: 'noRecipientTitle', hint: 'noRecipientDesc', keywords: 'catch-all' },
  { id: 'delivery', section: 'email', group: 'delivery', label: 'resendToken', hint: 'resendHint', keywords: 'cloudflare email sending 发件 发信 api key' },
  { id: 'sendflare', section: 'email', group: 'delivery', label: 'sendflareToken', hint: 'sendflareHint', keywords: 'sendflare 发件 发信 api key' },
  { id: 'blacklist', section: 'email', group: 'governance', label: 'blackList', hint: 'blackListDesc', keywords: 'blacklist spam 垃圾 拦截' },
  { id: 'autoClean', section: 'email', group: 'governance', label: 'autoClean', hint: 'autoCleanDesc', keywords: 'cleanup retention 清理' },
  { id: 'trashRetentionDays', section: 'email', group: 'governance', label: 'trashRetentionDays', hint: 'trashRetentionHint', keywords: 'trash recycle bin retention 回收站 保留时间 天数 过期' },

  { id: 'forwardEmail', section: 'push', group: 'pushChannels', label: 'otherEmail', hint: 'otherEmailDesc', keywords: 'forward 转发' },
  { id: 'webhook', section: 'push', group: 'pushChannels', label: 'webhook', hint: 'webhookDesc' },
  { id: 'forwardRules', section: 'push', group: 'pushScope', label: 'forwardingRules', hint: 'forwardingRulesDesc' },

  { id: 'storageType', section: 'storage', group: 'storageEngine', label: 'storageType', hint: 'storageTypeHint', keywords: 'r2 kv s3' },
  { id: 's3', section: 'storage', group: 'storageEngine', label: 's3Configuration', hint: 's3Hint', keywords: 'bucket endpoint access key region' },

  { id: 'registerVerify', section: 'turnstile', group: 'turnstilePolicy', label: 'signUpVerification', keywords: 'captcha 人机' },
  { id: 'loginVerify', section: 'turnstile', group: 'turnstilePolicy', label: 'loginVerification', keywords: 'captcha 人机 登录验证 passkey 免验证 次数 threshold' },
  { id: 'addEmailVerify', section: 'turnstile', group: 'turnstilePolicy', label: 'addEmailVerification', keywords: 'captcha 人机' },
  { id: 'siteKey', section: 'turnstile', group: 'turnstileKeys', label: 'addTurnstileSecret', keywords: 'turnstile site key secret key 测试验证 cloudflare' },

  { id: 'noticePopup', section: 'notice', group: 'noticeConfig', label: 'noticePopup', hint: 'noticePopupHint', keywords: 'announcement notice 公告' },
  { id: 'popUp', section: 'notice', group: 'noticeConfig', label: 'popUp', hint: 'popUpHint', keywords: 'preview 预览' },

  { id: 'aiTranslate', section: 'ai', group: 'aiTranslate', label: 'emailTranslate', hint: 'emailTranslateHint', keywords: 'translate translation 翻译 译文' },
  { id: 'translate', section: 'ai', group: 'aiTranslate', label: 'translateService', hint: 'translateServiceHint', keywords: 'openai deepseek api key model base url 接口 模型 密钥' },
  { id: 'translateFallbackAi', section: 'ai', group: 'aiTranslate', label: 'translateFallback', hint: 'translateFallbackHint', keywords: 'workers ai fallback 回退' },
  { id: 'translateCacheDays', section: 'ai', group: 'translateCache', label: 'translateCacheDays', hint: 'translateCacheDaysHint', keywords: 'cache ttl expire 缓存 时长 过期' },
  { id: 'translateCacheUsage', section: 'ai', group: 'translateCache', label: 'translateCacheUsage', hint: 'translateCacheUsageHint', keywords: 'cache storage size d1 缓存 空间 占用 存储' },
  { id: 'translateCacheClear', section: 'ai', group: 'translateCache', label: 'translateCacheClear', hint: 'translateCacheClearHint', keywords: 'cache clear purge 缓存 清除 清空' },
  { id: 'translateLimit', section: 'ai', group: 'aiTranslate', label: 'translateLimit', hint: 'translateLimitHint', keywords: 'quota limit 次数 限额' },

  oauth('google', 'Google'),
  oauth('github', 'GitHub'),
  oauth('linuxdo', 'LinuxDo'),

  { id: 'version', section: 'about', group: 'versionUpdate', label: 'currentVersion', keywords: 'version deploy commit build 版本 部署 提交 构建' },
  { id: 'checkUpdate', section: 'about', group: 'versionUpdate', label: 'checkUpdate', keywords: 'update upstream commit github changelog 更新 上游 提交' },
  { id: 'runtime-d1', section: 'about', group: 'runtimeEnv', label: 'runtimeD1', hint: 'runtimeD1Hint', keywords: 'database d1 binding 绑定' },
  { id: 'runtime-kv', section: 'about', group: 'runtimeEnv', label: 'runtimeKv', hint: 'runtimeKvHint', keywords: 'kv binding 绑定' },
  { id: 'runtime-r2', section: 'about', group: 'runtimeEnv', label: 'runtimeR2', hint: 'runtimeR2Hint', keywords: 'r2 bucket binding 绑定' },
  { id: 'runtime-ai', section: 'about', group: 'runtimeEnv', label: 'runtimeAi', hint: 'runtimeAiHint', keywords: 'ai binding 绑定' },
  { id: 'runtime-send', section: 'about', group: 'runtimeEnv', label: 'runtimeSend', hint: 'runtimeSendHint', keywords: 'sendflare resend cloudflare email 发信' },
  { id: 'runtime-domains', section: 'about', group: 'runtimeEnv', label: 'runtimeDomains', hint: 'runtimeDomainsHint', keywords: 'domain 域名' },
  { id: 'community', section: 'about', group: 'aboutInfo', label: 'community', keywords: 'github 社区' },
  { id: 'help', section: 'about', group: 'aboutInfo', label: 'help', hint: 'document', keywords: 'docs documentation 文档' },
]

export function resolveText(text: Text | undefined, lang: Lang) {
  if (!text) return ''
  return typeof text === 'string' ? DICT[lang][text] : text[lang]
}

export interface SearchResult {
  entry: SearchEntry
  label: string
  hint: string
  score: number
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** 在全部模块的设置项中检索：标签、说明、分组与模块名，中英文均可命中 */
export function searchSettings(query: string, lang: Lang, limit = 8): SearchResult[] {
  const tokens = norm(query).split(' ').filter(Boolean)
  if (tokens.length === 0) return []
  const other: Lang = lang === 'zh' ? 'en' : 'zh'
  const results: SearchResult[] = []

  for (const entry of SEARCH_ENTRIES) {
    const label = resolveText(entry.label, lang)
    const hint = resolveText(entry.hint, lang)
    const section = SYS_SETTING_SECTIONS.find((s) => s.id === entry.section)
    const fields: Array<[string, number]> = [
      [norm(label), 100],
      [norm(resolveText(entry.label, other)), 70],
      [norm(entry.keywords || ''), 50],
      [norm(hint), 35],
      [norm(resolveText(entry.hint, other)), 25],
      [norm(`${SYS_SUBGROUP_LABELS.zh[entry.group]} ${SYS_SUBGROUP_LABELS.en[entry.group]}`), 15],
      [norm(section ? `${section.label.zh} ${section.label.en} ${section.shortLabel.en}` : ''), 10],
    ]
    let score = 0
    let matchedAll = true
    for (const tok of tokens) {
      let best = 0
      for (const [text, weight] of fields) {
        const idx = text.indexOf(tok)
        if (idx === -1) continue
        // 前缀命中更靠前
        const w = idx === 0 ? weight + 10 : weight
        if (w > best) best = w
      }
      if (best === 0) {
        matchedAll = false
        break
      }
      score += best
    }
    if (matchedAll) results.push({ entry, label, hint, score })
  }

  return results.sort((a, b) => b.score - a.score).slice(0, limit)
}
