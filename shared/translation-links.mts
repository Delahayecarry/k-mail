type TextPart = { text: string; url?: string }

// 链接可包含成对的括号（如维基词条、IPv6）。仅移除末尾多出的右括号和句末标点。
function trimLink(raw: string): string {
  const opening: Record<string, string> = { ')': '(', ']': '[', '}': '{' }
  let end = raw.length
  const extra = new Map<string, number>()
  while (end) {
    const char = raw[end - 1]
    if (opening[char]) {
      if (!extra.has(char)) {
        let count = 0
        for (const c of raw) count += c === char ? 1 : c === opening[char] ? -1 : 0
        extra.set(char, count)
      }
      const remaining = extra.get(char)!
      if (remaining <= 0) break
      extra.set(char, remaining - 1)
    } else if (!".,;:!?'…".includes(char)) break
    end--
  }
  return raw.slice(0, end)
}

/** 只切分，不解码、规范化或改写参数。URL 段仍须校验后才能在译文中点击。 */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = []
  let cursor = 0
  for (const match of text.matchAll(/https?:\/\/[^\s<>"“”‘’、。，；！？：（）【】《》「」『』]+/gi)) {
    const url = trimLink(match[0])
    if (url.endsWith('://')) continue
    if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index) })
    parts.push({ text: url, url })
    cursor = match.index + url.length
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) })
  return parts
}
