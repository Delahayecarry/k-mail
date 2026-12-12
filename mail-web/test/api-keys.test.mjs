import assert from 'node:assert/strict'
import test from 'node:test'
import {
  API_KEY_SCOPES, changeScopes, groups, keyActions, keyStatus, preflight, presets,
} from '../src/components/admin/api-keys/model.ts'

test('从只读模板全选我的邮箱，再选用户管理、清空用户管理，仍保留全部 7 项邮箱权限', () => {
  const mail = groups.find(group => group.id === 'mail').scopes
  const users = groups.find(group => group.id === 'users').scopes
  const personal = changeScopes(presets.readOnly, mail, true)
  const both = changeScopes(personal, users, true)
  assert.equal(both.length, 11)
  const back = changeScopes(both, users, false)
  assert.equal(back.length, 7)
  assert.deepEqual(back, personal)
  assert.deepEqual(changeScopes(back, mail, false), [])
  assert.deepEqual(presets.readOnly, ['account:query', 'email:query'])
})

test('全选后单独排除全站邮件，预检仍允许读个人邮件，禁用、过期和撤销优先于权限', () => {
  const all = changeScopes([], API_KEY_SCOPES, true)
  assert.equal(all.length, 17)
  const key = {
    scopes: changeScopes(all, groups.find(g => g.id === 'allMail').scopes, false),
    paused: false, expiresAt: null, revokedAt: null,
  }
  assert.equal(preflight(key, 'email:query'), 200)
  assert.equal(preflight(key, 'all-email:query'), 403)
  key.paused = true
  assert.equal(preflight(key, 'email:query'), 401)
  assert.ok(keyActions(key).includes('resume'))
  key.expiresAt = Date.now()
  assert.equal(keyStatus(key), 'expired')
  assert.ok(!keyActions(key).includes('resume'))
  key.revokedAt = Date.now()
  assert.equal(keyStatus(key), 'revoked')
  assert.ok(!keyActions(key).includes('rotate'))
})
