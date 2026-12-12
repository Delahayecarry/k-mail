import React, { useEffect, useRef, useState } from 'react'
import dayjs from 'dayjs'
import { motion } from 'motion/react'
import {
  AtSign,
  Clock,
  Infinity as InfinityIcon,
  Loader2,
  MailPlus,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, type AccountItem } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import type { ThemeMode } from '@/lib/theme'
import { cn, getMailboxMonogram, getMailboxSquircleTone, TTL_PRESETS } from '@/lib/utils'
import { Button, Modal, Select } from '@/components/ui'
import { useTurnstileGate } from '@/components/auth/useTurnstileGate'
import { DiceIcon } from '@/components/DiceIcon'
import type { AddMailboxVerify } from '@/components/auth/useAddMailboxVerify'
import { authText } from '@/components/auth/texts'
import { isEmail } from '@/components/auth/verify'

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <label className="mb-2 block text-[13px] font-medium text-fg-2">{children}</label>
}

const PREFIX_WORDS = ['nova', 'mint', 'echo', 'jade', 'swift', 'crisp', 'pulse', 'cloud', 'aero', 'spark', 'pixel', 'lunar', 'amber', 'frost', 'coral', 'orbit']
const PREFIX_RE = /^[a-zA-Z0-9._-]*$/
const CREATE_PREFS_KEY = 'kmail_create_prefs'

function randomPrefix() {
  const w = PREFIX_WORDS[Math.floor(Math.random() * PREFIX_WORDS.length)]
  return `${w}-${Math.floor(1000 + Math.random() * 9000)}`
}

function randomSuggestions(n = 3) {
  const out = new Set<string>()
  while (out.size < n) out.add(randomPrefix())
  return [...out]
}

function readCreatePrefs(): { domain?: string; ttl?: number } {
  try {
    return JSON.parse(localStorage.getItem(CREATE_PREFS_KEY) || '{}')
  } catch {
    return {}
  }
}

