import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, ImagePlus, Loader2, Pencil, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { http } from '@/lib/api'
import { Button, Input } from '@/components/ui'
import { cn } from '@/lib/utils'
import { Checkbox, Field, SearchInput, Select, Switch, Textarea, TableState, Table, THead, TH, TBody, TR, TD, IconAction } from '../kit'
import { fmt, type Tt } from './dict'
import { policies, ruleHint, TurnstileSetup, type VerifyCountField } from './turnstile'
import {
  DialogFooter,
  FormStack,
  NumberField,
  Segmented,
  TagInput,
  fileToDataUrl,
  isEmail,
  isEmailOrDomain,
  isIpUrl,
  isNumeric,
  splitList,
  toOssDomain,
  type NoticeData,
  type SaveFn,
  type SettingData,
} from './shared'

interface BaseProps {
  setting: SettingData
  saving: boolean
  onSave: SaveFn
  tt: Tt
  canSet: boolean
}

function SaveButton({ saving, disabled, onClick, tt, className }: { saving: boolean; disabled?: boolean; onClick: () => void; tt: Tt; className?: string }) {
  return (
    <Button variant="primary" disabled={saving || disabled} onClick={onClick} className={className}>
      {saving && <Loader2 className="h-4 w-4 animate-spin" />}
      {tt('save')}
    </Button>
  )
}

function EnableSwitch({ value, onChange, tt, disabled }: { value: number; onChange: (v: number) => void; tt: Tt; disabled?: boolean }) {
  return (
    <label className="inline-flex items-center gap-2 text-[13px] text-fg-2">
      <Switch checked={value === 0} onChange={(on) => onChange(on ? 0 : 1)} disabled={disabled} />
      {value === 0 ? tt('enable') : tt('disable')}
    </label>
  )
}

/* -------------------------------- 网站标题 -------------------------------- */

