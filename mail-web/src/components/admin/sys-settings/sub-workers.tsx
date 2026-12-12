import { useCallback, useEffect, useState } from 'react'
import dayjs from 'dayjs'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { http } from '@/lib/api'
import type { Lang } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Button, Input } from '@/components/ui'
import { Field, Switch, useConfirm } from '../kit'
import { fmt, type Tt } from './dict'

const ISSUE_MESSAGE = {
  instance_changed: 'subInstanceChanged',
  cursor_rollback: 'subCursorRollback',
  upgrade_required: 'subUpgradeRequired',
} as const

interface SubWorkerRow {
  id: number
  name: string
  url: string
  apiTokenTail: string
  domains: string[]
  status: number
  pending: number
  syncedTotal: number
  lastSyncAt: number
  lastOkAt: number
  lastError: string
  instanceId: string
  cursor: number
  syncIssue: keyof typeof ISSUE_MESSAGE | null
}

interface RebindPreview {
  instanceId: string
  previousInstanceId: string
  cursor: number
  highWater: number
  pending: number
  domains: string[]
  url: string
}

interface TestResult {
  name: string
  version: string
  domains: string[]
  pending: number
}

interface SyncResult {
  isolated?: number
  imported: number
  rejected: number
  skipped: number
  pending: number
}

/** 正在编辑的表单：id 为 0 表示新增 */
interface Draft {
  id: number
  name: string
  url: string
  apiToken: string
  tokenTail: string
}

const EMPTY_DRAFT: Draft = { id: 0, name: '', url: '', apiToken: '', tokenTail: '' }

