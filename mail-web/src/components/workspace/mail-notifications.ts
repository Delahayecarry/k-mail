import type { EmailItem } from '@/lib/api'

// 推送和列表请求可能乱序到达。只有收到推送的邮件才能从普通列表中补发通知。
export function createMailNotifications() {
  const pending = new Set<number>()
  const shown = new Set<number>()

  function expect(id: number) {
    if (!id || shown.has(id)) return
    pending.add(id)
    // 与右下角同时可见的卡片数一致，避免断线恢复时堆积大量通知。
    if (pending.size > 3) pending.delete(pending.values().next().value!)
  }

  // 列表按新到旧排列。先显示较早的卡片，最新的一封留在最前面。
  function take(items: EmailItem[], live = false) {
    if (live && items.length) expect(items[0].emailId)
    if (!pending.size) return []
    const result: EmailItem[] = []
    for (const item of items) {
      if (!pending.delete(item.emailId)) continue
      shown.add(item.emailId)
      if (shown.size > 100) shown.delete(shown.values().next().value!)
      result.push(item)
      if (!pending.size) break
    }
    return result.reverse()
  }

  return { expect, take }
}
