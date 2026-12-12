import assert from 'node:assert/strict'
import test from 'node:test'
import { ownerPasskeyState } from '../src/components/admin/api-keys/model.ts'

const origin = 'https://mail.example.com'
const elsewhere = 'https://office.example.com'

test('已有旧版或仅登录凭证时引导确认，只有零凭证才提示添加', () => {
  assert.deepEqual(ownerPasskeyState([], origin), { kind: 'initial' })
  assert.deepEqual(ownerPasskeyState([{ origin, scope: 'login' }], origin), { kind: 'enable' })
  assert.deepEqual(ownerPasskeyState([{ origin, scope: 'legacy' }], origin), { kind: 'migrate' })
})

test('API 密钥页只统计本站已启用敏感操作的凭证，切换站点不要求重复绑定', () => {
  const credentials = [
    { origin, scope: 'owner' }, { origin, scope: 'login' },
    { origin, scope: 'legacy' }, { origin, scope: 'owner' },
  ]
  assert.deepEqual(ownerPasskeyState(credentials, origin), { kind: 'ready', count: 2 })
  assert.deepEqual(ownerPasskeyState(credentials, elsewhere), { kind: 'otherSite', origin })
  assert.deepEqual(ownerPasskeyState([...credentials, { origin: elsewhere, scope: 'owner' }], elsewhere),
    { kind: 'ready', count: 1 })
  assert.deepEqual(ownerPasskeyState([{ origin: elsewhere, scope: 'login' }, ...credentials], elsewhere),
    { kind: 'otherSite', origin })
})