export function CreateMailboxModal({
  open,
  onOpenChange,
  domains,
  lang,
  onCreated,
  minEmailPrefix,
  verify,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  domains: string[]
  lang: Lang
  onCreated: (acc: AccountItem) => void
  minEmailPrefix?: number
  verify?: Pick<AddMailboxVerify, 'required' | 'siteKey' | 'setOpen'>
}) {
  const t = (k: Parameters<typeof getText>[1]) => getText(lang, k)
  const [prefix, setPrefix] = useState('')
  // 记住上次用的域名和有效期，下次打开直接沿用
  const [selectedDomain, setSelectedDomain] = useState(() => readCreatePrefs().domain || '')
  const [ttlMinutes, setTtlMinutes] = useState<number>(() => {
    const ttl = readCreatePrefs().ttl
    return TTL_PRESETS.some((p) => p.minutes === ttl) ? (ttl as number) : 1440
  })
  const [suggestions, setSuggestions] = useState<string[]>(() => randomSuggestions())
  const [loading, setLoading] = useState(false)
  const [touched, setTouched] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const inputRef = useRef<HTMLInputElement>(null)

  const domain = domains.includes(selectedDomain) ? selectedDomain : domains[0] || ''
  const cleanPrefix = prefix.trim()
  const minLen = minEmailPrefix || 0

  const invalidChars = Boolean(cleanPrefix) && !PREFIX_RE.test(cleanPrefix)
  const prefixError = !cleanPrefix
    ? ''
    : invalidChars
      ? t('prefixInvalidChars')
      : cleanPrefix.length < minLen
        ? t('prefixTooShort').replace('{n}', String(minLen))
        : ''
  const canSubmit = Boolean(domain && cleanPrefix) && !prefixError && !loading

  const submitRef = useRef<() => void>(() => {})
  const gate = useTurnstileGate({
    siteKey: verify?.siteKey,
    lang,
    onVerified: () => submitRef.current(),
  })
  const { clear: clearGate } = gate

  useEffect(() => {
    if (!open) {
      clearGate()
      return
    }
    setPrefix('')
    setTouched(false)
    setSuggestions(randomSuggestions())
    setNow(Date.now())
    const id = window.setTimeout(() => inputRef.current?.focus(), 60)
    return () => window.clearTimeout(id)
  }, [open, clearGate])

  // 粘贴或输入完整地址时，自动拆出前缀并切换到对应域名
  function handlePrefixChange(raw: string) {
    let value = raw.replace(/\s+/g, '')
    const at = value.indexOf('@')
    if (at !== -1) {
      const typedDomain = '@' + value.slice(at + 1).toLowerCase()
      const match = domains.find((d) => d.toLowerCase() === typedDomain)
      if (match) setSelectedDomain(match)
      value = value.slice(0, at)
    }
    setPrefix(value)
  }

  function fillRandom() {
    setPrefix(randomPrefix())
    if (domains.length > 1) setSelectedDomain(domains[Math.floor(Math.random() * domains.length)])
    setTouched(true)
    inputRef.current?.focus()
  }

  async function submit() {
    setTouched(true)
    if (!canSubmit) return
    const email = `${cleanPrefix}${domain}`
    if (!isEmail(email)) {
      toast.error(authText(lang, 'notEmail'))
      return
    }
    if (gate.block(!!verify?.required)) return

    const token = gate.token()
    setLoading(true)
    try {
      const acc = await api.addAccount(email, ttlMinutes, token || undefined)
      verify?.setOpen(!!acc.addVerifyOpen)
      gate.clear()
      localStorage.setItem(CREATE_PREFS_KEY, JSON.stringify({ domain, ttl: ttlMinutes }))
      toast.success(`${t('createdSuccess')}: ${acc.email}`)
      setPrefix('')
      onCreated(acc)
      onOpenChange(false)
    } catch (err: any) {
      toast.error(err?.message || 'Failed')
      const code = typeof err?.code === 'number' ? err.code : undefined
      if (code === 400) verify?.setOpen(true)
      gate.fail(code, !!token)
    } finally {
      setLoading(false)
    }
  }
  submitRef.current = submit

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    void submit()
  }

  const preset = TTL_PRESETS.find((p) => p.minutes === ttlMinutes) || TTL_PRESETS[2]
  const expireText =
    ttlMinutes === 0
      ? t('expireKeep')
      : `${t('expireAfter').replace('{t}', lang === 'zh' ? preset.zh : preset.en)} · ${dayjs(now + ttlMinutes * 60_000).format(lang === 'zh' ? 'M月D日 HH:mm' : 'MMM D, HH:mm')}`
  // 非法字符边输边提示；长度不足等失焦或提交时再提示，避免刚开始输入就报错
  const showError = Boolean(prefixError) && (touched || invalidChars)
  const previewLocal = cleanPrefix || 'your-name'

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t('createMailboxTitle')}
      description={t('createMailboxDesc')}
      icon={<AtSign className="h-5 w-5" />}
      maxWidth="max-w-[500px]"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* 实时预览卡：完整地址 + 销毁时间 */}
        <div className="relative overflow-hidden rounded-2xl border border-accent/20 bg-accent-soft/50 px-4 py-3.5">
          <div aria-hidden className="pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full bg-accent/15 blur-2xl" />
          <div className="relative flex items-center gap-3">
            <span
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[12px] font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] transition-colors',
                cleanPrefix ? getMailboxSquircleTone(cleanPrefix + domain) : 'bg-surface text-fg-3'
              )}
            >
              {cleanPrefix ? getMailboxMonogram(cleanPrefix) : <AtSign className="h-4 w-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-[15px] font-semibold tracking-tight">
                <span className={cn(cleanPrefix ? 'text-fg' : 'text-fg-3/70', showError && 'text-red-500')}>
                  {previewLocal}
                </span>
                <span className="text-accent">{domain}</span>
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-[11.5px] text-fg-3">
                {ttlMinutes === 0 ? <InfinityIcon className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                <span className="truncate">{expireText}</span>
              </div>
            </div>
          </div>
        </div>

        <div>
          <FieldLabel>{t('mailboxPrefix')}</FieldLabel>
          <div
            className={cn(
              'flex h-11 items-stretch rounded-xl border bg-surface transition-[border-color,box-shadow]',
              showError
                ? 'border-red-500/60 ring-4 ring-red-500/10'
                : 'border-line-strong focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/12'
            )}
          >
            <input
              ref={inputRef}
              value={prefix}
              onChange={(e) => handlePrefixChange(e.target.value)}
              onBlur={() => cleanPrefix && setTouched(true)}
              placeholder={lang === 'zh' ? '例如 nova-2048' : 'e.g. nova-2048'}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-l-xl bg-transparent px-3.5 font-mono text-[14px] text-fg placeholder:font-sans placeholder:text-fg-3 focus:outline-none"
            />
            {domains.length > 1 ? (
              <Select
                value={domain}
                onChange={setSelectedDomain}
                options={domains.map((d) => ({ value: d, label: d }))}
                label={t('selectDomain')}
                searchPlaceholder={t('searchDomain')}
                align="end"
                className="h-full max-w-[52%] shrink-0 rounded-none border-0 border-l border-line bg-surface-2 font-mono text-[13px] hover:bg-surface-3 focus-visible:border-line focus-visible:ring-0 data-[state=open]:border-line data-[state=open]:bg-surface-3 data-[state=open]:ring-0"
              />
            ) : (
              <span className="flex max-w-[52%] shrink-0 items-center border-l border-line bg-surface-2 px-3 font-mono text-[13px] text-fg-2">
                <span className="truncate" title={domain}>{domain}</span>
              </span>
            )}
            <button
              type="button"
              onClick={fillRandom}
              title={t('randomAddress')}
              aria-label={t('randomAddress')}
              className="group flex w-11 shrink-0 items-center justify-center rounded-r-xl border-l border-line text-fg-3 transition-colors hover:bg-accent-soft hover:text-accent cursor-pointer"
            >
              <DiceIcon className="h-4.5 w-4.5" />
            </button>
          </div>

          <div className={cn('mt-1.5 flex items-center gap-3 text-[11.5px]', showError ? 'text-red-500' : 'text-fg-3')}>
            <span className="truncate">{showError ? prefixError : t('prefixHint')}</span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] text-fg-3">{t('prefixSuggest')}</span>
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setPrefix(s)
                  setTouched(true)
                  inputRef.current?.focus()
                }}
                className={cn(
                  'h-6.5 rounded-full border px-2.5 font-mono text-[11.5px] transition-all active:scale-95 cursor-pointer',
                  cleanPrefix === s
                    ? 'border-accent/50 bg-accent-soft text-accent-ink'
                    : 'border-line bg-surface/70 text-fg-2 hover:border-accent/40 hover:text-accent'
                )}
              >
                {s}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSuggestions(randomSuggestions())}
              className="inline-flex h-6.5 items-center gap-1 rounded-full px-2 text-[11.5px] text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              {t('prefixShuffle')}
            </button>
          </div>
        </div>

        <div>
          <FieldLabel>{t('ttlLabel')}</FieldLabel>
          <div className="grid grid-cols-5 gap-1 rounded-xl border border-line bg-surface-2/60 p-1">
            {TTL_PRESETS.map((p) => {
              const active = ttlMinutes === p.minutes
              return (
                <button
                  key={p.minutes}
                  type="button"
                  onClick={() => {
                    setTtlMinutes(p.minutes)
                    setNow(Date.now())
                  }}
                  className={cn(
                    'relative flex h-9 items-center justify-center gap-1 rounded-lg px-1 text-[12px] font-medium transition-colors cursor-pointer',
                    active ? 'text-accent-ink' : 'text-fg-2 hover:text-fg'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="create-ttl-pill"
                      transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                      className="absolute inset-0 rounded-lg border border-accent/30 bg-surface shadow-[0_2px_8px_-3px_var(--c-accent-glow)]"
                    />
                  )}
                  <span className="relative flex items-center gap-1 truncate">
                    {p.minutes === 0 ? (
                      <InfinityIcon className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Clock className="hidden h-3 w-3 shrink-0 sm:block" />
                    )}
                    <span className="truncate">{lang === 'zh' ? p.zh : p.en}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {gate.widget}

        <div className="flex items-center justify-between gap-2 border-t border-line pt-4">
          <span className="hidden items-center gap-1.5 text-[11.5px] text-fg-3 sm:inline-flex">
            <kbd className="rounded-md border border-line bg-surface px-1.5 font-mono text-[10.5px] leading-5">Enter</kbd>
            {t('pressEnterCreate')}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={!canSubmit}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailPlus className="h-4 w-4" />}
              <span>{t('create')}</span>
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

export function ThemePreviewMini({ variant }: { variant: ThemeMode }) {
  const pane = (dark: boolean) => (
    <div className={cn('flex h-full w-full gap-1 p-1.5', dark ? 'bg-[#0f1115]' : 'bg-[#f4f6fa]')}>
      <div className="flex w-4 shrink-0 flex-col gap-1 pt-0.5">
        <div className="h-1.5 w-full rounded-full bg-blue-500/80" />
        <div className={cn('h-1 w-full rounded-full', dark ? 'bg-white/15' : 'bg-slate-300')} />
        <div className={cn('h-1 w-2/3 rounded-full', dark ? 'bg-white/10' : 'bg-slate-200')} />
      </div>
      <div
        className={cn(
          'flex flex-1 flex-col gap-1 rounded-[5px] p-1.5',
          dark ? 'bg-[#16181d]' : 'bg-white shadow-[0_1px_2px_rgba(16,24,40,0.08)]'
        )}
      >
        <div className="flex items-center gap-1">
          <div className="h-1.5 w-1.5 rounded-full bg-blue-500" />
          <div className={cn('h-1.5 w-8 rounded-full', dark ? 'bg-white/30' : 'bg-slate-700/70')} />
        </div>
        <div className={cn('h-1 w-full rounded-full', dark ? 'bg-white/12' : 'bg-slate-200')} />
        <div className={cn('h-1 w-3/5 rounded-full', dark ? 'bg-white/10' : 'bg-slate-200/80')} />
      </div>
    </div>
  )

  return (
    <div className="relative h-16 w-full overflow-hidden rounded-xl border border-line">
      {variant === 'system' ? (
        <div className="flex h-full">
          <div className="h-full w-1/2 overflow-hidden">{pane(false)}</div>
          <div className="h-full w-1/2 overflow-hidden">{pane(true)}</div>
        </div>
      ) : (
        pane(variant === 'dark')
      )}
    </div>
  )
}
