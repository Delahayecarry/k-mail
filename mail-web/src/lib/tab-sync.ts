import { useCallback, useEffect, useRef } from 'react'
import type { RealtimeOptions } from './ws'

type Change =
  | { type: 'accounts' }
  | { type: 'sent'; count: number }
  | { type: 'read' | 'delete' | 'restore' | 'purge'; ids: number[] }
  | { type: 'star'; id: number; value: number }

// 只广播提交成功的变更 ID 和计数，不在标签页之间传递凭证、正文或附件。
export function useTabChanges(userId: number, receive: (event: Change) => void) {
  const latest = useRef(receive)
  latest.current = receive
  const channel = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    if (!window.BroadcastChannel) return
    const bus = new BroadcastChannel(`kmail:changes:${userId}`)
    channel.current = bus
    bus.onmessage = e => latest.current(e.data)
    return () => {
      channel.current = null
      bus.close()
    }
  }, [userId])
  return useCallback((event: Change) => channel.current?.postMessage(event), [])
}

/** Web Locks 排队交接连接。无锁或消息通道时仍然每个标签页独立连接。 */
export function shareRealtime(key: string, opts: RealtimeOptions, connect: (opts: RealtimeOptions) => () => void) {
  if (!opts.enabled) return () => {}
  if (!navigator.locks || !window.BroadcastChannel) return connect(opts)
  const name = `kmail:ws:${key}`
  const channel = new BroadcastChannel(name)
  const controller = new AbortController()
  let release: (() => void) | undefined
  let disconnect: (() => void) | undefined
  let connected = false
  let leader = false
  let deferred = false
  const sendStatus = () => channel.postMessage({ type: 'status', connected })
  const resume = () => {
    if (!document.hidden && !leader && deferred) {
      deferred = false
      opts.onResume?.()
    }
  }
  channel.onmessage = ({ data }) => {
    if (leader) {
      if (data.type === 'hello') sendStatus()
      return
    }
    if (data.type === 'status') opts.onStatusChange?.(data.connected)
    if (data.type === 'mail' || data.type === 'resume') {
      if (document.hidden) deferred = true
      else if (data.type === 'mail') opts.onMail(data.event)
      else opts.onResume?.()
    }
  }
  channel.postMessage({ type: 'hello' })
  document.addEventListener('visibilitychange', resume)
  void navigator.locks.request(name, { signal: controller.signal }, async () => {
    if (controller.signal.aborted) return
    leader = true
    disconnect = connect({
      ...opts,
      onStatusChange: state => {
        connected = state
        opts.onStatusChange?.(state)
        if (!controller.signal.aborted) sendStatus()
      },
      onMail: event => {
        if (controller.signal.aborted) return
        channel.postMessage({ type: 'mail', event })
        opts.onMail(event)
      },
      onResume: () => {
        if (controller.signal.aborted) return
        channel.postMessage({ type: 'resume' })
        opts.onResume?.()
      },
    })
    if (deferred) opts.onResume?.()
    await new Promise<void>(resolve => { release = resolve })
  }).catch(() => {
    if (!controller.signal.aborted) disconnect = connect(opts)
  })
  const stop = () => {
    if (controller.signal.aborted) return
    controller.abort()
    disconnect?.()
    release?.()
    channel.close()
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pagehide', stop)
  }
  window.addEventListener('pagehide', stop)
  return stop
}
