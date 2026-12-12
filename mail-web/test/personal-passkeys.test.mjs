import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canRemovePasskey, loginWithPasskey, ownerPasskeyOrigin, ownerSetupStep, passkeyAvailability,
  rememberPasskeyVerification, verificationMethods,
} from '../src/components/auth/passkeys.ts'
import {
  startReauthorization, captureReauthorization, takeReauthorization, consumeOAuthCallback,
} from '../src/components/auth/oauth.ts'

test('站点不支持通行密钥时禁用操作，不展示开发环境提示', t => {
  setup(t)
  for (const lang of ['zh', 'en']) {
    window.isSecureContext = false
    assert.deepEqual(passkeyAvailability(lang), { available: false, hint: null })
    window.isSecureContext = true
    window.location = new URL('http://127.0.0.1:3001')
    assert.deepEqual(passkeyAvailability(lang), { available: false, hint: null })
  }
})

const retryOptions = {
  challenge: 'second', userVerification: 'required', allowCredentials: [{ id: 'original', type: 'public-key' }],
}
const signedIn = { token: 'valid-token' }

function signIn({ responses = [signedIn], initial, cancel, switchAt, retryId = 'original' } = {}) {
  const calls = []
  const api = {
    async loginOptions(level) {
      calls.push(['options', level])
      return { challenge: 'first', userVerification: initial ?? level }
    },
    async login(proof, level) {
      calls.push(['login', proof.challenge, level])
      return responses.shift()
    },
  }
  const run = () => loginWithPasskey('zh', api, () => calls.length !== switchAt, async (_, options) => {
    calls.push(['prompt', options.challenge, options.userVerification])
    if (options.challenge === cancel) return null
    return { challenge: options.challenge, response: { id: options.challenge === 'first' ? 'original' : retryId } }
  })
  return { calls, run }
}

test('默认请求 preferred，按服务端实际下发的级别提交，兼容旧版 required', async t => {
  setup(t)
  for (const level of ['preferred', 'required']) {
    const { calls, run } = signIn({ initial: level })
    assert.equal(await run(), signedIn.token)
    assert.deepEqual(calls, [['options', 'preferred'], ['prompt', 'first', level], ['login', 'first', level]])
  }
})

test('仅记住强验证偏好，切换普通用户时清除，存储不可用时仍可登录', async t => {
  setup(t)
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } })
  rememberPasskeyVerification(true)
  assert.deepEqual([...values.values()], ['1'])
  const owner = signIn()
  assert.equal(await owner.run(), signedIn.token)
  assert.deepEqual(owner.calls[0], ['options', 'required'])
  rememberPasskeyVerification(false)
  assert.equal(values.size, 0)
  const member = signIn()
  assert.equal(await member.run(), signedIn.token)
  assert.deepEqual(member.calls[0], ['options', 'preferred'])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked') } })
  rememberPasskeyVerification(true)
  const fallback = signIn()
  assert.equal(await fallback.run(), signedIn.token)
  assert.deepEqual(fallback.calls[0], ['options', 'preferred'])
})

test('站长缺少用户验证时沿用原凭证，使用服务端返回的新挑战且仅追加一次验证', async t => {
  setup(t)
  const { calls, run } = signIn({ responses: [{ retryOptions }, signedIn] })
  assert.equal(await run(), signedIn.token)
  assert.deepEqual(calls, [
    ['options', 'preferred'], ['prompt', 'first', 'preferred'], ['login', 'first', 'preferred'],
    ['prompt', 'second', 'required'], ['login', 'second', 'required'],
  ])
  const repeat = signIn({ responses: [{ retryOptions }, { retryOptions }] })
  await assert.rejects(repeat.run(), /登录失败/)
  assert.deepEqual(repeat.calls, calls)
})

