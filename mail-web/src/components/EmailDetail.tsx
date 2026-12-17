import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  Check,
  ClipboardCopy,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Clock,
  FileText,
  Forward,
  Inbox,
  KeyRound,
  Languages,
  Link2,
  Loader2,
  MailOpen,
  Maximize2,
  Moon,
  Paperclip,
  Reply,
  Send,
  Sun,
} from 'lucide-react'
import { toast } from 'sonner'
import { toastCopied } from '@/lib/toast'
import { guardLinkClick, linkSourceOf } from '@/lib/link-guard'
import { getAssetUrl, type EmailItem, type TranslateFormat, type TranslateResult } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { useTheme } from '@/lib/theme'
import { updateUiPreferences, useUiPreferences } from '@/lib/preferences'
import { ACTION_LINK_LABEL_KEY, getMailInsight } from '@/lib/mail-insight'
import {
  getCachedTranslation,
  isLikelyLang,
  rememberTranslation,
  type EmailTranslator,
} from '@/lib/translate'
import {
  cn,
  copyToClipboard,
  decodeHtmlEntities,
  formatBytes,
  formatFullDate,
  htmlToPlainText,
} from '@/lib/utils'
import { Button, Modal } from '@/components/ui'
import { ShadowHtml, translatedBodyText } from '@/components/ShadowHtml'
import { TranslatedText } from '@/components/TranslatedText'
import { plainOf } from '@/lib/html-segments'
import { SenderAvatar } from '@/components/SenderAvatar'
import {
  describeSendFailure,
  isSentEmail,
  originalRecipients,
  SEND_STATUS,
  sentRecipients,
  type MailAddress,
  type SendStatusTone,
} from '@/lib/mail-recipients'

const RECIPIENT_PREVIEW = 3

/** 收件人地址胶囊：点击复制地址，超过 3 个时折叠 */
function RecipientChips({
  label,
  list,
  expanded,
  onToggle,
  t,
}: {
  label: string
  list: MailAddress[]
  expanded: boolean
  onToggle: () => void
  t: (key: Parameters<typeof getText>[1]) => string
}) {
  const [copied, setCopied] = useState<string | null>(null)
  if (!list.length) return null
  const shown = expanded ? list : list.slice(0, RECIPIENT_PREVIEW)
  const hidden = list.length - shown.length

  const copy = async (address: string) => {
    if (!(await copyToClipboard(address))) return
    setCopied(address)
    toastCopied(`${t('copied')}: ${address}`)
    window.setTimeout(() => setCopied((current) => (current === address ? null : current)), 1600)
  }

  return (
    <div className="flex min-w-0 items-start gap-1.5 text-[12.5px]">
      <span className="min-w-[2rem] shrink-0 pt-[3px] text-[11.5px] font-medium text-fg-3">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {shown.map((item) => (
          <button
            key={item.address}
            type="button"
            onClick={() => void copy(item.address)}
            title={`${t('copyAddress')}: ${item.address}`}
            className="group inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-surface-2/80 px-1.5 py-0.5 text-fg-2 transition-colors hover:bg-surface-3 hover:text-fg cursor-pointer"
          >
            {item.name && <span className="truncate font-medium text-fg">{item.name}</span>}
            <span className="truncate font-mono text-[11px]">{item.address}</span>
            {copied === item.address ? (
              <Check className="h-3 w-3 shrink-0 text-emerald-500" />
            ) : (
              <Copy className="h-2.5 w-2.5 shrink-0 opacity-60 group-hover:opacity-100" />
            )}
          </button>
        ))}
        {(hidden > 0 || (expanded && list.length > RECIPIENT_PREVIEW)) && (
          <button
            type="button"
            onClick={onToggle}
            className="rounded-md px-1 py-0.5 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent-soft cursor-pointer"
          >
            {hidden > 0 ? t('moreRecipients').replace('{n}', String(hidden)) : t('collapseRecipients')}
          </button>
        )}
      </div>
    </div>
  )
}

const SEND_STATUS_TONE: Record<SendStatusTone, string> = {
  neutral: 'bg-surface-2 text-fg-2',
  success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warning: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  danger: 'bg-red-500/10 text-red-600 dark:text-red-400',
}

