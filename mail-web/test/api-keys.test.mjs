import assert from 'node:assert/strict'
import test from 'node:test'
import {
  API_KEY_SCOPES, applyPreset, changeScopes, curlExample, groups, keyActions, keyStatus, preflight, presets,
} from '../src/components/admin/api-keys/model.ts'

test('跨组使用权限模板只替换目标组，保留其他组的模板及手动勾选', () => {
  const lookup = applyPreset(presets.readOnly, 'inviteLookup')
  const both = changeScopes(lookup, ['reg-key:add'], true)
  assert.deepEqual(both, ['account:query', 'email:query', 'reg-key:query', 'reg-key:history', 'reg-key:add'])
  const send = applyPreset(both, 'sendOnly')
  assert.deepEqual(send, ['email:send', 'reg-key:query', 'reg-key:history', 'reg-key:add'])
  assert.deepEqual(applyPreset(send, 'inviteLookup'), ['email:send', 'reg-key:query', 'reg-key:history'])
})

test('从只读模板全选我的邮箱，再选用户管理、清空用户管理，仍保留全部 7 项邮箱权限', () => {
  const mail = groups.find(group => group.id === 'mail').scopes
  const users = groups.find(group => group.id === 'users').scopes
  const personal = changeScopes(presets.readOnly, mail, true)
  const both = changeScopes(personal, users, true)
  assert.equal(both.length, 12)
  assert.ok(both.includes('user:batch-add'))
  const back = changeScopes(both, users, false)
  assert.equal(back.length, 7)
  assert.deepEqual(back, personal)
  assert.deepEqual(changeScopes(back, mail, false), [])
  assert.deepEqual(presets.readOnly, ['account:query', 'email:query'])
})

test('全选后单独排除全站邮件，预检仍允许读个人邮件，禁用、过期和撤销优先于权限', () => {
  const all = changeScopes([], API_KEY_SCOPES, true)
  assert.equal(all.length, 19)
  const key = {
    scopes: changeScopes(all, groups.find(g => g.id === 'allMail').scopes, false),
    paused: false, expiresAt: null, revokedAt: null,
  }
  assert.equal(preflight(key, 'email:query'), 200)
  assert.equal(preflight(key, 'all-email:query'), 403)
  assert.equal(preflight(key, 'all-email:search'), 403)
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

test('历史接口单独授权，接入示例使用 API 密钥且不指定角色', () => {
  const key = { scopes: ['user:add', 'all-email:query'], paused: false, expiresAt: null, revokedAt: null }
  assert.equal(preflight(key, 'user:batch-add'), 403)
  assert.equal(preflight(key, 'all-email:search'), 403)
  const example = curlExample('/api', 'user:batch-add')
  assert.match(example, /POST '\/api\/public\/addUser'/)
  assert.match(example, /"list":\[/)
  assert.doesNotMatch(example, /roleName/)
  assert.match(curlExample('/api', 'all-email:search'), /POST '\/api\/public\/emailList'/)
})
