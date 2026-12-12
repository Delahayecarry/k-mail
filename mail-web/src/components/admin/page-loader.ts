// 只标记页面模块加载失败。组件渲染错误、接口异常和预载本身都不应触发刷新。
export class PageImportError extends Error {}

// 空闲、悬停和点击共用同一个请求。预载失败不打断当前页面，进入时再尝试。
export function createPageLoader<T>(importPage: () => Promise<{ default: T }>) {
  let ready: T | undefined
  let pending: ReturnType<typeof importPage> | undefined
  function load() {
    return pending ??= importPage().then(
      module => {
        ready = module.default
        return module
      },
      error => {
        pending = undefined
        throw new PageImportError(error instanceof Error ? error.message : 'Page import failed', { cause: error })
      }
    )
  }
  return {
    get ready() { return ready },
    load,
    preload() {
      if (!pending) void load().catch(() => {})
    },
  }
}
