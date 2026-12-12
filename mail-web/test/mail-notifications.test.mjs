import assert from 'node:assert/strict'
import test from 'node:test'
import { createMailNotifications } from '../src/components/workspace/mail-notifications.ts'

const mail = emailId => ({ emailId, accountId: 1, sendEmail: 'sender@example.com', subject: '同一主题' })

test('同一邮箱同一主题，每封新邮件都能单独提醒，重复推送不会重新弹出', () => {
  const notices = createMailNotifications()
  for (const id of [1, 2, 3]) {
    notices.expect(id)
    assert.deepEqual(notices.take([mail(id)], true), [mail(id)])
    notices.expect(id)
    assert.deepEqual(notices.take([mail(id)]), [])
  }
})

test('普通刷新不提醒，推送与列表无论谁先到都只提醒对应邮件一次', () => {
  const notices = createMailNotifications()
  const list = [mail(4), mail(3), mail(2)]
  assert.deepEqual(notices.take(list), [])
  notices.expect(3)
  assert.deepEqual(notices.take(list), [mail(3)])
  notices.expect(4)
  assert.deepEqual(notices.take([]), [])
  assert.deepEqual(notices.take(list), [mail(4)])
  assert.deepEqual(notices.take(list, true), [])
})

test('一次增量返回多封时保留各自的推送，最新一封最后弹出', () => {
  const notices = createMailNotifications()
  notices.expect(6)
  notices.expect(5)
  notices.expect(6)
  assert.deepEqual(notices.take([mail(6), mail(5), mail(4)], true), [mail(5), mail(6)])
  assert.deepEqual(notices.take([mail(6), mail(5), mail(4)]), [])
})

test('断线补拉只提醒最新邮件，集中到达时控制卡片数量', () => {
  const notices = createMailNotifications()
  assert.deepEqual(notices.take([mail(3), mail(2), mail(1)], true), [mail(3)])
  for (const id of [4, 5, 6, 7]) notices.expect(id)
  assert.deepEqual(notices.take([mail(7), mail(6), mail(5), mail(4)], true), [mail(5), mail(6), mail(7)])
})
