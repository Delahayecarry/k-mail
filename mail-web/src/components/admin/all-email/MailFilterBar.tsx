import { useRef, useState, type ReactNode } from 'react'
import dayjs from 'dayjs'
import {
  ArrowDownWideNarrow, CalendarDays, Check, ChevronDown, Filter, KeyRound, Paperclip, RotateCcw, Search,
  SlidersHorizontal, X, type LucideIcon,
} from 'lucide-react'
import {
  Button, Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger,
  Input, Modal, Select,
} from '@/components/ui'
import type { Lang } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { AllEmailT } from '../AllEmailPage'
import { metricLabels, states } from '../analysis/report'
import {
  clearMetric, defaults, fieldLabels, fields, matchLabels, statusLabels, withDates, withTerm,
  type MailFilters, type MailStatus, type SearchField, type TextMatch, type useMailFilters,
} from './filters'

interface Props {
  controls: ReturnType<typeof useMailFilters>
  tt: AllEmailT
  lang: Lang
}

interface Options {
  value: MailFilters
  update: (patch: Partial<MailFilters>) => void
  tt: AllEmailT
}

const statuses = Object.keys(statusLabels) as MailStatus[]
const matchModes = Object.keys(matchLabels) as TextMatch[]
const deliveryOf = (f: MailFilters) => f.status === 'send' && states.find(key => key === f.metric)
const flags = [
  { key: 'hasCode', Icon: KeyRound },
  { key: 'hasAttachment', Icon: Paperclip },
] as const

function datePresets(tt: AllEmailT) {
  const now = dayjs()
  const day = (ago: number) => now.subtract(ago, 'day').format('YYYY-MM-DD')
  return [
    { label: tt('allTime'), from: '', to: '' },
    { label: tt('today'), from: day(0), to: day(0) },
    { label: tt('yesterday'), from: day(1), to: day(1) },
    { label: tt('lastWeek'), from: day(6), to: day(0) },
    { label: tt('lastMonth'), from: day(29), to: day(0) },
    { label: tt('thisMonth'), from: now.startOf('month').format('YYYY-MM-DD'), to: day(0) },
  ]
}

function dateLabel({ since, through, from, to }: MailFilters, tt: AllEmailT) {
  if (since && through) {
    return `${dayjs(since).format('YYYY-MM-DD HH:mm:ss')} – ${dayjs(through).format(from === to ? 'HH:mm:ss' : 'YYYY-MM-DD HH:mm:ss')}`
  }
  if (!from) return `${tt('dateTo')}: ${to}`
  if (!to) return `${tt('dateFrom')}: ${from}`
  return from === to ? from : `${from} – ${to}`
}

function FilterMenu({ label, icon: Icon, active, children }: {
  label: string; icon: LucideIcon; active: boolean; children: ReactNode
}) {
  return (
    <Dropdown>
      <DropdownTrigger asChild>
        <Button variant={active ? 'soft' : 'secondary'} title={label}
          className="group min-w-0 flex-1 justify-between gap-1 rounded-xl px-2 text-xs @min-[430px]:px-2.5 @min-[430px]:text-[13px] @min-[720px]:w-[9rem] @min-[720px]:flex-none">
          <Icon className="hidden size-4 shrink-0 @min-[430px]:block" />
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-70 transition-transform group-data-[state=open]:rotate-180" />
        </Button>
      </DropdownTrigger>
      <DropdownContent align="start">{children}</DropdownContent>
    </Dropdown>
  )
}

function Choice({ label, active, onSelect }: { label: string; active: boolean; onSelect: () => void }) {
  return (
    <DropdownItem onSelect={onSelect} className={cn('justify-between', active && 'bg-accent-soft font-medium text-accent-ink')}>
      {label}
      {active && <Check className="size-4" />}
    </DropdownItem>
  )
}

function StatusMenu({ value, update, tt, lang }: Options & { lang: Lang }) {
  const delivery = deliveryOf(value)
  return (
    <FilterMenu icon={Filter} label={delivery ? metricLabels[lang][delivery] : tt(statusLabels[value.status])} active={value.status !== 'all'}>
      <DropdownLabel>{tt('colStatus')}</DropdownLabel>
      {statuses.map(status => (
        <Choice key={status} active={!delivery && status === value.status} label={tt(statusLabels[status])}
          onSelect={() => update({ status, ...((delivery || value.metric === 'sent') && clearMetric) })} />
      ))}
      <DropdownSeparator />
      <DropdownLabel>{tt('delivery')}</DropdownLabel>
      {states.map(metric => (
        <Choice key={metric} active={metric === delivery} label={metricLabels[lang][metric]}
          onSelect={() => update({ ...clearMetric, status: 'send', metric })} />
      ))}
    </FilterMenu>
  )
}

