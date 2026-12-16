import { useState } from 'react'
import dayjs from 'dayjs'
import { Check, Fingerprint, Inbox, KeyRound, Loader2, Mail, Pencil, Send, ShieldCheck, Ticket } from 'lucide-react'
import { Button, Input, Modal, Select } from '@/components/ui'
import { cn } from '@/lib/utils'
import { Checkbox } from '../kit'
import {
  API_KEY_DAYS, API_KEY_NAME_LENGTH, API_KEY_ROUTES, API_KEY_SCOPES, applyPreset, changeScopes, groups, presets,
  type ApiKey, type ApiKeyGroup, type ApiKeyScope, type KeyFields,
} from './model'
import type { KeyText } from './text'

const presetIcons = { readOnly: Inbox, sendOnly: Send, readSend: Mail, inviteLookup: Ticket }
const methodColors = {
  GET: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  PUT: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  DELETE: 'bg-red-500/10 text-red-600 dark:text-red-300',
}

export function ScopeTabs({ t, group, onSelect, selected, hideEmpty }: {
  t: KeyText
  group: ApiKeyGroup
  onSelect: (group: ApiKeyGroup) => void
  selected: ApiKeyScope[]
  hideEmpty?: boolean
}) {
  return (
    <div role="group" aria-label={t('groups')} className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-line bg-surface-2 p-1">
      {groups.map(({ id, scopes }) => {
        const count = scopes.filter(s => selected.includes(s)).length
        if (hideEmpty && !count) return null
        return (
          <button type="button" key={id} aria-pressed={id === group} onClick={() => onSelect(id)}
            className={cn('h-7.5 min-w-max flex-1 cursor-pointer whitespace-nowrap rounded-lg px-1 text-[11px] sm:text-xs',
              id === group ? 'bg-surface font-semibold text-fg shadow-card' : 'text-fg-2 hover:text-fg')}>
            {t(id)}{count > 0 && <span className="ml-1 font-semibold tabular-nums text-accent-ink">{count}</span>}
          </button>
        )
      })}
    </div>
  )
}

export function EndpointLine({ scope, t, checked, onChange }: {
  scope: ApiKeyScope
  t: KeyText
  checked?: boolean
  onChange?: (value: boolean) => void
}) {
  const { method, path } = API_KEY_ROUTES[scope]
  const Row = onChange ? 'label' : 'div'
  return (
    <Row className={cn(
      'flex min-h-9 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-[12.5px] text-fg-2 max-[499px]:py-1',
      onChange && 'cursor-pointer hover:bg-surface-2/70',
      checked && 'bg-accent-soft/70 font-medium text-fg'
    )}>
      {onChange && <input type="checkbox" className="size-4 shrink-0 cursor-pointer accent-[var(--c-accent)]"
        checked={checked} onChange={e => onChange(e.target.checked)} />}
      {t(scope)}
      <span className={cn('ml-auto rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold', methodColors[method])}>
        {method}
      </span>
      <code className={cn('w-full text-[11px] font-normal text-fg-3 min-[500px]:w-[190px]',
        onChange ? 'max-[499px]:pl-6' : 'min-[370px]:max-[500px]:w-[22ch]')}>
        /api{path}
      </code>
    </Row>
  )
}

function BulkSelection({ count, total, global, t, onChange }: {
  count: number
  total: number
  global?: boolean
  t: KeyText
  onChange: (value: boolean) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-3">
      {global && <span className="text-[13px] font-medium text-fg-2">{t('scopes')}</span>}
      <span aria-live={global ? 'polite' : undefined}>
        {t('selected').replace('{n}', String(count)).replace('{total}', String(total))}
      </span>
      <Checkbox
        className={cn('gap-2 text-xs font-medium text-fg-2', global ? 'ml-auto' : 'order-first')}
        label={t(global ? 'selectAll' : 'selectGroup')}
        checked={count === total}
        indeterminate={count > 0 && count < total}
        onChange={onChange}
      />
      <button type="button" disabled={!count} onClick={() => onChange(false)}
        className={cn('cursor-pointer py-1 font-medium text-accent-ink hover:underline disabled:pointer-events-none disabled:opacity-40', global ? 'ml-1' : 'ml-auto')}>
        {t(global ? 'clearAll' : 'clearGroup')}
      </button>
    </div>
  )
}