export function TitleForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [title, setTitle] = useState(setting.title || 'K-Mail')
  const submit = () => onSave({ title: title.trim() || 'K-Mail' })
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <Input autoFocus value={title} placeholder="K-Mail" onChange={(e) => setTitle(e.target.value)} />
      <DialogFooter>
        <Button type="submit" variant="primary" disabled={saving || !canSet}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {tt('save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/* -------------------------------- 登录页展示域名 -------------------------------- */

export function LoginDomainsForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const domains = setting.domainList
  const available = new Set(domains)
  const removed = (setting.loginDomains ?? []).filter(domain => !available.has(domain))
  const [mode, setMode] = useState<'all' | 'selected'>(setting.loginDomains == null ? 'all' : 'selected')
  const [draft, setDraft] = useState(setting.loginDomains ?? [])
  const [query, setQuery] = useState('')
  const all = mode === 'all'
  const disabled = saving || !canSet
  const selected = all ? domains : draft.filter(domain => available.has(domain))
  const checked = new Set(selected)
  const keyword = query.trim().toLowerCase()
  const visible = domains.filter(domain => domain.toLowerCase().includes(keyword))
  const matched = visible.filter(domain => checked.has(domain)).length
  const needsSelection = !all && !selected.length

  // 批量操作只影响搜索结果，保留之前的选择顺序和默认域名。
  const toggle = (items: string[], on: boolean) => {
    if (on) return setDraft([...selected, ...items.filter(domain => !checked.has(domain))])
    const changed = new Set(items)
    setDraft(selected.filter(domain => !changed.has(domain)))
  }
  const submit = () => {
    if (disabled || needsSelection) return
    void onSave({ loginDomains: all ? null : selected })
  }

  return (
    <>
      <div className="space-y-3">
        {setting.loginDomain === 1 && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            {tt('loginDomainsHidden')}
          </p>
        )}
        <Segmented
          value={mode}
          onChange={setMode}
          disabled={disabled}
          options={[
            { value: 'all', label: tt('loginDomainsAll') },
            { value: 'selected', label: tt('loginDomainsSelected') },
          ]}
        />
        {all && <p className="text-xs leading-relaxed text-fg-3">{tt('loginDomainsAuto')}</p>}
        {removed.length > 0 && (
          <div className="text-xs text-amber-700 dark:text-amber-300">
            {tt('loginDomainsRemoved')}
            <p className="mt-1 max-h-14 overflow-y-auto break-all font-mono">{removed.join(', ')}</p>
          </div>
        )}
        <SearchInput value={query} onChange={setQuery} placeholder={tt('domainsSearch')} className="sm:w-full" />
        <div className="overflow-hidden rounded-xl border border-line">
          {!all && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-2 px-3 py-2">
              <Checkbox
                label={tt(keyword ? 'loginDomainsSelectMatches' : 'loginDomainsSelectAll')}
                checked={visible.length > 0 && matched === visible.length}
                indeterminate={matched > 0 && matched < visible.length}
                disabled={disabled || !visible.length}
                onChange={on => toggle(visible, on)}
              />
              <span className="text-xs tabular-nums text-fg-3" role="status">
                {fmt(tt('loginDomainsCount'), { n: selected.length, total: domains.length })}
              </span>
            </div>
          )}
          <div className="max-h-[36vh] divide-y divide-line overflow-y-auto">
            {!visible.length && (
              <div className="py-6 text-center text-xs text-fg-3">{tt(domains.length ? 'domainsEmpty' : 'noDomains')}</div>
            )}
            {visible.map(domain => {
              const label = <span title={domain} className="min-w-0 truncate font-mono text-[13px]">{domain}</span>
              return (
                <div key={domain} className="flex min-h-10 items-center gap-2 px-3 py-1 hover:bg-surface-2/50">
                  {all ? label : (
                    <Checkbox
                      className="min-w-0 flex-1 py-1"
                      label={label}
                      checked={checked.has(domain)}
                      disabled={disabled}
                      onChange={on => toggle([domain], on)}
                    />
                  )}
                  {domain === selected[0] ? (
                    <span className="ml-auto shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent-ink">
                      {tt('loginDomainsDefault')}
                    </span>
                  ) : !all && canSet && checked.has(domain) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 px-2"
                      disabled={saving}
                      onClick={() => setDraft([domain, ...selected.filter(item => item !== domain)])}
                    >
                      {tt('loginDomainsMakeDefault')}
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {canSet && (
        <DialogFooter left={needsSelection && (
          <span className="text-xs text-amber-600 dark:text-amber-400">{tt('loginDomainsRequired')}</span>
        )}>
          <SaveButton saving={saving} disabled={needsSelection} onClick={submit} tt={tt} />
        </DialogFooter>
      )}
    </>
  )
}

/* -------------------------------- 邮箱前缀 -------------------------------- */

export function EmailPrefixForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [min, setMin] = useState(Math.min(20, Math.max(1, setting.minEmailPrefix || 1)))
  const [filter, setFilter] = useState<string[]>(Array.isArray(setting.emailPrefixFilter) ? [...setting.emailPrefixFilter] : [])
  const submit = () => onSave({ minEmailPrefix: min, emailPrefixFilter: filter })
  return (
    <>
      <FormStack>
        <Field label={tt('atLeast')}>
          <NumberField value={min} onChange={setMin} min={1} max={20} suffix={tt('character')} className="w-44" onEnter={submit} />
        </Field>
        <Field label={tt('mustNotContain')}>
          <TagInput value={filter} onChange={setFilter} tt={tt} />
        </Field>
      </FormStack>
      <DialogFooter>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* -------------------------------- 登录背景 -------------------------------- */

export function BackgroundForm({
  setting,
  saving,
  tt,
  canSet,
  onSaveBackground,
}: Omit<BaseProps, 'onSave'> & { onSaveBackground: (image: string) => Promise<boolean> }) {
  const [mode, setMode] = useState<'url' | 'local'>('url')
  const [url, setUrl] = useState(setting.background?.startsWith('http') ? setting.background : '')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [urlBroken, setUrlBroken] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview)
    }
  }, [preview])

  const submit = async () => {
    if (saving) return
    let image = ''
    if (mode === 'local') {
      if (!file) {
        toast.error(tt('pickImageFirst'))
        return
      }
      image = await fileToDataUrl(file)
    } else {
      if (url && !url.startsWith('http')) {
        toast.error(tt('imageLinkErrorMsg'))
        return
      }
      image = url
    }
    await onSaveBackground(image)
  }

  return (
    <>
      <div className="mb-4">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'url', label: tt('imageLink') },
            { value: 'local', label: tt('localUpload') },
          ]}
        />
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) {
            setFile(f)
            setPreview(URL.createObjectURL(f))
          }
          e.target.value = ''
        }}
      />

      {mode === 'url' ? (
        <Field label={tt('backgroundUrlDesc')} hint={tt('backgroundEmptyHint')}>
          <Input
            autoFocus
            value={url}
            placeholder="https://"
            onChange={(e) => {
              setUrl(e.target.value)
              setUrlBroken(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
          {url.startsWith('http') && !urlBroken && (
            <img
              src={url}
              alt=""
              onError={() => setUrlBroken(true)}
              className="mt-3 aspect-video w-full rounded-xl border border-line object-cover"
            />
          )}
        </Field>
      ) : preview ? (
        <div className="space-y-2">
          <img src={preview} alt="" className="aspect-video w-full rounded-xl border border-line object-cover" />
          <div className="flex items-center justify-between gap-3 text-xs text-fg-3">
            <span className="truncate">{file?.name}</span>
            <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
              <ImagePlus className="h-3.5 w-3.5" />
              {tt('rechooseImage')}
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-surface-2 text-fg-3 transition-colors hover:border-accent hover:text-accent cursor-pointer"
        >
          <Upload className="h-6 w-6" strokeWidth={1.6} />
          <span className="text-[13px]">{tt('chooseImage')}</span>
        </button>
      )}

      <DialogFooter>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* ------------------------------ 发件服务商凭据 ------------------------------ */

export type TokenField = 'resendTokens' | 'sendflareTokens'

export function DeliveryTokenForm({
  setting, saving, onSave, tt, canSet, field, initialDomain,
}: BaseProps & { field: TokenField; initialDomain?: string }) {
  // 编辑已删除域名留下的 Token 时，该域名不在当前域名列表里，也要能选中
  const domains = [
    ...(setting.domainList || []),
    ...(initialDomain && !(setting.domainList || []).includes(initialDomain) ? [initialDomain] : []),
  ]
  const [domain, setDomain] = useState(initialDomain || domains[0] || '')
  const [token, setToken] = useState('')
  const key = domain.replace(/^@/, '')
  const masked = setting[field]?.[key]
  const value = token.trim()
  // 删除只走列表中的二次确认，不把占位符或空值作为新密钥提交。
  const disabled = !canSet || !key || !value || value === masked || value.includes('******')
  const submit = () => {
    if (disabled || saving) return
    onSave({ [field]: { [key]: value } })
  }
  return (
    <>
      <FormStack>
        <Field label={tt('domain')}>
          <Select value={domain} onChange={setDomain} disabled={!!initialDomain || saving} options={domains.map((d) => ({ value: d, label: d }))} className="w-full" />
        </Field>
        <Field label={tt('token')} hint={masked ? tt('replaceTokenHint') : undefined}>
          <Input
            autoFocus
            type="password"
            autoComplete="new-password"
            disabled={saving}
            value={token}
            placeholder={masked || (field === 'resendTokens' ? 're_xxxxxxxx' : 'Sendflare API Key')}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
        </Field>
      </FormStack>
      <DialogFooter>
        <SaveButton saving={saving} disabled={disabled} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

export function DeliveryTokenList({
  setting,
  field,
  tt,
  canSet,
  onEdit,
  onDelete,
}: {
  setting: SettingData
  field: TokenField
  tt: Tt
  canSet: boolean
  onEdit: (domain: string) => void
  onDelete: (domain: string) => void
}) {
  const list = Object.entries(setting[field] || {})
  const active = new Set((setting.domainList || []).map((d) => d.replace(/^@/, '')))
  return (
    <div className="max-h-[60vh] overflow-y-auto">
      <Table>
        <THead>
          <TH>{tt('domain')}</TH>
          <TH>{tt('token')}</TH>
          {canSet && <TH className="w-20" />}
        </THead>
        <TBody>
          <TableState colSpan={canSet ? 3 : 2} loading={false} empty={list.length === 0} emptyText={tt('noTokens')} />
          {list.map(([key, value]) => (
            <TR key={key}>
              <TD className="font-medium">
                <span className="inline-flex items-center gap-1.5">
                  {key}
                  {!active.has(key) && (
                    <span title={tt('tokenDomainGoneHint')} className="rounded bg-surface-3 px-1 py-px text-[10.5px] font-normal text-fg-3">
                      {tt('tokenDomainGone')}
                    </span>
                  )}
                </span>
              </TD>
              <TD className="font-mono text-xs text-fg-2">{value}</TD>
              {canSet && (
                <TD className="text-right">
                  <div className="inline-flex items-center gap-0.5">
                    {(field !== 'sendflareTokens' || active.has(key)) && (
                      <IconAction title={tt('edit')} onClick={() => onEdit('@' + key)}>
                        <Pencil className="h-4 w-4" />
                      </IconAction>
                    )}
                    <IconAction title={tt('delete')} danger onClick={() => onDelete(key)}>
                      <Trash2 className="h-4 w-4" />
                    </IconAction>
                  </div>
                </TD>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  )
}

/* -------------------------------- 黑名单 -------------------------------- */

export function BlacklistForm({
  setting,
  saving,
  tt,
  canSet,
  onSaveBlacklist,
}: Omit<BaseProps, 'onSave'> & { onSaveBlacklist: (form: { blackFrom: string; blackSubject: string; blackContent: string }) => Promise<boolean> }) {
  const [from, setFrom] = useState(splitList(setting.blackFrom))
  const [subject, setSubject] = useState(splitList(setting.blackSubject))
  const [content, setContent] = useState(splitList(setting.blackContent))
  const submit = () =>
    onSaveBlacklist({
      blackContent: content.join(','),
      blackSubject: subject.join(','),
      blackFrom: from.join(','),
    })
  return (
    <>
      <FormStack>
        <Field label={tt('blackFromDesc')}>
          <TagInput value={from} onChange={setFrom} validate={isEmailOrDomain} tt={tt} placeholder="spam@example.com, example.com" />
        </Field>
        <Field label={tt('blackSubjectDesc')}>
          <TagInput value={subject} onChange={setSubject} tt={tt} />
        </Field>
        <Field label={tt('blackContentDesc')}>
          <TagInput value={content} onChange={setContent} tt={tt} />
        </Field>
      </FormStack>
      <DialogFooter>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* -------------------------------- 回收站 -------------------------------- */

export function TrashRetentionForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [text, setText] = useState(String(setting.trashRetentionDays ?? 30))
  const days = Number(text)
  const valid = Number.isSafeInteger(days) && days >= 1 && days <= 3650
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && !saving && canSet) void onSave({ trashRetentionDays: days })
      }}
    >
      <Field label={tt('trashRetentionDays')} hint={tt('trashRetentionRange')}>
        <Input
          autoFocus
          aria-label={tt('trashRetentionDays')}
          type="number"
          inputMode="numeric"
          required
          min={1}
          max={3650}
          step={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={saving || !canSet}
        />
      </Field>
      <DialogFooter>
        <Button type="submit" variant="primary" disabled={!valid || saving || !canSet}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {tt('save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/* -------------------------------- 自动清理 -------------------------------- */

export function AutoCleanForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [days, setDays] = useState(setting.autoCleanDays ?? 0)
  const [exclude, setExclude] = useState(splitList(setting.autoCleanExclude))
  const submit = () => onSave({ autoCleanDays: days, autoCleanExclude: exclude.join(',') })
  return (
    <>
      <FormStack>
        <Field label={tt('autoCleanDays')} hint={tt('autoCleanDesc')}>
          <NumberField value={days} onChange={setDays} min={0} max={3650} onEnter={submit} />
        </Field>
        <Field label={tt('autoCleanExclude')}>
          <TagInput value={exclude} onChange={setExclude} validate={isEmail} tt={tt} tone="amber" placeholder={tt('autoCleanExcludeDesc')} />
        </Field>
      </FormStack>
      <DialogFooter>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* ------------------------------ Telegram 机器人资料 ------------------------------ */

const BOT_PROFILE_LIMITS = { name: 64, shortDescription: 120, description: 512 } as const

type BotProfile = { username: string; name: string; shortDescription: string; description: string }

/** 机器人资料：保存新 Token 后自动弹出（fresh），也可以从 Telegram 配置里手动打开；用户自建机器人走 /my/telegram/bot-profile */
export function TgBotProfileForm({
  tt,
  canSet,
  fresh,
  onDone,
  endpoint = '/setting/tgBotProfile',
}: {
  tt: Tt
  canSet: boolean
  fresh?: boolean
  onDone: () => void
  endpoint?: string
}) {
  const [initial, setInitial] = useState<BotProfile | null>(null)
  const [form, setForm] = useState<BotProfile | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let alive = true
    http
      .get<BotProfile>(endpoint)
      .then((data) => {
        if (!alive) return
        setInitial(data)
        setForm(data)
      })
      .catch((err) => alive && setError((err as Error).message))
    return () => {
      alive = false
    }
  }, [])

  const set = (key: keyof BotProfile, value: string) => setForm((f) => (f ? { ...f, [key]: value } : f))

  const submit = async () => {
    if (!form || !initial || saving) return
    if (!form.name.trim()) return void toast.error(tt('tgBotNameRequired'))
    const changed: Partial<BotProfile> = {}
    for (const key of ['name', 'shortDescription', 'description'] as const) {
      if (form[key].trim() !== initial[key]) changed[key] = form[key].trim()
    }
    if (Object.keys(changed).length === 0) return onDone()
    setSaving(true)
    try {
      await http.put(endpoint, changed)
      toast.success(tt('tgBotProfileSaved'))
      onDone()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const counter = (key: keyof typeof BOT_PROFILE_LIMITS) => (
    <span className="tabular-nums">
      {form?.[key].length ?? 0}/{BOT_PROFILE_LIMITS[key]}
    </span>
  )
  const hint = (text: string, key: keyof typeof BOT_PROFILE_LIMITS) => (
    <span className="flex justify-between gap-3">
      <span>{text}</span>
      {counter(key)}
    </span>
  )

  if (!form) {
    return (
      <div className="flex min-h-32 items-center justify-center text-[13px] text-fg-3">
        {error || <Loader2 className="h-5 w-5 animate-spin" />}
      </div>
    )
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <FormStack>
        {fresh && (
          <p className="rounded-lg border border-accent/25 bg-accent-soft px-3 py-2 text-[12px] leading-relaxed text-accent-ink">
            {tt('tgBotProfileFresh')}
          </p>
        )}
        <Field label={tt('tgBotName')} hint={hint(tt('tgBotNameHint'), 'name')}>
          <Input
            autoFocus
            value={form.name}
            maxLength={BOT_PROFILE_LIMITS.name}
            placeholder={form.username}
            onChange={(e) => set('name', e.target.value)}
          />
          {form.username && <p className="mt-1 font-mono text-[11.5px] text-fg-3">@{form.username}</p>}
        </Field>
        <Field label={tt('tgBotShortDesc')} hint={hint(tt('tgBotShortDescHint'), 'shortDescription')}>
          <Input
            value={form.shortDescription}
            maxLength={BOT_PROFILE_LIMITS.shortDescription}
            onChange={(e) => set('shortDescription', e.target.value)}
          />
        </Field>
        <Field label={tt('tgBotDescription')} hint={hint(tt('tgBotDescriptionHint'), 'description')}>
          <Textarea
            rows={4}
            value={form.description}
            maxLength={BOT_PROFILE_LIMITS.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
      </FormStack>
      <DialogFooter>
        {fresh && (
          <Button variant="ghost" onClick={onDone}>
            {tt('later')}
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={saving || !canSet}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {tt('save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/* ------------------------------ 第三方邮箱转发 ------------------------------ */

export function ForwardEmailForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [status, setStatus] = useState(setting.forwardStatus)
  const [emails, setEmails] = useState(splitList(setting.forwardEmail))
  const submit = () => onSave({ forwardStatus: status, forwardEmail: emails.join(',') })
  return (
    <>
      <TagInput value={emails} onChange={setEmails} validate={isEmail} tt={tt} tone="amber" placeholder={tt('otherEmailInputDesc')} />
      <DialogFooter left={<EnableSwitch value={status} onChange={setStatus} tt={tt} />}>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* -------------------------------- Webhook -------------------------------- */

const WEBHOOK_PAYLOAD_EXAMPLE = `{
  "emailId": 1,
  "sendEmail": "hello@example.com",
  "sendName": "hello",
  "toEmail": "admin@example.com",
  "toName": "admin",
  "subject": "Hello",
  "text": "Hello",
  "content": "<div>Hello</div>",
  "code": "123456",
  "createTime": "2099-12-30 23:59:59"
}`

export function WebhookForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [status, setStatus] = useState(setting.webhookStatus)
  const [url, setUrl] = useState(setting.webhookUrl || '')
  const [secret, setSecret] = useState(setting.webhookSecret || '')
  const [retry, setRetry] = useState(setting.webhookRetry ?? 0)
  const [formatShow, setFormatShow] = useState(false)

  const submit = () => {
    let r = Number(retry)
    if (isNaN(r) || r < 0) r = 0
    const finalUrl = toOssDomain(url.trim())
    if (isIpUrl(finalUrl)) {
      toast.warning(tt('webhookIpNotSupported'))
      return
    }
    onSave({ webhookStatus: status, webhookUrl: finalUrl, webhookRetry: r, webhookSecret: secret.trim() })
  }

  return (
    <>
      <FormStack>
        <Field label={tt('webhookUrl')}>
          <Input
            value={url}
            placeholder="https://example.com/webhook"
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
        </Field>
        <Field label={tt('webhookSecret')} hint={tt('webhookSecretHint')}>
          <Input
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
        </Field>
        <Field label={tt('webhookRetry')}>
          <NumberField value={retry} onChange={setRetry} min={0} max={5} className="w-32" />
        </Field>
        <div>
          <button
            type="button"
            onClick={() => setFormatShow((v) => !v)}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline cursor-pointer"
          >
            {tt('webhookFormat')}
            <ChevronDown className={cn('h-4 w-4 transition-transform', formatShow && 'rotate-180')} />
          </button>
          {formatShow && (
            <div className="mt-2 space-y-2">
              <pre className="overflow-x-auto rounded-xl bg-surface-2 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-fg-2">
                {'Content-Type: application/json\nAuthorization: <secret>'}
              </pre>
              <pre className="max-h-64 overflow-auto rounded-xl bg-surface-2 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-fg-2">
                {WEBHOOK_PAYLOAD_EXAMPLE}
              </pre>
            </div>
          )}
        </div>
      </FormStack>
      <DialogFooter left={<EnableSwitch value={status} onChange={setStatus} tt={tt} />}>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* -------------------------------- 转发规则 -------------------------------- */

export function ForwardRulesForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [ruleType, setRuleType] = useState(setting.ruleType ?? 0)
  const [emails, setEmails] = useState(splitList(setting.ruleEmail))
  const submit = () => onSave({ ruleEmail: emails.join(','), ruleType })
  return (
    <>
      <Field label={tt('ruleUsers')}>
        <TagInput value={emails} onChange={setEmails} validate={isEmail} tt={tt} tone="amber" placeholder={tt('ruleUsersInputDesc')} />
      </Field>
      <DialogFooter
        left={
          <Segmented
            value={ruleType}
            onChange={setRuleType}
            options={[
              { value: 0, label: tt('forwardAll') },
              { value: 1, label: tt('rules') },
            ]}
          />
        }
      >
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* -------------------------------- S3 -------------------------------- */

export function S3Form({ setting, saving, onSave, tt, canSet, onClear }: BaseProps & { onClear: () => Promise<boolean> }) {
  const [bucket, setBucket] = useState(setting.bucket || '')
  const [endpoint, setEndpoint] = useState(setting.endpoint || '')
  const [region, setRegion] = useState(setting.region || '')
  const [accessKey, setAccessKey] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [forcePathStyle, setForcePathStyle] = useState(setting.forcePathStyle ?? 1)
  const [clearing, setClearing] = useState(false)

  const submit = () => {
    const form: Record<string, unknown> = { bucket, endpoint, region, forcePathStyle }
    if (accessKey) form.s3AccessKey = accessKey
    if (secretKey) form.s3SecretKey = secretKey
    onSave(form)
  }

  const enter = (e: KeyboardEvent) => {
    if (e.key === 'Enter') submit()
  }

  return (
    <>
      <FormStack>
        <Field label="Bucket">
          <Input value={bucket} placeholder="Bucket" onChange={(e) => setBucket(e.target.value)} onKeyDown={enter} />
        </Field>
        <Field label="Endpoint">
          <Input value={endpoint} placeholder="https://" onChange={(e) => setEndpoint(e.target.value)} onKeyDown={enter} />
        </Field>
        <Field label="Region">
          <Input value={region} placeholder="auto" onChange={(e) => setRegion(e.target.value)} onKeyDown={enter} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Access key" hint={setting.s3AccessKey ? tt('keepUnchanged') : undefined}>
            <Input value={accessKey} placeholder={setting.s3AccessKey || 'Access key'} onChange={(e) => setAccessKey(e.target.value)} onKeyDown={enter} />
          </Field>
          <Field label="Secret key" hint={setting.s3SecretKey ? tt('keepUnchanged') : undefined}>
            <Input value={secretKey} placeholder={setting.s3SecretKey || 'Secret key'} onChange={(e) => setSecretKey(e.target.value)} onKeyDown={enter} />
          </Field>
        </div>
        <div className="flex items-center justify-between gap-4 rounded-xl bg-surface-2 px-3.5 py-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-fg">ForcePathStyle</div>
            <div className="mt-0.5 text-xs text-fg-3">{tt('forcePathStyleDesc')}</div>
          </div>
          <Switch checked={forcePathStyle === 0} onChange={(on) => setForcePathStyle(on ? 0 : 1)} />
        </div>
      </FormStack>
      <DialogFooter>
        <Button
          variant="danger"
          disabled={saving || !canSet}
          onClick={async () => {
            setClearing(true)
            await onClear()
            setClearing(false)
          }}
        >
          {clearing && <Loader2 className="h-4 w-4 animate-spin" />}
          {tt('clear')}
        </Button>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* ------------------------------ 人机验证次数 ------------------------------ */

export function VerifyCountForm({ setting, saving, onSave, tt, canSet, field }: BaseProps & { field: VerifyCountField }) {
  const [draft, setDraft] = useState(String(setting[field] || 1))
  const count = Number(draft)
  const valid = /^\d+$/.test(draft) && count >= 1 && Number.isSafeInteger(count + 1)
  const disabled = saving || !canSet || !valid || !setting.siteKey || !setting.secretKey
  return (
    <form onSubmit={e => {
      e.preventDefault()
      if (!disabled) void onSave({ [policies[field].mode]: 2, [field]: count })
    }}>
      <Field label={tt('verifyCountLabel')} hint={tt('verifyReset')}>
        <div className="flex flex-wrap items-center gap-2">
          <Input autoFocus inputMode="numeric" aria-label={tt('verifyCountLabel')} aria-invalid={!valid}
            value={draft} onChange={e => setDraft(e.target.value)} className="w-24 tabular-nums" />
          {[1, 3, 5, 10].map(n => (
            <Button key={n} size="sm" variant={n === count ? 'soft' : 'secondary'} aria-pressed={n === count}
              onClick={() => setDraft(String(n))}>{n}</Button>
          ))}
        </div>
      </Field>
      <p role="status" className={cn('mt-4 rounded-xl bg-surface-2 px-3 py-2.5 text-xs leading-relaxed', valid ? 'text-fg-2' : 'text-red-500')}>
        {valid ? ruleHint(tt, field, count) : tt('verifyCountInvalid')}
      </p>
      <DialogFooter>
        <Button type="submit" variant="primary" disabled={disabled}>
          {saving && <Loader2 className="size-4 animate-spin" />}{tt('save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/* -------------------------------- Turnstile -------------------------------- */

export function TurnstileForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [siteKey, setSiteKey] = useState(setting.siteKey || '')
  const [secretKey, setSecretKey] = useState('')
  const [remove, setRemove] = useState(false)
  const changedSite = siteKey.trim() !== setting.siteKey
  const needsSecret = changedSite || !setting.secretKey
  const hasKeys = !!(setting.siteKey || setting.secretKey)
  const inUse = Object.values(policies).some(({ mode }) => setting[mode] === 0 || setting[mode] === 2)
  const secret = secretKey.trim()
  const disabled = !canSet || saving || (remove ? inUse : !siteKey.trim() || !secret || secret === '******')
  return (
    <form onSubmit={e => {
      e.preventDefault()
      if (disabled) return
      void onSave(remove ? { siteKey: '', secretKey: '' } : { siteKey: siteKey.trim(), secretKey: secret })
    }}>
      <FormStack>
        <TurnstileSetup tt={tt} />
        <Field label={tt('siteKey')}>
          <Input autoFocus aria-label={tt('siteKey')} disabled={remove} value={siteKey} placeholder="Site key" autoComplete="off"
            spellCheck={false} onChange={e => setSiteKey(e.target.value)} />
        </Field>
        <Field label={tt('secretKey')} hint={tt(!needsSecret ? 'turnstileSecretHint' : setting.secretKey ? 'turnstileReplaceHint' : 'turnstilePairHint')}>
          <Input type="password" aria-label={tt('secretKey')} disabled={remove} value={secretKey} autoComplete="new-password"
            placeholder={needsSecret ? 'Secret key' : '••••••••'} onChange={e => setSecretKey(e.target.value)} />
        </Field>
        {hasKeys && inUse && <p className="text-xs text-fg-3">{tt('turnstileRemoveHint')}</p>}
      </FormStack>
      <DialogFooter left={hasKeys && !inUse && (
        <Button variant="ghost" size="sm" disabled={!canSet || saving} onClick={() => setRemove(!remove)}>
          {tt(remove ? 'cancel' : 'turnstileRemove')}
        </Button>
      )}>
        <Button type="submit" variant={remove ? 'danger' : 'primary'} disabled={disabled}>
          {saving && <Loader2 className="size-4 animate-spin" />}{tt(remove ? 'turnstileRemove' : 'save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/* -------------------------------- 公告弹窗 -------------------------------- */

export function NoticeForm({ setting, saving, onSave, tt, canSet, onPreview }: BaseProps & { onPreview: (data: NoticeData) => void }) {
  const [form, setForm] = useState<NoticeData>({
    notice: setting.notice,
    noticeContent: setting.noticeContent || '',
    noticeDuration: setting.noticeDuration ?? 0,
    noticeTitle: setting.noticeTitle || '',
    noticePosition: setting.noticePosition || '',
    noticeType: setting.noticeType || '',
    noticeOffset: setting.noticeOffset ?? 0,
    noticeWidth: setting.noticeWidth ?? 0,
  })
  const set = <K extends keyof NoticeData>(key: K, value: NoticeData[K]) => setForm((f) => ({ ...f, [key]: value }))

  const normalized = (): NoticeData => ({
    ...form,
    noticeOffset: form.noticeOffset || 0,
    noticeWidth: form.noticeWidth || 0,
    noticeDuration: form.noticeDuration || 0,
  })

  return (
    <>
      <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1">
        <Field label={tt('titleDesc')}>
          <Input value={form.noticeTitle} placeholder={tt('titleDesc')} onChange={(e) => set('noticeTitle', e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tt('icon')}>
            <Select
              value={form.noticeType}
              onChange={(v) => set('noticeType', v)}
              className="w-full"
              placeholder="—"
              options={[
                { value: 'none', label: 'None' },
                { value: 'primary', label: 'Primary' },
                { value: 'success', label: 'Success' },
                { value: 'warning', label: 'Warning' },
                { value: 'info', label: 'Info' },
              ]}
            />
          </Field>
          <Field label={tt('position')}>
            <Select
              value={form.noticePosition}
              onChange={(v) => set('noticePosition', v)}
              className="w-full"
              placeholder="—"
              options={[
                { value: 'top-left', label: tt('topLeft') },
                { value: 'top-right', label: tt('topRight') },
                { value: 'bottom-left', label: tt('bottomLeft') },
                { value: 'bottom-right', label: tt('bottomRight') },
              ]}
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tt('width')}>
            <NumberField value={form.noticeWidth} onChange={(v) => set('noticeWidth', v)} min={0} suffix="px" />
          </Field>
          <Field label={tt('offset')}>
            <NumberField value={form.noticeOffset} onChange={(v) => set('noticeOffset', v)} suffix="px" />
          </Field>
          <Field label={tt('duration')} hint={tt('durationHint')}>
            <NumberField value={form.noticeDuration} onChange={(v) => set('noticeDuration', v)} min={0} suffix="ms" />
          </Field>
        </div>
        <Field label={tt('noticeContent')}>
          <Textarea
            value={form.noticeContent}
            rows={12}
            placeholder={tt('noticeContentDesc')}
            onChange={(e) => set('noticeContent', e.target.value)}
            className="font-mono text-[13px]"
          />
        </Field>
      </div>
      <DialogFooter left={<EnableSwitch value={form.notice} onChange={(v) => set('notice', v)} tt={tt} />}>
        <Button variant="secondary" onClick={() => onPreview(normalized())}>
          {tt('preview')}
        </Button>
        <SaveButton saving={saving} disabled={!canSet} onClick={() => onSave({ ...normalized() })} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* -------------------------------- 邮件翻译 -------------------------------- */

export function TranslateLimitForm({ setting, saving, onSave, tt, canSet }: BaseProps) {
  const [limit, setLimit] = useState(setting.translateDailyLimit ?? 50)
  const submit = () => onSave({ translateDailyLimit: Math.max(0, limit || 0) })
  return (
    <>
      <Field label={tt('translateLimit')} hint={tt('translateLimitHint')}>
        <NumberField value={limit} onChange={setLimit} min={0} onEnter={submit} className="w-40" />
      </Field>
      <DialogFooter>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}

/* -------------------------------- OAuth -------------------------------- */

export type OAuthKey = 'google' | 'github' | 'linuxdo'

export function OAuthForm({ setting, saving, onSave, tt, canSet, platform }: BaseProps & { platform: OAuthKey }) {
  const [clientId, setClientId] = useState(setting[`${platform}ClientId`] || '')
  const [clientSecret, setClientSecret] = useState(setting[`${platform}ClientSecret`] || '')
  const [enabled, setEnabled] = useState(setting[`${platform}Switch`] ?? 1)
  const submit = () =>
    onSave({
      [`${platform}ClientId`]: clientId,
      [`${platform}ClientSecret`]: clientSecret,
      [`${platform}Switch`]: enabled,
    })
  return (
    <>
      <FormStack>
        <Field label={tt('clientId')}>
          <Input autoFocus value={clientId} placeholder={tt('clientId')} onChange={(e) => setClientId(e.target.value)} />
        </Field>
        <Field label={tt('clientSecret')}>
          <Input value={clientSecret} placeholder={tt('clientSecret')} onChange={(e) => setClientSecret(e.target.value)} />
        </Field>
      </FormStack>
      <DialogFooter left={<EnableSwitch value={enabled} onChange={setEnabled} tt={tt} />}>
        <SaveButton saving={saving} disabled={!canSet} onClick={submit} tt={tt} />
      </DialogFooter>
    </>
  )
}
