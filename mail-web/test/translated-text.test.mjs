import assert from 'node:assert/strict'
import test from 'node:test'
import { splitLinks } from '../../shared/translation-links.mts'
import { translatedTextParts } from '../src/lib/translated-text.ts'

const joinText = parts => parts.map(part => part.text).join('')
const clickable = parts => parts.filter(part => part.host).map(part => [part.text, part.host])

test('长邀请链接、嵌套地址及 HTML 分段保留完整参数，标点与换行可原样还原', () => {
  const invite = 'HTTPS://click.example.test/ls/click?upn=' + 'A-2B'.repeat(6000) + '-3D-3D&amp;id=1'
  const help = 'http://example.test/?next=https://help.test/a?q=x%2By#abc'
  const text = '接受邀请\r\n<1>' + invite + '</1>。\n\n帮助中心（' + help + '）！'
  const parts = splitLinks(text)
  assert.deepEqual(parts.filter(part => part.url).map(part => part.url), [invite, help])
  assert.equal(joinText(parts), text)
  const displayed = translatedTextParts(text, 'Join (' + invite + '). Help: ' + help + '.')
  assert.deepEqual(clickable(displayed), [[invite, 'click.example.test'], [help, 'example.test']])
  assert.equal(joinText(displayed), text)
})

test('兼容括号路径、IPv6、中文路径、紧邻网址的中文译文与重复链接', () => {
  const urls = ['https://wiki.test/Item_(name)', 'http://[::1]:8080', 'https://example.test/目录', 'https://example.test/link']
  const text = '(' + urls[0] + '), [' + urls[1] + ']、“' + urls[2] + '”。请访问' + urls[3] + '完成。' + urls[3]
  const parts = translatedTextParts(text, urls.join('\n'))
  assert.deepEqual(clickable(parts), [
    [urls[0], 'wiki.test'], [urls[1], '[::1]:8080'], [urls[2], 'example.test'],
    [urls[3], 'example.test'], [urls[3], 'example.test'],
  ])
  assert.equal(joinText(parts), text)
})

test('新增、截短、篡改、包含认证信息或无效的 URL 均不可点击', () => {
  const invalid = [
    'https://good.test@other.test/a', 'https://test.test:99999', 'https:///bad.test', 'https://bad.test\\file',
    'https://bad.test/\u202efoo', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://bad.test',
  ]
  const original = [...invalid, 'https://good.test/a?code=1234', 'https://redirect.test/?next=https://other.test'].join('\n')
  const text = [
    ...invalid, 'https://unknown.test', 'https://good.test/a?code=123', 'https://good.test/a?code=4321',
    'http://good.test/a?code=1234', 'https://other.test', 'https://GOOD.test/a?code=1234',
  ].join('\n')
  const parts = translatedTextParts(text, original)
  assert.deepEqual(clickable(parts), [])
  assert.equal(joinText(parts), text)
})
