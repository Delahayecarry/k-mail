import type { AccountItem } from '@/lib/api'
import type { MailboxLayoutPref } from '@/lib/preferences'

export interface MailboxMatch {
  acc: AccountItem
  hits: Set<number> | null
}

export interface MailboxGroup {
  key: string
  domain?: string
  items: MailboxMatch[]
}

export function splitEmailAddress(email: string) {
  const at = email.lastIndexOf('@')
  return at < 0 ? { local: email, domain: '' } : { local: email.slice(0, at), domain: email.slice(at) }
}

// 只重排展示用的副本，保留服务端游标顺序。搜索时以匹配度决定首项和分组顺序。
export function groupMailboxes(
  items: MailboxMatch[],
  layout: MailboxLayoutPref,
  isPrimary: (acc: AccountItem) => boolean,
  searching: boolean
): MailboxGroup[] {
  if (!items.length) return []
  if (searching && layout === 'pinned') return [{ key: 'matches', items }]

  const pinned: MailboxMatch[] = []
  const others: MailboxMatch[] = []
  if (!searching) {
    for (const item of items) {
      if (isPrimary(item.acc)) pinned.unshift(item)
      else if (item.acc.sort > 0) pinned.push(item)
      else others.push(item)
    }
  }
  if (layout === 'pinned') {
    return [{ key: 'pinned', items: pinned }, { key: 'others', items: others }].filter(g => g.items.length)
  }

  const groups = new Map<string, MailboxGroup>()
  for (const item of searching ? items : [...pinned, ...others]) {
    const domain = splitEmailAddress(item.acc.email).domain.toLowerCase()
    let group = groups.get(domain)
    if (!group) {
      group = { key: domain, domain, items: [] }
      groups.set(domain, group)
    }
    group.items.push(item)
  }
  return [...groups.values()]
}
