import { useEffect, useRef, useState } from 'react'
import dayjs from 'dayjs'
import { Check, Fingerprint, KeyRound, Loader2, Lock, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  ApiError, personalPasskeys, type IdentityCheck, type PersonalPasskeys, type SecurityAction,
} from '@/lib/api'
import { Button, Input, Modal, Select } from '@/components/ui'
import {
  authenticatePasskey, createPasskey, passkeyAvailability, verificationMethods, type VerificationMethod,
} from '@/components/auth/passkeys'
import { startReauthorization, takeReauthorization } from '@/components/auth/oauth'
import type { AdminPageProps } from '../kit'

type Context = Pick<AdminPageProps, 'lang' | 'config' | 'user' | 'hasPerm'>
type Reauthorization = Extract<IdentityCheck, { oauth: unknown }>['oauth']
type DialogState = {
  action: SecurityAction | { action: 'rename'; passkeyId: string }
  oauth?: Reauthorization
}
const empty: PersonalPasskeys = { list: [], providers: [] }

export function AccountSecurity(props: Context) {
  const { lang, user, config, hasPerm } = props
  const zh = lang === 'zh'
  const [keys, setKeys] = useState<PersonalPasskeys | null>(null)
  const [reload, setReload] = useState(0)
  const [failed, setFailed] = useState(false)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const limit = config.passkeyMax ?? 10
  const passkey = passkeyAvailability(lang, keys?.list[0]?.origin)
  const full = !!keys && keys.list.length >= limit
  const keepLast = config.passwordLogin === 1 && keys?.list.length === 1
  const canAdd = config.passkeyRegister !== 1
  const loginEnabled = config.passkeyLogin !== 1

  useEffect(() => {
    const controller = new AbortController()
    const session = localStorage.getItem('token')
    const active = () => !controller.signal.aborted && session === localStorage.getItem('token')
    setFailed(false)
    void personalPasskeys.list(controller.signal).then(async data => {
      if (!active()) return
      const resume = await takeReauthorization(user.userId)
      if (!active()) return
      setKeys(data)
      if (resume === undefined) return
      if (!resume || !data.providers.includes(resume.oauth.provider)) {
        toast.info(zh ? '重新授权已取消或失效，请重试。' : 'Authorization was canceled or expired. Try again.')
        return
      }
      const { action } = resume
      if (action.action === 'remove' && !data.list.some(key => key.passkeyId === action.passkeyId)) return
      if (action.action === 'add' && (!canAdd || data.list.length >= limit)) return
      if (action.action === 'password' && hasPerm('*')) return
      setDialog(resume)
    }).catch(() => {
      if (active()) setFailed(true)
    })
    return () => controller.abort()
  }, [user.userId, canAdd, hasPerm, limit, reload, zh])

  const addHint = !canAdd ? (zh ? '管理员已关闭新通行密钥的绑定。' : 'Adding new passkeys is disabled.')
    : full ? (zh ? '已达到绑定上限。' : 'Passkey limit reached.')
    : zh ? '使用指纹、面容、设备 PIN 或安全密钥登录。' : 'Sign in with a fingerprint, face scan, device PIN or security key.'
  return <>
    <div className="rc-row">
      <div>
        <div className="text-[13px] font-medium text-fg">{zh ? '登录密码' : 'Password'}</div>
        <p className="mt-0.5 text-xs text-fg-3">
          {zh ? '修改后其他设备上的登录会话将自动失效' : 'Changing your password signs out your other devices.'}
        </p>
      </div>
      <Button size="sm" onClick={() => setDialog({ action: { action: 'password' } })}>
        <Lock className="size-3.5" />{zh ? '修改密码' : 'Change password'}
      </Button>
    </div>
    <div className="rc-row">
      <div>
        <div className="flex items-center gap-2 text-[13px] font-medium text-fg">
          {zh ? '通行密钥（Passkey）' : 'Passkeys'}
          {keys && <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] tabular-nums text-fg-2">
            {keys.list.length} / {limit}
          </span>}
        </div>
        <div className="mt-1 space-y-1 text-xs leading-relaxed text-fg-3 [overflow-wrap:anywhere]">
          {failed ? <p role="alert">{zh ? '无法读取通行密钥。' : 'Could not load passkeys.'}</p> : <>
            {!loginEnabled && <p>{zh ? '本站已关闭通行密钥登录。' : 'Passkey sign-in is disabled for this site.'}</p>}
            <p>{passkey.hint || addHint}</p>
            {hasPerm('*') && <p>{zh ? '个人通行密钥与 API 密钥管理中的验证凭证相互独立。' : 'Personal passkeys are separate from API key credentials.'}</p>}
            {keepLast && <p>{zh ? '密码登录已关闭，请至少保留一把通行密钥。' : 'Keep at least one passkey while password sign-in is disabled.'}</p>}
          </>}
        </div>
      </div>
      {failed ? <Button size="sm" onClick={() => setReload(n => n + 1)}>{zh ? '重试' : 'Retry'}</Button>
        : !keys ? <Loader2 className="size-4 animate-spin text-fg-3" />
        : canAdd && <Button size="sm" variant="soft" disabled={full || !passkey.available}
          onClick={() => setDialog({ action: { action: 'add', name: `Passkey ${keys.list.length + 1}` } })}>
          <Plus className="size-3.5" />{zh ? '添加通行密钥' : 'Add passkey'}
        </Button>}
    </div>
    {keys?.list.map(key => {
      const rename = zh ? '重命名' : 'Rename'
      const remove = zh ? '移除' : 'Remove'
      const used = key.lastUsedAt ? (zh ? '最近使用 ' : 'Last used ') + dayjs(key.lastUsedAt).format('YYYY-MM-DD HH:mm')
        : (zh ? '尚未使用' : 'Not used yet')
      return (
        <div className="rc-row bg-surface-2/25" key={key.passkeyId}>
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
              <Fingerprint className="size-4.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-fg" title={key.name}>{key.name}</div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs tabular-nums text-fg-3">
                <span>{zh ? '添加于 ' : 'Added '}{dayjs(key.createdAt).format('YYYY-MM-DD')}</span>
                <span>{used}</span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button size="icon" variant="ghost" title={rename} aria-label={`${rename} ${key.name}`}
              disabled={key.origin !== location.origin} onClick={() => setDialog({ action: { action: 'rename', passkeyId: key.passkeyId } })}>
              <Pencil className="size-4" />
            </Button>
            <Button size="icon" variant="ghost" className="hover:bg-red-500/10 hover:text-red-500"
              title={remove} aria-label={`${remove} ${key.name}`} disabled={key.origin !== location.origin || keepLast}
              onClick={() => setDialog({ action: { action: 'remove', passkeyId: key.passkeyId } })}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        </div>
      )
    })}
    {dialog && <SecurityDialog {...props} keys={keys ?? empty} {...dialog}
      onClose={() => setDialog(null)}
      onDone={next => {
        setDialog(null)
        if (next) setKeys(next)
        else setReload(n => n + 1)
      }} />}
  </>
}

