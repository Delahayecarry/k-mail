import React, { createContext, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import DOMPurify from 'dompurify'
import { AlertTriangle, Check, CheckCircle2, Info, Loader2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Tt } from './dict'

/** 翻译服务（OpenAI 兼容接口），按列表顺序故障转移 */
export interface TranslateProviderData {
  id: string
  name: string
  baseUrl: string
  /** 已脱敏，仅用于提示是否已设置 */
  apiKey: string
  model: string
  enabled: boolean
}

/** /setting/query 返回的设置数据（密钥类字段已被后端脱敏） */
export interface SettingData {
  register: number
  receive: number
  title: string
  manyEmail: number
  addEmail: number
  autoRefresh: number
  addEmailVerify: number
  registerVerify: number
  regVerifyCount: number
  loginVerify: number
  loginVerifyCount: number
  passkeyLogin: number
  passkeyRegister: number
  passkeyMax: number
  passwordLogin: number
  addVerifyCount: number
  send: number
  r2Domain?: string | null
  secretKey: string | null
  siteKey: string | null
  regKey: number
  background: string | null
  tgBotToken: string | null
  tgChatId: string
  tgBotStatus: number
  tgPreviewMinutes: number
  imageProxy: number
  imageMaxMb: number
  forwardEmail: string
  forwardStatus: number
  ruleEmail: string
  ruleType: number
  loginOpacity: number
  resendTokens: Record<string, string>
  sendflareTokens: Record<string, string>
  noticeTitle: string
  noticeContent: string
  noticeType: string
  noticeDuration: number
  noticePosition: string
  noticeOffset: number
  noticeWidth: number
  notice: number
  noRecipient: number
  loginDomain: number
  /** null 或未设置时展示全部，所选列表首项为默认域名。 */
  loginDomains?: string[] | null
  bucket: string
  region: string
  endpoint: string
  s3AccessKey: string | null
  s3SecretKey: string | null
  forcePathStyle: number
  customDomain: string
  tgMsgFrom: string
  tgMsgTo: string
  tgMsgText: string
  minEmailPrefix: number
  emailPrefixFilter: string[]
  blackSubject: string
  blackContent: string
  blackFrom: string
  syncDelete: number
  linuxdoClientId: string
  linuxdoClientSecret: string
  linuxdoSwitch: number
  githubClientId: string
  githubClientSecret: string
  githubSwitch: number
  googleClientId: string
  googleClientSecret: string
  googleSwitch: number
  autoCleanDays: number
  trashRetentionDays: number
  autoCleanExclude: string
  webhookUrl: string
  webhookStatus: number
  webhookRetry: number
  webhookSecret: string
  aiTranslate: number
  translateProviders: TranslateProviderData[]
  translateFallbackAi: number
  translateDailyLimit: number
  translateCacheDays: number
  domainList: string[]
  hasR2?: boolean
  hasCfEmail?: boolean
  hasAi?: boolean
  storageType?: string
  projectLink?: boolean
}

export type SaveFn = (form: Record<string, unknown>) => Promise<boolean>

/* ------------------------------------------------------------------ */
/* 工具函数（与 mail-vue utils 保持一致）                                 */
/* ------------------------------------------------------------------ */

export function isEmail(email: string) {
  return /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~.-]+@([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/.test(email)
}

export function isDomain(str: string) {
  return /^(?!:\/\/)([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/.test(str)
}

export function isEmailOrDomain(str: string) {
  return isEmail(str) || isDomain(str)
}

export function isNumeric(str: string) {
  return !isNaN(Number(str))
}

export function isIpUrl(url: string) {
  if (!url) return false
  try {
    const { hostname } = new URL(url.startsWith('http') ? url : 'https://' + url)
    if (/^(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)$/.test(hostname)) {
      return true
    }
    return hostname.includes(':')
  } catch {
    return false
  }
}

export function toOssDomain(domain: string) {
  if (!domain) return ''
  if (!domain.startsWith('http')) return 'https://' + domain
  return domain.endsWith('/') ? domain.slice(0, -1) : domain
}

export function splitList(value: string | null | undefined) {
  return value ? value.split(',').filter(Boolean) : []
}

export function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/* ------------------------------------------------------------------ */
/* 标签输入（对应 el-input-tag + add-tag 校验）                           */
/* ------------------------------------------------------------------ */

export function TagInput({
  value,
  onChange,
  validate,
  placeholder,
  disabled,
  tt,
  tone = 'blue',
}: {
  value: string[]
  onChange: (next: string[]) => void
  validate?: (item: string) => boolean
  placeholder?: string
  disabled?: boolean
  tt: Tt
  tone?: 'blue' | 'amber'
}) {
  const [draft, setDraft] = useState('')
  const [invalid, setInvalid] = useState<string[]>([])

  const commit = (raw: string) => {
    const items = Array.from(new Set(raw.split(/[,，]/).map((s) => s.trim()).filter(Boolean)))
    if (items.length === 0) {
      setDraft('')
      return
    }
    const next = [...value]
    const bad: string[] = []
    items.forEach((item) => {
      if (validate && !validate(item)) {
        bad.push(item)
        return
      }
      if (!next.includes(item)) next.push(item)
    })
    if (next.length !== value.length) onChange(next)
    setInvalid(bad)
    setDraft(bad.join(', '))
  }

  return (
    <div>
      <div
        className={cn(
          'flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-xl border border-line-strong bg-surface px-2 py-1.5 transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/12',
          disabled && 'opacity-50'
        )}
      >
        {value.map((item) => (
          <span
            key={item}
            className={cn(
              'inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1 text-xs font-medium',
              tone === 'amber'
                ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                : 'bg-accent-soft text-accent-ink'
            )}
          >
            <span className="truncate">{item}</span>
            {!disabled && (
              <button
                type="button"
                onClick={() => onChange(value.filter((v) => v !== item))}
                className="rounded-full p-0.5 opacity-70 transition-opacity hover:opacity-100 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
        <input
          value={draft}
          disabled={disabled}
          placeholder={value.length === 0 ? placeholder : ''}
          onChange={(e) => {
            const v = e.target.value
            setInvalid([])
            if (/[,，]/.test(v)) commit(v)
            else setDraft(v)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              commit(draft)
            } else if (e.key === 'Backspace' && !draft && value.length > 0) {
              onChange(value.slice(0, -1))
            }
          }}
          onBlur={() => draft.trim() && commit(draft)}
          className="h-7 min-w-[8rem] flex-1 bg-transparent px-1.5 text-sm text-fg placeholder:text-fg-3 focus:outline-none"
        />
      </div>
      {invalid.length > 0 ? (
        <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">
          {tt('invalidItems')}
          {invalid.join(', ')}
        </p>
      ) : (
        <p className="mt-1.5 text-xs text-fg-3">{tt('tagHint')}</p>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 数字输入（对应 el-input-number）                                     */
/* ------------------------------------------------------------------ */

export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  integer = true,
  prefix,
  suffix,
  className,
  disabled,
  onEnter,
}: {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  integer?: boolean
  prefix?: React.ReactNode
  suffix?: React.ReactNode
  className?: string
  disabled?: boolean
  onEnter?: () => void
}) {
  const [text, setText] = useState(String(value ?? ''))

  useEffect(() => {
    setText((prev) => (Number(prev) === value && prev !== '' ? prev : String(value ?? '')))
  }, [value])

  const clamp = (n: number) => {
    let v = integer ? Math.round(n) : n
    if (min !== undefined && v < min) v = min
    if (max !== undefined && v > max) v = max
    return v
  }

  const finish = () => {
    const n = Number(text)
    const v = text.trim() === '' || isNaN(n) ? clamp(min ?? 0) : clamp(n)
    setText(String(v))
    if (v !== value) onChange(v)
    return v
  }

  return (
    <div
      className={cn(
        'flex h-10 items-center gap-2 rounded-xl border border-line-strong bg-surface px-3 text-sm transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/12',
        disabled && 'opacity-50',
        className
      )}
    >
      {prefix && <span className="shrink-0 text-xs text-fg-3">{prefix}</span>}
      <input
        type="number"
        inputMode={integer ? 'numeric' : 'decimal'}
        value={text}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value)
          const n = Number(e.target.value)
          if (e.target.value.trim() !== '' && !isNaN(n) && n === clamp(n)) onChange(n)
        }}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            finish()
            onEnter?.()
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent tabular-nums text-fg focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      {suffix && <span className="shrink-0 text-xs text-fg-3">{suffix}</span>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 小组件                                                              */
/* ------------------------------------------------------------------ */

/** 弹窗底部：左侧（启用开关等）+ 右侧按钮 */
export function DialogFooter({ left, children }: { left?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">{left}</div>
      <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

/** 两段式 / 多段式选择 */
export function Segmented<V extends string | number>({
  value,
  onChange,
  options,
  disabled,
  label,
}: {
  value: V
  onChange: (v: V) => void
  options: Array<{ value: V; label: string; disabled?: boolean }>
  disabled?: boolean
  label?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex rounded-full bg-surface-2 p-0.5', disabled && 'opacity-50')}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed',
            !disabled && o.disabled && 'opacity-50',
            value === o.value ? 'bg-surface text-fg shadow-card' : 'text-fg-3 hover:text-fg'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function StatusText({ on, tt }: { on: boolean; tt: Tt }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs', on ? 'text-emerald-600 dark:text-emerald-400' : 'text-fg-3')}>
      <span className={cn('h-1.5 w-1.5 rounded-full', on ? 'bg-emerald-500' : 'bg-fg-3/50')} />
      {on ? tt('enabled') : tt('disabled')}
    </span>
  )
}

export function FormStack({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('space-y-4', className)}>{children}</div>
}

/* ------------------------------------------------------------------ */
/* 设置行 / 分组（带锚点、行内保存状态与搜索定位高亮）                     */
/* ------------------------------------------------------------------ */

export type RowSaveState = 'saving' | 'saved'

interface SysRowContextValue {
  rowState: Record<string, RowSaveState>
  flashId: string | null
  tt: Tt
}

export const SysRowContext = createContext<SysRowContextValue | null>(null)

export const sysRowDomId = (id: string) => `sys-row-${id}`

export function SaveIndicator({ state, tt }: { state?: RowSaveState; tt: Tt }) {
  return (
    <AnimatePresence initial={false} mode="wait">
      {state && (
        <motion.span
          key={state}
          initial={{ opacity: 0, x: 4 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          role="status"
          className={cn(
            'inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-medium',
            state === 'saved' ? 'text-emerald-600 dark:text-emerald-400' : 'text-fg-3'
          )}
        >
          {state === 'saving' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span className="sr-only">{tt('saving')}</span>
            </>
          ) : (
            <>
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
              {tt('saved')}
            </>
          )}
        </motion.span>
      )}
    </AnimatePresence>
  )
}

/** 与 kit 的 SettingRow 外观一致，额外提供 id 锚点、保存状态与高亮 */
export function SysRow({
  id,
  label,
  hint,
  children,
  extra,
  wide,
}: {
  id: string
  label: React.ReactNode
  hint?: React.ReactNode
  children?: React.ReactNode
  /** 行下方整宽区域（如可展开的说明） */
  extra?: React.ReactNode
  /** 控件较宽（输入框、滑块等）：小屏时控件区独占一行并撑满 */
  wide?: boolean
}) {
  const ctx = useContext(SysRowContext)
  const state = ctx?.rowState[id]
  const flash = ctx?.flashId === id
  return (
    <div
      id={sysRowDomId(id)}
      data-sys-row={id}
      className={cn(
        'relative flex scroll-mt-24 flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-b border-line px-4 py-3 transition-colors duration-500 last:border-b-0 sm:gap-x-6 sm:px-5',
        flash && 'bg-accent-soft'
      )}
    >
      {flash && (
        <motion.span
          aria-hidden
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="pointer-events-none absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-accent"
        />
      )}
      {/* 标签留出最小宽度，放不下时控件整体换到下一行，而不是把文字挤成竖排 */}
      <div className="min-w-0 grow basis-36">
        <div className="text-[13px] font-medium text-fg">{label}</div>
        {hint && <div className="mt-0.5 text-xs leading-relaxed text-fg-3">{hint}</div>}
      </div>
      {(children !== undefined || state) && (
        <div
          className={cn(
            'flex max-w-full shrink-0 flex-wrap items-center gap-2 sm:justify-end',
            wide && 'max-sm:w-full'
          )}
        >
          {ctx && <SaveIndicator state={state} tt={ctx.tt} />}
          {children}
        </div>
      )}
      {extra && <div className="w-full min-w-0">{extra}</div>}
    </div>
  )
}

export function SettingGroup({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: React.ReactNode
}) {
  return (
    <section id={`sys-group-${id}`} data-sys-group={id} data-sys-group-title={title} className="scroll-mt-6">
      <h3 className="mb-2 px-0.5 text-[13px] font-semibold tracking-tight text-fg">{title}</h3>
      <div className="rc-group">{children}</div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* 公告弹窗（对应 ElNotification 的 custom-notice）                      */
/* ------------------------------------------------------------------ */

export interface NoticeData {
  noticeTitle: string
  noticeContent: string
  noticeType: string
  noticeDuration: number
  noticePosition: string
  noticeOffset: number
  noticeWidth: number
  notice: number
}

const NOTICE_ICONS: Record<string, { icon: React.ReactNode; cls: string }> = {
  primary: { icon: <Info className="h-5 w-5" />, cls: 'text-accent' },
  info: { icon: <Info className="h-5 w-5" />, cls: 'text-fg-3' },
  success: { icon: <CheckCircle2 className="h-5 w-5" />, cls: 'text-emerald-500 dark:text-emerald-400' },
  warning: { icon: <AlertTriangle className="h-5 w-5" />, cls: 'text-amber-500 dark:text-amber-400' },
}

export function NoticeToast({ data, onClose }: { data: (NoticeData & { id: number }) | null; onClose: () => void }) {
  useEffect(() => {
    if (!data || !data.noticeDuration || data.noticeDuration <= 0) return
    const timer = window.setTimeout(onClose, data.noticeDuration)
    return () => window.clearTimeout(timer)
  }, [data, onClose])

  const position = data?.noticePosition || 'top-right'
  const top = position.startsWith('top')
  const left = position.endsWith('left')
  const offset = (Number(data?.noticeOffset) || 0) + 16
  const width = Number(data?.noticeWidth) || 330
  const type = data ? NOTICE_ICONS[data.noticeType] : undefined

  return createPortal(
    <AnimatePresence>
      {data && (
        <motion.div
          key={data.id}
          initial={{ opacity: 0, x: left ? -24 : 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: left ? -24 : 24 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          style={{
            width: `min(${width}px, calc(100% - 30px))`,
            [top ? 'top' : 'bottom']: offset,
            [left ? 'left' : 'right']: 16,
          }}
          className="fixed z-[70] flex max-h-[80vh] gap-3 rounded-2xl border border-line bg-surface p-4 shadow-pop"
        >
          {type && <div className={cn('mt-0.5 shrink-0', type.cls)}>{type.icon}</div>}
          <div className="min-w-0 flex-1 overflow-y-auto">
            {data.noticeTitle && <div className="pr-6 text-[14px] font-semibold text-fg">{data.noticeTitle}</div>}
            <div
              className="mt-1.5 break-words text-[13px] leading-relaxed text-fg-2"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(data.noticeContent || '') }}
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            className="absolute right-2.5 top-2.5 rounded-full p-1.5 text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}
