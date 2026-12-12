/** 读取当前标签页加载的入口版本。部署后旧页面仍保留自己的构建时间。 */
export function pageBuild() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="kmail-build"]')
  return {
    buildTime: meta?.content ?? '',
    sha: meta?.dataset.sha ?? '',
    commitTime: meta?.dataset.commitTime ?? '',
  }
}

// 失败时才查询版本。断网、代理返回 HTML 或版本标记不可用时保留手动重试。
export async function hasDeploymentChanged(current: string, signal: AbortSignal) {
  if (!current) return false
  try {
    const response = await fetch('/app-version.json', { cache: 'no-store', signal })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return false
    const { buildTime } = await response.json()
    return typeof buildTime === 'string' && Number.isFinite(Date.parse(buildTime)) && buildTime !== current
  } catch {
    return false
  }
}

// 发布传播期间不同节点可能暂时返回不同版本。每个标签页一分钟内最多自动恢复一次。
export function reservePageReload() {
  try {
    const key = 'kmail_last_page_reload'
    const now = Date.now()
    const last = Number(sessionStorage.getItem(key))
    if (last && now - last < 60_000) return false
    sessionStorage.setItem(key, String(now))
    return true
  } catch {
    // 无法记录上一次刷新时不能保证不会循环。
    return false
  }
}
