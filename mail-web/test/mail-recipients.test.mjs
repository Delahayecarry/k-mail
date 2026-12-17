import assert from 'node:assert/strict'
import test from 'node:test'
import { originalRecipients, parseAddressList } from '../src/lib/mail-recipients.ts'

const received = (overrides) => ({
  type: 0,
  toEmail: 'admin@myoym.com',
  sendEmail: 'no-reply@learning.asu.edu',
  recipient: '[]',
  cc: '[]',
  ...overrides,
})

test('从其他邮箱转发进来的邮件返回信头里的原收件人', () => {
  const email = received({ recipient: JSON.stringify([{ address: 'Student@ASU.edu', name: 'Student' }]) })
  assert.deepEqual(originalRecipients(email), [{ address: 'Student@ASU.edu', name: 'Student' }])
})

test('信头 To / Cc 含实际收件邮箱（忽略大小写）时不算转发', () => {
  assert.deepEqual(originalRecipients(received({ recipient: JSON.stringify([{ address: 'Admin@myoym.com', name: '' }]) })), [])
  assert.deepEqual(originalRecipients(received({
    recipient: JSON.stringify([{ address: 'other@x.com', name: '' }]),
    cc: JSON.stringify([{ address: 'admin@myoym.com', name: '' }]),
  })), [])
})

test('密送群发时 To 写成发件人自己，不当作原收件人', () => {
  const email = received({ recipient: JSON.stringify([{ address: 'no-reply@learning.asu.edu', name: '' }]) })
  assert.deepEqual(originalRecipients(email), [])
})

test('已发送邮件和缺少信头收件人的邮件不显示原收件人', () => {
  assert.deepEqual(originalRecipients(received({ type: 1, recipient: JSON.stringify([{ address: 'a@b.com', name: '' }]) })), [])
  assert.deepEqual(originalRecipients(received({ recipient: '' })), [])
})

test('地址组展开成成员', () => {
  const raw = JSON.stringify([{ name: 'team', group: [{ address: 'a@x.com', name: 'A' }, { address: 'b@x.com', name: '' }] }])
  assert.deepEqual(parseAddressList(raw), [{ address: 'a@x.com', name: 'A' }, { address: 'b@x.com', name: '' }])
})
