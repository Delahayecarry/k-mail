import { useEffect, useState } from 'react'
import { Fingerprint, Loader2, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react'
import dayjs from 'dayjs'
import { toast } from 'sonner'
import { ApiError, http, type PersonalPasskey, type RevokeUserPasskeys } from '@/lib/api'
import type { Lang } from '@/lib/i18n'
import { Button } from '@/components/ui'
import { cn } from '@/lib/utils'
import { Checkbox, LoadingBlock, Switch } from './kit'
import { useOwnerApproval } from './owner-passkey'

interface CredentialList {
  email: string
  isDel: number
  passwordLogin: number
  list: PersonalPasskey[]
}

export function UserPasskeys({ userId, email, lang, onChanged }: {
  userId: number
  email: string
  lang: Lang
  onChanged: () => void
}) {
  const zh = lang === 'zh'
  const approve = useOwnerApproval(lang)
  const [data, setData] = useState<CredentialList | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [picked, setPicked] = useState<string[]>([])
  const [signOut, setSignOut] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError('')
    setPicked([])
    void http.get<CredentialList>('/user/passkeys', { userId }, controller.signal).then(result => {
      if (result.email !== email) throw new Error(zh ? '用户已变更，请刷新列表' : 'User changed. Refresh the list.')
      if (!controller.signal.aborted) setData(result)
    }).catch(err => {
      if (!controller.signal.aborted) setError(err.message)
    })
    return () => controller.abort()
  }, [userId, email, tick, zh])

  if (error) return (
    <div role="alert" className="rc-group flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
      {error}<Button size="sm" onClick={() => setTick(n => n + 1)}>{zh ? '重试' : 'Retry'}</Button>
    </div>
  )
  if (!data) return <LoadingBlock />

  const local = data.list.filter(key => key.origin === location.origin)
  const locked = data.passwordLogin !== 0 && picked.length >= local.length
  const date = (ms?: number | null) => ms ? dayjs(ms).format('YYYY-MM-DD HH:mm') : (zh ? '暂无记录' : 'Never')
  const toggle = (id: string, checked: boolean) =>
    setPicked(keys => checked ? [...keys, id] : keys.filter(key => key !== id))

  async function revoke() {
    if (busy || !picked.length || locked || data?.isDel !== 0) return
    const intent: RevokeUserPasskeys = { action: 'revokeUserPasskeys', userId, passkeyIds: picked, signOut }
    setBusy(true)
    try {
      const proof = await approve(intent)
      if (!proof) return
      const next = await http.post<CredentialList>('/user/passkeys/revoke', { ...intent, proof })
      setPicked([])
      setData(next)
      onChanged()
      toast.success(zh ? `已撤销 ${picked.length} 把通行密钥` : `Revoked ${picked.length} passkey(s)`)
    } catch (err) {
      toast.error((err as Error).message)
      if (err instanceof ApiError && err.code === 409) {
        setTick(n => n + 1)
        onChanged()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-medium">{zh ? '已绑定的通行密钥' : 'Registered passkeys'} · {data.list.length}</h3>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setTick(n => n + 1)}>
          <RefreshCw className="size-3.5" />{zh ? '刷新' : 'Refresh'}
        </Button>
      </div>
      {!data.list.length ? (
        <div className="rc-group flex flex-col items-center gap-2 px-5 py-9 text-center">
          <Fingerprint className="size-8 text-fg-3" />
          <p className="text-sm font-medium">{zh ? '未绑定 Passkey' : 'No passkeys'}</p>
          <p className="text-xs leading-relaxed text-fg-3">
            {zh ? '用户可在自己的「账户与安全」中添加通行密钥。' : 'Users can add passkeys in their own Account & security settings.'}
          </p>
        </div>
      ) : <>
        {data.isDel !== 0 ? (
          <p className="text-xs text-fg-3">{zh ? '账号已删除，恢复后可管理凭证。' : 'Restore this user to manage passkeys.'}</p>
        ) : data.passwordLogin !== 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {zh ? '密码登录已关闭，必须保留至少一把本站通行密钥。' : 'Keep one passkey for this site while password sign-in is disabled.'}
          </p>
        )}
        <div className="rc-group divide-y divide-line">
          {data.list.map(key => {
            const checked = picked.includes(key.passkeyId)
            const sameSite = key.origin === location.origin
            return (
              <Checkbox key={key.passkeyId} checked={checked}
                disabled={busy || !sameSite || data.isDel !== 0 || (data.passwordLogin !== 0 && local.length === 1)}
                onChange={value => toggle(key.passkeyId, value)}
                className={cn('flex w-full items-start gap-3 p-4 [&>input]:mt-1', checked && 'bg-accent-soft')}
                label={<span className="min-w-0 flex-1 space-y-2">
                  <span className="flex items-center gap-2 font-medium"><Fingerprint className="size-4 shrink-0 text-accent" />
                    <span className="break-all">{key.name}</span>
                  </span>
                  <span className="block break-all text-xs text-fg-3">{key.origin}{!sameSite && (zh ? ' · 仅可在绑定站点撤销' : ' · Manage on original site')}</span>
                  <span className="grid gap-1 text-xs tabular-nums text-fg-2">
                    {[[zh ? '添加时间' : 'Registered', date(key.createdAt)],
                      [zh ? '最近使用' : 'Last used', date(key.lastUsedAt)],
                      [zh ? '最近登录' : 'Last sign-in', date(key.lastLoginAt)]].map(([label, value]) => (
                      <span key={label} className="flex flex-wrap justify-between gap-x-2"><span className="text-fg-3">{label}</span>{value}</span>
                    ))}
                  </span>
                </span>} />
            )
          })}
        </div>
        {picked.length > 0 ? (
          <div className="rc-group sticky bottom-0 space-y-3 p-4 shadow-pop">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              {zh ? '同时退出该用户的所有网页登录' : 'End all web sessions for this user'}
              <Switch checked={signOut} disabled={busy} onChange={setSignOut} aria-label={zh ? '退出所有设备' : 'Sign out all devices'} />
            </div>
            {locked ? <p role="alert" className="flex items-center gap-1.5 text-xs text-red-500">
              <TriangleAlert className="size-4" />{zh ? '请至少保留一把本站通行密钥' : 'Keep at least one passkey for this site.'}
            </p> : <p className="text-xs leading-relaxed text-fg-3">
              {zh ? '撤销后，选中的凭证将无法再登录。此操作需要站长使用自己的 Passkey 验证。' : 'Selected passkeys will stop working. Verify with your own owner passkey to continue.'}
            </p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPicked([])}>{zh ? '取消选择' : 'Clear'}</Button>
              <Button size="sm" variant="danger" disabled={busy || locked} onClick={revoke}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
                {zh ? `验证并撤销 (${picked.length})` : `Verify & revoke (${picked.length})`}
              </Button>
            </div>
          </div>
        ) : data.isDel === 0 && local.length > 0 && (
          <p className="text-xs leading-relaxed text-fg-3">
            {zh ? '勾选丢失或不再使用的凭证，可一次撤销多把。' : 'Select one or more lost or unused passkeys to revoke them.'}
          </p>
        )}
      </>}
    </section>
  )
}
