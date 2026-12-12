import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger' | 'outline'
  size?: 'sm' | 'md' | 'lg' | 'icon'
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'md', type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-all duration-150 cursor-pointer select-none active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45',
          variant === 'primary' &&
            'bg-accent text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_14px_-3px_var(--c-accent-glow)] hover:bg-accent-hover hover:brightness-[1.03]',
          variant === 'secondary' &&
            'bg-surface text-fg border border-line-strong shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:bg-surface-2',
          variant === 'soft' &&
            'bg-accent-soft text-accent-ink border border-accent/20 hover:bg-accent-tint',
          variant === 'outline' &&
            'bg-transparent text-fg-2 border border-line-strong hover:bg-surface-2 hover:text-fg',
          variant === 'ghost' && 'bg-transparent text-fg-2 hover:bg-surface-2/80 hover:text-fg',
          variant === 'danger' &&
            'bg-red-500/10 text-red-600 border border-red-500/20 hover:bg-red-500/18 dark:text-red-400',
          size === 'sm' && 'h-8 px-3 text-xs',
          size === 'md' && 'h-9 px-4 text-sm',
          size === 'lg' && 'h-11 px-5 text-sm',
          size === 'icon' && 'h-9 w-9 p-0',
          className
        )}
        {...props}
      />
    )
  }
)
Button.displayName = 'Button'

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'flex h-10 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-sm text-fg placeholder:text-fg-3 transition-[border-color,box-shadow,background-color] duration-150 hover:border-fg-3/50 focus:outline-none focus:border-accent focus:ring-3 focus:ring-accent/15 disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
)
Input.displayName = 'Input'

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  icon,
  children,
  maxWidth = 'max-w-md',
  anchorHeight,
  panelClassName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  icon?: React.ReactNode
  children: React.ReactNode
  maxWidth?: string
  /** 使用固定的参考高度定位上沿，切换不等高的选项页时控件不会上下移动。 */
  anchorHeight?: number
  panelClassName?: string
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="fixed inset-0 z-50 bg-slate-950/35 backdrop-blur-[4px] dark:bg-black/65"
              />
            </Dialog.Overlay>
            <Dialog.Content
              forceMount
              className={cn(
                'fixed left-1/2 z-50 w-[calc(100%-2rem)] -translate-x-1/2 focus:outline-none',
                !anchorHeight && 'top-1/2 -translate-y-1/2',
                maxWidth
              )}
              style={anchorHeight ? { top: `max(1rem, 50dvh - ${anchorHeight / 2}px)` } : undefined}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, y: 4 }}
                transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.85 }}
                // 内容超出屏幕高度时在弹窗内滚动（小屏、软键盘弹起时）
                className={cn('rc-frosted-popover relative max-h-[calc(100dvh-2rem)] overflow-y-auto overflow-x-hidden overscroll-contain rounded-[22px] p-4 sm:p-5', panelClassName)}
                style={anchorHeight ? { maxHeight: `min(${anchorHeight}px, 100dvh - 2rem)` } : undefined}
              >
                <div className="mb-4 flex items-start justify-between gap-4 sm:mb-5">
                  <div className="flex min-w-0 items-start gap-3">
                    {icon && (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-accent/20 bg-accent-soft text-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
                        {icon}
                      </div>
                    )}
                    <div className="min-w-0 pt-0.5">
                      <Dialog.Title className="text-[16px] font-semibold tracking-tight text-fg">
                        {title}
                      </Dialog.Title>
                      {description && (
                        <Dialog.Description className="mt-1 text-[13px] leading-relaxed text-fg-3">
                          {description}
                        </Dialog.Description>
                      )}
                    </div>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="-mr-1.5 -mt-1 shrink-0 rounded-full p-2 text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </Dialog.Close>
                </div>
                {children}
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  )
}

export const Dropdown = DropdownMenu.Root
export const DropdownTrigger = DropdownMenu.Trigger

export function DropdownContent({
  children,
  align = 'end',
  className,
}: {
  children: React.ReactNode
  align?: 'start' | 'center' | 'end'
  className?: string
}) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content align={align} sideOffset={6} collisionPadding={10} className="z-50 outline-none">
        <motion.div
          initial={{ opacity: 0, scale: 0.97, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 540, damping: 34, mass: 0.7 }}
          className={cn(
            // 贴近视口边缘时按 Radix 给出的可用高度收紧，超出部分在菜单内滚动
            'rc-frosted-popover min-w-[188px] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overflow-x-hidden overscroll-contain rounded-2xl p-1.5 text-sm',
            className
          )}
        >
          {children}
        </motion.div>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  )
}

export function DropdownItem({
  children,
  asChild,
  onSelect,
  danger,
  className,
}: {
  children: React.ReactNode
  asChild?: boolean
  onSelect?: () => void
  danger?: boolean
  className?: string
}) {
  return (
    <DropdownMenu.Item
      asChild={asChild}
      onSelect={onSelect}
      className={cn(
        'flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] outline-none cursor-pointer transition-colors duration-100 select-none',
        danger
          ? 'text-red-600 focus:bg-red-500/12 dark:text-red-400'
          : 'text-fg focus:bg-surface-3/80',
        className
      )}
    >
      {children}
    </DropdownMenu.Item>
  )
}

export const DropdownSub = DropdownMenu.Sub

export function DropdownSubTrigger({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <DropdownMenu.SubTrigger
      className={cn(
        'flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-fg outline-none cursor-pointer transition-colors duration-100 select-none focus:bg-surface-3/80 data-[state=open]:bg-surface-3/80',
        className
      )}
    >
      {children}
      <ChevronRight className="ml-auto h-3.5 w-3.5 text-fg-3" />
    </DropdownMenu.SubTrigger>
  )
}