test('拒绝无效令牌、错误的重试请求和切换凭证', async t => {
  setup(t)
  for (const result of [null, {}, { token: ' ' }, { token: 42 },
    { retryOptions: { ...retryOptions, userVerification: 'preferred' } },
    { retryOptions: { ...retryOptions, challenge: 'first' } },
    { retryOptions: { ...retryOptions, allowCredentials: [] } },
    { retryOptions: { ...retryOptions, allowCredentials: [{ id: 'other' }] } },
  ]) {
    const { run, calls } = signIn({ responses: [result] })
    await assert.rejects(run(), /登录失败/)
    assert.equal(calls.length, 3)
  }
  const required = signIn({ initial: 'required', responses: [{ retryOptions }] })
  await assert.rejects(required.run(), /登录失败/)
  assert.equal(required.calls.length, 3)
  const changed = signIn({ responses: [{ retryOptions }], retryId: 'other' })
  await assert.rejects(changed.run(), /登录失败/)
  assert.equal(changed.calls.length, 4)
})

test('任一轮取消或等待期间切换会话都会立即结束，不提交后续签名或返回令牌', async t => {
  setup(t)
  for (const [cancel, count] of [['first', 2], ['second', 4]]) {
    const { run, calls } = signIn({ cancel, responses: [{ retryOptions }, signedIn] })
    assert.equal(await run(), null)
    assert.equal(calls.length, count)
  }
  for (let switchAt = 1; switchAt <= 5; switchAt++) {
    const { run, calls } = signIn({ switchAt, responses: [{ retryOptions }, signedIn] })
    assert.equal(await run(), null)
    assert.equal(calls.length, switchAt)
  }
})

test('普通用户移除时不能用目标密钥自证，可选原密码或已绑定的 OAuth', () => {
  const keys = { list: [{ passkeyId: 'a' }], providers: ['github'] }
  const methods = (action, owner = false, available = true) => verificationMethods(action, keys, owner, available)
  assert.deepEqual(methods({ action: 'remove', passkeyId: 'a' }), ['github', 'password'])
  assert.deepEqual(methods({ action: 'password' }), ['passkey', 'github', 'password'])
  assert.deepEqual(methods({ action: 'add', name: 'backup' }, false, false), ['github', 'password'])
  keys.list.push({ passkeyId: 'b' })
  assert.deepEqual(methods({ action: 'remove', passkeyId: 'a' }), ['passkey', 'github', 'password'])
})

const origin = 'https://mail.example.com'
const login = { passkeyId: 'login', scope: 'login', origin, lastLoginAt: 1 }
const legacy = { passkeyId: 'legacy', scope: 'legacy', origin }
const owner = { passkeyId: 'owner', scope: 'owner', origin, lastLoginAt: 1 }
const backup = { ...owner, passkeyId: 'backup', lastLoginAt: null }

test('站长有旧 API 凭证先迁移，仅有登录凭证先启用，其他来源的凭证不能视作首次绑定', () => {
  assert.equal(ownerSetupStep([], origin), 'initial')
  assert.equal(ownerSetupStep([login], origin), 'enable')
  assert.equal(ownerSetupStep([login, legacy], origin), 'migrate')
  assert.equal(ownerSetupStep([login, legacy, owner], origin), 'ready')
  assert.equal(ownerSetupStep([owner], 'https://another.example.com'), 'otherSite')
  assert.equal(ownerSetupStep([login, { ...legacy, origin: 'https://another.example.com' }], origin), 'otherSite')
  assert.equal(ownerPasskeyOrigin([login, { ...legacy, origin: 'https://another.example.com' }]), 'https://another.example.com')
  assert.equal(ownerSetupStep([login], 'https://another.example.com'), 'otherSite')
})

test('站长首次绑定用当前密码，已有凭证不可退回密码或 OAuth 授权敏感操作', () => {
  const options = (list, action, available = true) => verificationMethods(action, { list, providers: ['google'] }, true, available, origin)
  for (const action of [{ action: 'password' }, { action: 'add', name: 'Backup' }]) {
    assert.deepEqual(options([], action), ['password'])
    for (const keys of [[login], [legacy], [legacy, login], [{ ...owner, origin: 'https://another.example.com' }]]) {
      assert.deepEqual(options(keys, action), [])
    }
    assert.deepEqual(options([owner], action), ['passkey'])
    assert.deepEqual(options([owner], action, false), [])
  }
  assert.deepEqual(options([owner, login], { action: 'remove', passkeyId: owner.passkeyId }), [])
  assert.deepEqual(options([owner, backup], { action: 'remove', passkeyId: owner.passkeyId }), ['passkey'])
})

