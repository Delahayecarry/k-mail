import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Check,
  Clock,
  Copy,
  Eye,
  Inbox,
  Languages,
  Link2Off,
  Loader2,
  MailOpen,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sun,
} from 'lucide-react'
import { toast } from 'sonner'
import { toastCopied } from '@/lib/toast'
import {
  ApiError,
  api,
  shareApi,
  type EmailItem,
  type SharedInboxData,
  type SharedMailContent,
  type SharedMailSummary,
} from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { useTheme } from '@/lib/theme'
import { extractActionLink } from '@/lib/mail-insight'
import {
  cn,
  copyToClipboard,
  formatEmailTime,
  getMailDayGroup,
  getMailboxMonogram,
  getMailboxSquircleTone,
} from '@/lib/utils'
import { BrandLogo } from '@/components/BrandLogo'
import { Button } from '@/components/ui'
import { EmailDetail } from '@/components/EmailDetail'
import { shareTranslator } from '@/lib/translate'
import { linkSourceOf } from '@/lib/link-guard'
import { CodeChip, LinkChip, MailListFooter, MailListSkeleton } from '@/components/MailTable'
import { SenderAvatar } from '@/components/SenderAvatar'

const TOKEN_RE = /^[a-f0-9]{64}$/
const POLL_MS = 10_000
// 双栏断点：与下方 md: 前缀保持一致
const WIDE_QUERY = '(min-width: 768px)'

type Status = 'loading' | 'ready' | 'invalid' | 'error'
type T = (k: Parameters<typeof getText>[1]) => string

