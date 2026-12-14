import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { hiddenInMail } from '../../../shared/html-segments.mts'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import relativeTime from 'dayjs/plugin/relativeTime'
import 'dayjs/locale/zh-cn'

dayjs.extend(utc)
dayjs.extend(relativeTime)

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const TTL_PRESETS = [
  { minutes: 10, zh: '10 分钟', en: '10 min' },
  { minutes: 60, zh: '1 小时', en: '1 hour' },
  { minutes: 1440, zh: '24 小时', en: '24 hours' },
  { minutes: 10080, zh: '7 天', en: '7 days' },
  { minutes: 0, zh: '永久', en: 'Permanent' },
] as const

export function formatRemainingTime(expireTime?: string | null, lang: 'zh' | 'en' = 'zh'): string {
  if (!expireTime) return ''
  const exp = dayjs.utc(expireTime)
  if (!exp.isValid()) return ''
  const diffSec = exp.diff(dayjs.utc(), 'second')
  if (diffSec <= 0) return lang === 'zh' ? '已过期' : 'Expired'
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const mins = Math.floor((diffSec % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${Math.max(1, mins)}m`
}

export function isExpired(expireTime?: string | null): boolean {
  if (!expireTime) return false
  const exp = dayjs.utc(expireTime)
  if (!exp.isValid()) return false
  return exp.diff(dayjs.utc(), 'second') <= 0
}

export function formatEmailTime(dateStr?: string | null, lang: 'zh' | 'en' = 'zh'): string {
  if (!dateStr) return ''
  const d = dayjs.utc(dateStr).local()
  if (!d.isValid()) return ''
  const now = dayjs()
  if (d.isSame(now, 'day')) return d.format('HH:mm')
  if (d.isSame(now, 'year')) return d.format(lang === 'zh' ? 'M月D日' : 'MMM D')
  return d.format('YYYY/MM/DD')
}

export function formatClockTime(dateStr?: string | null): string {
  if (!dateStr) return ''
  const d = dayjs.utc(dateStr).local()
  return d.isValid() ? d.format('HH:mm') : ''
}

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 按本地日期给邮件分组：今天 / 昨天 / 12月8日 周二 / 2025年3月1日 */
export function getMailDayGroup(
  dateStr: string | null | undefined,
  lang: 'zh' | 'en' = 'zh'
): { key: string; label: string } {
  const d = dateStr ? dayjs.utc(dateStr).local() : null
  if (!d || !d.isValid()) return { key: 'unknown', label: lang === 'zh' ? '更早' : 'Earlier' }

  const key = d.format('YYYY-MM-DD')
  const now = dayjs()
  if (d.isSame(now, 'day')) return { key, label: lang === 'zh' ? '今天' : 'Today' }
  if (d.isSame(now.subtract(1, 'day'), 'day')) {
    return { key, label: lang === 'zh' ? '昨天' : 'Yesterday' }
  }
  if (d.isSame(now, 'year')) {
    return {
      key,
      label: lang === 'zh' ? `${d.format('M月D日')} ${WEEKDAYS_ZH[d.day()]}` : d.format('ddd, MMM D'),
    }
  }
  return { key, label: d.format(lang === 'zh' ? 'YYYY年M月D日' : 'MMM D, YYYY') }
}

export function formatFullDate(dateStr?: string | null): string {
  if (!dateStr) return ''
  const d = dayjs.utc(dateStr).local()
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm:ss') : ''
}

export function getInitials(name?: string | null, email?: string | null): string {
  const src = (name || email || '?').trim()
  if (!src) return '?'
  const first = src[0]
  return first.toUpperCase()
}

const AVATAR_PALETTES = [
  'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300',
]

export function getAvatarTone(seed?: string | null): string {
  const str = seed || 'k'
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length]
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', trade: '™',
}

/** 还原 HTML 转义字符。有些邮件（如 Meta）的纯文本部分里也直接写着 &#160; 这类转义 */
export function decodeHtmlEntities(text?: string | null): string {
  if (!text) return ''
  return text.replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== '#') return NAMED_ENTITIES[name.toLowerCase()] ?? entity
    const code = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
    if (code === 0xa0) return ' '
    try {
      return Number.isFinite(code) ? String.fromCodePoint(code) : entity
    } catch {
      return entity
    }
  })
}

export function stripHtmlSummary(html?: string | null, text?: string | null): string {
  if (text && text.trim()) {
    return decodeHtmlEntities(text).replace(/\s+/g, ' ').trim().slice(0, 140)
  }
  if (!html) return ''
  return decodeHtmlEntities(
    html
      .replace(/<(style|script|title|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
}

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CENTER', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
  'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL',
  'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
])

/** 只有 HTML 正文的邮件，转成可读的纯文本：保留段落换行，链接写成「文字 (网址)」 */
export function htmlToPlainText(html?: string | null): string {
  if (!html) return ''
  // 在惰性模板文档中提取文字，生成纯文本和回复时也不加载发件人的外部资源。
  const template = document.createElement('template')
  template.innerHTML = html
  const body = template.content.ownerDocument.createElement('div')
  body.append(template.content)
  return bodyToPlainText(body)
}

/** 从独立的邮件 DOM 提取文字，调用时传入未挂载的节点。 */
export function bodyToPlainText(body: Element): string {
  body.querySelectorAll('style, script, head, title, noscript, template').forEach((el) => el.remove())
  // 邮件模板里常见的隐藏预览文字
  body.querySelectorAll('[style], [hidden]').forEach((el) => {
    if (hiddenInMail(el)) el.remove()
  })

  let out = ''
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent || '').replace(/\s+/g, ' ')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    const tag = el.tagName
    if (tag === 'BR') {
      out += '\n'
      return
    }
    const block = BLOCK_TAGS.has(tag)
    if (block) out += '\n'
    el.childNodes.forEach(walk)
    if (tag === 'A') {
      const href = el.getAttribute('href') || ''
      const label = (el.textContent || '').replace(/\s+/g, ' ').trim()
      if (/^https?:\/\//i.test(href) && label && label !== href) out += ` (${href})`
    } else if (tag === 'TD' || tag === 'TH') {
      out += ' '
    }
    if (block) out += '\n'
  }
  walk(body)

  return out
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0\u200b-\u200d\ufeff]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const el = document.createElement('textarea')
      el.value = text
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(el)
      return ok
    } catch {
      return false
    }
  }
}

/**
 * 模糊匹配：先按空格拆分关键词，每个词都需命中。
 * 单个词优先连续子串匹配（越靠前得分越高），否则退化为按顺序的跳字匹配（如 "sf127" 命中 "sunny-fox-127"）。
 * 返回命中的字符下标与得分；不匹配返回 null。
 */
export function fuzzyMatch(text: string, query: string): { indices: number[]; score: number } | null {
  const source = text.toLowerCase()
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return { indices: [], score: 0 }

  const hits = new Set<number>()
  let score = 0

  for (const token of tokens) {
    const at = source.indexOf(token)
    if (at !== -1) {
      for (let i = 0; i < token.length; i++) hits.add(at + i)
      score += 100 - Math.min(at, 50) + (at === 0 ? 20 : 0)
      continue
    }

    // 跳字匹配：字符按顺序出现即可
    const found: number[] = []
    let from = 0
    for (const ch of token) {
      const idx = source.indexOf(ch, from)
      if (idx === -1) return null
      found.push(idx)
      from = idx + 1
    }
    found.forEach((i) => hits.add(i))
    const span = found[found.length - 1] - found[0] + 1
    score += Math.max(1, 40 - (span - token.length))
  }

  return { indices: [...hits].sort((a, b) => a - b), score }
}

const SQUIRCLE_GRADIENTS = [
  'bg-gradient-to-br from-sky-500/18 via-blue-500/14 to-indigo-500/20 text-blue-700 ring-1 ring-blue-500/20 dark:from-sky-400/22 dark:to-indigo-500/25 dark:text-sky-200 dark:ring-sky-400/25',
  'bg-gradient-to-br from-emerald-500/18 via-teal-500/14 to-cyan-500/20 text-emerald-700 ring-1 ring-emerald-500/20 dark:from-emerald-400/22 dark:to-teal-500/25 dark:text-emerald-200 dark:ring-emerald-400/25',
  'bg-gradient-to-br from-violet-500/18 via-purple-500/14 to-fuchsia-500/18 text-violet-700 ring-1 ring-violet-500/20 dark:from-violet-400/22 dark:to-purple-500/25 dark:text-violet-200 dark:ring-violet-400/25',
  'bg-gradient-to-br from-amber-500/20 via-orange-500/14 to-yellow-500/18 text-amber-800 ring-1 ring-amber-500/22 dark:from-amber-400/22 dark:to-orange-500/24 dark:text-amber-200 dark:ring-amber-400/25',
  'bg-gradient-to-br from-rose-500/18 via-pink-500/14 to-orange-500/16 text-rose-700 ring-1 ring-rose-500/20 dark:from-rose-400/22 dark:to-pink-500/24 dark:text-rose-200 dark:ring-rose-400/25',
  'bg-gradient-to-br from-cyan-500/18 via-sky-500/14 to-blue-500/18 text-cyan-800 ring-1 ring-cyan-500/20 dark:from-cyan-400/22 dark:to-sky-500/24 dark:text-cyan-200 dark:ring-cyan-400/25',
]

export function getMailboxSquircleTone(seed?: string | null): string {
  const str = seed || 'k'
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0
  }
  return SQUIRCLE_GRADIENTS[Math.abs(hash) % SQUIRCLE_GRADIENTS.length]
}

/**
 * 提取智能双字母邮箱缩写：
 * - "sunny-fox-127" -> "SF"
 * - "neat-wren-005" -> "NW"
 * - "swift-9962"    -> "SW"
 * - "admin"         -> "AD"
 */
export function getMailboxMonogram(localPart?: string | null): string {
  const clean = (localPart || '').trim()
  if (!clean) return '?'
  const alphaSegments = clean
    .split(/[-._+]+/)
    .map((s) => s.replace(/[^a-zA-Z]/g, ''))
    .filter(Boolean)
  if (alphaSegments.length >= 2) {
    return (alphaSegments[0][0] + alphaSegments[1][0]).toUpperCase()
  }
  if (alphaSegments.length === 1 && alphaSegments[0].length >= 2) {
    return alphaSegments[0].slice(0, 2).toUpperCase()
  }
  return clean.slice(0, 2).toUpperCase()
}

export function getRemainingProgress(
  expireTime?: string | null,
  createTime?: string | null
): {
  percent: number
  tone: 'healthy' | 'warning' | 'urgent' | 'expired'
} | null {
  if (!expireTime) return null
  const exp = dayjs.utc(expireTime)
  if (!exp.isValid()) return null
  const now = dayjs.utc()
  const remSec = exp.diff(now, 'second')
  if (remSec <= 0) {
    return { percent: 100, tone: 'expired' }
  }

  let totalSec = 0
  if (createTime) {
    const crt = dayjs.utc(createTime)
    if (crt.isValid()) {
      const span = exp.diff(crt, 'second')
      if (span > 0 && remSec <= span) {
        totalSec = span
      }
    }
  }
  if (!totalSec) {
    if (remSec <= 3600) totalSec = 3600
    else if (remSec <= 86400) totalSec = 86400
    else totalSec = 7 * 86400
  }

  const percent = Math.max(5, Math.min(100, Math.round((remSec / totalSec) * 100)))
  const tone =
    remSec < 900 ? 'urgent' : remSec < 7200 ? 'warning' : 'healthy'
  return { percent, tone }
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}
