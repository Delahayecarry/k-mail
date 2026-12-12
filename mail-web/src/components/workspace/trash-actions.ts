import type { TrashEntry } from '../../lib/api'

interface TrashApi {
  deleteEmails: (ids: number[], options: { keepalive: boolean }) => Promise<{ moved: TrashEntry[] }>
  restoreTrash: (trashIds: number[]) => Promise<{ restored: number[] }>
}

// 立即提交。撤销等待提交结果，且只能恢复这一次删除实际生成的记录。
export function moveWithUndo(
  api: TrashApi,
  ids: number[],
  sameSession: () => boolean,
  onMove: (entries: TrashEntry[]) => void,
  onRestore: (ids: number[]) => void,
) {
  const entries: TrashEntry[] = []
  const unconfirmed: number[] = []
  const move = async () => {
    for (let i = 0; i < ids.length && sameSession(); i += 95) {
      let moved: TrashEntry[]
      try {
        moved = (await api.deleteEmails(ids.slice(i, i + 95), { keepalive: true })).moved
      } catch {
        // 已收到响应但被服务端跳过的过期记录，不能作为网络失败放回原列表。
        unconfirmed.push(...ids.slice(i))
        return false
      }
      if (!sameSession()) return false
      entries.push(...moved)
      if (moved.length) onMove(moved)
    }
    return entries.length === ids.length
  }
  // 后续批次失败时，已经成功的部分仍然可以撤销。
  const done = move().catch(() => false)
  const restore = async () => {
    await done
    let count = 0
    for (let i = 0; i < entries.length && sameSession(); i += 95) {
      const { restored } = await api.restoreTrash(entries.slice(i, i + 95).map(row => row.trashId))
      if (!sameSession()) return false
      count += restored.length
      if (restored.length) onRestore(restored)
    }
    return count === entries.length
  }
  let undo: Promise<boolean> | undefined
  return { done, unconfirmed, undo: () => undo ??= restore().catch(() => false) }
}
