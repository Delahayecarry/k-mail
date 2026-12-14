export const RENEW_BEFORE = 7 * 86400

// 客户端只用 exp 决定是否请求续期，实际有效期由 Worker 验签并检查 D1。
export function needsRenewal(token: string) {
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { exp } = JSON.parse(atob(encoded))
    const now = Math.floor(Date.now() / 1000)
    return Number.isSafeInteger(exp) && exp > now && exp <= now + RENEW_BEFORE
  } catch {
    return false
  }
}
