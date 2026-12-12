import { api, http, shareApi, type EmailItem, type TranslateFormat, type TranslateResult } from './api'
import type { Lang } from './i18n'

export type EmailTranslator = (email: EmailItem, lang: Lang, format: TranslateFormat) => Promise<TranslateResult>

/** 收件箱：只能翻译自己的邮件 */
export const translateOwnEmail: EmailTranslator = (email, lang, format) =>
  api.translateEmail(email.emailId, lang, format)

/** 管理后台「全部邮件」 */
export const translateAnyEmail: EmailTranslator = (email, lang, format) =>
  http.post<TranslateResult>('/allEmail/translate', { emailId: email.emailId, lang, format })

/** 分享页：凭分享 token 翻译 */
export const shareTranslator =
  (token: string): EmailTranslator =>
  (email, lang, format) =>
    shareApi.translate(token, email.emailId, lang, format)

const HAN = /[\u3400-\u9fff\uf900-\ufaff]/g
const KANA = /[\u3040-\u30ff]/g
const LATIN = /[A-Za-z]/g
// 日文假名、韩文、西里尔、阿拉伯、泰文等：出现较多时肯定不是英文
const NON_LATIN = /[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f\u3400-\u9fff]/g
const EN_WORDS = new Set(
  'the and to of a an you your is are for in on this that with we it be if our have has please will can at by from or not as my me i'.split(' ')
)

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0

/** 粗略判断正文是否已经是目标语言；拿不准时返回 false，照常显示翻译按钮 */
export function isLikelyLang(text: string, lang: Lang): boolean {
  const sample = text
    .slice(0, 4000)
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\S+@\S+/g, ' ')
  if (lang === 'zh') {
    const han = count(sample, HAN)
    const kana = count(sample, KANA)
    // 英文单词按 5 个字母折算成 1 个词，与汉字个数比较
    const latinWords = count(sample, LATIN) / 5
    return han >= 4 && kana < han * 0.2 && han >= latinWords * 1.5
  }
  if (count(sample, NON_LATIN) > 20) return false
  const words = sample.toLowerCase().match(/[a-z']+/g) ?? []
  if (words.length < 8) return false
  const hits = words.filter((w) => EN_WORDS.has(w)).length
  return hits / words.length >= 0.2
}

// 本次会话内记住译文，切回同一封邮件时不再请求
const cache = new Map<string, TranslateResult>()
const CACHE_LIMIT = 50

export function clearTranslationCache() {
  cache.clear()
}

export function getCachedTranslation(emailId: number, lang: Lang, format: TranslateFormat) {
  return cache.get(`${emailId}:${lang}:${format}`)
}

export function rememberTranslation(emailId: number, lang: Lang, format: TranslateFormat, result: TranslateResult) {
  const key = `${emailId}:${lang}:${format}`
  cache.delete(key)
  cache.set(key, result)
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
}
