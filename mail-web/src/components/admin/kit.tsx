import React, { useCallback, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Inbox, Loader2, Search, X } from 'lucide-react'
import type { Lang } from '@/lib/i18n'
import type { UserInfo, WebsiteConfig } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button, Modal } from '@/components/ui'

/** 所有管理页面组件接收的统一 props */
export interface AdminPageProps {
  lang: Lang
  user: UserInfo
  config: WebsiteConfig
  hasPerm: (key: string) => boolean
  /** 系统设置变更后刷新站点配置（标题、域名等） */
  onRefreshConfig: () => Promise<void>
  onLogout: () => void
  onChangeLang: (lang: Lang) => void
}

/** 页面内本地化：const tt = pick(lang, DICT)；tt('key') */
export function pick<T extends Record<string, string>>(lang: Lang, dict: { zh: T; en: T }) {
  return (key: keyof T) => dict[lang][key] ?? dict.zh[key]
}

/* ------------------------------------------------------------------ */
/* 页面骨架                                                            */
/* ------------------------------------------------------------------ */

export function PageShell({
  title,
  description,
  actions,
  toolbar,
  children,
  bodyClassName,
}: {
  title: React.ReactNode
  description?: string
  actions?: React.ReactNode
  /** 标题下方的筛选 / 搜索栏 */
  toolbar?: React.ReactNode
  children: React.ReactNode
  bodyClassName?: string
}) {
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-line bg-surface/40 px-4 pb-3.5 pt-4 sm:px-7 sm:pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {/* 标题区留出最小宽度：操作按钮放得下就并排，放不下再整体换行 */}
          <div className="min-w-0 grow basis-44">
            <h1 className="text-[16px] font-semibold tracking-tight text-fg">{title}</h1>
            {description && <p className="mt-0.5 text-xs text-fg-3">{description}</p>}
          </div>
          {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {toolbar && <div className="mt-3.5 flex flex-wrap items-center gap-2">{toolbar}</div>}
      </div>
      <div className={cn('min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-7 sm:py-5', bodyClassName)}>{children}</div>
    </div>
  )
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: string
  description?: string
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cn('rc-group', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div className="min-w-0 grow basis-40">
            {title && <h2 className="text-[13.5px] font-semibold text-fg">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-fg-3">{description}</p>}
          </div>
          {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

/** 设置项行：左侧标签 + 说明，右侧控件 */
export function SettingRow({
  label,
  hint,
  children,
  className,
  stacked,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  children?: React.ReactNode
  className?: string
  /** 窄控件（开关、下拉）放右侧；宽控件（输入框、列表）可设为 stacked 换行显示 */
  stacked?: boolean
}) {
  return (
    <div
      className={cn(
        'border-b border-line px-4 py-3 last:border-b-0 sm:px-5',
        stacked ? 'space-y-2.5' : 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 sm:gap-x-6',
        className
      )}
    >
      <div className={cn('min-w-0', !stacked && 'grow basis-36')}>
        <div className="text-[13px] font-medium text-fg">{label}</div>
        {hint && <div className="mt-0.5 text-xs leading-relaxed text-fg-3">{hint}</div>}
      </div>
      {children !== undefined && (
        <div className={cn(stacked ? 'w-full' : 'flex max-w-full shrink-0 flex-wrap items-center gap-2')}>{children}</div>
      )}
    </div>
  )
}

/** 弹窗表单字段 */
export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <label className="mb-1.5 block text-[13px] font-medium text-fg-2">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-xs text-fg-3">{hint}</p>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 表单控件                                                            */
/* ------------------------------------------------------------------ */

export function Switch({
  checked,
  onChange,
  disabled,
  loading,
  'aria-label': ariaLabel,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  loading?: boolean
  'aria-label'?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled || loading}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
        checked ? 'bg-accent' : 'bg-surface-3 dark:bg-white/15'
      )}
    >
      <span
        className={cn(
          'flex h-4.5 w-4.5 items-center justify-center rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.2)] transition-transform duration-200',
          checked ? 'translate-x-5' : 'translate-x-0.5'
        )}
      >
        {loading && <Loader2 className="h-3 w-3 animate-spin text-fg-3" />}
      </span>
    </button>
  )
}

export { Select } from '@/components/ui'

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'w-full rounded-xl border border-line-strong bg-surface px-3.5 py-2.5 text-sm leading-relaxed text-fg placeholder:text-fg-3 transition-[border-color,box-shadow] hover:border-fg-3/50 focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/12 disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
)
Textarea.displayName = 'Textarea'

export function Checkbox({
  checked,
  onChange,
  indeterminate,
  disabled,
  label,
  className,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  indeterminate?: boolean
  disabled?: boolean
  label?: React.ReactNode
  className?: string
}) {
  return (
    <label className={cn('inline-flex items-center gap-2 text-[13px] text-fg cursor-pointer select-none', disabled && 'opacity-50 cursor-not-allowed', className)}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        ref={(el) => {
          if (el) el.indeterminate = Boolean(indeterminate) && !checked
        }}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 shrink-0 cursor-pointer rounded accent-[var(--c-accent)]"
      />
      {label}
    </label>
  )
}

