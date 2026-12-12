import { useState } from 'react'
import { ArrowUpRight, Boxes, ChartPie, ChevronRight, Clock3, Inbox, MailCheck, Waypoints } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Empty, Panel, Segments, type PanelProps } from './parts'
import { metricLabels, num, pct, states, type Delivery } from './report'

const colors: Record<Delivery, string> = {
  delivered: '#14b892', submitted: 'var(--c-accent)', delayed: '#eaa430',
  bounced: '#ff8050', failed: '#ed5873', complaints: '#ab78ee', other: '#9aa7bf',
}

export function DeliveryQuality({ data, lang, drill, enabled }: PanelProps & { enabled: boolean }) {
  const [hover, setHover] = useState<Delivery | null>(null)
  const zh = lang === 'zh'
  const labels = metricLabels[lang]
  const { delivery } = data
  const total = delivery.total
  const entries = states.filter(key => key !== 'other' || delivery[key] > 0)
  let position = 0
  const arcs = entries.map(key => {
    const start = position
    const length = total ? delivery[key] / total * 100 : 0
    position += length
    return { key, start, length }
  })
  return (
    <Panel icon={MailCheck} title={zh ? '投递质量' : 'Delivery status'} tools={
      <span className="text-[11.5px] text-fg-3">{enabled ? (zh ? '按最新状态' : 'Latest status') : (zh ? '发件已关闭' : 'Sending disabled')}</span>
    }>
      <div className="flex flex-1 flex-col justify-center gap-3.5 @min-[297px]/panel:flex-row @min-[297px]/panel:items-center @md/panel:gap-5">
        <button type="button" disabled={!drill || !total} onClick={() => drill?.(data, hover || 'attempts')}
          className="relative mx-auto aspect-square w-[125px] shrink-0 rounded-full enabled:cursor-pointer @min-[297px]/panel:w-[36%] @min-[297px]/panel:max-w-[172px]">
          <svg viewBox="0 0 112 112" className="size-full -rotate-90" aria-hidden>
            <circle cx="56" cy="56" r="47" fill="none" stroke="var(--c-surface-2)" strokeWidth="11" />
            {arcs.map(({ key, start, length }) => length > 0 && (
              <circle key={key} cx="56" cy="56" r="47" pathLength="100" fill="none" stroke={colors[key]}
                strokeDasharray={`${length === 100 ? 100 : Math.max(length * .75, length - .6)} 100`} strokeDashoffset={-start}
                strokeWidth={key === hover ? 14 : 11} opacity={hover && key !== hover ? .36 : 1}
                onPointerEnter={() => setHover(key)} onPointerLeave={() => setHover(null)} />
            ))}
          </svg>
          <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <strong className="text-xl font-semibold tracking-tight text-fg tabular-nums">{num(hover ? delivery[hover] : total)}</strong>
            <span className="text-[11px] text-fg-3">{hover ? labels[hover] : zh ? '发件记录' : 'All attempts'}</span>
          </span>
        </button>
        <div className="min-w-0 flex-1 space-y-0.5">
          {entries.map(key => (
            <button type="button" key={key} onClick={() => drill?.(data, key)} disabled={!drill || !delivery[key]}
              onPointerEnter={() => setHover(key)} onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(key)} onBlur={() => setHover(null)}
              className="flex w-full items-center gap-1.5 rounded-lg px-1 py-1.5 text-xs text-fg-2 tabular-nums enabled:cursor-pointer enabled:hover:bg-surface-2 @md/panel:gap-2">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[key] }} />
              <span className="truncate">{labels[key]}</span>
              <span className="ml-auto font-semibold text-fg">{num(delivery[key])}</span>
              <span className="w-11 text-right text-[11px] text-fg-3">{pct(delivery[key], total)}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 border-t border-line pt-3 text-[11px] leading-relaxed text-fg-3">
        {zh ? '按发件记录计数。站内信、Cloudflare 和 Sendflare 使用系统记录，Resend 以回执更新。提交不等于送达。'
          : 'Resend updates by webhook. Internal mail, Cloudflare and Sendflare use system records. Submission does not confirm delivery.'}
      </p>
    </Panel>
  )
}

