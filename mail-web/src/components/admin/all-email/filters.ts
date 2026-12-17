import { useCallback, useEffect, useRef, useState } from 'react'
import dayjs from 'dayjs'
import { metricLabels, type Metric } from '../analysis/report'
import { localDateToUtc } from './shared'

export const fieldLabels = {
  any: 'fAny', subject: 'fSubject', sender: 'fSender', senderAddress: 'fSenderAddress',
  recipientAddress: 'fRecipientAddress', user: 'fUser', account: 'fAccount', code: 'codeTag', content: 'fContent',
} as const
export type SearchField = keyof typeof fieldLabels
export const fields = Object.keys(fieldLabels) as SearchField[]

export const statusLabels = {
  all: 'sAll', receive: 'sReceive', unread: 'sUnread', forward: 'sForward', send: 'sSend', delete: 'sDelete', noone: 'sNoone',
} as const
export type MailStatus = keyof typeof statusLabels
export const matchLabels = { include: 'mInclude', left: 'mLeft', eq: 'mEq' } as const
export type TextMatch = keyof typeof matchLabels

export interface MailFilters {
  terms: Partial<Record<SearchField, string>>
  textMatch: TextMatch
  status: MailStatus
  hasCode: boolean
  hasAttachment: boolean
  timeSort: 0 | 1
  /** 本地日期，两端均包含。看板下钻可另带精确到秒的边界。 */
  from: string
  to: string
  since?: number
  through?: number
  metric?: Metric
  match?: string
  label?: string
}

export const defaults: MailFilters = {
  terms: {}, textMatch: 'include', status: 'all', hasCode: false, hasAttachment: false, timeSort: 0, from: '', to: '',
}
export const clearMetric = { metric: undefined, match: undefined, label: undefined }
const isMailPage = () => /^#\/?all-email(?:\?|$)/.test(window.location.hash)

export function withDates(filters: MailFilters, from: string, to: string): MailFilters {
  return {
    ...filters, from, to, since: undefined, through: undefined,
    ...(filters.metric === 'hour' && clearMetric),
  }
}

export function withTerm(filters: MailFilters, field: SearchField, value: string) {
  const text = value.trim()
  if ((filters.terms[field] || '') === text) return filters
  const terms = { ...filters.terms }
  if (text) terms[field] = text
  else delete terms[field]
  return { ...filters, terms }
}

export function canPullLatest(f: MailFilters) {
  return (f.status === 'all' || f.status === 'receive') && !f.metric && !f.from && !f.to && !f.since
    && !f.hasCode && !f.hasAttachment && !Object.keys(f.terms).length
}

function readFiltersFromHash() {
  const params = new URLSearchParams(isMailPage() ? window.location.hash.split('?')[1] : '')
  const date = (key: string) => {
    const value = params.get(key) || ''
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).format('YYYY-MM-DD') === value ? value : ''
  }
  // 旧链接中只有 q 时按主题搜，也支持 sender / senderAddress / account 和单日 date。
  const text = params.get('q')?.trim()
  const rawField = params.get('field') as SearchField
  const terms: MailFilters['terms'] = {}
  for (const key of fields) {
    const value = (params.get(`q.${key}`) || (!text && params.get(key)) || '').trim()
    if (value) terms[key] = value
  }
  const field = fields.includes(rawField) ? rawField : text ? 'subject' : fields.find(key => terms[key]) ?? 'any'
  if (text) terms[field] = text
  const rawStatus = params.get('status') as MailStatus
  const textMatch = params.get('textMatch') as TextMatch
  let from = date('from')
  let to = date('to')
  if (!from && !to) from = to = date('date')
  if (from && to && to < from) to = ''
  const metric = params.get('metric') || ''
  const since = Number(params.get('since'))
  const through = Number(params.get('through'))
  const precise = since > 0 && through >= since && Number.isFinite(new Date(through).valueOf())
  const filters: MailFilters = {
    terms, from, to,
    textMatch: Object.hasOwn(matchLabels, textMatch) ? textMatch : 'include',
    status: Object.hasOwn(statusLabels, rawStatus) ? rawStatus : 'all',
    hasCode: metric === 'codes' || params.get('hasCode') === '1',
    hasAttachment: params.get('hasAttachment') === '1',
    timeSort: params.get('sort') === '1' ? 1 : 0,
    ...(metric !== 'codes' && Object.hasOwn(metricLabels.zh, metric) && {
      metric: metric as Metric, match: params.get('match') || undefined, label: params.get('label') || undefined,
    }),
    ...(precise && { since, through, from: dayjs(since).format('YYYY-MM-DD'), to: dayjs(through).format('YYYY-MM-DD') }),
  }
  return { filters, field }
}

