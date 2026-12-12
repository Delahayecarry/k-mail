import { useState } from 'react'
import {
  browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import dayjs from 'dayjs'
import { Fingerprint, Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ApiError, http } from '@/lib/api'
import { Button, Input, Modal } from '@/components/ui'
import type { KeyText } from './text'

export interface Passkey {
  passkeyId: string
  name: string
  origin: string
  createdAt: number
}

export function passkeyProblem(keys: Passkey[], t: KeyText) {
  if (!window.isSecureContext || (location.protocol !== 'https:' && location.hostname !== 'localhost')) return t('passkeySecure')
  if (keys.length && keys[0].origin !== location.origin) return t('passkeySite').replace('{origin}', keys[0].origin)
  if (!browserSupportsWebAuthn()) return t('passkeyBrowser')
  return null
}

async function devicePrompt<T>(run: () => Promise<T>, t: KeyText) {
  try {
    return await run()
  } catch (err) {
    const cause = err instanceof WebAuthnError ? err.cause : err
    const name = cause instanceof Error ? cause.name : ''
    if (name === 'NotAllowedError' || name === 'AbortError') throw new Error(t('passkeyCancel'))
    if (name === 'InvalidStateError') throw new Error(t('passkeyDuplicate'))
    if (name === 'SecurityError') throw new Error(t('passkeySecure'))
    throw new Error(t('passkeyFailed'))
  }
}

// 每个操作单独取挑战，签名与原始参数在同一个请求里提交，不保存“已验证”的通用凭据。
export async function passkeyProof(action: 'create' | 'rotate' | 'add' | 'remove', input: object, t: KeyText) {
  const optionsJSON = await http.post<PublicKeyCredentialRequestOptionsJSON>('/api-key/passkey/options', { ...input, action })
  const response = await devicePrompt(() => startAuthentication({ optionsJSON }), t)
  return { challenge: optionsJSON.challenge, response }
}

export function PasskeyDialog({ keys, t, owner, onClose, onChange, onRefresh }: {
  keys: Passkey[]
  t: KeyText
  owner: string
  onClose: () => void
  onChange: (keys: Passkey[]) => void
  onRefresh: () => void
}) {
  const first = !keys.length
  const [adding, setAdding] = useState(first)
  const [name, setName] = useState(`Passkey ${keys.length + 1}`)
  const [pending, setPending] = useState<PublicKeyCredentialCreationOptionsJSON | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const problem = passkeyProblem(keys, t)

  async function run(operation: () => Promise<void>) {
    if (busy || problem) return
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (err) {
      setPending(null)
      setError(err instanceof Error ? err.message : t('passkeyFailed'))
      if (err instanceof ApiError && err.code === 409) onRefresh()
    } finally {
      setBusy(false)
    }
  }

  async function add(form: HTMLFormElement) {
    const label = name.trim()
    if (!label) return
    if (!first && !pending) {
      const proof = await passkeyProof('add', { name: label }, t)
      // 分两次点击，确保创建备用凭证时也有新的浏览器用户手势。
      setPending(await http.post<PublicKeyCredentialCreationOptionsJSON>('/api-key/passkey/registerOptions', { name: label, proof }))
      return
    }
    const password = new FormData(form).get('password')
    form.reset()
    const optionsJSON = pending ?? await http.post<PublicKeyCredentialCreationOptionsJSON>(
      '/api-key/passkey/registerOptions', { name: label, password }
    )
    const response = await devicePrompt(() => startRegistration({ optionsJSON }), t)
    const list = await http.post<Passkey[]>('/api-key/passkey/register', {
      name: label, proof: { challenge: optionsJSON.challenge, response },
    })
    onChange(list)
    toast.success(t('registered'))
  }

  async function remove(passkeyId: string) {
    const proof = await passkeyProof('remove', { passkeyId }, t)
    const list = await http.post<Passkey[]>('/api-key/passkey/remove', { passkeyId, proof })
    onChange(list)
    toast.success(t('removed'))
  }

  return (
    <Modal open onOpenChange={open => { if (!open && !busy) onClose() }}
      title={t(first ? 'bind' : adding ? 'addBackup' : 'managePasskeys')}
      description={`${owner} · ${keys[0]?.origin ?? location.origin}`}
      icon={<Fingerprint className="size-5" />} maxWidth="max-w-[480px] [overflow-wrap:anywhere]">
      <p className="mb-4 text-[13px] leading-relaxed text-fg-2">
        {problem || t(first ? 'bindHint' : adding ? pending ? 'readyToBind' : 'backupHint' : 'keepBackup')}
      </p>
      {error && <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300">{error}</p>}
      {adding && !problem ? (
        <form className="space-y-4" onSubmit={e => {
          e.preventDefault()
          const form = e.currentTarget
          void run(() => add(form))
        }}>
          <label className="block text-[13px] font-medium text-fg-2">
            {t('passkeyName')}
            <Input className="mt-1.5" autoComplete="off" maxLength={40} value={name} disabled={busy || !!pending}
              required onChange={e => setName(e.target.value)} />
          </label>
          {first && (
            <label className="block text-[13px] font-medium text-fg-2">
              {t('currentPassword')}
              <input type="hidden" autoComplete="username" name="username" value={owner} />
              <Input className="mt-1.5" type="password" name="password" required autoComplete="current-password" autoFocus disabled={busy} />
            </label>
          )}
          <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
            <Button variant="ghost" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Fingerprint className="size-4" />}
              {t(first ? 'bind' : pending ? 'finishBind' : 'verifyExisting')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          {!!keys.length && (
            <div className="divide-y divide-line rounded-xl border border-line bg-surface-2/50">
              {keys.map(key => (
                <div key={key.passkeyId} className="flex items-center gap-2.5 p-3">
                  <Fingerprint className="size-4.5 shrink-0 text-accent-ink" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium" title={key.name}>{key.name}</div>
                    <div className="text-xs text-fg-3">{t('registeredOn')} {dayjs(key.createdAt).format('YYYY-MM-DD HH:mm')}</div>
                  </div>
                  {keys.length > 1 && !problem && (
                    <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(() => remove(key.passkeyId))}>
                      <Trash2 className="size-3.5" />{t('remove')}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={onClose}>{t('close')}</Button>
            {!problem && <Button variant="primary" disabled={busy} onClick={() => { setAdding(true); setError('') }}>
              <Plus className="size-4" />{t('addBackup')}
            </Button>}
          </div>
        </>
      )}
    </Modal>
  )
}
