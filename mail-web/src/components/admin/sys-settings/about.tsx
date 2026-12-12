import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronDown, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { http } from '@/lib/api'
import type { Lang } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui'
import { Badge } from '../kit'
import { pageBuild } from '../page-version'
import { fmt, type Tt } from './dict'
import { SysRow, type SettingData } from './shared'

export const GITHUB_REPO = 'james-6-23/k-mail'
export const GITHUB_URL = `https://github.com/${GITHUB_REPO}`

/* ------------------------------------------------------------------ */
/* 检查更新：当前部署的提交 vs 上游仓库 main 分支的最新提交               */
/* ------------------------------------------------------------------ */

/** 构建时注入的部署信息（见 vite.config.ts） */
export const DEPLOY = pageBuild()
export const DEPLOY_SHORT = DEPLOY.sha ? DEPLOY.sha.slice(0, 7) : 'dev'

export interface UpstreamCommit {
  sha: string
  title: string
  message: string
  time: string
  url: string
}

export type UpdateState =
  | { status: 'checking' }
  | { status: 'error' }
  | {
      status: 'ok'
      commits: UpstreamCommit[]
      checkedAt: number
      /** latest：已是最新；behind：落后；diverged：部署的提交不在上游；unknown：不知道部署的是哪个提交 */
      relation: 'latest' | 'behind' | 'diverged' | 'unknown'
      /** 落后的提交数；null 表示超出了能查到的范围 */
      behind: number | null
    }

// 浏览器端再缓存 10 分钟：服务端已缓存 30 分钟，这里只是减少打开设置页时的请求
const UPSTREAM_CACHE_KEY = 'kmail:sys-upstream-commits:v1'
const UPSTREAM_CACHE_TTL = 10 * 60 * 1000

type CachedUpstream = { at: number; commits: UpstreamCommit[] }

