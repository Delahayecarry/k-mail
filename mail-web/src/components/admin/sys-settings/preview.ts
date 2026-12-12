import type { UserInfo } from '@/lib/api'
import type { SettingData } from './shared'

// 登录或切换账号都会创建新的 UserInfo 实例。只在同一次登录中短时复用只读预览。
const previews = new WeakMap<UserInfo, { data: SettingData; expires: number }>()

export function readSettingsPreview(user: UserInfo) {
  const entry = previews.get(user)
  return entry && entry.expires > Date.now() ? entry.data : null
}

export function clearSettingsPreview(user: UserInfo) {
  previews.delete(user)
}

function domainNames(tokens: Record<string, string> | undefined) {
  return Object.fromEntries(Object.keys(tokens ?? {}).map(domain => [domain, '']))
}

export function cacheSettingsPreview(user: UserInfo, data: SettingData) {
  // 编辑弹窗只使用重新查询的原始值。不要在预览里保留 OAuth、Webhook 等凭据。
  const preview = {
    ...data,
    githubClientSecret: '',
    googleClientSecret: '',
    linuxdoClientSecret: '',
    webhookUrl: '',
    webhookSecret: '',
    s3AccessKey: '',
    s3SecretKey: '',
    secretKey: data.secretKey ? '******' : null,
    tgBotToken: null,
    resendTokens: domainNames(data.resendTokens),
    sendflareTokens: domainNames(data.sendflareTokens),
    translateProviders: data.translateProviders?.map(p => ({ ...p, apiKey: '' })),
  }
  previews.set(user, { data: preview, expires: Date.now() + 30_000 })
}