function FlagButtons({ value, update, tt }: Options) {
  return flags.map(({ key, Icon }) => (
    <Button key={key} variant={value[key] ? 'soft' : 'secondary'} aria-pressed={value[key]}
      className="rounded-xl px-3 text-[13px]" onClick={() => update({ [key]: !value[key] })}>
      <Icon className="size-4" />{tt(key)}
    </Button>
  ))
}

function FilterDialog({ controls, tt, lang, datesOnly, close }: Props & {
  datesOnly: boolean; close: () => void
}) {
  const { filters, field, apply } = controls
  const [form, setForm] = useState(filters)
  const update = (patch: Partial<MailFilters>) => setForm(prev => ({ ...prev, ...patch }))
  const invalid = Boolean(form.from && form.to && form.from > form.to)
  const submit = () => {
    if (invalid) return
    const terms: MailFilters['terms'] = {}
    for (const key of fields) {
      const value = form.terms[key]?.trim()
      if (value) terms[key] = value
    }
    let next = { ...form, terms }
    if (datesOnly || form.from !== filters.from || form.to !== filters.to) next = withDates(next, form.from, form.to)
    apply(next, terms[field] ? field : fields.find(key => terms[key]) ?? field)
    close()
  }
  return (
    <Modal open onOpenChange={open => { if (!open) close() }} maxWidth={datesOnly ? 'max-w-md' : 'max-w-xl'}
      title={datesOnly ? tt('customDate') : tt('combined')} description={datesOnly ? tt('rangeHint') : tt('combinedHint')}
      icon={datesOnly ? <CalendarDays className="size-5" /> : <SlidersHorizontal className="size-5" />}>
      <form className="@container space-y-4" onSubmit={e => { e.preventDefault(); submit() }}>
        {!datesOnly && <>
          <div className="flex flex-wrap gap-2">
            <div className="flex min-w-0 grow basis-60 gap-2">
              <StatusMenu tt={tt} lang={lang} value={form} update={update} />
              <Select<TextMatch> label={tt('cMatch')} value={form.textMatch} onChange={textMatch => update({ textMatch })}
                className="flex-1 gap-1 px-2 text-xs @min-[430px]:text-[13px]"
                options={matchModes.map(value => ({ value, label: tt(matchLabels[value]) }))} />
            </div>
            <div className="flex gap-2">
              <FlagButtons tt={tt} value={form} update={update} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {fields.map(key => (
              <label key={key} className={cn('min-w-0 text-xs font-medium text-fg-2', key === 'any' && 'col-span-2',
                (key === 'senderAddress' || key === 'recipientAddress') && '@max-[420px]:col-span-2')}>
                {tt(fieldLabels[key])}
                <Input className="mt-1.5 h-9 px-2.5 font-normal" value={form.terms[key] ?? ''} maxLength={512}
                  placeholder={key === 'any' ? tt('anyPlaceholder') : undefined}
                  onChange={e => update({ terms: { ...form.terms, [key]: e.target.value } })} />
              </label>
            ))}
          </div>
        </>}
        <div>
          <div className="grid grid-cols-2 gap-3">
            {(['from', 'to'] as const).map(key => (
              <label key={key} className="min-w-0 text-xs font-medium text-fg-2">
                {key === 'from' ? tt('dateFrom') : tt('dateTo')}
                <Input type="date" value={form[key]} min={key === 'to' ? form.from || undefined : undefined}
                  className="mt-1.5 h-9 min-w-0 px-2 font-normal tabular-nums"
                  onChange={e => update({ [key]: e.target.value })} />
              </label>
            ))}
          </div>
          {invalid ? <p role="alert" className="mt-2 text-xs text-red-500">{tt('rangeInvalid')}</p>
            : !datesOnly && <p className="mt-2 text-xs text-fg-3">
              {form.since && form.from === filters.from && form.to === filters.to ? dateLabel(form, tt) : tt('rangeHint')}
            </p>}
        </div>
        <div className="sticky -bottom-4 -mx-4 -mb-4 flex items-center justify-end gap-2 border-t border-line bg-[var(--c-surface-solid)] px-4 py-3 sm:-bottom-5 sm:-mx-5 sm:-mb-5 sm:px-5">
          <Button variant="ghost" className="mr-auto px-2" onClick={() => setForm(datesOnly
            ? withDates(form, '', '') : { ...defaults, timeSort: form.timeSort })}>{tt('clear')}</Button>
          <Button variant="ghost" onClick={close}>{tt('cancel')}</Button>
          <Button type="submit" variant="primary" disabled={invalid}>{tt('apply')}</Button>
        </div>
      </form>
    </Modal>
  )
}

