import assert from 'node:assert/strict'
import test from 'node:test'
import { createPageLoader, PageImportError } from '../src/components/admin/page-loader.ts'
import { hasDeploymentChanged, reservePageReload } from '../src/components/admin/page-version.ts'
import {
  cacheSettingsPreview,
  clearSettingsPreview,
  readSettingsPreview,
} from '../src/components/admin/sys-settings/preview.ts'

test('空闲预载、悬停和进入页面共用一次加载，完成后可直接渲染', async () => {
  const { promise, resolve } = Promise.withResolvers()
  let calls = 0
  const loader = createPageLoader(() => {
    calls++
    return promise
  })
  loader.preload()
  loader.preload()
  const active = loader.load()
  assert.equal(loader.ready, undefined)
  const Page = () => null
  resolve({ default: Page })
  assert.equal((await active).default, Page)
  assert.equal(loader.ready, Page)
  loader.preload()
  assert.equal(calls, 1)
})

test('预载失败后允许重新请求模块', async () => {
  let calls = 0
  const loader = createPageLoader(async () => {
    if (++calls === 1) throw new Error('offline')
    return { default: 'ready' }
  })
  loader.preload()
  await assert.rejects(loader.load(), { constructor: PageImportError, message: 'offline' })
  assert.equal((await loader.load()).default, 'ready')
  assert.equal(calls, 2)
})

test('只在成功拿到不同的构建版本时恢复页面，断网、缺失和 HTML 回退都不刷新', async t => {
  const current = '2026-01-01T12:00:00.000Z'
  const next = '2026-01-01T12:30:00.000Z'
  const signal = new AbortController().signal
  const replies = [
    Response.json({ buildTime: next }),
    Response.json({ buildTime: current }),
    Response.json({ buildTime: next }, { status: 404 }),
    new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }),
    Response.json({ buildTime: 'invalid' }),
  ]
  const request = t.mock.method(globalThis, 'fetch', async () => {
    if (!replies.length) throw new TypeError('offline')
    return replies.shift()
  })
  assert.equal(await hasDeploymentChanged('', signal), false)
  assert.equal(request.mock.callCount(), 0)
  assert.equal(await hasDeploymentChanged(current, signal), true)
  assert.deepEqual(request.mock.calls[0].arguments, ['/app-version.json', { cache: 'no-store', signal }])
  for (let i = 0; i < 5; i++) assert.equal(await hasDeploymentChanged(current, signal), false)
})

test('自动恢复有冷却时间，拒绝 sessionStorage 时保留手动刷新', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 })
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else delete globalThis.sessionStorage
  })
  const entries = new Map()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: { getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value) },
  })
  assert.equal(reservePageReload(), true)
  assert.equal(reservePageReload(), false)
  t.mock.timers.tick(60_000)
  assert.equal(reservePageReload(), true)
  Object.defineProperty(globalThis, 'sessionStorage', { get() { throw new Error('denied') } })
  assert.equal(reservePageReload(), false)
})

test('预览仅属于当前登录，保存后失效，超过 30 秒不再读取', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const user = { userId: 1 }
  cacheSettingsPreview(user, { title: 'first' })
  assert.equal(readSettingsPreview(user).title, 'first')
  assert.equal(readSettingsPreview({ userId: 1 }), null)
  clearSettingsPreview(user)
  assert.equal(readSettingsPreview(user), null)
  cacheSettingsPreview(user, { title: 'second' })
  t.mock.timers.tick(30_000)
  assert.equal(readSettingsPreview(user), null)
})

test('预览保留发件域名和服务商状态，清除凭据且不修改原始设置', () => {
  const user = {}
  const settings = {
    githubClientSecret: 'sensitive', linuxdoClientSecret: 'sensitive', googleClientSecret: 'sensitive',
    webhookUrl: 'sensitive', webhookSecret: 'sensitive', tgBotToken: 'sensitive', secretKey: 'sensitive',
    s3SecretKey: 'sensitive', s3AccessKey: 'sensitive',
    translateProviders: [{ name: 'test', apiKey: 'sensitive' }],
    resendTokens: { 'a.example': 'sensitive' },
    sendflareTokens: { 'b.example': 'sensitive' },
  }
  const original = structuredClone(settings)
  cacheSettingsPreview(user, settings)
  const preview = readSettingsPreview(user)
  assert.doesNotMatch(JSON.stringify(preview), /sensitive/)
  assert.deepEqual(Object.keys(preview.resendTokens), ['a.example'])
  assert.deepEqual(Object.keys(preview.sendflareTokens), ['b.example'])
  assert.equal(preview.translateProviders[0].name, 'test')
  assert.deepEqual(settings, original)
})
