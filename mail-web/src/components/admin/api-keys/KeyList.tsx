import dayjs from 'dayjs'
import { Ban, Copy, Inbox, KeyRound, MoreHorizontal, Pause, Pencil, Play, RefreshCw, Send, Terminal, Ticket, Users } from 'lucide-react'
import { Button, Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import { Badge } from '../kit'
import { EndpointLine } from './KeyEditor'
import { API_KEY_ROUTES, API_KEY_SCOPES, groups, keyActions, keyStatus, type ApiKey, type KeyAction } from './model'
import type { KeyText } from './text'

const icons = {
  details: KeyRound, preview: Terminal, edit: Pencil, clone: Copy,
  pause: Pause, resume: Play, rotate: RefreshCw, revoke: Ban,
}
const tones = { active: 'green', paused: 'gray', expired: 'amber', revoked: 'red' } as const
const dateTime = (ts: number) => dayjs(ts).format('YYYY-MM-DD HH:mm')
type OnAction = (key: ApiKey, action: KeyAction) => void

function KeyStatus({ item, t }: { item: ApiKey; t: KeyText }) {
  const status = keyStatus(item)
  return <Badge tone={tones[status]}><span className="size-1.5 rounded-full bg-current" />{t(status)}</Badge>
}

function KeyIcon({ item }: { item: ApiKey }) {
  const scope = item.scopes[0]
  const type = item.scopes.includes('email:send') ? 'send' : API_KEY_ROUTES[scope].group
  const Icon = { mail: Inbox, allMail: Inbox, send: Send, invites: Ticket, users: Users }[type]
  return (
    <span className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-current/10 max-[380px]:hidden',
      keyStatus(item) !== 'active' ? 'bg-surface-2 text-fg-3'
        : type === 'send' ? 'bg-accent-soft text-accent-ink'
          : type === 'invites' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
            : 'bg-blue-500/10 text-blue-600 dark:text-blue-300')}>
      <Icon className="size-4.5" />
    </span>
  )
}

function ScopeSummary({ item, t }: { item: ApiKey; t: KeyText }) {
  const group = groups.find(g => g.scopes.length === item.scopes.length && g.scopes.every(s => item.scopes.includes(s)))
  const all = item.scopes.map(t)
  const labels = all.length === API_KEY_SCOPES.length ? [t('allScopes')] : group ? [`${t(group.id)} · ${t('all')}`] : all
  return (
    <div title={all.join(' · ')} className="col-span-3 row-start-2 flex min-w-0 flex-wrap gap-1 @2xl:col-auto @2xl:row-auto">
      {labels.slice(0, 2).map(label => <span key={label} className="truncate rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] text-fg-2">{label}</span>)}
      {labels.length > 2 && <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] text-accent-ink">+{labels.length - 2}</span>}
    </div>
  )
}

function lastUsed(ts: number | null, t: KeyText) {
  if (!ts) return t('never')
  const minutes = Math.floor((Date.now() - ts) / 60_000)
  if (minutes < 1) return t('justNow')
  if (minutes < 60) return t('minutesAgo').replace('{n}', String(minutes))
  if (minutes < 1440) return t('hoursAgo').replace('{n}', String(Math.floor(minutes / 60)))
  return dayjs(ts).format('YYYY-MM-DD')
}

function expiry(item: ApiKey, t: KeyText) {
  if (item.revokedAt) return '—'
  if (!item.expiresAt) return t('permanent')
  const left = Math.ceil((item.expiresAt - Date.now()) / 86400_000)
  if (left > 0 && left <= 7) return <span className="font-medium text-amber-700 dark:text-amber-400">{t('expiresSoon').replace('{n}', String(left))}</span>
  return dayjs(item.expiresAt).format('YYYY-MM-DD')
}

function KeyMenu({ item, t, onAction, busy }: { item: ApiKey; t: KeyText; onAction: OnAction; busy: boolean }) {
  return (
    <Dropdown>
      <DropdownTrigger asChild>
        <Button size="icon" variant="ghost" disabled={busy} className="size-8" aria-label={`${t('manage')} ${item.name}`}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownTrigger>
      <DropdownContent>
        {keyActions(item).map(action => {
          const Icon = icons[action]
          return (
            <div key={action}>
              {['pause', 'resume', 'revoke'].includes(action) && <DropdownSeparator />}
              <DropdownItem danger={action === 'revoke'} onSelect={() => onAction(item, action)}>
                <Icon className="size-4" />{t(action)}
              </DropdownItem>
            </div>
          )
        })}
      </DropdownContent>
    </Dropdown>
  )
}

const grid = 'items-center gap-x-2 px-3 @2xl:grid-cols-[minmax(156px,1.4fr)_82px_minmax(100px,1.1fr)_82px_88px_76px] @4xl:gap-x-4 @4xl:px-5'