export function KeyEditor({ t, owner, source, edit, focusScope, saving, onSave, onClose }: {
  t: KeyText
  owner: string
  source?: ApiKey
  edit: boolean
  focusScope?: ApiKeyScope
  saving: boolean
  onSave: (fields: KeyFields, days: number) => void
  onClose: () => void
}) {
  const [name, setName] = useState(() => {
    if (!source) return ''
    const suffix = edit ? '' : t('copySuffix')
    return source.name.slice(0, API_KEY_NAME_LENGTH - suffix.length) + suffix
  })
  const [days, setDays] = useState(30)
  // 所有分组共用一份勾选结果。切换标签只改变当前展示的接口。
  const [selected, setSelected] = useState<ApiKeyScope[]>(source?.scopes ?? presets.readOnly)
  const [group, setGroup] = useState<ApiKeyGroup>(() => API_KEY_ROUTES[focusScope ?? selected[0] ?? 'account:query'].group)
  const visible = groups.find(item => item.id === group)!.scopes
  const countIn = (scopes: ApiKeyScope[]) => scopes.filter(s => selected.includes(s)).length
  const toggle = (scopes: ApiKeyScope[], checked: boolean) => setSelected(prev => changeScopes(prev, scopes, checked))
  const includesAdmin = selected.some(s => API_KEY_ROUTES[s].group !== 'mail')
  const valid = Boolean(name.trim()) && selected.length > 0 && !saving
  const Icon = edit ? Pencil : KeyRound

  return (
    <Modal open onOpenChange={open => { if (!open && !saving) onClose() }}
      title={t(edit ? 'editTitle' : 'createTitle')} description={`${t('owner')}: ${owner}`}
      icon={<Icon className="size-5" />} maxWidth="max-w-[570px]" anchorHeight={740}>
      <form onSubmit={e => {
        e.preventDefault()
        if (valid) onSave({ name: name.trim(), scopes: selected }, days)
      }}>
        <fieldset className="min-w-0" disabled={saving}>
          <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(104px,1fr)] gap-3">
            <label className="min-w-0 text-[13px] font-medium text-fg-2">
              {t('name')}
              <Input className="mt-1.5 font-normal" autoFocus autoComplete="off" maxLength={API_KEY_NAME_LENGTH}
                placeholder={t('nameHint')} value={name} onChange={e => setName(e.target.value)} />
            </label>
            <div className="min-w-0 text-[13px] font-medium text-fg-2">
              {t(edit ? 'expires' : 'lifetime')}
              {edit ? (
                <div className="mt-1.5 flex h-10 items-center rounded-xl border border-line bg-surface-2 px-2.5 text-xs font-normal">
                  {source?.expiresAt ? dayjs(source.expiresAt).format('YYYY-MM-DD') : t('permanent')}
                </div>
              ) : (
                <Select<number> value={days} onChange={setDays} className="mt-1.5 h-10 w-full font-normal"
                  label={t('lifetime')} options={API_KEY_DAYS.map(value => ({
                    value, label: value ? t('days').replace('{n}', String(value)) : t('permanent'),
                  }))} />
              )}
            </div>
          </div>
          <div className="mb-2 mt-3.5">
            <BulkSelection global count={selected.length} total={API_KEY_SCOPES.length} t={t}
              onChange={checked => toggle(API_KEY_SCOPES, checked)} />
          </div>
          <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label={t('presets')}>
            {(Object.keys(presets) as (keyof typeof presets)[]).map(id => {
              const scopes = presets[id]
              const target = groups.find(item => item.scopes.includes(scopes[0]))!
              const active = countIn(target.scopes) === scopes.length && countIn(scopes) === scopes.length
              const PresetIcon = presetIcons[id]
              return (
                <button key={id} type="button" aria-pressed={active} title={t('apply').replace('{group}', t(target.id))}
                  onClick={() => { setSelected(prev => applyPreset(prev, id)); setGroup(target.id) }}
                  className={cn('inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border px-2 text-xs sm:px-2.5',
                    active ? 'border-accent/35 bg-accent-soft text-accent-ink' : 'border-line-strong text-fg-2 hover:bg-surface-2')}>
                  <PresetIcon className="hidden size-3.5 sm:block" />{t(id)}
                </button>
              )
            })}
          </div>
          <div className="overflow-hidden rounded-xl border border-line-strong">
            <ScopeTabs t={t} group={group} onSelect={setGroup} selected={selected} />
            <div className="border-b border-line px-3 py-1.5">
              <BulkSelection count={countIn(visible)} total={visible.length} t={t} onChange={checked => toggle(visible, checked)} />
            </div>
            <div key={group} className="max-h-[clamp(118px,100dvh-410px,336px)] divide-y divide-line overflow-y-auto">
              {visible.map(scope => <EndpointLine key={scope} scope={scope} t={t}
                checked={selected.includes(scope)} onChange={checked => toggle([scope], checked)} />)}
            </div>
          </div>
          <p className={cn('mt-2.5 flex items-start gap-1.5 text-xs',
            includesAdmin ? 'text-amber-700 dark:text-amber-300' : 'text-fg-3')}>
            <ShieldCheck className="size-4 shrink-0" />{t(includesAdmin ? 'adminScopeHint' : 'scopeHint')}
          </p>
        </fieldset>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
          {!edit && <span className="mr-auto hidden text-xs text-fg-3 sm:inline">{t('verifyHint')}</span>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!valid}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : edit ? <Check className="size-4" /> : <Fingerprint className="size-4" />}
            {t(edit ? 'save' : 'verifyCreate')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