const ROUNDED_STAR_PATH =
  'M11.48 3.12 A0.58 0.58 0 0 1 12.52 3.12 L14.62 7.56 A1.75 1.75 0 0 0 15.98 8.55 L20.86 9.17 A0.58 0.58 0 0 1 21.18 10.17 L17.6 13.53 A1.75 1.75 0 0 0 17.08 15.14 L18 19.96 A0.58 0.58 0 0 1 17.15 20.58 L12.84 18.21 A1.75 1.75 0 0 0 11.16 18.21 L6.85 20.58 A0.58 0.58 0 0 1 6 19.96 L6.92 15.14 A1.75 1.75 0 0 0 6.4 13.53 L2.82 10.17 A0.58 0.58 0 0 1 3.14 9.17 L8.02 8.55 A1.75 1.75 0 0 0 9.38 7.56 Z'

function MailStarIcon({ starred, gradientId }: { starred: boolean; gradientId: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn(
        'h-[15.5px] w-[15.5px] shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none',
        starred
          ? 'scale-[1.03] drop-shadow-[0_1px_2px_rgba(245,158,11,0.3)]'
          : 'group-hover:scale-[1.08]'
      )}
    >
      <defs>
        <linearGradient
          id={gradientId}
          x1="12"
          y1="2.8"
          x2="12"
          y2="20.6"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="45%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <path
        d={ROUNDED_STAR_PATH}
        fill={starred ? `url(#${gradientId})` : 'none'}
        stroke="currentColor"
        strokeWidth={starred ? 1.55 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn(
          !starred &&
            'fill-transparent transition-colors duration-150 group-hover:fill-amber-400/20'
        )}
      />
    </svg>
  )
}

function MailTrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="h-[15.5px] w-[15.5px] shrink-0"
    >
      <path
        d="M6.35 6.25l.76 11.65a2.25 2.25 0 0 0 2.24 2.1h5.3a2.25 2.25 0 0 0 2.24-2.1l.76-11.65"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="fill-transparent transition-colors duration-150 group-hover:fill-rose-500/14 dark:group-hover:fill-rose-400/16"
      />
      <g className="[transform-box:view-box] origin-[5px_6px] transition-transform duration-200 ease-out group-hover:-translate-y-[0.35px] group-hover:-rotate-[5.5deg] motion-reduce:transform-none">
        <path d="M4.5 6h15" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
        <path
          d="M9.35 6V4.35A1.45 1.45 0 0 1 10.8 2.9h2.4a1.45 1.45 0 0 1 1.45 1.45V6"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path
        d="M10.2 10.15l.22 5.55M13.8 10.15l-.22 5.55"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        className="opacity-85 transition-opacity duration-150 group-hover:opacity-100"
      />
    </svg>
  )
}

export interface EmailDetailProps {
  email: EmailItem | null
  lang: Lang
  canDelete: boolean
  onBack?: () => void
  /** 是否始终显示返回/关闭按钮（例如在抽屉模式下） */
  alwaysShowBack?: boolean
  /** 不传则不显示星标按钮 */
  onToggleStar?: (email: EmailItem) => void
  onDelete?: (email: EmailItem) => void
  /** 工作台删除会进入回收站，管理中心仍为永久删除。 */
  moveToTrash?: boolean
  /** 不传则不显示回复按钮（例如没有发件权限时） */
  onReply?: (email: EmailItem) => void
  /** 不传则不显示翻译按钮（翻译未开启时） */
  onTranslate?: EmailTranslator
}

