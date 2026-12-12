import assert from 'node:assert/strict'
import test from 'node:test'
import { moveWithUndo } from '../src/components/workspace/trash-actions.ts'

const noop = () => {}
const yes = () => true
const entry = emailId => ({ emailId, trashId: 1000 + emailId, deletedAt: 1, expiresAt: 2 })

test('move starts immediately, early repeated undo waits for the exact receipt and restores only once', async () => {
  const deferred = Promise.withResolvers()
  const events = []
  const action = moveWithUndo({
    deleteEmails(ids, options) {
      events.push(['send', ids, options.keepalive])
      return deferred.promise
    },
    async restoreTrash(ids) {
      events.push(['undo', ids])
      return { restored: [3] }
    },
  }, [3], yes, rows => events.push(['moved', rows]), ids => events.push(['restored', ids]))
  const first = action.undo()
  const second = action.undo()
  assert.deepEqual(events, [['send', [3], true]])
  deferred.resolve({ moved: [entry(3)] })
  assert.deepEqual(await Promise.all([action.done, first, second]), [true, true, true])
  assert.deepEqual(events.slice(1), [['moved', [entry(3)]], ['undo', [1003]], ['restored', [3]]])
})

test('incomplete move only undoes acknowledged records across batches', async () => {
  const ids = Array.from({ length: 196 }, (_, i) => i + 1)
  const sizes = []
  const undone = []
  const action = moveWithUndo({
    async deleteEmails(batch) {
      sizes.push(batch.length)
      if (sizes.length === 3) throw Error('offline')
      return { moved: batch.filter(id => id !== 14).map(entry) }
    },
    async restoreTrash(batch) {
      undone.push(...batch)
      return { restored: batch.map(id => id - 1000) }
    },
  }, ids, yes, noop, noop)
  assert.equal(await action.done, false)
  assert.deepEqual(action.unconfirmed, ids.slice(190))
  assert.deepEqual(sizes, [95, 95, 6])
  assert.equal(await action.undo(), true)
  assert.deepEqual(undone, ids.slice(0, 190).filter(id => id !== 14).map(id => id + 1000))
})

test('stale receipts cannot restore a later deletion and session changes prevent writes', async () => {
  let calls = 0
  let active = true
  const api = {
    deleteEmails: async ids => ({ moved: ids.map(entry) }),
    async restoreTrash() {
      calls++
      return { restored: [] }
    },
  }
  const stale = moveWithUndo(api, [9], yes, noop, assert.fail)
  assert.equal(await stale.undo(), false)
  const pending = moveWithUndo(api, [9], () => active, noop, assert.fail)
  assert.equal(await pending.done, true)
  active = false
  assert.equal(await pending.undo(), false)
  assert.equal(calls, 1)
})