// 一个主关键词继续用原有协议，其余字段独立编码，地址中的 +、& 及带空格的短语可以原样往返。
function keywords({ terms }: MailFilters, preferred?: SearchField) {
  const primary = preferred && terms[preferred] ? preferred : fields.find(key => terms[key])
  const extra: Record<string, string> = {}
  for (const key of fields) {
    if (key !== primary && terms[key]) extra[`q.${key}`] = terms[key]
  }
  return { primary, text: primary ? terms[primary] : undefined, extra }
}

function writeFiltersToHash(f: MailFilters, field: SearchField) {
  const { primary, text, extra } = keywords(f, field)
  const params = new URLSearchParams()
  if (text && primary) {
    params.set('q', text)
    if (primary !== 'subject') params.set('field', primary)
  }
  for (const [key, value] of Object.entries(extra)) params.set(key, value)
  if (f.textMatch !== 'include') params.set('textMatch', f.textMatch)
  if (f.status !== 'all') params.set('status', f.status)
  if (f.hasCode) params.set('hasCode', '1')
  if (f.hasAttachment) params.set('hasAttachment', '1')
  if (f.from) params.set('from', f.from)
  if (f.to) params.set('to', f.to)
  if (f.metric) params.set('metric', f.metric)
  if (f.match) params.set('match', f.match)
  if (f.label) params.set('label', f.label)
  if (f.since && f.through) {
    params.set('since', String(f.since))
    params.set('through', String(f.through))
  }
  if (f.timeSort) params.set('sort', '1')
  const query = params.toString()
  const hash = `#/all-email${query ? `?${query}` : ''}`
  if (window.location.hash === hash) return
  history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`)
}

export function listParams(f: MailFilters) {
  const { primary, text, extra } = keywords(f)
  const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
  return {
    type: f.status, timeSort: f.timeSort, searchType: primary, text, ...extra,
    textMatch: text && f.textMatch !== 'include' ? f.textMatch : undefined,
    hasCode: f.hasCode ? 1 : undefined, hasAttachment: f.hasAttachment ? 1 : undefined,
    startDate: f.since ? utc(f.since) : localDateToUtc(f.from),
    endDate: f.through ? utc(f.through) : localDateToUtc(f.to, true),
    metric: f.metric, match: f.match,
  }
}

export function useMailFilters() {
  const inputRef = useRef<HTMLInputElement>(null)
  const timer = useRef(0)
  const [initial] = useState(readFiltersFromHash)
  const [filters, setFilters] = useState(initial.filters)
  const [field, setField] = useState(initial.field)

  // 输入框保留草稿，避免每次按键重绘整张邮件表。快捷操作同时提交防抖窗口内的输入。
  const getDraft = () => withTerm(filters, field, inputRef.current?.value ?? '')
  const cancelPending = useCallback(() => window.clearTimeout(timer.current), [])
  const scheduleSearch = () => {
    cancelPending()
    const next = getDraft()
    if (next === filters) return
    if (!next.terms[field]) setFilters(next)
    else timer.current = window.setTimeout(() => setFilters(next), 400)
  }
  const apply = useCallback((next: MailFilters, edit: SearchField = field) => {
    cancelPending()
    setFilters(next)
    setField(edit)
    if (inputRef.current) inputRef.current.value = next.terms[edit] || ''
  }, [field, cancelPending])
  const toggleSort = () => apply({ ...getDraft(), timeSort: filters.timeSort ? 0 : 1 })

  useEffect(() => cancelPending, [cancelPending])
  useEffect(() => writeFiltersToHash(filters, field), [filters, field])
  useEffect(() => {
    const onHash = () => {
      if (!isMailPage()) return
      const next = readFiltersFromHash()
      apply(next.filters, next.field)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [apply])

  return { filters, field, inputRef, getDraft, apply, toggleSort, cancelPending, scheduleSearch }
}
