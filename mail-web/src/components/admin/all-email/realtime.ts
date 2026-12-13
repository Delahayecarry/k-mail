import { handleSessionClose } from '@/lib/api'

// 全部邮件共享 hub（scope=all-email）的 WebSocket 客户端。
// 推送到达时回调 onMessage；断线后指数退避重连，重连成功回调 onReconnect 用于补拉。
const HEARTBEAT_MS = 25_000
const RECONNECT_MAX_MS = 30_000

export interface AllEmailRealtimeOptions {
  onMessage: () => void
  onReconnect: () => void
  onStatusChange?: (connected: boolean) => void
}

export function createAllEmailRealtime() {
  let socket: WebSocket | null = null
  let heartbeatTimer: number | null = null
  let reconnectTimer: number | null = null
  let attempt = 0
  let stopped = true
  let hasConnected = false
  let authRejected = false
  let connected = false
  let opts: AllEmailRealtimeOptions | null = null

  function getWsUrl(token: string) {
    const base = import.meta.env.VITE_BASE_URL || '/api'
    const httpUrl = new URL(base, window.location.origin)
    const protocol = httpUrl.protocol === 'https:' ? 'wss:' : 'ws:'
    const wsUrl = new URL(`${protocol}//${httpUrl.host}/realtime`)
    wsUrl.searchParams.set('token', token)
    wsUrl.searchParams.set('scope', 'all-email')
    return wsUrl.toString()
  }

  function setConnected(next: boolean) {
    if (connected === next) return
    connected = next
    opts?.onStatusChange?.(next)
  }

  function clearHeartbeat() {
    if (heartbeatTimer) {
      window.clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
  }

  function clearReconnect() {
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  function scheduleReconnect() {
    if (stopped || authRejected || reconnectTimer) return
    const delay = Math.min(1000 * 2 ** attempt, RECONNECT_MAX_MS)
    attempt += 1
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null
      connect()
    }, delay)
  }

  function connect() {
    if (stopped || authRejected) return
    if (socket && socket.readyState !== WebSocket.CLOSED) return
    const token = localStorage.getItem('token')
    if (!token) return
    clearReconnect()

    let ws: WebSocket
    try {
      ws = new WebSocket(getWsUrl(token))
    } catch {
      scheduleReconnect()
      return
    }
    socket = ws

    ws.onopen = () => {
      attempt = 0
      setConnected(true)
      ws.send('ping')
      heartbeatTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('ping')
      }, HEARTBEAT_MS)
      if (hasConnected) opts?.onReconnect()
      hasConnected = true
    }

    ws.onmessage = (e) => {
      if (e.data === 'pong' || typeof e.data !== 'string') return
      let payload: { type?: string } | null = null
      try {
        payload = JSON.parse(e.data)
      } catch {
        return
      }
      if (payload?.type === 'session_revoked') {
        handleSessionClose(4403, token)
        return
      }
      if (payload?.type === 'error') {
        authRejected = true
        clearHeartbeat()
        setConnected(false)
        return
      }
      if (payload?.type === 'new_message') opts?.onMessage()
    }

    ws.onerror = () => ws.close()

    ws.onclose = (e) => {
      clearHeartbeat()
      if (socket === ws) socket = null
      setConnected(false)
      if (handleSessionClose(e.code, token) || authRejected) {
        authRejected = true
        return
      }
      scheduleReconnect()
    }
  }

  function disconnect() {
    clearHeartbeat()
    clearReconnect()
    if (socket) {
      socket.onclose = null
      socket.close(1000, 'client closed')
      socket = null
    }
    setConnected(false)
  }

  function onVisibility() {
    if (document.visibilityState === 'visible' && !stopped && !connected) connect()
  }

  return {
    start(next: AllEmailRealtimeOptions) {
      opts = next
      stopped = false
      attempt = 0
      hasConnected = false
      authRejected = false
      document.addEventListener('visibilitychange', onVisibility)
      connect()
    },
    stop() {
      stopped = true
      document.removeEventListener('visibilitychange', onVisibility)
      disconnect()
      opts = null
    },
    /** 手动刷新后若未连接，立即重试一次 */
    retryNow() {
      if (stopped || connected) return
      authRejected = false
      attempt = 0
      clearReconnect()
      connect()
    },
  }
}