function readCache(): CachedUpstream | null {
  try {
    const raw = localStorage.getItem(UPSTREAM_CACHE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as CachedUpstream
    return Date.now() - data.at < UPSTREAM_CACHE_TTL ? data : null
  } catch {
    return null
  }
}

function writeCache(cached: CachedUpstream) {
  try {
    localStorage.setItem(UPSTREAM_CACHE_KEY, JSON.stringify(cached))
  } catch {
    /* 隐私模式等无法写入时忽略 */
  }
}

const sameCommit = (a: string, b: string) => Boolean(a && b) && (a.startsWith(b) || b.startsWith(a))

function toState({ at, commits }: CachedUpstream): UpdateState {
  const base = { status: 'ok' as const, commits, checkedAt: at }
  if (!DEPLOY.sha) return { ...base, relation: 'unknown', behind: null }
  const idx = commits.findIndex((c) => sameCommit(c.sha, DEPLOY.sha))
  if (idx === 0) return { ...base, relation: 'latest', behind: 0 }
  if (idx > 0) return { ...base, relation: 'behind', behind: idx }
  // 不在最近的提交里：比上游最早那条还旧就是落后很多，否则是 Fork 自己的提交
  const oldest = commits[commits.length - 1]
  const deployedAt = Date.parse(DEPLOY.commitTime)
  if (oldest && deployedAt && deployedAt < Date.parse(oldest.time)) {
    return { ...base, relation: 'behind', behind: null }
  }
  return { ...base, relation: 'diverged', behind: null }
}

/** 读取上游仓库最近的提交：由 Worker 代查并缓存，浏览器不直连 GitHub */
export function useUpstreamUpdate(enabled = true) {
  const [state, setState] = useState<UpdateState>(() => {
    const cached = readCache()
    return cached ? toState(cached) : { status: 'checking' }
  })
  const reqId = useRef(0)

  const check = useCallback(async (force = false) => {
    if (!force) {
      const cached = readCache()
      if (cached) {
        setState(toState(cached))
        return
      }
    }
    const id = ++reqId.current
    setState({ status: 'checking' })
    try {
      const res = await http.get<{ ok: boolean; commits: UpstreamCommit[]; checkedAt: number }>(
        '/setting/upstreamCommits',
        force ? { force: 1 } : undefined
      )
      if (id !== reqId.current) return
      if (!res.ok || !res.commits?.length) {
        setState({ status: 'error' })
        return
      }
      const cached = { at: res.checkedAt || Date.now(), commits: res.commits }
      writeCache(cached)
      setState(toState(cached))
    } catch {
      if (id === reqId.current) setState({ status: 'error' })
    }
  }, [])

  useEffect(() => {
    if (enabled) void check()
  }, [check, enabled])

  return { state, check }
}

function fmtTime(ts: number, lang: Lang) {
  return new Date(ts).toLocaleTimeString(lang === 'zh' ? 'zh-CN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function fmtDateTime(iso: string, lang: Lang) {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function CommitList({ commits, lang }: { commits: UpstreamCommit[]; lang: Lang }) {
  return (
    <ul className="divide-y divide-line">
      {commits.map((c) => (
        <li key={c.sha}>
          <a
            href={c.url}
            target="_blank"
            rel="noreferrer"
            title={c.message || c.title}
            className="flex items-baseline gap-2.5 px-3.5 py-2 text-[12.5px] transition-colors hover:bg-surface-2"
          >
            <span className="shrink-0 font-mono text-[11.5px] text-accent-ink">{c.sha.slice(0, 7)}</span>
            <span className="min-w-0 flex-1 truncate text-fg-2">{c.title}</span>
            <span className="hidden shrink-0 text-[11.5px] text-fg-3 sm:inline">{fmtDateTime(c.time, lang)}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

export function UpdateRows({
  state,
  onCheck,
  tt,
  lang,
}: {
  state: UpdateState
  onCheck: () => void
  tt: Tt
  lang: Lang
}) {
  const [listOpen, setListOpen] = useState(false)
  const ok = state.status === 'ok' ? state : null
  const latest = ok?.commits[0]
  const hasUpdate = ok?.relation === 'behind'

  let statusNode: ReactNode
  if (state.status === 'checking') {
    statusNode = fmt(tt('checking'), { repo: GITHUB_REPO })
  } else if (state.status === 'error') {
    statusNode = <span className="text-amber-600 dark:text-amber-400">{tt('checkFailed')}</span>
  } else {
    const latestAt = latest ? fmt(tt('upstreamLatest'), { time: fmtDateTime(latest.time, lang) }) : ''
    const checked = fmt(tt('checkedAt'), { time: fmtTime(state.checkedAt, lang) })
    if (state.relation === 'latest') {
      statusNode = (
        <span className="text-emerald-600 dark:text-emerald-400">
          {tt('upToDate')}
          <span className="text-fg-3"> · {checked}</span>
        </span>
      )
    } else if (state.relation === 'behind') {
      statusNode = (
        <span className="font-medium text-accent-ink">
          {state.behind !== null
            ? fmt(tt('behindBy'), { n: state.behind })
            : fmt(tt('behindMany'), { n: state.commits.length })}
          <span className="font-normal text-fg-3"> · {latestAt}</span>
        </span>
      )
    } else {
      statusNode = (
        <>
          {state.relation === 'diverged' && <span className="text-amber-600 dark:text-amber-400">{tt('diverged')} · </span>}
          {latestAt}
          <span> · {checked}</span>
        </>
      )
    }
  }

  // 落后时列出新提交；其他情况列出最近几条，方便看上游在改什么
  const listed = ok
    ? ok.relation === 'behind'
      ? ok.commits.slice(0, ok.behind ?? ok.commits.length)
      : ok.relation === 'latest'
        ? []
        : ok.commits.slice(0, 5)
    : []

  const deployHint = DEPLOY.sha
    ? fmt(tt(DEPLOY.commitTime ? 'deployHint' : 'deployHintNoCommit'), {
        sha: DEPLOY_SHORT,
        commit: fmtDateTime(DEPLOY.commitTime, lang),
        build: fmtDateTime(DEPLOY.buildTime, lang),
      })
    : tt('deployUnknown')

  return (
    <>
      <SysRow id="version" label={tt('currentVersion')} hint={deployHint}>
        <a
          href={DEPLOY.sha ? `${GITHUB_URL}/commit/${DEPLOY.sha}` : `${GITHUB_URL}/commits/main`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 font-mono text-[13px] font-medium text-fg-2 hover:text-accent"
        >
          {DEPLOY_SHORT}
          {hasUpdate && <Badge tone="red">{tt('hasUpdate')}</Badge>}
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </SysRow>
      <SysRow
        id="checkUpdate"
        label={tt('checkUpdate')}
        hint={<span aria-live="polite">{statusNode}</span>}
        extra={
          listed.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setListOpen((v) => !v)}
                aria-expanded={listOpen}
                className="inline-flex items-center gap-1 text-xs font-medium text-fg-2 transition-colors hover:text-fg cursor-pointer"
              >
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', listOpen && 'rotate-180')} />
                {listOpen ? tt('hideCommits') : hasUpdate ? tt('showCommits') : tt('showRecentCommits')}
                <span className="font-mono text-fg-3">· {listed.length}</span>
              </button>
              <AnimatePresence initial={false}>
                {listOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="mt-2.5 max-h-80 overflow-y-auto rounded-xl border border-line bg-surface-2/60">
                      <CommitList commits={listed} lang={lang} />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )
        }
      >
        {ok && ok.relation !== 'latest' && (
          <a
            href={
              hasUpdate && DEPLOY.sha
                ? `${GITHUB_URL}/compare/${DEPLOY.sha}...main`
                : `${GITHUB_URL}/commits/main`
            }
            target="_blank"
            rel="noreferrer"
          >
            <Button variant="soft" size="sm" tabIndex={-1}>
              <ExternalLink className="h-3.5 w-3.5" />
              {hasUpdate ? tt('viewChanges') : tt('viewCommits')}
            </Button>
          </a>
        )}
        <Button variant="secondary" size="sm" disabled={state.status === 'checking'} onClick={onCheck}>
          {state.status === 'checking' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {tt('checkUpdate')}
        </Button>
      </SysRow>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* 运行环境                                                            */
/* ------------------------------------------------------------------ */

export interface RuntimeInfo {
  d1: boolean
  kv: boolean
  r2: boolean
  /** null 表示无法判断（运行环境接口不可用时） */
  ai: boolean | null
  cfEmail: boolean
  resend: boolean
  sendflare: boolean
  storageType: string
  domains: string[]
}

/** 优先读取 /setting/runtime；接口不可用时由设置数据推断（设置能加载说明 D1 与 KV 可用） */
export function useRuntimeInfo(enabled: boolean, setting: SettingData | null) {
  const [info, setInfo] = useState<RuntimeInfo | null>(null)
  const [fallback, setFallback] = useState(false)
  useEffect(() => {
    if (!enabled || !setting) return
    const controller = new AbortController()
    http
      .get<RuntimeInfo>('/setting/runtime', undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setFallback(false)
        setInfo(data)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        const s = setting
        setFallback(true)
        setInfo({
          d1: true,
          kv: true,
          r2: Boolean(s.hasR2),
          ai: null,
          cfEmail: Boolean(s.hasCfEmail),
          resend: Object.keys(s.resendTokens || {}).length > 0,
          sendflare: (s.domainList || []).some(d => !!s.sendflareTokens?.[d.replace(/^@/, '')]),
          storageType: s.storageType || '',
          domains: (s.domainList || []).map((d) => d.replace(/^@/, '')),
        })
      })
    return () => controller.abort()
  }, [enabled, setting])

  return { info, fallback }
}

function BindingStatus({ on, tt, onText, offText }: { on: boolean | null | undefined; tt: Tt; onText?: string; offText?: string }) {
  if (on === undefined) return <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-3" />
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs',
        on === null ? 'text-fg-3' : on ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
      )}
    >
      <span
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          on === null ? 'bg-fg-3/50' : on ? 'bg-emerald-500' : 'bg-amber-500'
        )}
      />
      {on === null ? tt('unknown') : on ? onText || tt('bound') : offText || tt('unbound')}
    </span>
  )
}

export function RuntimeRows({ info, fallback, tt }: { info: RuntimeInfo | null; fallback: boolean; tt: Tt }) {
  const v = <K extends keyof RuntimeInfo>(k: K) => (info ? info[k] : undefined)
  const sendOk = info ? info.cfEmail || info.resend || !!info.sendflare : undefined
  return (
    <>
      {fallback && (
        <div className="border-b border-line bg-amber-500/8 px-5 py-2 text-[11.5px] text-amber-600 dark:text-amber-300">
          {tt('runtimeFallback')}
        </div>
      )}
      <SysRow id="runtime-d1" label={tt('runtimeD1')} hint={tt('runtimeD1Hint')}>
        <BindingStatus on={v('d1')} tt={tt} />
      </SysRow>
      <SysRow id="runtime-kv" label={tt('runtimeKv')} hint={tt('runtimeKvHint')}>
        <BindingStatus on={v('kv')} tt={tt} />
      </SysRow>
      <SysRow id="runtime-r2" label={tt('runtimeR2')} hint={tt('runtimeR2Hint')}>
        {info?.storageType && (
          <Badge tone="blue">{fmt(tt('runtimeStorageInUse'), { type: info.storageType })}</Badge>
        )}
        <BindingStatus on={v('r2')} tt={tt} />
      </SysRow>
      <SysRow id="runtime-ai" label={tt('runtimeAi')} hint={tt('runtimeAiHint')}>
        <BindingStatus on={v('ai')} tt={tt} />
      </SysRow>
      <SysRow id="runtime-send" label={tt('runtimeSend')} hint={tt('runtimeSendHint')}>
        {info?.sendflare && <Badge tone="green">Sendflare</Badge>}
        {info?.cfEmail && <Badge tone="violet">Cloudflare Email</Badge>}
        {info?.resend && <Badge tone="blue">Resend</Badge>}
        <BindingStatus on={sendOk} tt={tt} onText={tt('enabled')} offText={tt('notConfigured')} />
      </SysRow>
      <SysRow
        id="runtime-domains"
        label={tt('runtimeDomains')}
        hint={tt('runtimeDomainsHint')}
        extra={
          info && (
            <div className="flex flex-wrap gap-1.5">
              {info.domains.length > 0 ? (
                info.domains.map((d) => (
                  <span
                    key={d}
                    className="inline-flex items-center rounded-full border border-line bg-surface-2/70 px-2.5 py-0.5 font-mono text-[11.5px] text-fg-2"
                  >
                    @{d}
                  </span>
                ))
              ) : (
                <span className="text-xs text-amber-600 dark:text-amber-400">{tt('noDomains')}</span>
              )}
            </div>
          )
        }
      >
        {info ? (
          <Badge tone="gray">{info.domains.length}</Badge>
        ) : (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-3" />
        )}
      </SysRow>
    </>
  )
}
