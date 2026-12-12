import assert from 'node:assert/strict'
import test from 'node:test'
import { creationDomains, limitedQuota, sendingQuota } from '../src/components/workspace/limits.ts'

test('创建邮箱只展示角色可用的站点域名，精确匹配并保留站点顺序', () => {
  const site = ['@blocked.test', '@one.test', '@sub.one.test', '@two.test']
  assert.deepEqual(creationDomains(site, 'TWO.test,one.test,removed.test'), ['@one.test', '@two.test'])
  assert.deepEqual(creationDomains(site, 'removed.test'), [])
  assert.deepEqual(creationDomains(site, ''), site)
  assert.deepEqual(creationDomains(site), site)
})

test('邮箱不限量与额度耗尽不同，调低上限后余量不会为负', () => {
  assert.equal(limitedQuota(4, 0), null)
  assert.equal(limitedQuota(4, 5).remaining, 1)
  assert.equal(limitedQuota(4, 2).remaining, 0)
})

test('每日和累计发信都计入登录后新增的用量，仅限站内和禁发不沿用旧额度', () => {
  const user = { sendCount: '3', role: { sendType: 'day', sendCount: 8 } }
  assert.deepEqual(sendingQuota(user, 2), { daily: true, used: 5, limit: 8, remaining: 3 })
  user.role.sendType = 'count'
  assert.equal(sendingQuota(user, 5).remaining, 0)
  assert.equal(sendingQuota(user, 5).daily, false)
  for (const sendType of ['internal', 'ban']) {
    user.role.sendType = sendType
    assert.equal(sendingQuota(user, 2), null)
  }
})
