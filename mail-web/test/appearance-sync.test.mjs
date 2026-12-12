import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { APPEARANCE_OPTIONS, isAppearance } from '../../shared/appearance.mts'

const saved = new Map()
const browser = new EventTarget()
for (const [key, value] of Object.entries({
  window: browser,
  localStorage: {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key),
  },
})) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, value })
  after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  })
}

const {
  ACCENT_SWATCHES, GRADIENT_THEMES, DEFAULT_THEME_MODE, getAppearance, getUiPreferences,
  resetUiPreferences, selectColorTheme, setThemeMode, updateUiPreferences,
} = await import('../src/lib/preferences.ts')
const { syncAppearance } = await import('../src/lib/appearance-sync.ts')
const defaults = getAppearance()
const custom = {
  mode: 'system', darkColorTheme: 'githubDark', lightColorTheme: 'githubLight', accentColor: 'theme',
  visualStyle: 'crispStudio', ambientGlow: false, glassIntensity: 'deep', uiDensity: 'compact',
  fontScale: 'large', readerTheme: 'lightPaper',
}

function storageChanged(key) {
  browser.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea: localStorage }))
}

beforeEach(() => {
  saved.clear()
  storageChanged(null)
})

function connect(t, appearance, { userId = 1, current = () => true, save = value => value } = {}) {
  const writes = []
  const error = t.mock.fn()
  const sync = syncAppearance({ userId, appearance }, current, async (value, initial) => {
    writes.push({ value, initial })
    return save(value, initial)
  }, error)
  t.after(sync.stop)
  return { ...sync, writes, error }
}

test('可同步的深浅主题与强调色和界面选项一致', () => {
  for (const mode of ['light', 'dark']) {
    const ids = GRADIENT_THEMES.filter(theme => theme.mode === mode).map(theme => theme.id)
    assert.deepEqual(new Set(APPEARANCE_OPTIONS[mode + 'ColorTheme']), new Set(ids))
  }
  assert.deepEqual(new Set(APPEARANCE_OPTIONS.accentColor), new Set(ACCENT_SWATCHES.map(item => item.id)))
  assert.equal(isAppearance(defaults), true)
})

test('首次迁移旧浏览器的自定义外观，保留跟随系统和主题原色，不上传本机布局', async t => {
  const { mode, ...prefs } = custom
  saved.set('kmail_theme', mode)
  saved.set('kmail_ui_prefs_v1', JSON.stringify({ ...prefs, mailSplitWidth: 450, translateMode: 'bilingual' }))
  storageChanged('kmail_ui_prefs_v1')
  const sync = connect(t, null)
  await sync.settled()
  assert.deepEqual(sync.writes, [{ value: custom, initial: true }])
  updateUiPreferences({ mailboxRailWidth: 300, mailboxLayout: 'domain' })
  await sync.settled()
  assert.equal(sync.writes.length, 1)
})

test('清空站点不会回写默认值，重新登录恢复账号主题，保留本地布局', async t => {
  const first = connect(t, null)
  await first.settled()
  assert.deepEqual(first.writes, [])
  first.stop()
  setThemeMode('dark')
  updateUiPreferences({ mailSplitWidth: 450 })
  const restored = connect(t, custom)
  assert.deepEqual(getAppearance(), custom)
  assert.equal(getUiPreferences().mailSplitWidth, 450)
  saved.clear()
  storageChanged(null)
  assert.deepEqual(getAppearance(), defaults)
  await restored.settled()
  assert.deepEqual(restored.writes, [])
  restored.stop()
  connect(t, custom)
  assert.deepEqual(getAppearance(), custom)
})

test('读取失败不迁移，切换到无偏好的账号不继承上一账号的配色', async t => {
  setThemeMode('dark')
  const unavailable = connect(t, undefined)
  await unavailable.settled()
  assert.equal(getAppearance().mode, 'dark')
  assert.deepEqual(unavailable.writes, [])
  unavailable.stop()
  const other = connect(t, null, { userId: 2 })
  await other.settled()
  assert.deepEqual(getAppearance(), defaults)
  assert.deepEqual(other.writes, [])
})

test('另一标签页已换号但尚未收到存储事件时，不导入本页旧主题', async t => {
  connect(t, custom).stop()
  saved.set('kmail_appearance_owner', '2')
  saved.set('kmail_theme', defaults.mode)
  saved.delete('kmail_ui_prefs_v1')
  const other = connect(t, null, { userId: 2 })
  await other.settled()
  assert.deepEqual(getAppearance(), defaults)
  assert.deepEqual(other.writes, [])
})

test('迁移期间的配色与模式合并保存，旧响应不会覆盖新选择，恢复默认也同步', async t => {
  setThemeMode('light')
  const migration = Promise.withResolvers()
  const sync = connect(t, null, { save: (value, initial) => initial ? migration.promise : value })
  await Promise.resolve()
  setThemeMode(selectColorTheme('githubDark'))
  await Promise.resolve()
  updateUiPreferences({ ambientGlow: false })
  const edited = { ...defaults, mode: 'dark', darkColorTheme: 'githubDark', accentColor: 'theme', ambientGlow: false }
  migration.resolve(custom)
  await sync.settled()
  assert.deepEqual(getAppearance(), edited)
  assert.deepEqual(sync.writes.slice(1), [{ value: edited, initial: false }])
  resetUiPreferences()
  setThemeMode(DEFAULT_THEME_MODE)
  await sync.settled()
  assert.deepEqual(sync.writes.slice(2), [{ value: defaults, initial: false }])
})

test('首次写入冲突采用服务端已有外观，过期会话的响应不能覆盖当前界面', async t => {
  setThemeMode('light')
  let active = true
  const migration = Promise.withResolvers()
  const stale = connect(t, null, { current: () => active, save: () => migration.promise })
  await Promise.resolve()
  active = false
  migration.resolve(custom)
  await stale.settled()
  assert.equal(getAppearance().mode, 'light')
  const fresh = connect(t, null, { save: () => custom })
  await fresh.settled()
  assert.deepEqual(getAppearance(), custom)
  assert.equal(stale.writes.length, 1)
  assert.equal(fresh.writes.length, 1)
})

test('保存失败保留本地选择并提示，换号后不提交已排队的编辑', async t => {
  let active = true
  const sync = connect(t, custom, {
    current: () => active,
    save: () => { throw new Error('offline') },
  })
  setThemeMode('dark')
  await sync.settled()
  assert.equal(sync.error.mock.callCount(), 1)
  assert.equal(getAppearance().mode, 'dark')
  setThemeMode('light')
  active = false
  await sync.settled()
  assert.equal(sync.writes.length, 1)
})
