import { useCallback, useEffect, useRef, useState } from 'react'
import { Ban, BookOpen, Fingerprint, KeyRound, Loader2, LockKeyhole, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { WebAuthnAbortService } from '@simplewebauthn/browser'
import { toast } from 'sonner'
import { Button, Modal } from '@/components/ui'
import { ApiError, http } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Badge, EmptyState, LoadingBlock, PageShell, Pagination, SearchInput, pick, type AdminPageProps } from './kit'
import { KeyEditor } from './api-keys/KeyEditor'
import { KeyDetails, KeyList } from './api-keys/KeyList'
import { GuideDialog, IssuedDialog, PermissionCheck, type Preview } from './api-keys/KeyTools'
import { PasskeyDialog, passkeyProblem, passkeyProof, type Passkey } from './api-keys/Passkeys'
import { dict } from './api-keys/text'
import {
  filters, keyStatus, type ApiKey, type ApiKeyScope, type IssuedKey, type KeyAction, type KeyFields, type KeyFilter,
} from './api-keys/model'

const PAGE_SIZE = 12
const refOf = ({ keyId, version }: ApiKey) => ({ keyId, version })

type IssuePanel =
  | { kind: 'editor'; edit: false; source?: ApiKey }
  | { kind: 'confirm'; action: 'rotate'; item: ApiKey }

type Panel = IssuePanel
  | { kind: 'passkeys'; next?: IssuePanel }
  | { kind: 'editor'; edit: true; source: ApiKey; focusScope?: ApiKeyScope }
  | { kind: 'details'; item: ApiKey }
  | { kind: 'confirm'; action: 'revoke'; item: ApiKey }
  | { kind: 'issued'; issued: IssuedKey; rotated: boolean }
  | { kind: 'guide'; scope: ApiKeyScope }