export function MailFilterBar({ controls, tt, lang }: Props) {
  const { filters: f, field, inputRef, getDraft, cancelPending, scheduleSearch, apply } = controls
  const composing = useRef(false)
  const [dialog, setDialog] = useState<'dates' | 'combined' | null>(null)
  const dates = datePresets(tt)
  const preset = !f.since && dates.find(item => item.from === f.from && item.to === f.to)
  const placeholder = field === 'any' ? tt('anyPlaceholder') : tt('searchBy').replace('{field}', tt(fieldLabels[field]))
  const update = (patch: Partial<MailFilters>) => apply({ ...getDraft(), ...patch })
  const open = (kind: 'dates' | 'combined') => {
    apply(getDraft())
    setDialog(kind)
  }
  const clear = () => {
    apply(withTerm(f, field, ''))
    inputRef.current?.focus()
  }

  return (
    <div className="@container w-full min-w-0">
      <div className="flex flex-col gap-2 @min-[720px]:flex-row">
        <div role="search" className="flex h-9 min-w-0 items-center rounded-xl border border-line-strong bg-surface transition-[border-color,box-shadow] hover:border-fg-3/50 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/15 @min-[720px]:flex-1">
          <Select<SearchField> value={field} onChange={next => apply(getDraft(), next)} focusAfterSelect={inputRef}
            searchable={false} label={tt('fieldHint')}
            options={fields.map(key => ({ value: key, label: tt(fieldLabels[key]) }))}
            contentClassName="max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))]"
            className="h-full max-w-[46%] shrink-0 rounded-l-xl rounded-r-none border-0 bg-transparent shadow-none hover:bg-surface-2/70 focus-visible:ring-0 data-[state=open]:ring-0" />
          <span className="h-4 w-px shrink-0 bg-line-strong" />
          <input ref={inputRef} defaultValue={f.terms[field] || ''} maxLength={512} aria-label={placeholder} placeholder={placeholder}
            autoComplete="off" enterKeyHint="search" onChange={() => { if (!composing.current) scheduleSearch() }}
            onCompositionStart={() => { composing.current = true; cancelPending() }}
            onCompositionEnd={() => { composing.current = false; scheduleSearch() }}
            onKeyDown={e => {
              if (composing.current || e.nativeEvent.isComposing) return
              if (e.key === 'Enter') apply(getDraft())
              if (e.key === 'Escape') {
                if (e.currentTarget.value) clear()
                else inputRef.current?.blur()
              }
            }}
            className="peer h-full min-w-0 flex-1 bg-transparent px-3 text-[13px] text-fg placeholder:text-fg-3 focus:outline-none" />
          <button type="button" aria-label={tt('clearSearch')} title={tt('clearSearch')} onClick={clear}
            className="cursor-pointer rounded-full p-1 text-fg-3 hover:bg-surface-3 hover:text-fg peer-placeholder-shown:hidden"><X className="size-3.5" /></button>
          <button type="button" aria-label={tt('search')} title={tt('search')} onClick={() => apply(getDraft())}
            className="mx-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-fg-3 hover:bg-accent-soft hover:text-accent-ink">
            <Search className="size-4" />
          </button>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <StatusMenu tt={tt} lang={lang} value={f} update={update} />
          <FilterMenu icon={CalendarDays} label={preset ? preset.label : tt('customDate')} active={Boolean(f.from || f.to)}>
            {dates.map(item => <Choice key={item.label} label={item.label} active={item === preset}
              onSelect={() => apply(withDates(getDraft(), item.from, item.to))} />)}
            <DropdownSeparator />
            <Choice label={tt('customDate')} active={!preset} onSelect={() => open('dates')} />
          </FilterMenu>
          <div className="hidden gap-2 @min-[960px]:flex">
            <FlagButtons tt={tt} value={f} update={update} />
          </div>
          <Button variant="soft" className="shrink-0 rounded-xl px-2.5 text-xs @min-[430px]:px-3 @min-[430px]:text-[13px]"
            onClick={() => open('combined')}>
            <SlidersHorizontal className="hidden size-4 @min-[320px]:block" />{tt('combined')}
          </Button>
        </div>
      </div>
      {dialog && <FilterDialog controls={controls} tt={tt} lang={lang} datesOnly={dialog === 'dates'} close={() => setDialog(null)} />}
    </div>
  )
}