export function DropdownSubContent({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.SubContent sideOffset={6} alignOffset={-6} collisionPadding={10} className="z-50 outline-none">
        <motion.div
          initial={{ opacity: 0, scale: 0.97, x: -4 }}
          animate={{ opacity: 1, scale: 1, x: 0 }}
          transition={{ type: 'spring', stiffness: 540, damping: 34, mass: 0.7 }}
          className={cn(
            'rc-frosted-popover min-w-[160px] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overflow-x-hidden overscroll-contain rounded-2xl p-1.5 text-sm',
            className
          )}
        >
          {children}
        </motion.div>
      </DropdownMenu.SubContent>
    </DropdownMenu.Portal>
  )
}

export function DropdownLabel({ children }: { children: React.ReactNode }) {
  return (
    <DropdownMenu.Label className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-fg-3">
      {children}
    </DropdownMenu.Label>
  )
}

export function DropdownSeparator() {
  return <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />
}

/* ------------------------------------------------------------------ */
/* Select：项目统一下拉选择，选项较多时自动带搜索                        */
/* ------------------------------------------------------------------ */

function uiLang(): 'zh' | 'en' {
  return localStorage.getItem('kmail_lang') === 'en' ? 'en' : 'zh'
}

export interface SelectOption<V extends string | number> {
  value: V
  label: string
}

export function Select<V extends string | number>({
  value,
  onChange,
  options,
  className,
  contentClassName,
  disabled,
  placeholder,
  searchable,
  searchPlaceholder,
  emptyText,
  label,
  focusAfterSelect,
  align = 'start',
}: {
  value: V | '' | null | undefined
  onChange: (value: V) => void
  options: Array<SelectOption<V>>
  className?: string
  contentClassName?: string
  disabled?: boolean
  placeholder?: string
  searchable?: boolean
  searchPlaceholder?: string
  emptyText?: string
  label?: string
  /** 选中后转到关联输入框；直接取消菜单时仍归还焦点给触发按钮。 */
  focusAfterSelect?: React.RefObject<HTMLElement | null>
  align?: 'start' | 'center' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const picked = useRef(false)

  const current = options.find((o) => String(o.value) === String(value ?? ''))
  const showSearch = searchable ?? options.length > 8

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || String(o.value).toLowerCase().includes(q)
    )
  }, [options, query])

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    if (!showSearch) return
    const id = window.requestAnimationFrame(() => searchRef.current?.focus())
    return () => window.cancelAnimationFrame(id)
  }, [open, showSearch])

  useEffect(() => {
    if (!open) return
    const id = window.requestAnimationFrame(() => {
      listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(id)
  }, [open])

  const pick = (next: V) => {
    picked.current = true
    onChange(next)
    setOpen(false)
  }

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          type="button"
          className={cn(
            'group inline-flex h-9 min-w-0 items-center justify-between gap-2 rounded-xl border border-line-strong bg-surface pl-3 pr-2.5 text-left text-[13px] text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-[border-color,box-shadow] hover:border-fg-3/50 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/15 data-[state=open]:border-accent data-[state=open]:ring-3 data-[state=open]:ring-accent/15 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer',
            className
          )}
        >
          <span className={cn('truncate', !current && 'text-fg-3')}>
            {current?.label ?? placeholder ?? ''}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-fg-3 transition-transform duration-150 group-data-[state=open]:rotate-180" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={event => {
            if (picked.current && focusAfterSelect?.current) {
              event.preventDefault()
              focusAfterSelect.current.focus()
            }
            picked.current = false
          }}
          className="z-[60] outline-none"
          style={{ minWidth: 'var(--radix-dropdown-menu-trigger-width)' }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 540, damping: 34, mass: 0.7 }}
            className={cn(
              'rc-frosted-popover flex max-h-80 flex-col overflow-hidden rounded-2xl',
              contentClassName
            )}
          >
            {label && (
              <div className="px-4.5 pb-0.5 pt-2.5 text-[11px] font-medium text-fg-3">{label}</div>
            )}
            {showSearch && (
              <div className="relative shrink-0 p-1.5 pb-0">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-[calc(50%-3px)] text-fg-3" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder ?? (uiLang() === 'en' ? 'Search…' : '搜索…')}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' || e.key === 'Tab') return
                    e.stopPropagation()
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      listRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
                    } else if (e.key === 'Enter') {
                      e.preventDefault()
                      if (filtered[0]) pick(filtered[0].value)
                    }
                  }}
                  className="h-8 w-full rounded-lg bg-surface-2 pl-8 pr-2.5 text-[12.5px] text-fg placeholder:text-fg-3 focus:outline-none"
                />
              </div>
            )}
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-fg-3">
                  {emptyText ?? (uiLang() === 'en' ? 'No results' : '无匹配项')}
                </div>
              ) : (
                filtered.map((o) => {
                  const active = current !== undefined && String(o.value) === String(current.value)
                  return (
                    <DropdownMenu.Item
                      key={String(o.value)}
                      data-selected={active}
                      onSelect={() => pick(o.value)}
                      className={cn(
                        'flex cursor-pointer select-none items-center justify-between gap-3 rounded-xl px-3 py-2 text-[13px] outline-none transition-colors duration-100 focus:bg-surface-3/80',
                        active ? 'bg-accent-soft font-medium text-accent-ink' : 'text-fg'
                      )}
                    >
                      <span className="truncate">{o.label}</span>
                      {active && <Check className="h-4 w-4 shrink-0 text-accent" />}
                    </DropdownMenu.Item>
                  )
                })
              )}
            </div>
          </motion.div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