test('防止站长移除最后一把授权凭证，关闭密码后保留成功登录过的凭证', () => {
  assert.equal(canRemovePasskey(legacy, [owner, legacy], true, false), false)
  assert.equal(canRemovePasskey(owner, [owner, login, legacy], true, false), false)
  assert.equal(canRemovePasskey(owner, [owner, backup], true, false), true)
  assert.equal(canRemovePasskey(owner, [owner, backup], true, true), false)
  assert.equal(canRemovePasskey(backup, [owner, backup], true, true), true)
  assert.equal(canRemovePasskey(login, [login], false, true), false)
  assert.equal(canRemovePasskey(login, [login], false, false), true)
})

function setup(t) {
  const original = ['window', 'localStorage', 'sessionStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  const values = new Map()
  const storage = {
    setItem(key, value) { values.set(key, value) },
    getItem(key) { return values.get(key) ?? null },
    removeItem(key) { values.delete(key) },
  }
  let token = 'session-secret-1'
  const location = { origin: 'https://mail.example.com', pathname: '/', search: '' }
  const history = { replaceState(_, __, url) { Object.assign(location, { pathname: '/', search: '', href: url }) } }
  for (const [name, value] of Object.entries({
    localStorage: { getItem: key => key === 'token' ? token : null }, sessionStorage: storage, window: { location, history },
  })) Object.defineProperty(globalThis, name, { configurable: true, value })
  t.after(() => {
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  })
  const action = { action: 'add', name: 'Personal' }
  async function start() {
    await startReauthorization('github', { githubClientId: 'public' }, 1, action)
    const url = new URL(location.href)
    assert.equal(url.searchParams.get('redirect_uri'), 'https://mail.example.com/login')
    assert.equal(url.hostname, 'github.com')
    assert.ok(![...values.values()].join('').includes(token))
    return url.searchParams.get('state')
  }
  function callback(state) {
    location.pathname = '/login'
    location.search = '?code=oauth-code&state=' + state
    captureReauthorization()
    assert.equal(location.href, '/#/account?tab=profile')
    assert.equal(consumeOAuthCallback(), null)
    assert.equal(values.size, 0)
  }
  return { start, callback, rotate() { token = 'changed-session' }, action, values }
}

test('重新授权状态随机且单次有效，清理授权码后返回账户与安全，不进入普通登录', async t => {
  const { start, callback, action } = setup(t)
  const first = await start()
  const second = await start()
  assert.notEqual(first, second)
  callback(second)
  assert.deepEqual(await takeReauthorization(1), {
    action, oauth: { provider: 'github', code: 'oauth-code', redirectUri: 'https://mail.example.com/login' },
  })
  assert.equal(await takeReauthorization(1), undefined)
  callback(second)
  assert.equal(await takeReauthorization(1), null)
})

test('重新授权拒绝不匹配的 state、账号、会话及已修改的操作', async t => {
  const { start, callback, rotate, values } = setup(t)
  callback((await start()) + '-mismatch')
  assert.equal(await takeReauthorization(1), null)
  callback(await start())
  assert.equal(await takeReauthorization(2), null)
  const state = await start()
  for (const [key, value] of values) values.set(key, value.replace('Personal', 'Edited'))
  callback(state)
  assert.equal(await takeReauthorization(1), null)
  callback(await start())
  rotate()
  assert.equal(await takeReauthorization(1), null)
})

test('重新授权超过五分钟后不可继续', async t => {
  const { start, callback } = setup(t)
  callback(await start())
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 5 * 60_000 + 1)
  assert.equal(await takeReauthorization(1), null)
})
