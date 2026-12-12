import { useEffect, useMemo, useRef } from 'react'
import { api, type EmailItem } from '@/lib/api'
import { createRealtimeClient } from '@/lib/ws'
import { shareRealtime } from '@/lib/tab-sync'
import { createMailNotifications } from './mail-notifications'

interface Scope {
  userId: number
  key: string
  accountId: number
  unified: boolean
  mergeIntoList: boolean
  filtered: boolean
  ready: boolean
  generation: number
  reload: () => void
  cursor: { current: number }
  items: EmailItem[]
  merge: (items: EmailItem[]) => void
  notify: (item: EmailItem) => void
}

// 同一时间只拉一批；请求期间的新事件会触发下一轮，不会并行推进游标。
export function useRealtimeMail(enabled: boolean, scope: Scope, setConnected: (connected: boolean) => void) {
  const current = useRef(scope)
  current.current = scope
  const notices = useMemo(() => createMailNotifications(), [enabled, scope.userId])
  const delayed = useRef<(() => void) | null>(null)
  // 列表先于增量请求返回，或增量请求失败后回退到刷新，都可能已经包含新邮件。
  useEffect(() => {
    if (scope.ready && scope.mergeIntoList) notices.take(scope.items).forEach(current.current.notify)
  }, [notices, scope.ready, scope.mergeIntoList, scope.items])
  useEffect(() => {
    if (scope.ready) delayed.current?.()
  }, [scope.ready])
  useEffect(() => {
    const client = createRealtimeClient()
    let timer: number | undefined
    let running = false
    let queued = false
    let stopped = false
    let firstHint = 0
    const controller = new AbortController()

    function schedule() {
      if (stopped) return
      if (running) {
        queued = true
        return
      }
      if (timer === undefined) timer = window.setTimeout(sync, 180)
    }

    async function sync() {
      timer = undefined
      const start = current.current
      if (!start.ready) {
        delayed.current = schedule
        return
      }
      delayed.current = null
      const valid = () => !stopped && start.key === current.current.key && start.generation === current.current.generation
      running = true
      try {
        const hint = firstHint
        firstHint = 0
        if (!start.mergeIntoList) {
          // 已发送、草稿和星标没有可用的收件游标；只提醒本次事件对应的邮件。
          if (hint) {
            const rows = await api.getLatestEmails(hint - 1, start.accountId, +start.unified, controller.signal)
            if (valid()) notices.take(rows.reverse()).forEach(current.current.notify)
          }
          return
        }
        let cursor = start.cursor.current
        if (!cursor && !hint) {
          start.reload()
          return
        }
        const incoming: EmailItem[] = []
        for (let page = 0; page < 5; page++) {
          const rows = await api.getLatestEmails(cursor, start.accountId, +start.unified, controller.signal)
          if (!valid()) return
          if (!rows.length) break
          const next = Math.max(...rows.map(m => m.emailId))
          if (next <= cursor) break
          incoming.push(...rows)
          cursor = next
          if (rows.length < 50) break
          if (page === 4) queued = true
        }
        if (!incoming.length || !valid()) return
        start.cursor.current = cursor
        const latest = incoming.reverse()
        notices.take(latest, true).forEach(current.current.notify)
        if (start.filtered) current.current.reload()
        else current.current.merge(latest)
      } catch {
        if (valid()) current.current.reload()
      } finally {
        running = false
        if (queued) {
          queued = false
          schedule()
        }
      }
    }

    const stop = shareRealtime(`user:${scope.userId}`, {
      enabled,
      onStatusChange: setConnected,
      onResume: schedule,
      onMail(event) {
        const target = current.current
        if (!target.unified && event.accountId != null && Number(event.accountId) !== target.accountId) return
        const id = Number(event.emailId) || 0
        notices.expect(id)
        if (target.ready && target.mergeIntoList && id && id <= target.cursor.current) {
          notices.take(target.items).forEach(target.notify)
        }
        if (id && (!firstHint || id < firstHint)) firstHint = id
        schedule()
      },
    }, options => {
      client.start(options)
      return client.stop
    })
    return () => {
      stopped = true
      delayed.current = null
      window.clearTimeout(timer)
      controller.abort()
      stop()
    }
  }, [enabled, setConnected, scope.userId, notices])
  return current
}
