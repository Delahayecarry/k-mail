import assert from 'node:assert/strict'
import test from 'node:test'
import { groupMailboxes, splitEmailAddress } from '../src/components/workspace/mailbox-groups.ts'

const item = (accountId, email, sort = 0) => ({ acc: { accountId, email, sort }, hits: null })
const primary = acc => acc.accountId === 1
const ids = groups => groups.map(group => group.items.map(({ acc }) => acc.accountId))
const entries = [
  item(5, 'new@two.example'),
  item(1, 'admin@one.example'),
  item(4, 'dabing@TWO.example', 7),
  item(3, 'test@one.example', 7),
  item(2, 'dabing@one.example'),
]

test('侧栏布局兼容旧设置，切换后重新打开仍生效，非法值和重置恢复双行', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  const saved = new Map([['kmail_ui_prefs_v1', JSON.stringify({ mailboxRailWidth: 272 })]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
      removeItem: key => saved.delete(key),
    },
  })
  const initial = await import('../src/lib/preferences.ts?old')
  assert.equal(initial.getUiPreferences().mailboxLayout, 'pinned')
  initial.updateUiPreferences({ mailboxLayout: 'domain' })
  const reopened = await import('../src/lib/preferences.ts?reopened')
  assert.equal(reopened.getUiPreferences().mailboxLayout, 'domain')
  assert.equal(reopened.getUiPreferences().mailboxRailWidth, 272)
  reopened.updateUiPreferences({ mailboxLayout: 'unknown' })
  assert.equal(reopened.getUiPreferences().mailboxLayout, 'pinned')
  reopened.updateUiPreferences({ mailboxLayout: 'domain' })
  reopened.resetUiPreferences()
  assert.equal(reopened.getUiPreferences().mailboxLayout, 'pinned')
})

test('双行布局固定主邮箱，保留同批置顶顺序且不更改原始分页数据', () => {
  const before = structuredClone(entries)
  const groups = groupMailboxes(entries, 'pinned', primary, false)
  assert.deepEqual(groups.map(g => g.key), ['pinned', 'others'])
  assert.deepEqual(ids(groups), [[1, 4, 3], [5, 2]])
  assert.deepEqual(entries, before)
})

test('紧凑布局按域名分组，域名大小写不敏感，同名前缀保持独立，组内置顶靠前', () => {
  const groups = groupMailboxes(entries, 'domain', primary, false)
  assert.deepEqual(groups.map(g => g.domain), ['@one.example', '@two.example'])
  assert.deepEqual(ids(groups), [[1, 3, 2], [4, 5]])
  assert.deepEqual(splitEmailAddress('hello+tag@sub.example'), { local: 'hello+tag', domain: '@sub.example' })
})

test('按匹配度搜索时，两种布局的第一行均为首个匹配项，保留高亮信息', () => {
  const first = { ...entries[4], hits: new Set([0, 1, 2]) }
  const hits = [first, entries[2], entries[1]]
  for (const layout of ['pinned', 'domain']) {
    const groups = groupMailboxes(hits, layout, primary, true)
    assert.equal(groups[0].items[0], first)
    assert.equal(groups.flatMap(g => g.items).length, 3)
  }
})

test('不同页同一域名合并，空分组不占位', () => {
  const page = Array.from({ length: 130 }, (_, i) => item(i + 10, 'm' + i + '@d' + (i % 4) + '.example'))
  assert.deepEqual(groupMailboxes(page, 'domain', primary, false).map(g => g.items.length), [33, 33, 32, 32])
  assert.deepEqual(groupMailboxes(page, 'pinned', primary, false).map(g => g.key), ['others'])
  assert.deepEqual(groupMailboxes([], 'domain', primary, true), [])
})