export function ActiveFilters({ controls, tt, lang, selecting }: Props & { selecting: boolean }) {
  const { filters: f, field, getDraft, inputRef, apply, toggleSort } = controls
  const delivery = deliveryOf(f)
  const chips: { key: string; label: string; remove: () => void; edit?: () => void }[] = []
  for (const key of fields) {
    if (!f.terms[key]) continue
    chips.push({
      key,
      label: `${tt(fieldLabels[key])}: ${f.terms[key]}`,
      remove: () => apply(withTerm(getDraft(), key, '')),
      edit: () => {
        apply(getDraft(), key)
        window.requestAnimationFrame(() => inputRef.current?.select())
      },
    })
  }
  if (f.textMatch !== 'include') chips.push({
    key: 'textMatch', label: `${tt('cMatch')}: ${tt(matchLabels[f.textMatch])}`,
    remove: () => apply({ ...getDraft(), textMatch: 'include' }),
  })
  if (f.status !== 'all') chips.push({
    key: 'status',
    label: delivery ? metricLabels[lang][delivery] : tt(statusLabels[f.status]),
    remove: () => apply({ ...getDraft(), status: 'all', ...(delivery && clearMetric) }),
  })
  if (f.metric && !delivery) chips.push({
    key: 'metric',
    label: `${metricLabels[lang][f.metric]}${f.match ? ` · ${f.label || f.match}` : ''}`,
    remove: () => apply({ ...getDraft(), ...clearMetric }),
  })
  if (f.from || f.to) chips.push({ key: 'date', label: dateLabel(f, tt), remove: () => apply(withDates(getDraft(), '', '')) })
  for (const { key } of flags) {
    if (f[key]) chips.push({ key, label: tt(key), remove: () => apply({ ...getDraft(), [key]: false }) })
  }
  const canReset = chips.length > 0 || f.timeSort === 1 || field !== 'any'
  return (
    <div className={selecting ? 'flex w-full flex-wrap items-center gap-2 md:contents' : 'contents'}>
      {chips.length > 0 && <div className={cn('order-last flex min-w-0 basis-full flex-wrap items-center gap-1.5 @min-[620px]:order-none @min-[620px]:flex-1',
        selecting && 'max-md:order-none max-md:basis-auto')}>
        {chips.map(({ key, label, remove, edit }) => (
          <span key={key} className="inline-flex min-w-0 max-w-full items-center rounded-full bg-accent-soft pl-2.5 pr-1 text-xs text-accent-ink">
            {edit ? <button type="button" title={label} className="max-w-72 cursor-pointer truncate py-1 hover:underline" onClick={edit}>{label}</button>
              : <span title={label} className="max-w-72 truncate py-1">{label}</span>}
            <button type="button" aria-label={tt('removeFilter').replace('{filter}', label)} onClick={remove}
              className="ml-1 shrink-0 cursor-pointer rounded-full p-1 hover:bg-accent-tint"><X className="size-3" /></button>
          </span>
        ))}
      </div>}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {canReset && <Button variant="ghost" size="sm" className="px-2" onClick={() => apply(defaults, 'any')}>
          <RotateCcw className="size-3.5" />{tt('reset')}
        </Button>}
        <Button variant="ghost" size="sm" title={tt(f.timeSort ? 'sortDesc' : 'sortAsc')} onClick={toggleSort} className="px-2">
          <ArrowDownWideNarrow className={cn('size-4', f.timeSort === 1 && 'rotate-180 text-accent-ink')} />
          {tt(f.timeSort ? 'sortAsc' : 'sortDesc')}
        </Button>
      </div>
    </div>
  )
}