type CreationOptions = Awaited<ReturnType<typeof personalPasskeys.registerOptions>>

function SecurityDialog({ lang, hasPerm, config, user, keys, action, oauth, onClose, onDone }: Context & DialogState & {
  keys: PersonalPasskeys
  onClose: () => void
  onDone: (keys?: PersonalPasskeys) => void
}) {
  const zh = lang === 'zh'
  const target = 'passkeyId' in action ? keys.list.find(k => k.passkeyId === action.passkeyId) : null
  const [name, setName] = useState(action.action === 'add' ? action.name : target?.name ?? '')
  const [pending, setPending] = useState<CreationOptions | null>(null)
  const [authorization, setAuthorization] = useState(oauth)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const session = useRef(localStorage.getItem('token'))
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])
  const active = () => live.current && session.current === localStorage.getItem('token')
  const methods = action.action === 'rename' ? [] : verificationMethods(
    action, keys, hasPerm('*'), passkeyAvailability(lang, keys.list[0]?.origin).available
  )
  const [method, setMethod] = useState<VerificationMethod>(oauth?.provider ?? methods[0] ?? 'password')
  const labels = {
    password: zh ? '当前密码' : 'Current password',
    passkey: action.action === 'remove' ? (zh ? '其他通行密钥' : 'Another passkey') : (zh ? '现有通行密钥' : 'Existing passkey'),
    google: 'Google', github: 'GitHub', linuxdo: 'LinuxDo',
  }
  const provider = method !== 'password' && method !== 'passkey' ? method : null
  const redirecting = provider && !authorization && !pending
  const label = name.trim()
  const needsName = action.action === 'add' || action.action === 'rename'
  const title = {
    add: zh ? '添加通行密钥' : 'Add passkey',
    remove: zh ? '移除通行密钥？' : 'Remove passkey?',
    rename: zh ? '重命名通行密钥' : 'Rename passkey',
    password: zh ? '修改密码' : 'Change password',
  }[action.action]
  const button = redirecting ? (zh ? `前往 ${labels[provider]} 验证` : `Continue to ${labels[provider]}`)
    : action.action === 'add' ? (pending ? (zh ? '继续添加' : 'Continue') : method === 'passkey' ? (zh ? '验证现有通行密钥' : 'Verify passkey') : title)
    : action.action === 'remove' ? (zh ? '确认移除' : 'Remove passkey') : (zh ? '保存' : 'Save')
  const Icon = { add: Fingerprint, remove: Trash2, password: Lock, rename: Pencil }[action.action]

  async function submit(form: HTMLFormElement) {
    if (busy || !active() || (needsName && !label)) return
    const formData = new FormData(form)
    const nextPassword = String(formData.get('newPassword') ?? '')
    if (action.action === 'password' && !redirecting) {
      if (nextPassword.length < 6) return setError(zh ? '密码至少 6 位' : 'Enter at least 6 characters.')
      if (nextPassword !== formData.get('confirm')) return setError(zh ? '两次输入的密码不一致' : 'Passwords do not match.')
    }
    setBusy(true)
    setError('')
    try {
      if (action.action === 'rename') {
        const list = await personalPasskeys.rename(action.passkeyId, label)
        if (active()) {
          toast.success(zh ? '通行密钥已重命名' : 'Passkey renamed')
          onDone(list)
        }
        return
      }

      let options = pending
      if (!options) {
        const intent = action.action === 'add' ? { action: 'add' as const, name: label } : action
        let auth: IdentityCheck
        if (method === 'passkey') {
          const request = await personalPasskeys.options(intent)
          if (!active()) return
          const proof = await authenticatePasskey(lang, request)
          if (!proof || !active()) return
          auth = { proof }
        } else if (method === 'password') {
          auth = { password: String(formData.get('currentPassword') ?? '') }
        } else if (authorization) {
          auth = { oauth: authorization }
          setAuthorization(undefined)
        } else {
          return await startReauthorization(method, config, user.userId, intent)
        }

        if (action.action === 'password') {
          await personalPasskeys.changePassword(nextPassword, auth)
          if (active()) {
            toast.success(zh ? '密码已修改' : 'Password changed')
            onDone()
          }
          return
        }
        if (action.action === 'remove') {
          const list = await personalPasskeys.remove(action.passkeyId, auth)
          if (active()) {
            toast.success(zh ? '通行密钥已移除' : 'Passkey removed')
            onDone(list)
          }
          return
        }
        options = await personalPasskeys.registerOptions(label, auth)
        if (!active()) return
        // 用已有通行密钥或第三方授权验证后，再点击一次以便浏览器激活创建提示。
        if (method !== 'password') {
          setPending(options)
          return
        }
      }
      setPending(null)
      const proof = await createPasskey(lang, options)
      if (!proof || !active()) return
      const list = await personalPasskeys.register(label, proof)
      if (active()) {
        toast.success(zh ? '通行密钥已添加' : 'Passkey added')
        onDone(list)
      }
    } catch (err) {
      if (!active()) return
      if (err instanceof ApiError && err.code === 409) {
        toast.error(err.message)
        onDone()
      } else {
        setError(err instanceof Error ? err.message : (zh ? '操作失败，请重试' : 'Please try again.'))
      }
    } finally {
      if (active()) setBusy(false)
    }
  }

  return (
    <Modal open title={title} description={user.email} icon={<Icon className="size-5" />}
      maxWidth="max-w-[440px] [overflow-wrap:anywhere]" onOpenChange={open => { if (!open && !busy) onClose() }}>
      <form className="space-y-4 text-[13px] text-fg-2" onSubmit={e => {
        e.preventDefault()
        void submit(e.currentTarget)
      }}>
        {action.action === 'remove' && (
          <p className="rounded-xl bg-red-500/10 p-3 leading-relaxed text-red-600 dark:text-red-300">
            {zh ? `移除后，“${target?.name}”将无法再登录本账号。已存入设备或密码管理器的副本需另行删除。`
              : `“${target?.name}” will no longer sign in to this account. Remove any saved copy from your device or password manager separately.`}
          </p>
        )}
        {action.action === 'add' && (
          <p className="leading-relaxed">{pending ? (zh ? '身份已验证。请在两分钟内继续添加通行密钥。' : 'Verified. Finish adding your passkey within two minutes.')
            : zh ? `验证身份后，选择设备或密码管理器保存通行密钥。之后请使用 ${location.origin} 登录。`
              : `Verify your identity, then save the passkey on a device or in a password manager. Use ${location.origin} to sign in.`}</p>
        )}
        {needsName && <label className="block font-medium">
          {zh ? '通行密钥名称' : 'Passkey name'}
          <Input className="mt-1.5" required autoFocus maxLength={40} autoComplete="off"
            value={name} onChange={e => setName(e.target.value)} disabled={busy || !!pending || !!authorization} />
        </label>}
        {!pending && methods.length > 1 && !authorization && (
          <div className="space-y-1.5">
            <p className="font-medium">{zh ? '身份验证方式' : 'Verify your identity'}</p>
            <Select<VerificationMethod> className="w-full" label={zh ? '身份验证方式' : 'Verification method'} disabled={busy}
              value={method} onChange={m => { setMethod(m); setError('') }}
              options={methods.map(value => ({ value, label: labels[value] }))} />
          </div>
        )}
        {authorization && <p className="flex items-center gap-2 rounded-xl bg-surface-2/70 p-3">
          <Check className="size-4 shrink-0 text-emerald-500" />
          {zh ? `已从 ${labels[authorization.provider]} 返回，请确认本次操作。`
            : `Returned from ${labels[authorization.provider]}. Confirm this action.`}
        </p>}
        {!pending && action.action !== 'rename' && <input type="hidden" autoComplete="username" name="username" value={user.email} />}
        {!pending && action.action !== 'rename' && method === 'password' && <label className="block font-medium">
          {labels.password}
          <Input name="currentPassword" className="mt-1.5" type="password" autoComplete="current-password"
            required autoFocus={!needsName} disabled={busy} />
        </label>}
        {action.action === 'password' && !redirecting && <>
          <label className="block font-medium">
            {zh ? '新密码' : 'New password'}
            <Input name="newPassword" className="mt-1.5" type="password" autoComplete="new-password"
              required minLength={6} autoFocus={method !== 'password'} disabled={busy} />
          </label>
          <label className="block font-medium">
            {zh ? '确认新密码' : 'Confirm new password'}
            <Input name="confirm" className="mt-1.5" type="password" autoComplete="new-password" required disabled={busy} />
          </label>
        </>}
        {error && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
          <Button variant="ghost" onClick={onClose} disabled={busy}>{zh ? '取消' : 'Cancel'}</Button>
          <Button type="submit" variant={action.action === 'remove' && !redirecting ? 'danger' : 'primary'}
            disabled={busy || (needsName && !label) || (action.action === 'rename' && label === target?.name)}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : action.action === 'add' && <KeyRound className="size-4" />}
            {button}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