export function KeyList({ items, t, busy, onAction }: { items: ApiKey[]; t: KeyText; busy: boolean; onAction: OnAction }) {
  return (
    <div className="rc-group divide-y divide-line">
      <div className={cn(grid, 'hidden bg-surface-2 py-2.5 text-xs font-medium text-fg-3 @2xl:grid')}>
        <span>{t('name')}</span><span>{t('status')}</span><span>{t('scopes')}</span>
        <span>{t('lastUsed')}</span><span>{t('expires')}</span><span className="pr-1 text-right">{t('actions')}</span>
      </div>
      {items.map(item => (
        <div key={item.keyId} className={cn(grid, 'grid grid-cols-[minmax(0,1fr)_auto_auto] gap-y-2 py-3.5 text-[12px] transition-colors hover:bg-surface-2/50')}>
          <button type="button" disabled={busy} onClick={() => onAction(item, 'details')} title={item.name}
            className="group flex min-w-0 cursor-pointer items-center gap-2.5 text-left">
            <KeyIcon item={item} />
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold text-fg group-hover:text-accent-ink">{item.name}</span>
              <code className="mt-0.5 block truncate text-[11px] text-fg-3">{item.hint}</code>
            </span>
          </button>
          <div><KeyStatus item={item} t={t} /></div>
          <ScopeSummary item={item} t={t} />
          <div className="col-span-3 flex flex-wrap justify-between gap-2 text-[11.5px] tabular-nums text-fg-3 @2xl:contents @2xl:text-fg-2">
            <span title={item.lastUsedAt ? dateTime(item.lastUsedAt) : undefined}>
              <span className="@2xl:hidden">{t('lastUsed')}: </span>{lastUsed(item.lastUsedAt, t)}
            </span>
            <span title={item.expiresAt ? dateTime(item.expiresAt) : undefined}>
              <span className="@2xl:hidden">{item.expiresAt && !item.revokedAt ? `${t('expires')}: ` : ''}</span>{expiry(item, t)}
            </span>
          </div>
          <div className="col-start-3 row-start-1 flex items-center justify-end gap-1 @2xl:col-auto @2xl:row-auto">
            <button type="button" disabled={busy} onClick={() => onAction(item, 'details')}
              className="hidden cursor-pointer font-medium text-accent-ink hover:underline @2xl:block">{t('details')}</button>
            <KeyMenu item={item} t={t} onAction={onAction} busy={busy} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function KeyDetails({ item, t, owner, onAction, onClose }: {
  item: ApiKey
  t: KeyText
  owner: string
  onAction: OnAction
  onClose: () => void
}) {
  const actions = keyActions(item)
  const fields = [
    [t('owner'), owner], [t('created'), dateTime(item.createdAt)],
    [t('lastUsed'), item.lastUsedAt ? dateTime(item.lastUsedAt) : t('never')],
    item.revokedAt ? [t('revokedAt'), dateTime(item.revokedAt)] : [t('expires'), item.expiresAt ? dateTime(item.expiresAt) : t('permanent')],
  ]
  return (
    <Modal open onOpenChange={open => { if (!open) onClose() }} title={item.name} description={item.hint}
      maxWidth="max-w-[490px] [overflow-wrap:anywhere]" icon={<KeyRound className="size-5" />}>
      <dl className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface-2/60 p-3">
        {fields.map(([name, value]) => (
          <div key={name}><dt className="mb-1 text-xs text-fg-3">{name}</dt><dd className="text-[12.5px] font-medium text-fg">{value}</dd></div>
        ))}
      </dl>
      <div className="mb-2 mt-4 flex flex-wrap items-center gap-2">
        <b className="text-[13px] font-medium">{t('scopes')} · {item.scopes.length}</b>
        <KeyStatus item={item} t={t} />
        <button type="button" onClick={() => onAction(item, 'preview')} className="ml-auto inline-flex cursor-pointer items-center gap-1 text-xs text-accent-ink">
          <Terminal className="size-3.5" />{t('preview')}
        </button>
      </div>
      <div className="divide-y divide-line rounded-xl border border-line">
        {item.scopes.map(scope => <EndpointLine key={scope} scope={scope} t={t} />)}
      </div>
      <div className="mt-3 flex flex-wrap">
        {actions.filter(a => ['pause', 'resume', 'rotate', 'revoke'].includes(a)).map(action => {
          const Icon = icons[action]
          return <Button key={action} size="sm" variant="ghost" onClick={() => onAction(item, action)}
            className={cn('px-2', action === 'revoke' && 'text-red-600 hover:text-red-600 dark:text-red-400')}>
            <Icon className="size-3.5" />{t(action)}
          </Button>
        })}
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-line pt-3">
        <Button variant="ghost" onClick={onClose}>{t('close')}</Button>
        <Button onClick={() => onAction(item, 'clone')}>{t('clone')}</Button>
        {actions.includes('edit') && <Button variant="primary" onClick={() => onAction(item, 'edit')}>{t('edit')}</Button>}
      </div>
    </Modal>
  )
}
