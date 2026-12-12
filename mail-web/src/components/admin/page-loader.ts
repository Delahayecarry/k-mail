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
        throw error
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
