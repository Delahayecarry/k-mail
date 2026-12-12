import assert from 'node:assert/strict'
import test from 'node:test'
import { createPageLoader } from '../src/components/admin/page-loader.ts'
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
  await assert.rejects(loader.load(), /offline/)
  assert.equal((await loader.load()).default, 'ready')
  assert.equal(calls, 2)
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
