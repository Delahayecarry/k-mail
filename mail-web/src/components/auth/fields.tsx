import { useState } from 'react'
import { AtSign } from 'lucide-react'
import type { WebsiteConfig } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Select } from '@/components/ui'

export const fieldClass =
  'group flex h-11 items-center overflow-hidden rounded-xl border border-line-strong bg-surface transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/12'
export const fieldIconClass =
  'flex h-full items-center pl-3.5 text-fg-3 transition-colors group-focus-within:text-accent'
export const fieldInputClass =
  'h-full min-w-0 flex-1 bg-transparent px-3 text-sm text-fg placeholder:text-fg-3 focus:outline-none'

/** 登录页与后台预览共用展示列表，只有旧版接口缺字段时才使用 domainList。 */
export function useLoginDomain(config: WebsiteConfig) {
  const domains = config.loginDomain === 1 ? [] : config.loginDomains ?? config.domainList ?? []
  const [selected, setDomain] = useState('')
  const domain = selected && domains.includes(selected) ? selected : domains[0] || ''
  return { domains, domain, setDomain, hideDomain: !domain }
}

/** 手输的完整邮箱不受展示列表限制。 */
export function toFullEmail(input: string, domain: string, hideDomain: boolean): string {
  const v = input.trim()
  return hideDomain || v.includes('@') ? v : `${v}${domain}`
}

export function EmailField({
  value,
  onChange,
  domain,
  onDomainChange,
  domains,
  hideDomain,
  placeholder,
  selectDomainLabel,
  autoFocus,
  className,
}: {
  value: string
  onChange: (v: string) => void
  domain: string
  onDomainChange: (d: string) => void
  domains: string[]
  hideDomain: boolean
  placeholder: string
  selectDomainLabel: string
  autoFocus?: boolean
  className?: string
}) {
  const showDomain = !hideDomain && !value.includes('@') && domains.length > 0
  return (
    <div className={cn(fieldClass, className)}>
      <div className={fieldIconClass}>
        <AtSign className="h-4 w-4" />
      </div>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="username"
        autoFocus={autoFocus}
        className={fieldInputClass}
      />
      {showDomain &&
        (domains.length > 1 ? (
          <Select
            value={domain}
            onChange={onDomainChange}
            options={domains.map((d) => ({ value: d, label: d }))}
            label={selectDomainLabel}
            align="end"
            className="h-full max-w-[50%] shrink-0 rounded-none border-0 border-l border-line bg-surface-2 text-fg-2 hover:bg-surface-3 hover:text-fg focus-visible:border-line focus-visible:ring-0 data-[state=open]:border-line data-[state=open]:bg-surface-3 data-[state=open]:ring-0"
          />
        ) : (
          <span className="flex h-full shrink-0 items-center border-l border-line bg-surface-2 px-3 text-[13px] text-fg-3">
            {domain}
          </span>
        ))}
    </div>
  )
}
