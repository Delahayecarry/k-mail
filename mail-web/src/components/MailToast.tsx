import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, Inbox, Link2, X } from 'lucide-react'
import { toast } from 'sonner'
import type { EmailItem } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { ACTION_LINK_LABEL_KEY, getMailInsight } from '@/lib/mail-insight'
import { cn, copyToClipboard } from '@/lib/utils'
import { MAIL_TOASTER_ID } from '@/lib/toast'
import { guardLinkClick, linkSourceOf } from '@/lib/link-guard'
import { SenderAvatar } from '@/components/SenderAvatar'

interface MailToastProps {
  id: string | number
  email: EmailItem
  lang: Lang
  onCodeCopied: (email: EmailItem) => void
  onOpen: (email: EmailItem) => void
}

function MailToast({ id, email, lang, onCodeCopied, onOpen }: MailToastProps) {
  const [copied, setCopied] = useState(false)
  const subject = email.subject || getText(lang, 'noSubject')
  const openLabel = lang === 'zh' ? '打开邮件' : 'Open email'
  const link = email.code ? null : getMailInsight(email).link
  const dismissTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (dismissTimer.current) window.clearTimeout(dismissTimer.current)
    },
    []
  )

  const handleCopy = async () => {
    const ok = await copyToClipboard(email.code)
    if (!ok) return
    setCopied(true)
    onCodeCopied(email)
    if (dismissTimer.current) window.clearTimeout(dismissTimer.current)
    dismissTimer.current = window.setTimeout(() => toast.dismiss(id), 1200)
  }

  return (
    <div className="mail-toast relative flex w-[var(--width)] max-w-full flex-col gap-2 p-3">
      <button
        type="button"
        aria-label={`${openLabel} ${subject}`}
        title={openLabel}
        className="absolute inset-0 cursor-pointer rounded-[inherit] transition-colors hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        onClick={() => {
          onOpen(email)
          toast.dismiss(id)
        }}
      />
      <div className="flex items-center gap-2.5 pr-6">
        <SenderAvatar
          name={email.name}
          email={email.sendEmail}
          className="h-8 w-8 rounded-lg text-[12px] font-bold"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold leading-4.5 text-fg">
            {email.name || email.sendEmail}
          </div>
          <div className="truncate text-[11.5px] leading-4 text-fg-3">
            {subject}
          </div>
        </div>
      </div>

      {email.toEmail && (
        <div className="flex items-center gap-1.5 text-[11px] leading-4 text-fg-3">
          <Inbox className="h-3 w-3 shrink-0" />
          <span className="shrink-0">{getText(lang, 'deliveredTo')}</span>
          <span className="truncate font-mono text-fg-2">{email.toEmail}</span>
        </div>
      )}

      {email.code && (
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`${getText(lang, 'clickToCopy')}: ${email.code}`}
          className={cn(
            'relative flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
            copied
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-500'
              : 'border-accent/25 bg-accent-soft text-accent-ink hover:border-accent/55 hover:bg-accent-tint'
          )}
        >
          <span className="truncate font-mono text-[19px] font-semibold leading-6 tracking-[0.16em]">
            {email.code}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium">
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {getText(lang, copied ? 'copied' : 'clickToCopy')}
          </span>
        </button>
      )}

      {link && (
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => guardLinkClick(e, link.url, linkSourceOf(email))}
          title={link.url}
          className="relative flex items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-sky-700 transition-colors hover:border-sky-500/60 hover:bg-sky-500/18 dark:text-sky-300"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Link2 className="h-3.5 w-3.5 shrink-0" />
            <span className="shrink-0 text-[12.5px] font-semibold">
              {getText(lang, ACTION_LINK_LABEL_KEY[link.kind])}
            </span>
            <span className="truncate font-mono text-[11px] opacity-80">{link.hostname}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium">
            {getText(lang, 'openVerifyLink')}
            <ExternalLink className="h-3 w-3" />
          </span>
        </a>
      )}

      <button
        type="button"
        onClick={() => toast.dismiss(id)}
        aria-label={getText(lang, 'close')}
        className="absolute right-2 top-2 cursor-pointer rounded-md p-1 text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

/** onCodeCopied：复制了验证码，视为已读 */
export function showMailToast(
  email: EmailItem,
  lang: Lang,
  onCodeCopied: (email: EmailItem) => void,
  onOpen: (email: EmailItem) => void,
) {
  toast.custom((id) => <MailToast id={id} email={email} lang={lang} onCodeCopied={onCodeCopied} onOpen={onOpen} />, {
    id: `mail-${email.emailId}`,
    toasterId: MAIL_TOASTER_ID,
    duration: 8000,
  })
}