export function EmailDetail({
  email,
  lang,
  canDelete,
  onBack,
  alwaysShowBack = false,
  onToggleStar,
  onDelete,
  moveToTrash = false,
  onReply,
  onTranslate,
}: EmailDetailProps) {
  const t = (k: Parameters<typeof getText>[1]) => getText(lang, k)
  const { isDark } = useTheme()
  const uiPrefs = useUiPreferences()
  const rawStarId = useId()
  const starGradientId = `mail-star-grad-${rawStarId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const [viewMode, setViewMode] = useState<'html' | 'text'>('html')
  const [loadImagesFor, setLoadImagesFor] = useState<number | null>(null)
  const [paperOverride, setPaperOverride] = useState<'auto' | 'light' | 'dark' | null>(null)
  const [copiedCode, setCopiedCode] = useState(false)
  const [copiedSender, setCopiedSender] = useState(false)
  const [copiedBody, setCopiedBody] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [recipientsExpanded, setRecipientsExpanded] = useState(false)
  const [expanded, setExpanded] = useState(false)
  // 按请求的格式分别保存译文；html 请求可能因无法按段落翻译而得到 text 结果
  const [translations, setTranslations] = useState<Partial<Record<TranslateFormat, TranslateResult>>>({})
  const [showTranslation, setShowTranslation] = useState(false)
  const [translating, setTranslating] = useState(false)
  const translateReq = useRef(0)
  const [coverage, setCoverage] = useState<{ result: TranslateResult; applied: number; total: number } | null>(null)

  useEffect(() => {
    setCopiedCode(false)
    setCopiedSender(false)
    setCopiedBody(false)
    setCopiedLink(false)
    setRecipientsExpanded(false)
    setExpanded(false)
    setPaperOverride(null)
    setLoadImagesFor(null)
  }, [email?.emailId])

  // 换邮件或切换界面语言时丢弃当前译文，进行中的请求结果也不再采用
  useEffect(() => {
    setCoverage(null)
    setTranslations({})
    setShowTranslation(false)
    setTranslating(false)
    return () => { translateReq.current++ }
  }, [email?.emailId, lang])

  const effectivePaper: 'auto' | 'light' | 'dark' =
    paperOverride ?? (uiPrefs.readerTheme === 'lightPaper' ? 'light' : 'auto')

  const actionLink = useMemo(() => (email ? getMailInsight(email).link : null), [email])
  // 已发送邮件：头部改为以收件人为中心，并显示投递状态
  const sent = Boolean(email && isSentEmail(email))
  const recipients = useMemo(() => (email && isSentEmail(email) ? sentRecipients(email) : null), [email])
  const primaryRecipient = recipients?.to[0] ?? recipients?.cc[0] ?? recipients?.bcc[0]
  // 从其他邮箱转发进来的邮件：信头里的原收件人
  const forwardedTo = useMemo(() => (email ? originalRecipients(email) : []), [email])
  const sendStatus = sent && email ? SEND_STATUS[Number(email.status)] : undefined
  const sendFailure = sent && email ? describeSendFailure(email.message) : null
  // 没有 text/plain 部分的邮件，由 HTML 正文转出纯文本
  const plainText = useMemo(
    () => (email ? decodeHtmlEntities(email.text).trim() || htmlToPlainText(email.content) : ''),
    [email]
  )

  const alreadyInLang = useMemo(
    () => (email ? isLikelyLang(`${email.subject || ''}\n${plainText}`, lang) : false),
    [email, plainText, lang]
  )
  // 富文本视图下按段落翻译并保留排版，纯文本视图下翻译纯文本
  const wantFormat: TranslateFormat = email?.content && viewMode === 'html' ? 'html' : 'text'
  const translation = translations[wantFormat] ?? null
  const hasAnyTranslation = Object.keys(translations).length > 0
  const canTranslate =
    Boolean(onTranslate) && Boolean(email && (plainText || email.subject)) && (!alreadyInLang || hasAnyTranslation)
  const showingTranslation = Boolean(translation && showTranslation)
  const matched = coverage?.result === translation ? coverage : null
  const unmatched = matched?.applied === 0
  const segmentMap = useMemo(
    () =>
      translation?.format === 'html' && translation.segments?.length && !unmatched
        ? new Map(translation.segments.map((seg) => [seg.src, seg.dst]))
        : null,
    [translation, unmatched]
  )
  const translatedPlain = useMemo(
    () => translation?.format === 'html'
      ? (translation.segments || []).map((seg) => plainOf(seg.dst)).join('\n\n')
      : translation?.text || '',
    [translation]
  )

  if (!email) {
    return (
      <div className="hidden flex-1 select-none flex-col items-center justify-center px-8 text-center lg:flex">
        <div className="relative mb-5">
          <div className="absolute -left-3 top-2.5 h-12 w-15 -rotate-6 rounded-2xl bg-accent-tint blur-[1px]" />
          <div className="surface-card relative flex h-14 w-16 items-center justify-center rounded-2xl">
            <MailOpen className="h-6 w-6 text-accent" strokeWidth={1.7} />
          </div>
        </div>

        <h3 className="text-[13.5px] font-semibold text-fg">{t('selectEmailHint')}</h3>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-fg-3">{t('selectEmailSub')}</p>
      </div>
    )
  }

  const handleCopyCode = async () => {
    if (!email.code) return
    const ok = await copyToClipboard(email.code)
    if (ok) {
      setCopiedCode(true)
      toastCopied(`${t('copied')}: ${email.code}`)
      window.setTimeout(() => setCopiedCode(false), 1800)
    }
  }

  const handleCopySender = async () => {
    if (!email.sendEmail) return
    const ok = await copyToClipboard(email.sendEmail)
    if (ok) {
      setCopiedSender(true)
      toastCopied(`${t('copied')}: ${email.sendEmail}`)
      window.setTimeout(() => setCopiedSender(false), 1800)
    }
  }

  const handleCopyLink = async () => {
    if (!actionLink) return
    const ok = await copyToClipboard(actionLink.url)
    if (ok) {
      setCopiedLink(true)
      toastCopied(t('copied'))
      window.setTimeout(() => setCopiedLink(false), 1600)
    }
  }

  const requestTranslation = async (format: TranslateFormat, retry = false) => {
    if (!onTranslate) return
    const store = (result: TranslateResult) => {
      setTranslations((prev) => ({ ...prev, [format]: result }))
      setShowTranslation(true)
    }
    const cached = !retry && getCachedTranslation(email.emailId, lang, format)
    if (cached) {
      store(cached)
      return
    }
    const req = ++translateReq.current
    setTranslating(true)
    try {
      const result = await onTranslate(email, lang, format)
      if (req !== translateReq.current) return
      // 临时降级和部分失败仅在当前邮件视图中展示，不能覆盖会话内的富文本结果。
      if (result.format === format && !result.partial) rememberTranslation(email.emailId, lang, format, result)
      store(result)
    } catch (err) {
      if (req === translateReq.current) toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      if (req === translateReq.current) setTranslating(false)
    }
  }

  const handleTranslate = () => {
    if (!onTranslate || translating) return
    if (showingTranslation) {
      setShowTranslation(false)
      return
    }
    if (translation) {
      setShowTranslation(true)
      return
    }
    void requestTranslation(wantFormat)
  }

  // 浏览器清理 HTML 后可能无法逐段匹配。这时直接显示已有译文，不再自动请求并消耗第二次额度。
  const handleSegmentsApplied = ({ applied, total }: { applied: number; total: number }) => {
    if (translation) setCoverage({ result: translation, applied, total })
  }

  // 缓存只显示生成这份译文时记录的模型，旧缓存没有模型名时不推测。
  const translationMeta = (() => {
    if (!translation) return ''
    const parts: string[] = []
    const model = translation.model?.trim()
    if (model) parts.push(t('translateByModel').replace('{model}', () => model))
    if (translation.cached) {
      parts.push(t('translateFromCache'))
    } else if (typeof translation.ms === 'number') {
      parts.push(t('translateSeconds').replace('{s}', (translation.ms / 1000).toFixed(1)))
    }
    return parts.join(' · ')
  })()

  const separateOriginal = unmatched && translation?.format === 'html'
  const images = uiPrefs.autoLoadImages || loadImagesFor === email.emailId ? email.remoteImages : undefined

  const handleCopyBody = async () => {
    const plain = showingTranslation
      ? (segmentMap && translatedBodyText(email.content, segmentMap)) || translatedPlain
      : plainText
    if (!plain) return
    const ok = await copyToClipboard(showingTranslation && separateOriginal ? `${plain}\n\n${plainText}` : plain)
    if (ok) {
      setCopiedBody(true)
      toastCopied(t('copied'))
      window.setTimeout(() => setCopiedBody(false), 1600)
    }
  }

  const messageBody =
    showingTranslation && translation ? (
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-fg-3">
          <Languages className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span>{t('translateNote')}</span>
          {translationMeta && <span className="min-w-0 [overflow-wrap:anywhere] tabular-nums text-fg-3/80">· {translationMeta}</span>}
          {translation.truncated && (
            <span className="text-amber-600 dark:text-amber-400">
              {t(segmentMap ? 'translateTruncatedHtml' : 'translateTruncated')}
            </span>
          )}
          {wantFormat === 'html' && !segmentMap && (
            <span className="text-amber-600 dark:text-amber-400">
              {t(separateOriginal ? 'translateSeparate' : 'translatePlainFallback')}
            </span>
          )}
          {segmentMap && (translation.partial || (!translation.truncated && matched && matched.applied < matched.total)) && (
            <span className="text-amber-600 dark:text-amber-400">{t('translatePartial')}</span>
          )}
          {(translation.partial || translation.fallback) && (
            <button
              type="button"
              onClick={() => void requestTranslation('html', true)}
              disabled={translating}
              className="cursor-pointer font-medium text-accent-ink hover:underline disabled:cursor-wait"
            >
              {t('translateRetryHtml')}
            </button>
          )}
        </div>
        {segmentMap ? (
          <ShadowHtml
            html={email.content}
            images={images}
            lang={lang}
            linkSource={linkSourceOf(email)}
            forcePaper={effectivePaper}
            translations={segmentMap}
            translateMode={uiPrefs.translateMode}
            onTranslationApplied={handleSegmentsApplied}
          />
        ) : (
          <>
            <TranslatedText text={translatedPlain} original={plainText} linkSource={linkSourceOf(email)} />
            {separateOriginal && (
              <div className="mt-4 border-t border-line pt-4">
                <ShadowHtml html={email.content} images={images} lang={lang} forcePaper={effectivePaper} linkSource={linkSourceOf(email)} />
              </div>
            )}
          </>
        )}
      </div>
    ) : email.content && viewMode === 'html' ? (
      <ShadowHtml html={email.content} images={images} lang={lang} forcePaper={effectivePaper} linkSource={linkSourceOf(email)} />
    ) : (
      <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-fg">
        {plainText || '(Empty)'}
      </pre>
    )

  const bodyContent = (
    <>
      {email.remoteImages && !images && viewMode === 'html' && (!showingTranslation || segmentMap || separateOriginal) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2 text-xs text-fg-2">
          <span>{lang === 'zh' ? '已阻止这封邮件加载远程图片' : 'Remote images are blocked for this message.'}</span>
          <Button size="sm" variant="soft" onClick={() => setLoadImagesFor(email.emailId)}>
            {lang === 'zh' ? '仅本次显示' : 'Load once'}
          </Button>
        </div>
      )}
      {messageBody}
    </>
  )

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-8 pt-3.5 sm:px-5">
        <motion.div
          key={email.emailId}
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto flex max-w-4xl flex-col gap-3"
        >
          {/* 1. 邮件头：主题与发件人占满整行，收件信息与操作按钮放在底部工具栏 */}
          <div className="surface-card p-4">
            <div className="flex items-start gap-3">
              {onBack && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onBack}
                  className={cn('-ml-1.5 h-8 w-8 shrink-0', !alwaysShowBack && 'lg:hidden')}
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
              )}

              <SenderAvatar
                name={sent ? primaryRecipient?.name : email.name}
                email={sent ? primaryRecipient?.address ?? email.sendEmail : email.sendEmail}
                className="h-10 w-10 rounded-xl text-xs font-bold shadow-sm"
              />

              <div className="min-w-0 flex-1">
                <h1 className="break-words text-[16px] font-semibold leading-snug tracking-tight text-fg">
                  {email.subject || t('noSubject')}
                </h1>
                {showingTranslation && translation?.subject && (
                  <p className="mt-0.5 flex items-start gap-1.5 break-words text-[13px] leading-snug text-fg-2">
                    <Languages className="mt-[3px] h-3 w-3 shrink-0 text-accent" />
                    <span>{translation.subject}</span>
                  </p>
                )}
                {sent && recipients ? (
                  <div className="mt-1.5 flex min-w-0 flex-col gap-1">
                    <RecipientChips
                      label={t('sentTo')}
                      list={recipients.to}
                      expanded={recipientsExpanded}
                      onToggle={() => setRecipientsExpanded((v) => !v)}
                      t={t}
                    />
                    <RecipientChips
                      label={t('ccLabel')}
                      list={recipients.cc}
                      expanded={recipientsExpanded}
                      onToggle={() => setRecipientsExpanded((v) => !v)}
                      t={t}
                    />
                    <RecipientChips
                      label={t('bccLabel')}
                      list={recipients.bcc}
                      expanded={recipientsExpanded}
                      onToggle={() => setRecipientsExpanded((v) => !v)}
                      t={t}
                    />
                  </div>
                ) : (
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
                    {email.name && <span className="font-medium text-fg">{email.name}</span>}
                    <button
                      type="button"
                      onClick={handleCopySender}
                      title={t('copyAddress')}
                      className="group inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-surface-2/80 px-1.5 py-0.5 font-mono text-[11px] text-fg-2 transition-colors hover:bg-surface-3 hover:text-fg cursor-pointer"
                    >
                      <span className="truncate">{email.sendEmail}</span>
                      {copiedSender ? (
                        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                      ) : (
                        <Copy className="h-2.5 w-2.5 shrink-0 opacity-60 group-hover:opacity-100" />
                      )}
                    </button>
                  </div>
                )}
                {!sent && forwardedTo.length > 0 && (
                  <div
                    className="mt-1.5 flex min-w-0 items-start gap-1.5"
                    title={t('forwardedHint')
                      .replace('{to}', () => forwardedTo.map((item) => item.address).join(', '))
                      .replace('{via}', () => email.toEmail)}
                  >
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-semibold leading-4 text-accent-ink">
                      <Forward className="h-3 w-3" strokeWidth={2} />
                      {t('forwardedBadge')}
                    </span>
                    <RecipientChips
                      label={t('originalTo')}
                      list={forwardedTo}
                      expanded={recipientsExpanded}
                      onToggle={() => setRecipientsExpanded((v) => !v)}
                      t={t}
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-line pt-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-fg-3">
                {sent ? (
                  <>
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <Send className="h-3.5 w-3.5 shrink-0" />
                      <span className="shrink-0">{t('sentFrom')}</span>
                      <span className="truncate font-mono text-fg-2">{email.sendEmail}</span>
                    </span>
                    {sendStatus && (
                      <span
                        title={sendFailure?.detail || undefined}
                        className={cn(
                          'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium',
                          SEND_STATUS_TONE[sendStatus.tone]
                        )}
                      >
                        {t(sendStatus.key)}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <Inbox className="h-3.5 w-3.5 shrink-0" />
                    <span className="shrink-0">{forwardedTo.length ? t('deliveredTo') : t('to')}</span>
                    <span className="truncate font-mono text-fg-2">{email.toEmail}</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono tabular-nums">{formatFullDate(email.createTime)}</span>
                </span>
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {onReply && email.type === 0 && (
                  <button
                    type="button"
                    onClick={() => onReply(email)}
                    title={t('reply')}
                    className="group rc-pill-btn h-8 w-8 p-0 text-xs sm:w-auto sm:px-3 sm:text-[12.5px]"
                  >
                    <Reply
                      className="h-[14.5px] w-[14.5px] text-fg-2 transition-colors duration-150 group-hover:text-fg"
                      strokeWidth={1.8}
                    />
                    <span className="sr-only sm:not-sr-only">{t('reply')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopyBody}
                  title={t('copyBody')}
                  className="group rc-pill-btn h-8 w-8 p-0 text-xs sm:w-auto sm:px-3 sm:text-[12.5px]"
                >
                  {copiedBody ? (
                    <Check className="h-[14.5px] w-[14.5px] text-emerald-500" strokeWidth={2} />
                  ) : (
                    <ClipboardCopy
                      className="h-[14.5px] w-[14.5px] text-fg-2 transition-colors duration-150 group-hover:text-fg"
                      strokeWidth={1.8}
                    />
                  )}
                  <span className="sr-only sm:not-sr-only">
                    {copiedBody ? t('copied') : t('copyBody')}
                  </span>
                </button>

                {onToggleStar && (
                  <button
                    type="button"
                    onClick={() => onToggleStar(email)}
                    title={t('starred')}
                    aria-label={t('starred')}
                    aria-pressed={Boolean(email.isStar)}
                    className={cn(
                      'group rc-pill-btn h-8 w-8 p-0',
                      Boolean(email.isStar)
                        ? 'border-amber-400/60 bg-amber-500/[0.11] text-amber-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_1px_4px_rgba(245,158,11,0.18)] hover:border-amber-500/65 hover:bg-amber-500/[0.16] dark:border-amber-400/40 dark:bg-amber-400/[0.14] dark:text-amber-300 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_2px_8px_-2px_rgba(251,191,36,0.28)] dark:hover:border-amber-300/55 dark:hover:bg-amber-400/[0.2]'
                        : 'text-fg-2 hover:border-amber-400/50 hover:bg-amber-500/[0.08] hover:text-amber-600 dark:hover:border-amber-400/35 dark:hover:bg-amber-400/[0.12] dark:hover:text-amber-300'
                    )}
                  >
                    <MailStarIcon starred={Boolean(email.isStar)} gradientId={starGradientId} />
                  </button>
                )}

                {canDelete && onDelete && (
                  <button
                    type="button"
                    onClick={() => onDelete(email)}
                    title={t(moveToTrash ? 'moveToTrash' : 'delete')}
                    aria-label={t(moveToTrash ? 'moveToTrash' : 'delete')}
                    className="group rc-pill-btn h-8 w-8 p-0 text-fg-2 hover:border-rose-500/40 hover:bg-rose-500/[0.09] hover:text-rose-600 dark:hover:border-rose-400/35 dark:hover:bg-rose-500/[0.14] dark:hover:text-rose-400"
                  >
                    <MailTrashIcon />
                  </button>
                )}
              </div>
            </div>

            {/* 退信、发送失败时直接给出原因 */}
            {!sent && email.message === 'attachment_upload_failed' && (
              <p role="alert" className="text-sm text-amber-600">
                {lang === 'zh' ? '部分或全部附件保存失败，邮件正文已保留。' : 'Some attachments could not be saved. The message body was retained.'}
              </p>
            )}
            {sendStatus?.tone === 'danger' && sendFailure && (
              <div className="mt-3 rounded-lg border border-red-500/15 bg-red-500/[0.06] px-3 py-2 text-[12px] leading-relaxed text-red-600 dark:text-red-400">
                {sendFailure.summaryKey && <div className="font-medium">{t(sendFailure.summaryKey)}</div>}
                <div className={cn('break-words', sendFailure.summaryKey && 'mt-0.5 font-mono text-[11px] opacity-75')}>
                  {sendFailure.detail}
                </div>
              </div>
            )}
          </div>

          {/* 2. 验证码与确认链接高光指标条 (ModelProbe 绿色通过率指标卡同款) */}
          {(email.code || actionLink) && (
            <div className="@container surface-card overflow-hidden border-accent/25 bg-accent-soft/75">
              {email.code && (
                <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <span className="rc-squircle h-8 w-8 rounded-xl bg-gradient-to-b from-emerald-400 to-teal-600">
                      <KeyRound className="h-4 w-4 text-white" />
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-fg">{t('codeLabel')}</span>
                        <span className="rounded-full bg-emerald-500/15 px-2 py-px font-mono text-[10px] font-semibold text-emerald-500">
                          OTP
                        </span>
                      </div>
                      <div className="text-[11.5px] text-fg-3">{t('clickToCopyCode')}</div>
                    </div>
                  </div>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    onClick={handleCopyCode}
                    className={cn(
                      'group inline-flex items-center justify-between gap-3.5 rounded-xl border bg-surface py-1.5 pl-4 pr-1.5 transition-all cursor-pointer select-none',
                      copiedCode
                        ? 'border-emerald-400/50'
                        : 'border-line-strong shadow-card hover:border-accent/50'
                    )}
                  >
                    <span className="font-mono text-lg font-bold tracking-[0.22em] tabular-nums text-fg">
                      {email.code}
                    </span>
                    <span
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-colors',
                        copiedCode
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : 'bg-accent text-white group-hover:bg-accent-hover'
                      )}
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                          key={copiedCode ? 'copied' : 'copy'}
                          initial={{ opacity: 0, scale: 0.85 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.85 }}
                          transition={{ duration: 0.12 }}
                          className="inline-flex items-center gap-1"
                        >
                          {copiedCode ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedCode ? t('copied') : t('copyCode')}</span>
                        </motion.span>
                      </AnimatePresence>
                    </span>
                  </motion.button>
                </div>
              )}

              {actionLink && (
                <div
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-3 px-4 py-2.5',
                    email.code && 'border-t border-accent/15'
                  )}
                >
                  <div className="flex min-w-0 grow basis-56 items-center gap-2 text-xs">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-accent" />
                    <span className="shrink-0 font-medium text-fg">
                      {t(ACTION_LINK_LABEL_KEY[actionLink.kind])}
                    </span>
                    <span title={actionLink.hostname} className="max-w-[65%] truncate rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-accent-ink">
                      {actionLink.hostname}
                    </span>
                    <span className="hidden min-w-0 flex-1 truncate font-mono text-[11px] text-fg-3 @lg:inline">
                      {actionLink.url}
                    </span>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      title={t('copyLink')}
                      className="rc-pill-btn h-7 px-2.5 text-xs"
                    >
                      {copiedLink ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3 opacity-75" />
                      )}
                      <span>
                        {copiedLink ? t('copied') : t('copyLink')}
                      </span>
                    </button>
                    <a
                      href={actionLink.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => guardLinkClick(e, actionLink.url, linkSourceOf(email))}
                    >
                      <Button variant="primary" size="sm" className="h-7 px-3 text-xs">
                        <span>{t('openVerifyLink')}</span>
                        <ExternalLink className="h-3 w-3" />
                      </Button>
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. 邮件正文区控制头 + 内容卡片 */}
          <div className="surface-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
              <div className="flex items-center gap-2 text-xs font-medium text-fg-2">
                <span>
                  {showingTranslation
                    ? t('translatedView')
                    : viewMode === 'html' && email.content
                      ? t('htmlView')
                      : t('textView')}
                </span>
                {email.attList && email.attList.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-fg-3">
                    <Paperclip className="h-3 w-3" />
                    <span>{email.attList.length}</span>
                  </span>
                )}
              </div>

              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                {isDark && email.content && viewMode === 'html' && (!showingTranslation || segmentMap) && (
                  <button
                    type="button"
                    onClick={() =>
                      setPaperOverride((prev) => {
                        const curr = prev ?? effectivePaper
                        return curr === 'light' ? 'dark' : 'light'
                      })
                    }
                    className="inline-flex h-[26px] items-center gap-1 rounded-full border border-line bg-surface-2/70 px-2.5 text-[11px] font-medium text-fg-2 transition-colors hover:text-fg cursor-pointer"
                  >
                    {effectivePaper === 'light' ? (
                      <>
                        <Moon className="h-3 w-3" />
                        <span>{t('paperAdaptive')}</span>
                      </>
                    ) : (
                      <>
                        <Sun className="h-3 w-3" />
                        <span>{t('paperLight')}</span>
                      </>
                    )}
                  </button>
                )}

                {showingTranslation && segmentMap && (
                  <div role="tablist" aria-label="Translation layout" className="seg-track">
                    {(
                      [
                        { id: 'replace' as const, label: t('translateReplace') },
                        { id: 'bilingual' as const, label: t('translateBilingual') },
                      ] as const
                    ).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={uiPrefs.translateMode === id}
                        data-active={uiPrefs.translateMode === id}
                        onClick={() => updateUiPreferences({ translateMode: id })}
                        className="seg-item h-[24px] px-2.5 text-[11.5px]"
                      >
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {email.content && !showingTranslation && (
                  <div role="tablist" aria-label="Message view mode" className="seg-track">
                    {(
                      [
                        { id: 'html' as const, label: t('htmlView'), Icon: Code2 },
                        { id: 'text' as const, label: t('textView'), Icon: FileText },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={viewMode === id}
                        data-active={viewMode === id}
                        onClick={() => setViewMode(id)}
                        className="seg-item h-[24px] px-2.5 text-[11.5px]"
                      >
                        <Icon className="h-3 w-3" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {canTranslate && (
                  <button
                    type="button"
                    onClick={handleTranslate}
                    disabled={translating}
                    aria-pressed={showingTranslation}
                    className={cn(
                      'inline-flex h-[26px] items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-wait',
                      showingTranslation
                        ? 'border-accent/40 bg-accent-soft text-accent-ink'
                        : 'border-line bg-surface-2/70 text-fg-2 hover:text-fg'
                    )}
                  >
                    {translating ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Languages className="h-3 w-3" />
                    )}
                    <span>
                      {translating
                        ? t('translating')
                        : showingTranslation
                          ? t('showOriginal')
                          : translation
                            ? t('showTranslation')
                            : t('translate')}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setExpanded(true)}
                  title={t('expandPreview')}
                  aria-label={t('expandPreview')}
                  className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-full border border-line bg-surface-2/70 text-fg-2 transition-colors hover:text-fg cursor-pointer"
                >
                  <Maximize2 className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5">{bodyContent}</div>
          </div>

          <Modal
            open={expanded}
            onOpenChange={setExpanded}
            title={(showingTranslation && translation?.subject) || email.subject || t('noSubject')}
            description={email.name ? `${email.name} <${email.sendEmail}>` : email.sendEmail}
            icon={<MailOpen className="h-5 w-5" />}
            maxWidth="max-w-5xl"
          >
            <div className="-mx-4 -mb-4 max-h-[calc(100dvh-11rem)] overflow-y-auto border-t border-line px-4 py-4 sm:-mx-5 sm:-mb-5 sm:px-5 sm:py-5">
              {bodyContent}
            </div>
          </Modal>

          {/* 4. 附件列表卡片 */}
          {email.attList && email.attList.length > 0 && (
            <div className="surface-card p-4">
              <div className="mb-3 flex items-center gap-1.5 text-[12.5px] font-semibold text-fg-2">
                <Paperclip className="h-3.5 w-3.5 text-accent" />
                <span>
                  {t('attachments')} · {email.attList.length}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {email.attList.map((att) => (
                  <a
                    key={att.attId}
                    href={getAssetUrl(att.key)}
                    download={att.filename}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-center gap-3 rounded-xl border border-line bg-surface-2/40 px-3 py-2.5 transition-all hover:border-accent/40 hover:bg-accent-soft"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-fg-2 shadow-sm transition-colors group-hover:text-accent">
                      <FileText className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-medium text-fg">
                        {att.filename}
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-fg-3">
                        {formatBytes(att.size)}
                      </div>
                    </div>
                    <Download className="h-4 w-4 shrink-0 text-fg-3 transition-colors group-hover:text-accent" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  )
}