export default function ApiKeysPage({ lang, user }: AdminPageProps) {
  const t = pick(lang, dict)
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [passkeys, setPasskeys] = useState<Passkey[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<KeyFilter>('all')
  const [page, setPage] = useState(1)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const generation = useRef(0)
  const busy = loading || saving

  const load = useCallback(async () => {
    const id = ++generation.current
    setLoading(true)
    setFailed(false)
    try {
      const [list, devices] = await Promise.all([
        http.get<ApiKey[]>('/api-key/list'),
        http.get<Passkey[]>('/api-key/passkey/list'),
      ])
      if (id !== generation.current) return
      setKeys(list)
      setPasskeys(devices)
    } catch (err) {
      if (id !== generation.current) return
      setFailed(true)
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      if (id === generation.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    return () => {
      generation.current++
      WebAuthnAbortService.cancelCeremony()
    }
  }, [load])

  function clearFilters() {
    setQuery('')
    setFilter('all')
    setPage(1)
  }

  function close() {
    if (!saving) setPanel(null)
  }

  function prepareIssue(next: IssuePanel) {
    if (!passkeys.length || passkeyProblem(passkeys, t)) setPanel({ kind: 'passkeys', next })
    else setPanel(next)
  }

  async function issue(action: 'create' | 'rotate', input: object) {
    const id = generation.current
    const proof = await passkeyProof(action, input, t)
    if (generation.current !== id) throw new Error(t('passkeyCancel'))
    return http.post<IssuedKey>(`/api-key/${action}`, { ...input, proof })
  }

  function selectPreview(next: Preview) {
    setPreview(next)
    requestAnimationFrame(() => previewRef.current?.scrollIntoView({ block: 'nearest' }))
  }

  // 签发返回的明文只交给一次性弹窗；离开页面后丢弃旧请求结果。
  async function mutate(request: () => Promise<ApiKey | IssuedKey>, success?: string) {
    if (busy) return
    const id = ++generation.current
    setSaving(true)
    try {
      const result = await request()
      if (id !== generation.current) return
      const item = 'token' in result ? result.key : result
      setKeys(previous => previous.some(k => k.keyId === item.keyId)
        ? previous.map(k => k.keyId === item.keyId ? item : k)
        : [item, ...previous])
      if (panel?.kind === 'editor' && (!panel.edit || !panel.focusScope)) clearFilters()
      if ('token' in result) {
        setPreview({ keyId: item.keyId, scope: item.scopes[0], checked: false })
        setPanel({ kind: 'issued', issued: result, rotated: panel?.kind === 'confirm' })
      } else {
        setPanel(null)
        if (success) toast.success(success)
      }
    } catch (err) {
      if (id !== generation.current) return
      toast.error(err instanceof Error ? err.message : String(err))
      if (err instanceof ApiError && [409, 428].includes(err.code)) {
        setPanel(null)
        void load()
      }
    } finally {
      setSaving(false)
    }
  }

  function save(fields: KeyFields, days: number) {
    if (panel?.kind !== 'editor') return
    const item = panel.source
    if (panel.edit && item) {
      void mutate(() => http.put<ApiKey>('/api-key/update', { ...refOf(item), ...fields }), t('saved'))
    } else {
      void mutate(() => issue('create', { ...fields, days }))
    }
  }

  function action(item: ApiKey, next: KeyAction) {
    if (busy) return
    switch (next) {
      case 'details':
        setPanel({ kind: 'details', item })
        break
      case 'preview':
        setPanel(null)
        selectPreview({ keyId: item.keyId, scope: item.scopes[0], checked: false })
        break
      case 'edit':
        setPanel({ kind: 'editor', edit: true, source: item })
        break
      case 'clone':
        prepareIssue({ kind: 'editor', edit: false, source: item })
        break
      case 'pause':
      case 'resume':
        void mutate(() => http.put<ApiKey>('/api-key/setPaused', { ...refOf(item), paused: next === 'pause' }),
          t(next === 'pause' ? 'didPause' : 'didResume'))
        break
      case 'rotate':
        prepareIssue({ kind: 'confirm', action: next, item })
        break
      case 'revoke':
        setPanel({ kind: 'confirm', action: next, item })
    }
  }

  const counts = { all: keys.length, active: 0, paused: 0, expired: 0, revoked: 0 }
  const keyword = query.trim().toLowerCase()
  const visible = keys.filter(item => {
    const status = keyStatus(item)
    counts[status]++
    return (filter === 'all' || status === filter) && (!keyword || `${item.name} ${item.hint}`.toLowerCase().includes(keyword))
  })
  const current = Math.min(page, Math.max(1, Math.ceil(visible.length / PAGE_SIZE)))
  const create = () => prepareIssue({ kind: 'editor', edit: false })

  return (
    <PageShell
      title={<span className="inline-flex items-center gap-2">{t('title')}
        <Badge><LockKeyhole className="size-3" />{t('ownerOnly')}</Badge></span>}
      description={t('intro').replace('{owner}', user.email)}
      bodyClassName="@container"
      actions={<>
        <Button variant="outline" disabled={busy || failed} onClick={() => setPanel({ kind: 'passkeys' })}
          title={passkeys.length ? t('managePasskeys') : t('bind')}>
          <Fingerprint className="size-4 text-accent-ink" />
          {passkeys.length ? `Passkey · ${passkeys.length}` : t('bind')}
        </Button>
        <Button variant="outline" onClick={() => setPanel({ kind: 'guide', scope: preview?.scope ?? 'account:query' })}>
          <BookOpen className="size-4" />{t('guide')}
        </Button>
        <Button variant="primary" disabled={busy || failed} onClick={create}><Plus className="size-4" />{t('create')}</Button>
      </>}
      toolbar={<>
        <SearchInput value={query} onChange={value => { setQuery(value); setPage(1) }} placeholder={t('search')} />
        <div className="flex h-9 min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-xl bg-surface-2 p-0.5 [scrollbar-width:none] max-sm:flex-1">
          {filters.map(value => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(1) }}
              className={cn('inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] px-2.5 text-xs max-sm:gap-1 max-sm:px-2',
                filter === value ? 'bg-surface font-medium text-fg shadow-card' : 'text-fg-3 hover:text-fg')}>
              {t(value)}<span className={cn('tabular-nums', filter === value && 'text-accent-ink')}>{counts[value]}</span>
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon" className="ml-auto" disabled={busy} title={t('refresh')} onClick={() => void load()}>
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
        </Button>
      </>}
    >
      {failed ? (
        <div className="flex justify-center py-12"><Button onClick={() => void load()}>{t('failed')}</Button></div>
      ) : loading && !keys.length ? <LoadingBlock /> : !keys.length ? (
        <div className="rc-group">
          <EmptyState icon={passkeys.length ? <KeyRound className="size-6" /> : <Fingerprint className="size-6" />}
            title={t(passkeys.length ? 'noKeys' : 'bindFirst')} description={t(passkeys.length ? 'noKeysHint' : 'bindHint')}
            action={<Button variant="primary" onClick={create}><Plus className="size-4" />{t(passkeys.length ? 'create' : 'bind')}</Button>} />
        </div>
      ) : (
        <>
          {visible.length ? (
            <KeyList items={visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)} t={t} busy={busy} onAction={action} />
          ) : (
            <div className="rc-group">
              <EmptyState title={t('noMatch')} action={<Button size="sm" onClick={clearFilters}>{t('clearFilters')}</Button>} />
            </div>
          )}
          <p className="mt-3 flex items-center gap-1.5 text-xs text-fg-3"><ShieldCheck className="size-4 shrink-0" />{t('once')}</p>
          {visible.length > PAGE_SIZE && <Pagination lang={lang} page={current} pageSize={PAGE_SIZE} total={visible.length} onChange={setPage} />}
          <div ref={previewRef} className="mt-5 scroll-mb-4">
            <PermissionCheck t={t} keys={keys} preview={preview} onChange={selectPreview}
              onResult={(item, scope, code) => {
                if (code === 200) setPanel({ kind: 'guide', scope })
                if (code === 401) action(item, 'details')
                if (code === 403) setPanel({ kind: 'editor', edit: true, source: item, focusScope: scope })
              }} />
          </div>
        </>
      )}
      {panel?.kind === 'passkeys' && (
        <PasskeyDialog t={t} owner={user.email} keys={passkeys} onClose={close} onRefresh={() => void load()}
          onChange={list => { setPasskeys(list); setPanel(panel.next ?? null) }} />
      )}
      {panel?.kind === 'editor' && (
        <KeyEditor t={t} owner={user.email} edit={panel.edit} source={panel.source} focusScope={panel.edit ? panel.focusScope : undefined}
          saving={saving} onSave={save} onClose={close} />
      )}
      {panel?.kind === 'details' && (
        <KeyDetails item={panel.item} t={t} owner={user.email} onAction={action} onClose={close} />
      )}
      {panel?.kind === 'issued' && (
        <IssuedDialog t={t} issued={panel.issued} rotated={panel.rotated} onClose={close} onPreview={() => action(panel.issued.key, 'preview')} />
      )}
      {panel?.kind === 'guide' && <GuideDialog t={t} lang={lang} initial={panel.scope} onClose={close} />}
      {panel?.kind === 'confirm' && (
        <Modal open onOpenChange={open => { if (!open) close() }}
          title={t(panel.action === 'rotate' ? 'confirmRotate' : 'confirmRevoke')}
          description={`${panel.item.name} · ${panel.item.hint}`} maxWidth="max-w-[430px] [overflow-wrap:anywhere]"
          icon={panel.action === 'rotate' ? <RefreshCw className="size-5" /> : <Ban className="size-5 text-red-500" />}>
          <p className="text-[13px] leading-relaxed text-fg-2">{t(panel.action === 'rotate' ? 'rotateHint' : 'revokeHint')}</p>
          {panel.action === 'rotate' && <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
            <Fingerprint className="size-4" />{t('verifyHint')}
          </p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" autoFocus disabled={saving} onClick={close}>{t('cancel')}</Button>
            <Button variant={panel.action === 'rotate' ? 'primary' : 'danger'} disabled={saving} onClick={() => {
              const ref = refOf(panel.item)
              if (panel.action === 'rotate') void mutate(() => issue('rotate', ref))
              else void mutate(() => http.delete<ApiKey>('/api-key/revoke', ref), t('didRevoke'))
            }}>
              {saving && <Loader2 className="size-4 animate-spin" />}{t(panel.action === 'rotate' ? 'verifyRotate' : 'revoke')}
            </Button>
          </div>
        </Modal>
      )}
    </PageShell>
  )
}
