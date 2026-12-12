import { splitLinks } from '../../../shared/translation-links.mts'

type Part = { text: string; unverified?: boolean; host?: string }

function linkHost(url: string): string | undefined {
  if (/[\\\p{Cc}\p{Cf}]/u.test(url) || /^https?:\/\/\//i.test(url)) return
  try {
    const parsed = new URL(url)
    if (!parsed.username && !parsed.password) return parsed.host
  } catch {
    // 不可解析的地址作为普通文字展示
  }
}

/** 只有逐字匹配原文的完整地址才能点击，不能用模型生成的目标替换原地址。 */
export function translatedTextParts(text: string, original: string): Part[] {
  const allowed = new Set(splitLinks(original).map(part => part.url))
  const parts: Part[] = []
  for (const part of splitLinks(text)) {
    if (!part.url) {
      parts.push(part)
      continue
    }
    // 译成中文时网址后常直接接汉字。优先完整匹配，保留原始中文路径。
    const url = allowed.has(part.url) ? part.url : part.url.replace(/(?<!\p{Script=Han})\p{Script=Han}+$/u, '')
    const host = allowed.has(url) ? linkHost(url) : undefined
    if (!host) {
      parts.push({ text: part.text, unverified: true })
      continue
    }
    parts.push({ text: url, host })
    if (url.length < part.text.length) parts.push({ text: part.text.slice(url.length) })
  }
  return parts
}