function readToken() {
  return window.location.hash.replace(/^#/, '')
}

function isWide() {
  return window.matchMedia(WIDE_QUERY).matches
}

function toEmailItem(mail: SharedMailContent): EmailItem {
  return {
    ...mail,
    content: mail.content || '',
    text: mail.text || '',
    accountId: 0,
    userId: 0,
    recipient: '',
    type: 0,
    status: 0,
    unread: 0,
  }
}

function formatCountdown(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(total / 86400)
  const hms = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  return days > 0 ? `${days}d ${hms}` : hms
}

function splitAddress(address: string) {
  const at = address.indexOf('@')
  return at === -1 ? { local: address, domain: '' } : { local: address.slice(0, at), domain: address.slice(at) }
}

export function SharedInboxPage({ lang, onToggleLang }: { lang: Lang; onToggleLang: () => void }) {
  const t = useCallback<T>((k) => getText(lang, k), [lang])
  const { isDark, toggleQuick } = useTheme()

  const [token, setToken] = useState(readToken)
  const [status, setStatus] = useState<Status>('loading')
  const [data, setData] = useState<SharedInboxData | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [copied, setCopied] = useState<string | null>(null)
  const [freshIds, setFreshIds] = useState<Set<number>>(() => new Set())
  const [siteTitle, setSiteTitle] = useState('K-Mail')

  const [wide, setWide] = useState(isWide)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [reading, setReading] = useState<EmailItem | null>(null)
  const [readerLoading, setReaderLoading] = useState(false)
  const translator = useMemo(
    () => (data?.translate ? shareTranslator(token) : undefined),
    [data?.translate, token]
  )

  const dataRef = useRef<SharedInboxData | null>(null)
  const epochRef = useRef(0)
  const busyRef = useRef(false)
  const contentCache = useRef(new Map<number, EmailItem>())
  // 正在看最新一封时，新邮件到达后自动切过去；手动点了更早的邮件就不打扰
  const followLatestRef = useRef(true)
  const selectedRef = useRef<number | null>(null)
  const hiddenNewRef = useRef(0)
  const listRef = useRef<HTMLDivElement>(null)
  dataRef.current = data
  selectedRef.current = selectedId

  useEffect(() => {
    const onHash = () => setToken(readToken())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY)
    const onChange = () => setWide(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    api
      .getWebsiteConfig()
      .then((cfg) => {
        if (cfg?.title) setSiteTitle(cfg.title)
      })
      .catch(() => {})
  }, [])

  const baseTitle = `${t('shareInbox')} · ${siteTitle}`
  useEffect(() => {
    document.title = baseTitle
    const onVisible = () => {
      if (!document.hidden) {
        hiddenNewRef.current = 0
        document.title = baseTitle
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [baseTitle])

  const invalidate = useCallback(() => {
    setStatus('invalid')
    setData(null)
    setSelectedId(null)
    setReading(null)
  }, [])

  const fail = useCallback(
    (err: unknown, initial: boolean) => {
      if (err instanceof ApiError && err.code === 404) {
        invalidate()
        return
      }
      if (initial) setStatus('error')
    },
    [invalidate]
  )

  const selectMail = useCallback((id: number | null, byUser = false) => {
    setSelectedId(id)
    if (id == null) return
    if (byUser) followLatestRef.current = dataRef.current?.list[0]?.emailId === id
    setFreshIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  const loadFirstPage = useCallback(async () => {
    const epoch = ++epochRef.current
    try {
      const next = await shareApi.read(token)
      if (epoch !== epochRef.current) return
      setData(next)
      setStatus('ready')
      setUpdatedAt(Date.now())
      const current = selectedRef.current
      if (current == null || !next.list.some((m) => m.emailId === current)) {
        followLatestRef.current = true
        selectMail(isWide() ? (next.list[0]?.emailId ?? null) : null)
      }
    } catch (err) {
      if (epoch === epochRef.current) fail(err, true)
    }
  }, [token, fail, selectMail])

  // 只拉比当前最新一封更新的邮件；一次到达超过一页时整页重载
  const poll = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    setRefreshing(true)
    try {
      const current = dataRef.current
      if (!current || current.list.length === 0) {
        await loadFirstPage()
        return
      }

      const epoch = epochRef.current
      const next = await shareApi.read(token, { after: current.list[0].emailId })
      if (epoch !== epochRef.current) return
      if (next.hasMore) {
        await loadFirstPage()
        return
      }

      const known = new Set(current.list.map((m) => m.emailId))
      const added = next.list.filter((m) => !known.has(m.emailId))
      setData((prev) =>
        prev ? { ...prev, email: next.email, expiresAt: next.expiresAt, list: [...added, ...prev.list] } : prev
      )
      setUpdatedAt(Date.now())

      if (added.length > 0) {
        const newest = added[0]
        const autoOpen = followLatestRef.current && (isWide() || selectedRef.current != null)
        if (autoOpen) {
          selectMail(newest.emailId)
          setFreshIds((prev) => new Set([...prev, ...added.slice(1).map((m) => m.emailId)]))
        } else {
          setFreshIds((prev) => new Set([...prev, ...added.map((m) => m.emailId)]))
          toast(t('shareNewMail'), {
            description: newest.subject || t('noSubject'),
            action: { label: t('shareView'), onClick: () => selectMail(newest.emailId, true) },
          })
        }
        if (document.hidden) {
          hiddenNewRef.current += added.length
          document.title = `(${hiddenNewRef.current}) ${baseTitle}`
        }
      }
    } catch (err) {
      fail(err, false)
    } finally {
      busyRef.current = false
      setRefreshing(false)
    }
  }, [token, loadFirstPage, fail, selectMail, t, baseTitle])

  useEffect(() => {
    setData(null)
    setSelectedId(null)
    setReading(null)
    setFreshIds(new Set())
    contentCache.current.clear()
    if (!TOKEN_RE.test(token)) {
      setStatus('invalid')
      return
    }
    setStatus('loading')
    void loadFirstPage()
  }, [token, loadFirstPage])

  useEffect(() => {
    if (status !== 'ready') return
    const timer = window.setInterval(() => {
      if (!document.hidden) void poll()
    }, POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void poll()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [status, poll])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (data && status === 'ready' && now >= data.expiresAt) invalidate()
  }, [now, data, status, invalidate])

  // 选中邮件后拉正文，已读过的直接用缓存
  useEffect(() => {
    if (selectedId == null) {
      setReading(null)
      return
    }
    const cached = contentCache.current.get(selectedId)
    if (cached && (!cached.remoteImages || cached.remoteImages.expiresAt > Date.now() + 5000)) {
      setReading(cached)
      setReaderLoading(false)
      return
    }
    let cancelled = false
    setReading(null)
    setReaderLoading(true)
    shareApi
      .content(token, selectedId)
      .then((mail) => {
        const item = toEmailItem(mail)
        contentCache.current.set(item.emailId, item)
        if (!cancelled) setReading(item)
      })
      .catch((err) => {
        if (cancelled) return
        fail(err, false)
        if (!(err instanceof ApiError && err.code === 404)) toast.error(t('shareTryAgain'))
      })
      .finally(() => {
        if (!cancelled) setReaderLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedId, token, fail, t])

  // ↑ ↓ / j k 切换邮件
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      const list = dataRef.current?.list
      if (!list?.length) return
      const step = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0
      if (!step) return
      e.preventDefault()
      const index = list.findIndex((m) => m.emailId === selectedRef.current)
      const next = list[Math.min(list.length - 1, Math.max(0, index < 0 ? 0 : index + step))]
      selectMail(next.emailId, true)
      listRef.current
        ?.querySelector(`[data-email-id="${next.emailId}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectMail])

  const loadMore = async () => {
    const current = dataRef.current
    if (!current?.hasMore || current.nextCursor == null || loadingMore) return
    setLoadingMore(true)
    const epoch = epochRef.current
    try {
      const next = await shareApi.read(token, { before: current.nextCursor })
      if (epoch !== epochRef.current) return
      setData((prev) => {
        if (!prev) return prev
        const known = new Set(prev.list.map((m) => m.emailId))
        return {
          ...prev,
          list: [...prev.list, ...next.list.filter((m) => !known.has(m.emailId))],
          hasMore: next.hasMore,
          nextCursor: next.nextCursor,
        }
      })
    } catch (err) {
      fail(err, false)
      if (!(err instanceof ApiError && err.code === 404)) toast.error(t('shareTryAgain'))
    } finally {
      setLoadingMore(false)
    }
  }

  const copy = async (value: string, key: string) => {
    if (!(await copyToClipboard(value))) return
    setCopied(key)
    toastCopied(`${t('copied')}: ${value}`)
    window.setTimeout(() => setCopied((prev) => (prev === key ? null : prev)), 1800)
  }

  const remaining = data ? data.expiresAt - now : 0
  const updatedLabel = useMemo(() => {
    if (!updatedAt) return '—'
    const sec = Math.max(0, Math.floor((now - updatedAt) / 1000))
    if (sec < 5) return t('shareJustNow')
    if (sec < 60) return t('shareSecondsAgo').replace('{n}', String(sec))
    return new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }, [now, updatedAt, t])

  return (
    <div className="app-frame flex h-full w-full flex-col overflow-hidden">
      <header className="app-topbar shrink-0">
        <div className="flex h-13 items-center justify-between gap-3 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandLogo className="h-7 w-7 rounded-lg" />
            <span className="truncate text-[14.5px] font-semibold text-fg">{siteTitle}</span>
            <span className="hidden h-4 w-px bg-line-strong sm:block" />
            <span className="hidden text-[12.5px] text-fg-3 sm:block">{t('shareInbox')}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="icon" onClick={onToggleLang} title={lang === 'zh' ? 'English' : '中文'} className="h-8 w-8">
              <Languages className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={toggleQuick} className="h-8 w-8">
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 overflow-hidden px-2 pb-2 pt-1.5 sm:px-2.5 sm:pb-2.5">
        <div className="glass-island flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {status === 'loading' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <MailListSkeleton variant="cards" />
            </div>
          )}

          {status === 'invalid' && (
            <StateCard
              tone="danger"
              icon={<Link2Off className="h-7 w-7" />}
              title={t('shareUnavailableTitle')}
              desc={t('shareUnavailableHint')}
            />
          )}

          {status === 'error' && (
            <StateCard icon={<RefreshCw className="h-7 w-7" />} title={t('shareLoadFailed')} desc={t('shareTryAgain')}>
              <Button
                variant="secondary"
                className="mt-5"
                onClick={() => {
                  setStatus('loading')
                  void loadFirstPage()
                }}
              >
                <RefreshCw className="h-4 w-4" />
                <span>{t('refresh')}</span>
              </Button>
            </StateCard>
          )}

          {status === 'ready' && data && (
            <>
              <ShareHeader
                data={data}
                t={t}
                remaining={remaining}
                updatedLabel={updatedLabel}
                refreshing={refreshing}
                copied={copied === 'address'}
                onCopy={() => copy(data.email, 'address')}
                onRefresh={() => void poll()}
                hiddenOnMobile={selectedId != null}
              />

              <div className="flex min-h-0 flex-1 overflow-hidden">
                <section
                  className={cn(
                    'flex w-full min-w-0 shrink-0 flex-col overflow-hidden md:w-[320px] md:border-r md:border-line lg:w-[360px] xl:w-[400px]',
                    selectedId != null && 'hidden md:flex'
                  )}
                >
                  <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-1 pt-3">
                    <span className="flex items-center gap-2 text-[12.5px] font-semibold text-fg">
                      <span className="flex h-5.5 w-5.5 items-center justify-center rounded-md bg-accent-soft text-accent">
                        <Inbox className="h-3.5 w-3.5" />
                      </span>
                      {t('inbox')}
                      <span className="rounded-full border border-line bg-surface/70 px-1.5 font-mono text-[10.5px] font-medium leading-4 text-fg-2">
                        {data.list.length}
                      </span>
                    </span>
                    {data.list.length > 1 && (
                      <span className="hidden items-center gap-1 text-[10.5px] text-fg-3 md:inline-flex">
                        <kbd className="rounded border border-line bg-surface/70 px-1 font-mono text-[10px] leading-4">↑</kbd>
                        <kbd className="rounded border border-line bg-surface/70 px-1 font-mono text-[10px] leading-4">↓</kbd>
                        <span>{t('shareKeyHint').replace(/^[↑↓\s]+/, '')}</span>
                      </span>
                    )}
                  </div>

                  {data.list.length === 0 ? (
                    <WaitingState t={t} />
                  ) : (
                    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                      <div className="space-y-1.5">
                        <AnimatePresence initial={false}>
                          {data.list.map((item, index) => {
                            const day = getMailDayGroup(item.createTime, lang)
                            const prevDay = index > 0 ? getMailDayGroup(data.list[index - 1].createTime, lang) : null
                            return (
                            <Fragment key={item.emailId}>
                            {day.key !== prevDay?.key && (
                              <div className="flex items-center gap-2 px-2 pb-0.5 pt-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-3">
                                <span>{day.label}</span>
                                <span className="h-px flex-1 bg-line" />
                              </div>
                            )}
                            <MailRow
                              item={item}
                              lang={lang}
                              t={t}
                              latest={index === 0}
                              selected={item.emailId === selectedId}
                              fresh={freshIds.has(item.emailId)}
                              copied={copied === `code-${item.emailId}`}
                              onSelect={() => selectMail(item.emailId, true)}
                              onCopyCode={(e) => {
                                e.stopPropagation()
                                void copy(item.code, `code-${item.emailId}`)
                              }}
                            />
                            </Fragment>
                            )
                          })}
                        </AnimatePresence>
                      </div>
                      <MailListFooter
                        lang={lang}
                        shown={data.list.length}
                        total={null}
                        hasMore={data.hasMore}
                        loading={loadingMore}
                        onLoadMore={() => void loadMore()}
                      />
                    </div>
                  )}

                  <div className="flex shrink-0 items-start gap-2 border-t border-line bg-surface-2/30 px-4 py-2.5 text-[11px] leading-relaxed text-fg-3">
                    <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded bg-amber-500/12 text-amber-600 dark:text-amber-400">
                      <ShieldAlert className="h-3 w-3" />
                    </span>
                    <span>{t('shareHolderNote')}</span>
                  </div>
                </section>

                <div className={cn('flex min-h-0 min-w-0 flex-1 overflow-hidden', selectedId == null && 'hidden md:flex')}>
                  {readerLoading ? (
                    <div className="flex flex-1 items-center justify-center">
                      <Loader2 className="h-6 w-6 animate-spin text-accent" />
                    </div>
                  ) : reading ? (
                    <EmailDetail
                      email={reading}
                      lang={lang}
                      canDelete={false}
                      onDelete={() => {}}
                      alwaysShowBack={!wide}
                      onBack={wide ? undefined : () => setSelectedId(null)}
                      onTranslate={translator}
                    />
                  ) : (
                    <ReaderPlaceholder t={t} empty={data.list.length === 0} />
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}

function ShareHeader({
  data,
  t,
  remaining,
  updatedLabel,
  refreshing,
  copied,
  onCopy,
  onRefresh,
  hiddenOnMobile,
}: {
  data: SharedInboxData
  t: T
  remaining: number
  updatedLabel: string
  refreshing: boolean
  copied: boolean
  onCopy: () => void
  onRefresh: () => void
  hiddenOnMobile: boolean
}) {
  const { local, domain } = splitAddress(data.email)
  const soon = remaining < 10 * 60_000
  const critical = remaining < 60_000
  const total = Math.max(1, data.expiresAt - data.createdAt)
  const percent = Math.min(100, Math.max(0, (remaining / total) * 100))

  return (
    <div className={cn('relative shrink-0 overflow-hidden border-b border-line', hiddenOnMobile && 'hidden md:block')}>
      {/* 左上角柔和的主题色光晕 */}
      <div
        aria-hidden
        className="pointer-events-none absolute -left-24 -top-32 h-72 w-72 rounded-full bg-accent/20 blur-3xl"
      />

      <div className="relative flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="relative shrink-0">
            <span
              className={cn(
                'flex h-12 w-12 items-center justify-center rounded-2xl text-[13px] font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_6px_18px_-6px_var(--c-accent-glow)] ring-1 ring-white/15',
                getMailboxSquircleTone(data.email)
              )}
            >
              {getMailboxMonogram(local)}
            </span>
            <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--c-surface-solid)]">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
            </span>
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-fg-3">{t('shareMailboxLabel')}</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface/70 px-1.5 text-[10px] font-medium leading-4 text-fg-2">
                <Eye className="h-2.5 w-2.5" />
                {t('shareReadOnly')}
              </span>
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-[16px] font-semibold tracking-tight sm:text-[18px]">
                <span className="text-fg">{local}</span>
                <span className="text-fg-3">{domain}</span>
              </span>
              <button
                type="button"
                onClick={onCopy}
                title={t('copyAddress')}
                aria-label={t('copyAddress')}
                className={cn(
                  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-all active:scale-95 cursor-pointer',
                  copied
                    ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-500'
                    : 'border-line bg-surface/70 text-fg-3 hover:border-accent/40 hover:text-accent'
                )}
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* 状态胶囊组：实时 · 剩余时间 · 刷新 */}
        <div className="flex items-center rounded-full border border-line bg-surface/60 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur">
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
            </span>
            <span className="hidden sm:inline">{t('liveConnected')}</span>
            <span className="font-normal text-fg-3">{updatedLabel}</span>
          </span>

          <span className="h-4 w-px bg-line" />

          <span
            title={`${t('shareExpiresAt')} ${new Date(data.expiresAt).toLocaleString()}`}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium',
              critical ? 'animate-pulse text-red-500' : soon ? 'text-amber-600 dark:text-amber-400' : 'text-fg-2'
            )}
          >
            <Clock className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{soon ? t('shareExpiringSoon') : t('remaining')}</span>
            <span className="font-mono tabular-nums">{formatCountdown(remaining)}</span>
          </span>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            title={`${t('refresh')} · ${t('shareAutoRefresh')}`}
            aria-label={t('refresh')}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-accent text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_-4px_var(--c-accent-glow)] transition-all hover:bg-accent-hover active:scale-95 disabled:opacity-70 cursor-pointer"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* 底边有效期进度条 */}
      <div className="absolute inset-x-0 bottom-0 h-[2px] bg-line/60">
        <div
          style={{ width: `${percent}%` }}
          className={cn(
            'h-full rounded-r-full transition-[width] duration-1000 ease-linear',
            critical
              ? 'bg-red-500'
              : soon
                ? 'bg-amber-500'
                : 'bg-[linear-gradient(90deg,var(--c-accent),#34d399)] shadow-[0_0_8px_var(--c-accent-glow)]'
          )}
        />
      </div>
    </div>
  )
}

function MailRow({
  item,
  lang,
  t,
  latest,
  selected,
  fresh,
  copied,
  onSelect,
  onCopyCode,
}: {
  item: SharedMailSummary
  lang: Lang
  t: T
  latest: boolean
  selected: boolean
  fresh: boolean
  copied: boolean
  onSelect: () => void
  onCopyCode: (e: ReactMouseEvent) => void
}) {
  const link = useMemo(() => extractActionLink(null, item.listText, item.subject), [item.listText, item.subject])

  return (
    <motion.div
      data-email-id={item.emailId}
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect()
        }
      }}
      className={cn(
        'group relative cursor-pointer select-none overflow-hidden rounded-xl border px-3 py-2.5 outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-accent/40',
        selected
          ? 'border-accent/40 bg-accent-soft shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_4px_14px_-6px_var(--c-accent-glow)]'
          : fresh
            ? 'border-emerald-400/35 bg-emerald-500/[0.06] hover:bg-emerald-500/[0.09]'
            : 'border-line/60 bg-surface/45 hover:-translate-y-px hover:border-line-strong hover:bg-surface-2/75 hover:shadow-[0_6px_16px_-10px_rgba(15,23,42,0.35)]'
      )}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute left-[4px] top-1/2 w-[2.5px] -translate-y-1/2 rounded-full transition-all duration-200',
          selected
            ? 'h-6 bg-accent opacity-100 shadow-[0_0_8px_var(--c-accent)]'
            : fresh
              ? 'h-3.5 bg-emerald-400 opacity-95 shadow-[0_0_6px_rgba(52,211,153,0.75)]'
              : 'h-3.5 bg-fg-3/35 opacity-0 group-hover:opacity-70'
        )}
      />

      <div className="flex items-start gap-2.5 pl-1">
        <SenderAvatar
          name={item.name}
          email={item.sendEmail}
          className="h-8 w-8 rounded-[10px] text-[11px] font-bold"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className={cn('truncate text-[12.5px] leading-4.5', fresh ? 'font-semibold text-fg' : 'font-medium text-fg-2')}>
              {item.name || item.sendEmail}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {latest && (
                <span className="rounded-full bg-accent/12 px-1.5 text-[9.5px] font-semibold leading-4 text-accent">
                  {t('shareNewest')}
                </span>
              )}
              <span className={cn('font-mono text-[10.5px] tabular-nums', fresh ? 'font-semibold text-emerald-500' : 'text-fg-3')}>
                {formatEmailTime(item.createTime, lang)}
              </span>
            </span>
          </div>

          <div className={cn('mt-0.5 truncate text-[12.5px] leading-4.5', fresh ? 'font-semibold text-fg' : 'text-fg/90')}>
            {item.subject || t('noSubject')}
          </div>

          {item.listText && (
            <p className="mt-0.5 line-clamp-1 text-[11.5px] leading-4 text-fg-3">{item.listText}</p>
          )}

          {(item.code || link) && (
            <div className="mt-2 flex min-w-0 items-center gap-1.5">
              {item.code && (
                <CodeChip code={item.code} copied={copied} title={t('copyCode')} onCopy={onCopyCode} />
              )}
              {link && <LinkChip link={link} lang={lang} source={linkSourceOf(item)} />}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  )
}

/** 雷达式的等待动画：几圈光环向外扩散 */
function Radar({ children }: { children: ReactNode }) {
  return (
    <span className="relative mb-5 flex h-20 w-20 items-center justify-center">
      {[0, 0.8, 1.6].map((delay) => (
        <span
          key={delay}
          style={{ animationDelay: `${delay}s`, animationDuration: '2.4s' }}
          className="absolute inset-0 animate-ping rounded-full border border-accent/40 bg-accent/5"
        />
      ))}
      <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_8px_22px_-8px_var(--c-accent-glow)] ring-1 ring-accent/20">
        {children}
      </span>
    </span>
  )
}

function ReaderPlaceholder({ t, empty }: { t: T; empty: boolean }) {
  return (
    <div className="flex flex-1 select-none flex-col items-center justify-center px-8 text-center">
      <div className="relative mb-5">
        <div className="absolute -left-3 top-2.5 h-12 w-15 -rotate-6 rounded-2xl bg-accent-tint blur-[1px]" />
        <div className="surface-card relative flex h-14 w-16 items-center justify-center rounded-2xl">
          <MailOpen className="h-6 w-6 text-accent" strokeWidth={1.7} />
        </div>
      </div>
      <h3 className="text-[14px] font-semibold text-fg">{empty ? t('shareListening') : t('selectEmailHint')}</h3>
      <p className="mt-1 max-w-xs text-[12px] leading-relaxed text-fg-3">
        {empty ? t('shareWaitingHint') : t('selectEmailSub')}
      </p>
    </div>
  )
}

function WaitingState({ t }: { t: T }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <Radar>
        <Inbox className="h-6 w-6" />
      </Radar>
      <h3 className="text-[14px] font-semibold text-fg">{t('shareWaiting')}</h3>
      <p className="mt-1 text-[12px] text-fg-3">{t('shareWaitingHint')}</p>
      <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/60 px-2.5 py-1 text-[11px] text-fg-3">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
        {t('shareAutoRefresh')}
      </span>
    </div>
  )
}

function StateCard({
  icon,
  title,
  desc,
  tone = 'neutral',
  children,
}: {
  icon: ReactNode
  title: string
  desc?: string
  tone?: 'neutral' | 'danger'
  children?: ReactNode
}) {
  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-6">
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl',
          tone === 'danger' ? 'bg-rose-500/10' : 'bg-accent/10'
        )}
      />
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="surface-card relative flex max-w-md flex-col items-center px-8 py-10 text-center"
      >
        <span
          className={cn(
            'mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]',
            tone === 'danger'
              ? 'border-rose-500/25 bg-rose-500/10 text-rose-500'
              : 'border-line bg-surface-2 text-fg-3'
          )}
        >
          {icon}
        </span>
        <h1 className="text-[18px] font-semibold text-fg">{title}</h1>
        {desc && <p className="mt-2 text-[13px] leading-relaxed text-fg-3">{desc}</p>}
        {children}
      </motion.div>
    </div>
  )
}
