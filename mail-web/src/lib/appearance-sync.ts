import { APPEARANCE_KEYS, isAppearance, type Appearance } from '../../../shared/appearance.mts'
import {
  DEFAULT_THEME_MODE, DEFAULT_UI_PREFERENCES, getAppearance, onAppearanceEdit, readStoredAppearance, restoreAppearance,
} from './preferences.ts'
import type { UserInfo } from './api'

const OWNER_KEY = 'kmail_appearance_owner'
const defaults = getAppearance(DEFAULT_THEME_MODE, DEFAULT_UI_PREFERENCES)
const same = (a: Appearance, b: Appearance) => APPEARANCE_KEYS.every(key => a[key] === b[key])

export function syncAppearance(
  { userId, appearance }: Pick<UserInfo, 'userId' | 'appearance'>,
  current: () => boolean,
  save: (value: Appearance, initial: boolean) => Promise<Appearance>,
  onError: () => void,
) {
  // 旧版本只有一份浏览器偏好。首次归属后，其他账号不能把它当作自己的初始设置。
  let owner: string | null = null
  try {
    owner = localStorage.getItem(OWNER_KEY)
  } catch { /* 存储不可用时仍可使用账号外观 */ }
  const otherAccount = owner !== null && owner !== String(userId)
  if (isAppearance(appearance)) restoreAppearance(appearance)
  else if (otherAccount) restoreAppearance(defaults)
  else if (appearance === null) {
    // 另一标签页可能刚完成换号，本页尚未收到 storage 事件。首次导入只使用最新缓存。
    const cached = readStoredAppearance()
    if (!same(cached, getAppearance())) restoreAppearance(cached)
  }
  try {
    localStorage.setItem(OWNER_KEY, String(userId))
  } catch { /* 不影响登录 */ }

  let stopped = false
  const active = () => !stopped && current()
  let pending: { value: Appearance; initial: boolean } | null = null
  let writing: Promise<void> | null = null

  // 同一操作可能同时改变配色和明暗。合并同一轮变更，写入期间只保留最新选择。
  async function flush() {
    while (pending && active()) {
      const { value, initial } = pending
      pending = null
      try {
        const result = await save(value, initial)
        if (initial && active() && !pending && same(value, getAppearance())
          && isAppearance(result) && !same(result, value)) restoreAppearance(result)
      } catch {
        if (active() && !pending) onError()
      }
    }
    writing = null
  }

  function schedule(initial: boolean) {
    if (!active()) return
    pending = { value: getAppearance(), initial }
    writing ??= Promise.resolve().then(flush)
  }

  // 仅迁移已有的自定义外观。清空站点后的默认值、读取失败都不进行回写。
  if (appearance === null && !otherAccount && !same(defaults, getAppearance())) schedule(true)
  const unsubscribe = onAppearanceEdit(() => schedule(false))
  return {
    settled: () => writing,
    stop() {
      stopped = true
      unsubscribe()
    },
  }
}