export function AddressStats({ data, lang }: PanelProps) {
  const zh = lang === 'zh'
  const { temporary, permanent, expired, expiring, activeVolume } = data.mailboxes
  const { active } = data.summary
  const available = permanent + temporary
  const split = [
    { label: zh ? '永久邮箱' : 'Permanent', n: permanent, color: 'bg-accent' },
    { label: zh ? '临时邮箱' : 'Temporary', n: temporary, color: 'bg-teal-500' },
  ]
  const detail = [
    { label: zh ? '24 小时内到期' : 'Expiring in 24h', n: expiring, warning: true },
    { label: zh ? '已过期待清理' : 'Awaiting cleanup', n: expired, warning: true },
    { label: zh ? '区间内闲置' : 'Idle in period', n: available - active },
    { label: zh ? '每个活跃邮箱平均收件' : 'Mail per active address', n: active ? activeVolume / active : 0 },
  ]
  return (
    <Panel id="address-stats" title={zh ? '邮箱概况' : 'Mailbox health'} icon={Boxes}
      tools={<span className="text-[11.5px] text-fg-3">{zh ? '当前快照' : 'Snapshot'}</span>}>
      <div className="flex items-baseline justify-between gap-1.5">
        <div className="text-xs text-fg-2">
          <strong className="mr-2 text-[26px] font-semibold tracking-tight text-fg tabular-nums">{num(available)}</strong>
          {zh ? '有效邮箱' : 'Valid addresses'}
        </div>
        <span className="text-xs text-fg-2">{zh ? '活跃率' : 'Active'} <b className="font-semibold text-accent-ink">{pct(active, available)}</b></span>
      </div>
      <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-surface-2">
        {split.map(row => row.n > 0 && <div key={row.label} className={row.color} style={{ flex: row.n }} />)}
      </div>
      <div className="mt-3 mb-4 grid grid-cols-2 gap-2">
        {split.map(row => <div key={row.label} className="text-xs text-fg-2">
          <div className="flex items-center gap-1.5"><span className={cn('size-2 rounded-full', row.color)} />{row.label}</div>
          <strong className="mr-1.5 text-base font-semibold text-fg tabular-nums">{num(row.n)}</strong>
          <span className="text-[11px] text-fg-3">{pct(row.n, available)}</span>
        </div>)}
      </div>
      <dl className="mt-auto space-y-3 border-t border-line pt-4 text-xs">
        {detail.map(row => <div className="flex items-center justify-between gap-2" key={row.label}>
          <dt className="flex items-center gap-1.5 text-fg-2">
            {row.warning && row.n > 0 && <Clock3 className="size-3 text-amber-500" />}{row.label}
          </dt>
          <dd className={cn('font-semibold text-fg tabular-nums', row.warning && row.n > 0 && 'text-amber-700 dark:text-amber-400')}>{num(row.n)}</dd>
        </div>)}
      </dl>
    </Panel>
  )
}

