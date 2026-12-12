import { useState } from 'react'
import dayjs from 'dayjs'
import { BookOpen, Check, Copy, ExternalLink, Info, LockKeyhole, Play, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Modal, Select } from '@/components/ui'
import { getApiBaseUrl } from '@/lib/api'
import type { Lang } from '@/lib/i18n'
import { cn, copyToClipboard } from '@/lib/utils'
import { API_KEY_ROUTES, API_KEY_SCOPES, curlExample, keyStatus, preflight, type ApiKey, type ApiKeyScope, type IssuedKey } from './model'
import type { KeyText } from './text'

function CopyButton({ text, t, secret }: { text: string; t: KeyText; secret?: boolean }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!await copyToClipboard(text)) return toast.error(t('copyFailed'))
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }
  return (
    <Button size="sm" variant={secret ? 'primary' : 'ghost'} onClick={copy}
      className={cn('h-7 gap-1 px-2.5', !secret && 'rounded-lg bg-white/10 text-white hover:bg-white/20 hover:text-white')}>
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {t(copied ? 'copied' : secret ? 'copyToken' : 'copyExample')}
    </Button>
  )
}

export function IssuedDialog({ issued, rotated, t, onClose, onPreview }: {
  issued: IssuedKey
  rotated: boolean
  t: KeyText
  onClose: () => void
  onPreview: () => void
}) {
  const { key, token } = issued
  const expiry = key.expiresAt ? `${t('expires')} ${dayjs(key.expiresAt).format('YYYY-MM-DD HH:mm')}` : t('permanent')
  return (
    <Modal open onOpenChange={open => { if (!open) onClose() }} title={t(rotated ? 'rotated' : 'issued')}
      description={`${key.name} · ${t('scopes')} ${key.scopes.length} · ${expiry}`}
      icon={<Check className="size-5" />} maxWidth="max-w-[540px] [overflow-wrap:anywhere]">
      <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-[12.5px] text-amber-800 dark:text-amber-300">
        <LockKeyhole className="size-4 shrink-0" />
        <span>{rotated && t('oldInvalid')}{t('saveSecret')}</span>
      </div>
      <div className="my-3 rounded-xl border border-line-strong bg-surface-2/70 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-fg-2">API Token</span>
          <CopyButton secret t={t} text={token} />
        </div>
        <textarea aria-label="API Token" readOnly spellCheck={false} autoComplete="off" value={token}
          rows={3} onFocus={event => event.currentTarget.select()}
          className="block w-full resize-none break-all rounded-md bg-transparent font-mono text-[13px] leading-relaxed text-fg" />
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
        <Button variant="ghost" onClick={onPreview}><Terminal className="size-4" />{t('preview')}</Button>
        <Button variant="primary" onClick={onClose}>{t('done')}</Button>
      </div>
    </Modal>
  )
}

function RouteSelect({ value, onChange, t }: { value: ApiKeyScope; onChange: (scope: ApiKeyScope) => void; t: KeyText }) {
  return (
    <Select<ApiKeyScope> value={value} onChange={onChange} label={t('previewScope')} className="w-full"
      contentClassName="max-w-[calc(100vw-24px)]"
      options={API_KEY_SCOPES.map(scope => {
        const route = API_KEY_ROUTES[scope]
        return { value: scope, label: `${route.method} /api${route.path} · ${t(scope)}` }
      })} />
  )
}

export function GuideDialog({ t, lang, initial, onClose }: {
  t: KeyText
  lang: Lang
  initial: ApiKeyScope
  onClose: () => void
}) {
  const [scope, setScope] = useState(initial)
  const command = curlExample(getApiBaseUrl(), scope)
  return (
    <Modal open onOpenChange={open => { if (!open) onClose() }} title={t('guide')} description={t('guideHint')}
      icon={<BookOpen className="size-5" />} maxWidth="max-w-[570px]">
      <div className="space-y-3 text-[12.5px] leading-relaxed text-fg-2">
        <p>{t('auth')}</p>
        <RouteSelect value={scope} onChange={setScope} t={t} />
        <div className="rounded-xl bg-[#181d32] p-3.5 text-[#e2e9fc]">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <code className="text-xs text-[#bcc6e4]">cURL</code>
            <CopyButton key={scope} text={command} t={t} />
          </div>
          <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed [overflow-wrap:anywhere]">{command}</pre>
        </div>
        <p className="text-xs text-fg-3">{t('codes')}</p>
        <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
          <a className="inline-flex items-center gap-1 text-xs text-accent-ink hover:underline"
            href={`https://docs.skymail.ink/${lang === 'en' ? 'en/' : ''}api/api-doc.html`} target="_blank" rel="noopener noreferrer">
            {t('docs')}<ExternalLink className="size-3.5" />
          </a>
          <Button variant="primary" onClick={onClose}>{t('done')}</Button>
        </div>
      </div>
    </Modal>
  )
}

export interface Preview {
  keyId: string
  scope: ApiKeyScope
  checked: boolean
}

export function PermissionCheck({ keys, t, preview, onChange, onResult }: {
  keys: ApiKey[]
  t: KeyText
  preview: Preview | null
  onChange: (next: Preview) => void
  onResult: (item: ApiKey, scope: ApiKeyScope, code: number) => void
}) {
  const item = keys.find(key => key.keyId === preview?.keyId) ?? keys[0]
  const scope = preview?.scope ?? item.scopes[0]
  const code = preview?.checked && item.keyId === preview.keyId ? preflight(item, scope) : null
  const label = (key: ApiKey) => `${key.name} · ${key.hint.slice(-4)} · ${t(keyStatus(key))}`
  return (
    <section className="rc-group bg-linear-to-r from-accent-soft/60 to-transparent p-4">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <h2 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-fg">
          <Terminal className="size-4.5 text-accent-ink" />{t('preview')}
        </h2>
        <p className="text-xs text-fg-3">{t('previewHint')}</p>
      </div>
      <div className="mt-3 grid gap-2.5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto]">
        <Select value={item.keyId} label={t('previewKey')} className="w-full" contentClassName="max-w-[calc(100vw-24px)]"
          options={keys.map(key => ({ value: key.keyId, label: label(key) }))}
          onChange={keyId => onChange({ keyId, scope, checked: false })} />
        <RouteSelect t={t} value={scope} onChange={scope => onChange({ keyId: item.keyId, scope, checked: false })} />
        <Button className="rounded-xl" onClick={() => onChange({ keyId: item.keyId, scope, checked: true })}>
          <Play className="size-3.5" />{t('check')}
        </Button>
      </div>
      {code && (
        <div role="status" className={cn('mt-3 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2.5 text-xs',
          code === 200 ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/10 text-amber-800 dark:text-amber-300')}>
          {code === 200 ? <Check className="size-4" /> : <Info className="size-4" />}
          <code className="font-semibold">code: {code}</code>
          <span>{code === 401 ? t('unavailable').replace('{status}', t(keyStatus(item))) :
            t(code === 200 ? 'allowed' : 'forbidden').replace('{name}', t(scope))}</span>
          <button type="button" className="ml-auto cursor-pointer font-medium hover:underline" onClick={() => onResult(item, scope, code)}>
            {t(code === 200 ? 'seeExample' : code === 401 ? 'details' : 'edit')}
          </button>
        </div>
      )}
    </section>
  )
}