export function SearchInput({
  value,
  onChange,
  onSubmit,
  placeholder,
  className,
}: {
  value: string
  onChange: (value: string) => void
  /** 回车时触发；不传则仅依赖 onChange */
  onSubmit?: () => void
  placeholder?: string
  className?: string
}) {
  return (
    <div className={cn('relative w-full sm:w-64', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit?.()
        }}
        placeholder={placeholder}
        className="h-9 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-8 text-[13px] text-fg placeholder:text-fg-3 transition-[border-color,box-shadow] hover:border-fg-3/50 focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange('')
            onSubmit?.()
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-fg-3 hover:bg-surface-3 hover:text-fg cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 表格                                                                */
/* ------------------------------------------------------------------ */

export function Table({
  children,
  className,
  tableClassName,
}: {
  children: React.ReactNode
  className?: string
  tableClassName?: string
}) {
  // rc-group 自带 overflow: hidden 用来裁圆角，横向滚动要放在内层
  return (
    <div className={cn('rc-group', className)}>
      <div className="overflow-x-auto">
        <table className={cn('w-full min-w-max border-collapse text-left text-[12.5px]', tableClassName)}>
          {children}
        </table>
      </div>
    </div>
  )
}

export function THead({ children }: { children: React.ReactNode }) {
  return (
    <thead className="bg-surface-2 text-xs font-medium text-fg-3">
      <tr>{children}</tr>
    </thead>
  )
}

export function TH({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn('whitespace-nowrap px-4 py-2.5 font-medium first:pl-5 last:pr-5', className)}>{children}</th>
}

export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody className="divide-y divide-line">{children}</tbody>
}

export function TR({
  children,
  className,
  onClick,
  selected,
}: {
  children: React.ReactNode
  className?: string
  onClick?: () => void
  selected?: boolean
}) {
  return (
    <tr
      onClick={onClick}
      className={cn(
        'transition-colors',
        selected ? 'bg-accent-soft' : 'hover:bg-surface-2/70',
        onClick && 'cursor-pointer',
        className
      )}
    >
      {children}
    </tr>
  )
}

export function TD({ children, className, colSpan }: { children?: React.ReactNode; className?: string; colSpan?: number }) {
  return (
    <td colSpan={colSpan} className={cn('px-4 py-3 align-middle text-fg first:pl-5 last:pr-5', className)}>
      {children}
    </td>
  )
}

/** 表格内的加载 / 空状态整行 */
export function TableState({
  colSpan,
  loading,
  empty,
  emptyText,
}: {
  colSpan: number
  loading: boolean
  empty: boolean
  emptyText: string
}) {
  if (!loading && !empty) return null
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-14 text-center">
        {loading ? (
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-fg-3" />
        ) : (
          <div className="flex flex-col items-center gap-2 text-fg-3">
            <Inbox className="h-6 w-6" strokeWidth={1.6} />
            <span className="text-[13px]">{emptyText}</span>
          </div>
        )}
      </td>
    </tr>
  )
}

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
  lang,
}: {
  /** 从 1 开始 */
  page: number
  pageSize: number
  total: number
  onChange: (page: number) => void
  lang: Lang
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= 0) return null
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-xs text-fg-3">
      <span>{lang === 'zh' ? `共 ${total} 条` : `${total} total`}</span>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" className="h-8 w-8" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="min-w-16 text-center tabular-nums text-fg-2">
          {page} / {pages}
        </span>
        <Button variant="ghost" size="icon" className="h-8 w-8" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 展示元素                                                            */
/* ------------------------------------------------------------------ */

const BADGE_TONES = {
  gray: 'bg-surface-3 text-fg-2',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  red: 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400',
  violet: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
} as const

export function Badge({
  tone = 'gray',
  children,
  className,
}: {
  tone?: keyof typeof BADGE_TONES
  children: React.ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium',
        BADGE_TONES[tone],
        className
      )}
    >
      {children}
    </span>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent">
        {icon ?? <Inbox className="h-6 w-6" strokeWidth={1.6} />}
      </div>
      <h3 className="text-[14px] font-semibold text-fg">{title}</h3>
      {description && <p className="mt-1 max-w-xs text-[13px] text-fg-3">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function LoadingBlock({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center justify-center py-20', className)}>
      <Loader2 className="h-6 w-6 animate-spin text-accent" />
    </div>
  )
}

/** 图标按钮（表格行操作） */
export function IconAction({
  title,
  onClick,
  children,
  danger,
  disabled,
}: {
  title: string
  onClick: () => void
  children: React.ReactNode
  danger?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={cn(
        'rounded-full p-1.5 text-fg-3 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none',
        danger
          ? 'hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400'
          : 'hover:bg-surface-3 hover:text-fg'
      )}
    >
      {children}
    </button>
  )
}

/* ------------------------------------------------------------------ */
/* 确认弹窗：const { confirm, confirmElement } = useConfirm(lang)       */
/* ------------------------------------------------------------------ */

interface ConfirmOptions {
  title: string
  description?: string
  details?: React.ReactNode
  confirmText?: string
  danger?: boolean
}

export function useConfirm(lang: Lang) {
  const [state, setState] = useState<(ConfirmOptions & { open: boolean }) | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback((opts: ConfirmOptions) => {
    setState({ ...opts, open: true })
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve
    })
  }, [])

  const close = (ok: boolean) => {
    resolver.current?.(ok)
    resolver.current = null
    setState((s) => (s ? { ...s, open: false } : s))
  }

  const confirmElement = (
    <Modal
      open={Boolean(state?.open)}
      onOpenChange={(open) => {
        if (!open) close(false)
      }}
      title={state?.title || ''}
      description={state?.description}
      maxWidth={state?.details ? 'max-w-lg' : 'max-w-sm'}
    >
      {state?.details}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => close(false)}>
          {lang === 'zh' ? '取消' : 'Cancel'}
        </Button>
        <Button
          variant={state?.danger ? 'danger' : 'primary'}
          className={state?.danger ? 'bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:text-white dark:hover:bg-red-500' : undefined}
          onClick={() => close(true)}
        >
          {state?.confirmText || (lang === 'zh' ? '确定' : 'Confirm')}
        </Button>
      </div>
    </Modal>
  )

  return { confirm, confirmElement }
}