/** 收信子服务器：列表、添加 / 编辑、启停、立即同步 */
export function SubWorkersPanel({
  lang,
  tt,
  canSet,
  onChanged,
}: {
  lang: Lang
  tt: Tt
  canSet: boolean
  onChanged: () => void
}) {
  const { confirm, confirmElement } = useConfirm(lang)
  const [rows, setRows] = useState<SubWorkerRow[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<Record<number, string>>({})
  const [guideOpen, setGuideOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const mainUrl = window.location.origin

  const load = useCallback(async () => {
    try {
      const list = await http.get<SubWorkerRow[]>('/setting/subWorkerList')
      setRows(list)
      return list
    } catch (err) {
      toast.error((err as Error).message)
      setRows([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // 没有子服务器时默认展开部署说明
  useEffect(() => {
    if (rows && rows.length === 0) setGuideOpen(true)
  }, [rows])

  const openDraft = (next: Draft) => {
    setDraft(next)
    setTestResult(null)
  }

  const runRowAction = async (row: SubWorkerRow, action: string, task: () => Promise<void>) => {
    setBusy((b) => ({ ...b, [row.id]: action }))
    try {
      await task()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy((b) => {
        const next = { ...b }
        delete next[row.id]
        return next
      })
    }
  }

  const test = async () => {
    if (!draft) return
    setTesting(true)
    setTestResult(null)
    try {
      setTestResult(
        await http.post<TestResult>('/setting/subWorkerTest', {
          id: draft.id || undefined,
          url: draft.url,
          apiToken: draft.apiToken,
        })
      )
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setTesting(false)
    }
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    try {
      if (draft.id) {
        const row = await http.put<SubWorkerRow>('/setting/subWorkerUpdate', {
          id: draft.id,
          name: draft.name,
          url: draft.url,
          apiToken: draft.apiToken || undefined,
        })
        if (row?.syncIssue) toast.warning(tt('subSaved'), { description: tt(ISSUE_MESSAGE[row.syncIssue]) })
        else toast.success(tt('subSaved'))
      } else {
        const row = await http.post<SubWorkerRow>('/setting/subWorkerAdd', {
          name: draft.name,
          url: draft.url,
          apiToken: draft.apiToken,
        })
        toast.success(fmt(tt('subAdded'), { name: row.name }))
      }
      setDraft(null)
      await load()
      onChanged()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const toggle = (row: SubWorkerRow, on: boolean) =>
    runRowAction(row, 'status', async () => {
      await http.put('/setting/subWorkerUpdate', { id: row.id, status: on ? 1 : 0 })
      await load()
      onChanged()
    })

  const sync = (row: SubWorkerRow, retry = false) =>
    runRowAction(row, 'sync', async () => {
      try {
        const res = await http.post<SyncResult>('/setting/subWorkerSync', { id: row.id, retry })
        if (res.isolated) toast.warning(lang === 'zh' ? `有 ${res.isolated} 封隔离邮件待重试` : `${res.isolated} quarantined messages`)
        else toast.success(fmt(tt('subSyncDone'), { imported: res.imported, rejected: res.rejected }))
      } finally {
        await load()
      }
    })

  const rebindLabel = (row: SubWorkerRow) => tt(row.syncIssue === 'cursor_rollback' ? 'subResetProgress' : 'subRebind')

  const rebind = (row: SubWorkerRow) =>
    runRowAction(row, 'rebind', async () => {
      const { id } = row
      const preview = await http.post<RebindPreview>('/setting/subWorkerRebindPreview', { id })
      const { instanceId, previousInstanceId, cursor, url } = preview
      const ok = await confirm({
        title: fmt(tt('subRebindTitle'), { name: row.name }),
        description: tt('subRebindDesc'),
        details: (
          <dl className="mb-4 space-y-2 rounded-xl bg-surface-2 p-3 text-xs">
            {[
              [tt('subUrl'), url],
              [tt('domain'), preview.domains.join(', ')],
              [tt('subOldQueue'), previousInstanceId || tt('unknown')],
              [tt('subNewQueue'), instanceId],
              [tt('subSequence'), fmt(tt('subCompare'), { cursor, highWater: preview.highWater })],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-fg-3">{label}</dt>
                <dd className="min-w-0 break-all text-right tabular-nums">{value}</dd>
              </div>
            ))}
            <div className="border-t border-line pt-2 text-right font-medium">{fmt(tt('subPending'), { n: preview.pending })}</div>
          </dl>
        ),
        confirmText: rebindLabel(row),
        danger: true,
      })
      if (!ok) return
      // 回传管理员刚确认的实例、地址和进度，由主站检查预览是否仍有效。
      try {
        await http.post('/setting/subWorkerRebind', { id, ...preview })
      } catch (err) {
        await load()
        throw err
      }
      toast.success(tt('subRebound'))
      const updated = (await load())?.find(item => item.id === id)
      onChanged()
      if (updated?.status === 1 && !updated.syncIssue) await sync(updated)
    })

  const refreshDomains = (row: SubWorkerRow) =>
    runRowAction(row, 'domains', async () => {
      try {
        await http.post('/setting/subWorkerRefresh', { id: row.id })
        toast.success(tt('subDomainsRefreshed'))
        onChanged()
      } finally {
        await load()
      }
    })

  const remove = async (row: SubWorkerRow) => {
    const ok = await confirm({
      title: fmt(tt('subDeleteConfirm'), { name: row.name }),
      description: tt('subDeleteDesc'),
      confirmText: tt('delete'),
      danger: true,
    })
    if (!ok) return
    await runRowAction(row, 'delete', async () => {
      await http.delete('/setting/subWorkerDelete', { id: row.id })
      toast.success(tt('subDeleted'))
      await load()
      onChanged()
    })
  }

  const copyMainUrl = async () => {
    try {
      await navigator.clipboard.writeText(mainUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // 剪贴板不可用时用户可以手动选中复制
    }
  }

  const since = (ts: number) => dayjs(ts).locale(lang === 'zh' ? 'zh-cn' : 'en').fromNow()
  const rebinding = Object.values(busy).includes('rebind')

  const form = draft && (
    <form
      className="space-y-3 rounded-xl border border-accent/25 bg-accent-soft/40 p-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="text-[13px] font-semibold text-fg">{draft.id ? tt('subEdit') : tt('subAdd')}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tt('subUrl')}>
          <Input
            value={draft.url}
            placeholder="https://sub.example.com"
            spellCheck={false}
            autoComplete="off"
            autoFocus
            onChange={(e) => setDraft({ ...draft, url: e.target.value })}
            className="font-mono text-[13px]"
          />
        </Field>
        <Field label={tt('subName')}>
          <Input
            value={draft.name}
            maxLength={40}
            placeholder={tt('subNamePlaceholder')}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            className="text-[13px]"
          />
        </Field>
      </div>
      <Field label={tt('subToken')} hint={draft.id ? fmt(tt('subTokenKeep'), { tail: `…${draft.tokenTail}` }) : undefined}>
        <Input
          type="password"
          value={draft.apiToken}
          placeholder={tt('subTokenPlaceholder')}
          autoComplete="new-password"
          onChange={(e) => setDraft({ ...draft, apiToken: e.target.value })}
          className="font-mono text-[13px]"
        />
      </Field>

      {testResult && (
        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[12.5px] text-emerald-700 dark:text-emerald-300">
          <div className="flex items-center gap-1.5 font-medium">
            <Check className="h-3.5 w-3.5 shrink-0" />
            {fmt(tt('subTestOk'), { version: testResult.version || '?', pending: testResult.pending })}
          </div>
          <div className="mt-0.5 break-all font-mono text-[12px] opacity-85">
            {fmt(tt('subTestDomains'), { domains: testResult.domains.join(', ') || '—' })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
          {tt('cancel')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={testing || !draft.url.trim() || (!draft.id && !draft.apiToken.trim())}
          onClick={() => void test()}
        >
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plug className="h-3.5 w-3.5" />}
          {tt('subTest')}
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={saving || !draft.url.trim() || (!draft.id && !draft.apiToken.trim())}
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          {draft.id ? tt('save') : tt('add')}
        </Button>
      </div>
    </form>
  )

  return (
    <div className="space-y-3">
      <p className="text-[12.5px] leading-relaxed text-fg-3">{tt('subWorkersIntro')}</p>

      {/* 部署说明：没有子服务器时默认展开 */}
      <div className="rounded-xl border border-line bg-surface-2/50">
        <button
          type="button"
          onClick={() => setGuideOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[12.5px] font-medium text-fg-2 hover:text-fg cursor-pointer"
        >
          {tt('subHowTo')}
          <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', guideOpen && 'rotate-180')} />
        </button>
        {guideOpen && (
          <div className="space-y-2.5 border-t border-line px-3.5 py-2.5">
            <ol className="space-y-1.5">
              {[tt('subGuide1'), tt('subGuide2'), tt('subGuide3'), tt('subGuide4')].map((text, i) => (
                <li key={i} className="flex items-start gap-2 text-[12.5px] leading-snug text-fg-2">
                  <span className="mt-px flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10.5px] font-semibold text-accent-ink">
                    {i + 1}
                  </span>
                  <span>{text}</span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-fg-3">{tt('subMainUrl')}</span>
              <code className="min-w-0 break-all rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[12px] text-fg">{mainUrl}</code>
              <button
                type="button"
                onClick={() => void copyMainUrl()}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-accent hover:bg-accent-soft cursor-pointer"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? tt('copied') : tt('copy')}
              </button>
            </div>
            <p className="flex items-start gap-1.5 text-[12px] leading-snug text-amber-600 dark:text-amber-400">
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
              {tt('subGuideSameAccount')}
            </p>
          </div>
        )}
      </div>

      {form}

      {/* 子服务器列表 */}
      <div className="max-h-[46vh] space-y-2 overflow-y-auto">
        {!rows ? (
          <div className="flex justify-center py-6 text-fg-3">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : rows.length === 0 ? (
          !draft && (
            <div className="rounded-xl border border-dashed border-line-strong py-6 text-center text-[12.5px] text-fg-3">
              {tt('subEmpty')}
            </div>
          )
        ) : (
          rows.map((row) => {
            const action = busy[row.id]
            const on = row.status === 1
            return (
              <div key={row.id} className={cn('rounded-xl border border-line px-3.5 py-3', !on && 'opacity-70')}>
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                    <Server className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-fg">{row.name}</div>
                    <div className="truncate font-mono text-[11.5px] text-fg-3">{row.url}</div>
                  </div>
                  <Switch
                    checked={on}
                    loading={action === 'status'}
                    disabled={!canSet || Boolean(action)}
                    aria-label={tt('subEnabled')}
                    onChange={(next) => void toggle(row, next)}
                  />
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5 pl-11">
                  {row.domains.map((domain) => (
                    <span key={domain} className="rounded bg-surface-3 px-1.5 py-px font-mono text-[11.5px] text-fg-2">
                      {domain}
                    </span>
                  ))}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-11 text-[11.5px] text-fg-3">
                  {!on ? (
                    <span>{tt('subDisabledTip')}</span>
                  ) : (
                    <>
                      <span className={cn('tabular-nums', row.pending > 0 && 'text-amber-600 dark:text-amber-400')}>
                        {fmt(tt('subPending'), { n: row.pending })}
                      </span>
                      <span className="tabular-nums">{fmt(tt('subSyncedTotal'), { n: row.syncedTotal })}</span>
                      <span>{row.lastOkAt ? fmt(tt('subLastOk'), { time: since(row.lastOkAt) }) : tt('subNeverSynced')}</span>
                    </>
                  )}
                </div>

                {row.syncIssue && (
                  <div role="alert" className="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 sm:ml-11 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="min-w-0 space-y-1.5">
                      <p className="font-medium">{tt(ISSUE_MESSAGE[row.syncIssue])}</p>
                      {canSet && row.syncIssue !== 'upgrade_required' && (
                        <>
                          {on && row.syncIssue === 'instance_changed' && <p>{tt('subRecheck')}</p>}
                          <Button variant="secondary" size="sm" className="h-7" disabled={Boolean(action) || rebinding} onClick={() => void rebind(row)}>
                            {action === 'rebind' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {rebindLabel(row)}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {on && !row.syncIssue && row.lastError && (
                  <div className="mt-2 ml-11 flex items-start gap-1.5 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[12px] text-red-600 dark:text-red-400">
                    <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      {tt('subLastError')}：{lang === 'zh' ? row.lastError.replace(/^Isolated: (\d+)/, '已隔离 $1 封') : row.lastError}
                    </span>
                  </div>
                )}

                {canSet && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-11">
                    <Button variant="soft" size="sm" className="h-7" disabled={!on || Boolean(action)} onClick={() => void sync(row)}>
                      <RefreshCw className={cn('h-3.5 w-3.5', action === 'sync' && 'animate-spin')} />
                      {tt('subSync')}
                    </Button>
                    {!row.syncIssue && row.lastError?.startsWith('Isolated:') && (
                      <Button variant="soft" size="sm" className="h-7" disabled={!on || Boolean(action)} onClick={() => void sync(row, true)}>
                        {lang === 'zh' ? '重试隔离邮件（最多 10 封）' : 'Retry quarantined (up to 10)'}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" className="h-7" disabled={Boolean(action)} onClick={() => void refreshDomains(row)}>
                      {action === 'domains' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                      {tt('subRefreshDomains')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7"
                      disabled={Boolean(action)}
                      onClick={() => openDraft({ id: row.id, name: row.name, url: row.url, apiToken: '', tokenTail: row.apiTokenTail })}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {tt('edit')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto h-7 text-red-500 hover:bg-red-500/10 hover:text-red-500"
                      disabled={Boolean(action) || rebinding}
                      onClick={() => void remove(row)}
                    >
                      {action === 'delete' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      {tt('delete')}
                    </Button>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-56 text-[12px] text-fg-3">{tt('subForwardHint')}</p>
        {canSet && !draft && (
          <Button variant="primary" size="sm" onClick={() => openDraft(EMPTY_DRAFT)}>
            <Plus className="h-3.5 w-3.5" />
            {tt('subAdd')}
          </Button>
        )}
      </div>
      {confirmElement}
    </div>
  )
}