export function Sources({ data, lang, drill }: PanelProps) {
  const [mode, setMode] = useState<'sender' | 'origin'>('sender')
  const zh = lang === 'zh'
  const title = zh ? '邮件来源' : 'Mail sources'
  const labels = metricLabels[lang]
  const rows = mode === 'sender' ? data.senders : data.origins
  const total = data.summary.received
  const other = total - rows.reduce((n, item) => n + item.total, 0)
  const entries = other > 0 ? [...rows, { name: labels.other, total: other }] : rows
  return <Panel title={title} icon={Waypoints} tools={
    <Segments<'sender' | 'origin'> value={mode} label={title} onChange={setMode}
      items={[{ value: 'sender', label: labels.sender }, { value: 'origin', label: labels.origin }]} />
  }>
    {total ? entries.map(({ name, total: n }, i) => (
      <button key={`${i}:${name}`} type="button" title={name} disabled={!drill || i === rows.length}
        onClick={() => drill?.(data, mode, name)}
        className="flex w-full flex-1 items-center gap-3 rounded-lg px-1.5 py-2 text-xs tabular-nums enabled:cursor-pointer enabled:hover:bg-surface-2">
        <span className="w-[37%] truncate text-left text-fg-2">{name}</span>
        <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
          <span className={cn('absolute inset-y-0 left-0 rounded-full', i === rows.length ? 'bg-fg-3/50' : 'bg-accent/75')}
            style={{ width: `${n / total * 100}%` }} />
        </span>
        <span className="w-14 text-right font-semibold text-fg">{num(n)}</span>
        <span className="w-10 text-right text-fg-3">{pct(n, total)}</span>
      </button>
    )) : <Empty lang={lang} />}
  </Panel>
}

export function TopAddresses({ data, lang, drill }: PanelProps) {
  const zh = lang === 'zh'
  return <Panel title={zh ? '收件邮箱排行' : 'Top addresses'} icon={Inbox}
    tools={<span className="text-[11px] text-fg-3">{zh ? '不含无人收件' : 'Assigned mail only'}</span>}>
    {data.accounts.length ? data.accounts.map((row, i) => (
      <button key={row.accountId} type="button" title={row.email} disabled={!drill}
        onClick={() => drill?.(data, 'mailbox', row.accountId, row.email)}
        className="group flex w-full flex-1 items-center gap-2 rounded-lg px-1 py-1.5 text-xs tabular-nums enabled:cursor-pointer enabled:hover:bg-surface-2">
        <span className={cn('grid size-5 shrink-0 place-items-center rounded-md text-[11px] font-semibold', i < 3 ? 'bg-accent-soft text-accent-ink' : 'text-fg-3')}>{i + 1}</span>
        <span className={cn('min-w-0 flex-1 truncate text-left text-fg-2', !!row.isDel && 'line-through')}>{row.email}</span>
        {!!(row.isDel || row.isTemp) && <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-2">
          {row.isDel ? (zh ? '已删除' : 'Deleted') : (zh ? '临时' : 'Temp')}
        </span>}
        <strong className="font-semibold text-fg">{num(row.total)}</strong>
        {drill && <ChevronRight className="size-3 text-fg-3 group-hover:text-accent" />}
      </button>
    )) : <Empty lang={lang} />}
  </Panel>
}

export function Inventory({ data, lang, drill }: PanelProps) {
  const zh = lang === 'zh'
  const { received, attempts, deleted, users } = data.retained
  const items = [
    { label: zh ? '收件记录' : 'Received', value: received, status: 'receive' },
    { label: zh ? '发件记录' : 'Sent records', value: attempts, status: 'send' },
    { label: zh ? '其中已删除' : 'Marked deleted', value: deleted, status: 'delete' },
    { label: zh ? '现有用户' : 'Current users', value: users },
  ]
  return <Panel title={zh ? '当前存量' : 'Retained data'} icon={ChartPie}
    tools={<span className="text-[11px] text-fg-3">{zh ? '全站保留记录，永久清理后会减少' : 'All retained records, excluding purged data'}</span>}>
    <div className="grid grid-cols-2 gap-4 @xl:grid-cols-4">
      {items.map(item => (
        <button key={item.label} type="button" disabled={!item.status || !drill} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2/70 px-3 py-2 text-left enabled:cursor-pointer enabled:hover:bg-accent-soft"
          onClick={() => { window.location.hash = `#/all-email?status=${item.status}` }}>
          <span className="text-[11.5px] text-fg-2">{item.label}<strong className="mt-0.5 block text-base font-semibold text-fg tabular-nums">{num(item.value)}</strong></span>
          {drill && item.status && <ArrowUpRight className="size-3.5 text-fg-3" />}
        </button>
      ))}
    </div>
  </Panel>
}
