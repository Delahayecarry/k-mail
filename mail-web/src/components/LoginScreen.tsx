import React, { useCallback, useEffect, useState } from 'react'
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
} from 'motion/react'
import {
  ArrowRight,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react'
import { toast } from 'sonner'
import { toastCopied } from '@/lib/toast'
import { api, ApiError, personalPasskeys, type WebsiteConfig } from '@/lib/api'
import { useTheme } from '@/lib/theme'
import { getText, type Lang } from '@/lib/i18n'
import { cn, copyToClipboard } from '@/lib/utils'
import { loginCardStyle } from '@/lib/login-card'
import { BrandLogo } from '@/components/BrandLogo'
import { authText } from '@/components/auth/texts'
import {
  EmailField,
  fieldClass,
  fieldIconClass,
  fieldInputClass,
  toFullEmail,
  useLoginDomain,
} from '@/components/auth/fields'
import { cvtR2Url, getEmailName, isEmail, isVerifyRequired } from '@/components/auth/verify'
import { useTurnstileGate } from '@/components/auth/useTurnstileGate'
import {
  consumeOAuthCallback,
  getEnabledProviders,
  getOAuthRedirectUri,
  startOAuth,
} from '@/components/auth/oauth'
import { GithubIcon, GoogleIcon, OAuthButtons } from '@/components/auth/OAuthButtons'
import { OAuthBindDialog } from '@/components/auth/OAuthBindDialog'
import { loginWithPasskey, passkeyAvailability } from '@/components/auth/passkeys'

export interface LoginScreenProps {
  config: WebsiteConfig
  lang: Lang
  onToggleLang: () => void
  onAuthenticated: (token: string) => void
  /** 后台预览：不处理第三方登录回调 */
  preview?: boolean
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]
const PROJECT_URL = 'https://github.com/james-6-23/k-mail'

function CloudflareLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="#F38020"
        d="M16.493 17.4c.135-.52.08-.983-.161-1.338-.215-.328-.592-.519-1.05-.519l-8.663-.109a.148.148 0 0 1-.135-.082c-.027-.054-.027-.109-.027-.163.027-.082.108-.164.189-.164l8.744-.11c1.05-.054 2.153-.9 2.556-1.937l.511-1.31c.027-.055.027-.11.027-.164C17.92 8.91 15.66 7 12.942 7c-2.503 0-4.628 1.638-5.381 3.903a2.432 2.432 0 0 0-1.803-.491c-1.21.109-2.153 1.092-2.287 2.32-.027.328 0 .628.054.9C1.56 13.688 0 15.326 0 17.319c0 .19.027.355.027.545 0 .082.08.137.161.137h15.983c.08 0 .188-.055.215-.164l.107-.437Z"
      />
      <path
        fill="#FCAD32"
        d="M19.238 11.75h-.242c-.054 0-.108.054-.135.109l-.35 1.2c-.134.52-.08.983.162 1.338.215.328.592.518 1.05.518l1.855.11c.054 0 .108.027.135.082.027.054.027.109.027.163-.027.082-.108.164-.188.164l-1.91.11c-1.05.054-2.153.9-2.557 1.937l-.134.355c-.027.055.026.137.107.137h6.592c.081 0 .162-.055.162-.137.107-.41.188-.846.188-1.31-.027-2.62-2.153-4.777-4.762-4.777Z"
      />
    </svg>
  )
}

function OpenAILogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" className={className} aria-hidden>
      <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 0 0-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 0 1 .476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 0 1 4.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 0 1-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 0 0 5.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0 0 10.205 0a5.947 5.947 0 0 0-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 0 0 4.162 1.713z" />
    </svg>
  )
}

function VercelLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 2.2 23 21.2H1L12 2.2Z" />
    </svg>
  )
}

type DemoExtraction =
  | { kind: 'code'; code: string }
  | { kind: 'link'; hostname: string; url: string }

interface DemoMailScene {
  id: string
  sender: string
  Logo: React.ComponentType<{ className?: string }>
  logoClass: string
  tileClass: string
  mailbox: string
  subject: { zh: string; en: string }
  extraction: DemoExtraction
  latency: string
  ttl: string
}

const DEMO_SCENES: readonly DemoMailScene[] = [
  {
    id: 'github',
    sender: 'GitHub',
    Logo: GithubIcon,
    logoClass: 'h-5 w-5',
    tileClass: 'bg-[#24292F] text-white ring-1 ring-black/10 dark:bg-white dark:text-[#24292F] dark:ring-white/15',
    mailbox: 'nova-fox-829',
    subject: { zh: '你的 GitHub 登录验证码', en: 'Your GitHub sign-in verification code' },
    extraction: { kind: 'code', code: '482913' },
    latency: '0.16s',
    ttl: '23:59',
  },
  {
    id: 'vercel',
    sender: 'Vercel',
    Logo: VercelLogo,
    logoClass: 'h-4.5 w-4.5',
    tileClass: 'bg-[#0A0A0A] text-white ring-1 ring-black/10 dark:bg-white dark:text-[#0A0A0A] dark:ring-white/15',
    mailbox: 'swift-ray-204',
    subject: { zh: '确认来自 macOS 的一键登录请求', en: 'Confirm your magic link sign-in from macOS' },
    extraction: {
      kind: 'link',
      hostname: 'vercel.com',
      url: 'https://vercel.com/confirm?token=vk9x_82f4m1',
    },
    latency: '0.15s',
    ttl: '23:58',
  },
  {
    id: 'cloudflare',
    sender: 'Cloudflare',
    Logo: CloudflareLogo,
    logoClass: 'h-6 w-6',
    tileClass: 'bg-white ring-1 ring-black/8 dark:bg-zinc-900 dark:ring-white/12',
    mailbox: 'echo-sky-715',
    subject: { zh: '安全验证一次性动态口令', en: 'One-time security challenge code' },
    extraction: { kind: 'code', code: '617385' },
    latency: '0.12s',
    ttl: '09:54',
  },
  {
    id: 'openai',
    sender: 'OpenAI',
    Logo: OpenAILogo,
    logoClass: 'h-5 w-5',
    tileClass: 'bg-[#10A37F] text-white ring-1 ring-emerald-700/20',
    mailbox: 'jade-mint-402',
    subject: { zh: '点击链接验证你的开发者邮箱', en: 'Verify your developer email address' },
    extraction: {
      kind: 'link',
      hostname: 'auth.openai.com',
      url: 'https://auth.openai.com/verify?ticket=oa7m_39c2e8',
    },
    latency: '0.19s',
    ttl: '59:48',
  },
  {
    id: 'google',
    sender: 'Google',
    Logo: GoogleIcon,
    logoClass: 'h-5.5 w-5.5',
    tileClass: 'bg-white ring-1 ring-black/8 dark:bg-zinc-900 dark:ring-white/12',
    mailbox: 'lumen-arc-531',
    subject: { zh: 'Google 账号安全动态验证码', en: 'Google Account security verification code' },
    extraction: { kind: 'code', code: '739204' },
    latency: '0.14s',
    ttl: '14:52',
  },
]

function errMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Auth failed'
}

/**
 * 左侧实时收信 & 验证码提取动态演示舞台
 */
function LiveInboxShowcase({
  lang,
  sampleDomain,
  reducedMotion,
}: {
  lang: Lang
  sampleDomain: string
  reducedMotion: boolean
}) {
  const t = (k: Parameters<typeof getText>[1]) => getText(lang, k)
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [copiedDemo, setCopiedDemo] = useState(false)

  useEffect(() => {
    if (paused || reducedMotion) return
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % DEMO_SCENES.length)
      setCopiedDemo(false)
    }, 3800)
    return () => window.clearInterval(timer)
  }, [paused, reducedMotion])

  const scene = DEMO_SCENES[index]
  const nextScene = DEMO_SCENES[(index + 1) % DEMO_SCENES.length]
  const SceneLogo = scene.Logo
  const NextSceneLogo = nextScene.Logo
  const fullDemoAddr = `${scene.mailbox}${sampleDomain}`

  const handleCopyDemoPayload = async () => {
    const value =
      scene.extraction.kind === 'code' ? scene.extraction.code : scene.extraction.url
    const ok = await copyToClipboard(value)
    if (ok) {
      setCopiedDemo(true)
      toastCopied(`${t('copied')}: ${value}`)
      window.setTimeout(() => setCopiedDemo(false), 1600)
    }
  }

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative w-full max-w-[460px]"
    >
      {/* 顶部动态临时邮箱地址流光胶囊 */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="glass-capsule inline-flex min-w-0 items-center gap-2 rounded-full px-3 py-1.5">
          <span className="relative flex h-2 w-2 shrink-0">
            {!reducedMotion && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            )}
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.9)]" />
          </span>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={fullDemoAddr}
              initial={reducedMotion ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -5 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              className="truncate font-mono text-[11.5px] font-medium text-fg"
            >
              {fullDemoAddr}
            </motion.span>
          </AnimatePresence>
        </div>

        <div className="glass-capsule inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] text-fg-2">
          <Clock className="h-3 w-3 text-amber-500" />
          <span className="tabular-nums">{scene.ttl}</span>
        </div>
      </div>

      {/* 3D 层叠收信卡片组 */}
      <div className="relative pt-1 pb-4">
        {/* 底层景深虚影卡片 */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-7 -bottom-0.5 h-24 rounded-2xl border border-line bg-surface/40 opacity-55 blur-[0.5px] transition-all"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-3.5 bottom-1.5 flex h-24 items-end justify-between rounded-2xl border border-line bg-surface/65 px-4 pb-2.5 opacity-80 shadow-card backdrop-blur-md"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-3">
            <span
              className={cn(
                'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px]',
                nextScene.tileClass
              )}
            >
              <NextSceneLogo className="h-2.5 w-2.5" />
            </span>
            <span>{nextScene.sender}</span>
          </span>
          <span className="font-mono text-[10.5px] text-fg-3">
            {nextScene.extraction.kind === 'link' ? 'Magic Link · Push' : 'OTP · WebSocket'}
          </span>
        </div>

        {/* 当前激活邮件主卡片 */}
        <div className="relative min-h-[162px]">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={scene.id}
              initial={
                reducedMotion
                  ? false
                  : { opacity: 0, y: -14, scale: 0.965, filter: 'blur(4px)' }
              }
              animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
              exit={
                reducedMotion
                  ? undefined
                  : { opacity: 0, y: 12, scale: 0.975, filter: 'blur(3px)' }
              }
              transition={{ type: 'spring', stiffness: 360, damping: 30, mass: 0.85 }}
              className="rc-frosted-popover relative overflow-hidden rounded-[22px] p-4.5"
            >
              {/* 顶部微弱流光扫描线 */}
              {!reducedMotion && (
                <motion.div
                  aria-hidden
                  initial={{ x: '-100%', opacity: 0.75 }}
                  animate={{ x: '200%', opacity: 0 }}
                  transition={{ duration: 1.15, ease: 'easeOut' }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent dark:via-white/10"
                />
              )}

              <div className="flex items-center gap-3">
                <motion.div
                  initial={reducedMotion ? false : { scale: 0.8, rotate: -6 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 440, damping: 24 }}
                  className={cn(
                    'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl shadow-xs',
                    scene.tileClass
                  )}
                >
                  <SceneLogo className={scene.logoClass} />
                </motion.div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-fg">
                        {scene.sender}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        <Zap className="h-2.5 w-2.5" />
                        {scene.latency}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-fg-3">
                      {lang === 'zh' ? '刚刚' : 'Just now'}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[12.5px] text-fg-2">
                    {scene.subject[lang]}
                  </div>
                </div>
              </div>

              {/* 验证码 / 验证链接智能高光提取框（统一 56px 高度，切换零跳动） */}
              <motion.button
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.01 }}
                whileTap={reducedMotion ? undefined : { scale: 0.985 }}
                onClick={handleCopyDemoPayload}
                title={
                  scene.extraction.kind === 'code'
                    ? t('clickToCopyCode')
                    : scene.extraction.url
                }
                className="group/otp mt-3.5 flex h-[56px] w-full items-center justify-between gap-3 rounded-2xl border border-accent/25 bg-accent-soft/85 px-3.5 text-left transition-colors hover:border-accent/55 cursor-pointer"
              >
                {scene.extraction.kind === 'code' ? (
                  <>
                    <span className="flex items-center gap-2.5 text-xs font-semibold text-accent-ink">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface text-accent shadow-xs">
                        <KeyRound className="h-3.5 w-3.5" />
                      </span>
                      <span>{t('codeLabel')}</span>
                      <span className="rounded-md bg-accent/12 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-accent">
                        OTP
                      </span>
                    </span>

                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex font-mono text-[20px] font-bold tracking-[0.18em] text-fg">
                        {scene.extraction.code.split('').map((digit, dIdx) => (
                          <motion.span
                            key={`${scene.id}-${dIdx}`}
                            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{
                              delay: 0.08 + dIdx * 0.038,
                              type: 'spring',
                              stiffness: 500,
                              damping: 28,
                            }}
                          >
                            {digit}
                          </motion.span>
                        ))}
                      </span>

                      <span
                        className={cn(
                          'inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors',
                          copiedDemo
                            ? 'bg-emerald-500/18 text-emerald-500'
                            : 'bg-surface/90 text-fg-2 group-hover/otp:bg-accent group-hover/otp:text-white'
                        )}
                      >
                        {copiedDemo ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface text-accent shadow-xs">
                        <Link2 className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="shrink-0 text-[11.5px] font-semibold leading-4 text-accent-ink">
                            {t('verifyLinkLabel')}
                          </span>
                          <span className="shrink-0 rounded-md border border-accent/20 bg-surface/85 px-1.5 py-px font-mono text-[10px] font-medium leading-3.5 text-accent">
                            {scene.extraction.hostname}
                          </span>
                        </div>
                        <motion.span
                          initial={reducedMotion ? false : { opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: 0.1, duration: 0.25, ease: EASE_OUT_EXPO }}
                          className="mt-0.5 block truncate font-mono text-[11px] leading-4 text-fg-2"
                        >
                          {scene.extraction.url}
                        </motion.span>
                      </div>
                    </div>

                    <span
                      className={cn(
                        'inline-flex h-7 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11.5px] font-medium transition-colors',
                        copiedDemo
                          ? 'bg-emerald-500/18 text-emerald-600 dark:text-emerald-400'
                          : 'bg-accent text-white shadow-xs group-hover/otp:bg-accent-hover'
                      )}
                    >
                      {copiedDemo ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>{t('copied')}</span>
                        </>
                      ) : (
                        <>
                          <span>{t('openVerifyLink')}</span>
                          <ExternalLink className="h-3 w-3" />
                        </>
                      )}
                    </span>
                  </>
                )}
              </motion.button>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* 底部场景指示器胶囊（可点击手动切换演示邮件） */}
      <div className="mt-1 flex items-center justify-center gap-1.5">
        {DEMO_SCENES.map((s, i) => {
          const active = i === index
          return (
            <button
              key={s.id}
              type="button"
              aria-label={s.sender}
              onClick={() => {
                setIndex(i)
                setCopiedDemo(false)
              }}
              className={cn(
                'h-1.5 rounded-full transition-all duration-300 cursor-pointer',
                active
                  ? 'w-6 bg-accent shadow-[0_0_8px_var(--c-accent-glow)]'
                  : 'w-1.5 bg-fg-3/35 hover:bg-fg-3/65'
              )}
            />
          )
        })}
      </div>
    </div>
  )
}

export function LoginScreen({
  config,
  lang,
  onToggleLang,
  onAuthenticated,
  preview = false,
}: LoginScreenProps) {
  const { isDark } = useTheme()
  const prefersReducedMotion = Boolean(useReducedMotion())
  const t = (k: Parameters<typeof getText>[1]) => getText(lang, k)
  const at = (k: Parameters<typeof authText>[1], v?: Record<string, string | number>) =>
    authText(lang, k, v)

  const { domains, domain, setDomain, hideDomain } = useLoginDomain(config)
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [prefix, setPrefix] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [regCode, setRegCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [verifyOpen, setVerifyOpen] = useState({
    login: !!config.loginVerifyOpen,
    register: !!config.regVerifyOpen,
  })
  const [oauthLoading, setOAuthLoading] = useState(false)
  const [passkeyLoading, setPasskeyLoading] = useState(false)
  const [bindUserId, setBindUserId] = useState<string | null>(null)

  const allowPassword = config.passwordLogin !== 1
  const allowRegister = allowPassword && config.register === 0
  const showPasskey = mode === 'login' && config.passkeyLogin !== 1
  const passkey = showPasskey && !preview ? passkeyAvailability(lang) : null
  const busy = loading || oauthLoading || passkeyLoading
  const title = config.title || 'K-Mail'
  const providers = getEnabledProviders(config)
  const backgroundUrl = cvtR2Url(config.background, config)
  const cardStyle = loginCardStyle(config.loginOpacity, isDark)

  // 壁纸加载完成后再淡入，避免图片逐行出现或闪一下
  const [bgReady, setBgReady] = useState(false)
  useEffect(() => {
    if (!backgroundUrl) return
    setBgReady(false)
    const img = new Image()
    img.onload = img.onerror = () => setBgReady(true)
    img.src = backgroundUrl
    return () => {
      img.onload = img.onerror = null
    }
  }, [backgroundUrl])

  // 登录卡片鼠标跟随光学聚光灯
  const mouseX = useMotionValue(-300)
  const mouseY = useMotionValue(-300)
  const spotlightBg = useMotionTemplate`radial-gradient(340px circle at ${mouseX}px ${mouseY}px, var(--c-accent-tint), transparent 75%)`

  const handleCardPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (prefersReducedMotion) return
      const rect = e.currentTarget.getBoundingClientRect()
      mouseX.set(e.clientX - rect.left)
      mouseY.set(e.clientY - rect.top)
    },
    [mouseX, mouseY, prefersReducedMotion]
  )

  const handleCardPointerLeave = useCallback(() => {
    mouseX.set(-300)
    mouseY.set(-300)
  }, [mouseX, mouseY])

  const requiresVerification = mode === 'login'
    ? isVerifyRequired(config.loginVerify, verifyOpen.login)
    : isVerifyRequired(config.registerVerify, verifyOpen.register)
  const gate = useTurnstileGate({
    siteKey: config.siteKey,
    lang,
    scope: !preview && allowPassword && !bindUserId && !oauthLoading && requiresVerification ? mode : null,
  })

  useEffect(() => {
    setVerifyOpen({
      login: !!config.loginVerifyOpen,
      register: !!config.regVerifyOpen,
    })
  }, [config.loginVerifyOpen, config.regVerifyOpen])

  useEffect(() => {
    if (preview) return
    const cb = consumeOAuthCallback()
    if (!cb) return
    setOAuthLoading(true)
    api
      .oauthLogin(cb.provider, cb.code, getOAuthRedirectUri())
      .then((data) => {
        if (!data.token) {
          setBindUserId(data.userInfo.oauthUserId)
          setOAuthLoading(false)
          toast.warning(at('oauthBindHint'), { duration: 4000 })
          return
        }
        onAuthenticated(data.token)
      })
      .catch((err) => {
        setOAuthLoading(false)
        toast.error(errMessage(err))
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function submitPasskey() {
    if (busy || !passkey?.available) return
    setPasskeyLoading(true)
    const token = localStorage.getItem('token')
    const unchanged = () => token === localStorage.getItem('token')
    try {
      const nextToken = await loginWithPasskey(lang, personalPasskeys, unchanged)
      if (nextToken && unchanged()) onAuthenticated(nextToken)
    } catch (error) {
      if (unchanged()) toast.error(errMessage(error))
    } finally {
      setPasskeyLoading(false)
    }
  }

  async function submitLogin() {
    const input = prefix.trim()
    if (!input) {
      toast.error(at('emptyEmail'))
      return
    }
    const email = toFullEmail(input, domain, hideDomain)
    if (!isEmail(email)) {
      toast.error(at('notEmail'))
      return
    }
    if (!password) {
      toast.error(at('emptyPwd'))
      return
    }
    const token = gate.token
    setLoading(true)
    try {
      const res = await api.login(email, password, token)
      onAuthenticated(res.token)
    } catch (err) {
      toast.error(errMessage(err))
      const code = err instanceof ApiError ? err.code : undefined
      if (code === 400) setVerifyOpen((v) => ({ ...v, login: true }))
      // 按次数验证时，失败的密码尝试也会占用额度。下一次提交前同步该 IP 的最新状态。
      if (!token && code === 501 && config.loginVerify === 2) {
        const latest = await api.getWebsiteConfig().catch(() => null)
        if (latest?.loginVerifyOpen) setVerifyOpen(v => ({ ...v, login: true }))
      }
      if (token) gate.reset()
    } finally {
      setLoading(false)
    }
  }

  async function submitRegister() {
    const input = prefix.trim()
    if (!input) {
      toast.error(at('emptyEmail'))
      return
    }
    const minPrefix = config.minEmailPrefix ?? 0
    if (getEmailName(input).length < minPrefix) {
      toast.error(at('minEmailPrefix', { n: minPrefix }))
      return
    }
    const email = toFullEmail(input, domain, hideDomain)
    if (!isEmail(email)) {
      toast.error(at('notEmail'))
      return
    }
    if (!password) {
      toast.error(at('emptyPwd'))
      return
    }
    if (password.length < 6) {
      toast.error(at('pwdLength'))
      return
    }
    if (password !== confirmPwd) {
      toast.error(at('confirmPwdFail'))
      return
    }
    if (config.regKey === 0 && !regCode.trim()) {
      toast.error(at('emptyRegKey'))
      return
    }
    const token = gate.token
    setLoading(true)
    try {
      const res = await api.register({
        email,
        password,
        token,
        code: regCode.trim() || undefined,
      })
      setVerifyOpen((v) => ({ ...v, register: !!res?.regVerifyOpen }))
      toast.success(at('regSuccess'))
      setConfirmPwd('')
      setRegCode('')
      setMode('login')
    } catch (err) {
      toast.error(errMessage(err))
      const code = err instanceof ApiError ? err.code : undefined
      if (code === 400) setVerifyOpen((v) => ({ ...v, register: true }))
      if (token) gate.reset()
      setLoading(false)
      return
    }

    if (isVerifyRequired(config.loginVerify, verifyOpen.login)) {
      setLoading(false)
      return
    }
    try {
      const res = await api.login(email, password)
      onAuthenticated(res.token)
    } catch (err) {
      toast.error(errMessage(err))
      if (err instanceof ApiError && err.code === 400) {
        setVerifyOpen((v) => ({ ...v, login: true }))
      }
    } finally {
      setLoading(false)
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || preview || !allowPassword || bindUserId || !gate.ready) return
    void (mode === 'login' ? submitLogin() : submitRegister())
  }

  const features = [
    {
      icon: Zap,
      title: t('feature1Title'),
      desc: t('feature1Desc'),
      squircle: 'bg-gradient-to-b from-[#34D399] to-[#059669]',
    },
    {
      icon: ShieldCheck,
      title: t('feature2Title'),
      desc: t('feature2Desc'),
      squircle: 'bg-gradient-to-b from-[#7C7AFF] to-[#4F46E5]',
    },
    {
      icon: Clock,
      title: t('feature3Title'),
      desc: t('feature3Desc'),
      squircle: 'bg-gradient-to-b from-[#FBBF24] to-[#D97706]',
    },
  ]

  const formBody = (
    <>
      {allowRegister && (
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="relative mb-5 grid grid-cols-2 rounded-full border border-line bg-surface-2/80 p-1"
        >
          {(['login', 'register'] as const).map((tab) => {
            const active = mode === tab
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={busy}
                onClick={() => setMode(tab)}
                className={cn(
                  'relative z-10 h-8.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer select-none',
                  active ? 'font-semibold text-fg' : 'text-fg-3 hover:text-fg'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="kmail-login-tab-pill"
                    transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                    className="absolute inset-0 -z-10 rounded-full bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.1),inset_0_1px_0_rgba(255,255,255,0.6)] dark:bg-white/14 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_2px_6px_rgba(0,0,0,0.4)]"
                  />
                )}
                <span>{tab === 'login' ? t('signIn') : t('signUp')}</span>
              </button>
            )
          })}
        </div>
      )}

      {allowPassword && <form onSubmit={handleSubmit} className="space-y-3">
        <EmailField
          value={prefix}
          onChange={setPrefix}
          domain={domain}
          onDomainChange={setDomain}
          domains={domains}
          hideDomain={hideDomain}
          placeholder={hideDomain ? at('emailAccount') : t('emailPrefix')}
          selectDomainLabel={t('selectDomain')}
        />

        <div className={fieldClass}>
          <div className={fieldIconClass}>
            <Lock className="h-4 w-4" />
          </div>
          <input
            type={showPwd ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t('password')}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            className={fieldInputClass}
          />
          <button
            type="button"
            onClick={() => setShowPwd((v) => !v)}
            tabIndex={-1}
            aria-label={showPwd ? 'Hide password' : 'Show password'}
            className="flex h-full items-center px-3.5 text-fg-3 transition-colors hover:text-fg cursor-pointer"
          >
            {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>

        <AnimatePresence initial={false}>
          {mode === 'register' && (
            <motion.div
              key="register-fields"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              className="overflow-hidden"
            >
              <div className="space-y-3 pt-0.5">
                <div className={fieldClass}>
                  <div className={fieldIconClass}>
                    <Lock className="h-4 w-4" />
                  </div>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    placeholder={t('confirmPassword')}
                    autoComplete="new-password"
                    className={fieldInputClass}
                  />
                </div>

                {(config.regKey === 0 || config.regKey === 2) && (
                  <div className={fieldClass}>
                    <div className={fieldIconClass}>
                      <KeyRound className="h-4 w-4" />
                    </div>
                    <input
                      value={regCode}
                      onChange={(e) => setRegCode(e.target.value)}
                      placeholder={
                        config.regKey === 0 ? at('regKey') : at('regKeyOptional')
                      }
                      className={fieldInputClass}
                    />
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {gate.widget && <div className="pt-1">{gate.widget}</div>}

        {/* 带流光扫过光泽的主提交按钮 */}
        <motion.button
          type="submit"
          whileHover={prefersReducedMotion ? undefined : { scale: 1.008 }}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
          disabled={busy || !gate.ready}
          title={!gate.ready ? at('botVerify') : undefined}
          className="group/btn relative mt-3 flex h-11 w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.32),0_6px_20px_-4px_var(--c-accent-glow)] transition-colors hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-55 cursor-pointer"
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent opacity-0 transition-all duration-700 group-hover/btn:left-[120%] group-hover/btn:opacity-100"
          />
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              <span>{mode === 'login' ? t('signIn') : t('signUp')}</span>
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover/btn:translate-x-0.5" />
            </>
          )}
        </motion.button>
      </form>}

      {showPasskey && (
        <div className={allowPassword ? 'mt-3' : undefined}>
          <button
            type="button"
            disabled={busy || passkey?.available === false}
            onClick={submitPasskey}
            className={cn(
              'flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-60',
              allowPassword
                ? 'border-line-strong bg-surface text-fg hover:border-accent/40 hover:bg-surface-2'
                : 'border-transparent bg-accent text-white hover:bg-accent-hover'
            )}
          >
            {passkeyLoading ? <Loader2 className="size-4 animate-spin" /> :
              <Fingerprint className={cn('size-4.5', allowPassword && 'text-accent-ink')} />}
            {lang === 'zh' ? '使用 Passkey 登录' : 'Sign in with a passkey'}
          </button>
          {passkey?.hint && <p className="mt-2 text-xs text-fg-2">{passkey.hint}</p>}
        </div>
      )}

      <OAuthButtons
        providers={providers}
        onSelect={(p) => { if (!preview) startOAuth(p, config) }}
        label={at('orContinueWith')}
        disabled={busy}
      />
    </>
  )

  const toolbar = (
    <motion.button
      type="button"
      whileHover={prefersReducedMotion ? undefined : { scale: 1.05 }}
      whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
      onClick={onToggleLang}
      title={lang === 'zh' ? 'Switch to English' : '切换为中文'}
      aria-label={lang === 'zh' ? 'Switch to English' : '切换为中文'}
      className="glass-capsule inline-flex h-9 w-9 items-center justify-center rounded-full text-fg-2 transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 cursor-pointer"
    >
      <svg viewBox="0 0 22 22" className="h-[18px] w-[18px]" fill="none" aria-hidden>
        {/* 后景角标块 */}
        <rect
          x="2"
          y="2"
          width="11.5"
          height="11.5"
          rx="3"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeOpacity="0.55"
        />
        <text
          x="7.75"
          y="10.4"
          textAnchor="middle"
          fill="currentColor"
          fillOpacity="0.65"
          fontSize="7.4"
          fontWeight="700"
          fontFamily="var(--font-sans)"
        >
          {lang === 'zh' ? 'E' : '中'}
        </text>

        {/* 前景激活语言块 */}
        <rect
          x="8.5"
          y="8.5"
          width="11.5"
          height="11.5"
          rx="3"
          fill="currentColor"
        />
        <text
          x="14.25"
          y="17"
          textAnchor="middle"
          fill="var(--c-surface-solid)"
          fontSize="7.4"
          fontWeight="700"
          fontFamily="var(--font-sans)"
        >
          {lang === 'zh' ? '中' : 'E'}
        </text>
      </svg>
    </motion.button>
  )

  const authGlassCard = (
    <motion.div
      layout="position"
      onPointerMove={handleCardPointerMove}
      onPointerLeave={handleCardPointerLeave}
      className={cn(
        'group/card relative w-full max-w-[424px]',
        backgroundUrl
          ? // 壁纸模式：单层磨砂卡片，不再套外框（外框在深色照片上会变成一圈灰边）
            'rounded-[26px] shadow-[0_32px_80px_-24px_rgba(0,0,0,0.6)]'
          : 'rounded-[28px] border border-white/45 bg-white/30 p-1.5 shadow-[0_24px_64px_-16px_rgba(15,23,42,0.16)] backdrop-blur-2xl dark:border-white/10 dark:bg-white/[0.03] dark:shadow-[0_28px_72px_-16px_rgba(0,0,0,0.68)]'
      )}
    >
      {/* 鼠标跟随聚光灯边框折射层（壁纸模式没有外框，不显示） */}
      {!backgroundUrl && (
        <motion.div
          aria-hidden
          style={{ background: spotlightBg }}
          className="pointer-events-none absolute inset-0 rounded-[28px] opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
        />
      )}

      <div
        style={backgroundUrl ? cardStyle : undefined}
        className={cn(
          'relative overflow-hidden p-6 sm:p-7',
          backgroundUrl
            ? 'rounded-[26px] border border-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:border-white/12 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
            : 'rounded-[22px] rc-frosted-popover'
        )}
      >
        {/* 卡片顶部品牌迎宾区 */}
        <div className="mb-6 flex items-center justify-between gap-3">
          <div>
            <div
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border border-accent/20 px-2.5 py-0.5 text-[11px] font-medium text-accent-ink',
                // 壁纸模式下卡片可能很透，标签用实底保证可读
                backgroundUrl ? 'bg-white/85 dark:bg-white/10' : 'bg-accent-soft'
              )}
            >
              <Sparkles className="h-3 w-3" />
              <span>{title}</span>
            </div>
            <h1 className="mt-2.5 text-[22px] font-bold tracking-tight text-fg">
              {t('welcomeTitle')} {title}
            </h1>
            <p className={cn('mt-0.5 text-[13px]', backgroundUrl ? 'text-fg/75' : 'text-fg-3')}>{t('welcomeDesc')}</p>
          </div>

          <BrandLogo className="h-11 w-11 rounded-2xl" />
        </div>

        {formBody}
      </div>
    </motion.div>
  )

  const overlays = (
    <>
      <AnimatePresence>
        {oauthLoading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-canvas/80 backdrop-blur-sm"
          >
            <Loader2 className="h-6 w-6 animate-spin text-accent" />
            <span className="text-[13px] text-fg-2">{at('oauthSigningIn')}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {bindUserId && (
        <OAuthBindDialog
          open={!!bindUserId}
          onOpenChange={(open) => !open && setBindUserId(null)}
          oauthUserId={bindUserId}
          config={config}
          lang={lang}
          onAuthenticated={onAuthenticated}
        />
      )}

      {config.projectLink && (
        <a
          href={PROJECT_URL}
          target="_blank"
          rel="noreferrer"
          aria-label={at('projectLink')}
          title={at('projectLink')}
          className="glass-capsule fixed bottom-3.5 right-3.5 z-30 flex h-9 w-9 items-center justify-center rounded-full text-accent transition-transform hover:scale-105"
        >
          <GithubIcon className="h-[18px] w-[18px]" />
        </a>
      )}
    </>
  )

  /* ======================= 自定义背景壁纸模式 ======================= */
  if (backgroundUrl) {
    return (
      <div className="app-frame relative flex h-full w-full overflow-hidden bg-[#0b0d14]">
        {/* 壁纸：加载完成后淡入并轻微收缩，营造景深 */}
        <motion.div
          aria-hidden
          className="absolute inset-0 bg-cover bg-center bg-no-repeat"
          style={{ backgroundImage: `url("${backgroundUrl}")` }}
          initial={false}
          animate={bgReady ? { opacity: 1, scale: 1 } : { opacity: 0, scale: prefersReducedMotion ? 1 : 1.05 }}
          transition={{ duration: prefersReducedMotion ? 0 : 1.1, ease: EASE_OUT_EXPO }}
        />
        {/* 暗角 + 渐变遮罩：任何壁纸上标题和卡片都清楚 */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.42)_100%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-black/30 lg:bg-gradient-to-r lg:from-black/55 lg:via-black/15 lg:to-black/35"
        />

        <main className="relative z-10 flex min-w-0 flex-1 flex-col overflow-y-auto">
          <header className="flex shrink-0 items-center justify-between px-5 py-4 sm:px-9">
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
              className="glass-capsule inline-flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5"
            >
              <BrandLogo className="h-7 w-7 rounded-full" />
              <span className="text-sm font-semibold tracking-tight text-fg">{title}</span>
            </motion.div>
            {toolbar}
          </header>

          <div className="mx-auto grid w-full max-w-[1180px] flex-1 grid-cols-1 items-center gap-10 px-5 pb-10 pt-2 sm:px-9 lg:grid-cols-[1fr_424px] lg:gap-16">
            {/* 左栏：压在壁纸上的标题与特性，白字配阴影 */}
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1, ease: EASE_OUT_EXPO }}
              className="hidden text-white lg:block"
            >
              <h2 className="max-w-[560px] text-[42px] font-extrabold leading-[1.12] tracking-tight [text-shadow:0_2px_24px_rgba(0,0,0,0.45)] xl:text-[48px]">
                {t('heroTitle')}
              </h2>
              <p className="mt-4 max-w-[480px] text-[15px] leading-relaxed text-white/80 [text-wrap:pretty] [text-shadow:0_1px_12px_rgba(0,0,0,0.5)]">
                {t('heroDesc')}
              </p>
              <div className="mt-7 flex flex-wrap gap-2.5">
                {features.map(({ icon: Icon, title: ft, squircle }) => (
                  <span
                    key={ft}
                    className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 py-1.5 pl-1.5 pr-3.5 text-[12.5px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-md"
                  >
                    <span className={cn('rc-squircle h-6 w-6 rounded-full', squircle)}>
                      <Icon className="h-3 w-3 text-white" />
                    </span>
                    {ft}
                  </span>
                ))}
              </div>
            </motion.div>

            {/* 右栏：登录卡片 */}
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
              className="flex w-full flex-col items-center"
            >
              {authGlassCard}
              <p className="mt-5 w-full max-w-[424px] text-center text-xs text-white/75 [text-shadow:0_1px_8px_rgba(0,0,0,0.6)]">
                {t('loginFooter')}
              </p>
            </motion.div>
          </div>
        </main>
        {overlays}
      </div>
    )
  }

  /* ======================= 一体式极光流体光学登录舞台 ======================= */
  return (
    <div className="app-frame relative flex h-full w-full flex-col overflow-hidden">
      {/* 1. 动态呼吸极光球场 + 渐隐精密光学点阵网格 */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <motion.div
          animate={
            prefersReducedMotion
              ? undefined
              : {
                  x: [0, 36, -18, 0],
                  y: [0, -28, 22, 0],
                  scale: [1, 1.08, 0.95, 1],
                }
          }
          transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -left-24 -top-24 h-[460px] w-[460px] rounded-full opacity-55 blur-[95px] dark:opacity-40"
          style={{ background: 'var(--c-accent-glow)' }}
        />
        <motion.div
          animate={
            prefersReducedMotion
              ? undefined
              : {
                  x: [0, -40, 24, 0],
                  y: [0, 32, -20, 0],
                  scale: [1, 0.94, 1.1, 1],
                }
          }
          transition={{ duration: 19, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -bottom-32 -right-20 h-[500px] w-[500px] rounded-full bg-sky-400/25 blur-[110px] dark:bg-indigo-500/20"
        />

        {/* 精密点阵网格（中心清晰，向四周丝滑消隐） */}
        <div
          className="absolute inset-0 opacity-[0.38] dark:opacity-[0.22]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, var(--c-line-strong) 1px, transparent 0)',
            backgroundSize: '26px 26px',
            maskImage:
              'radial-gradient(ellipse 75% 70% at 50% 48%, #000 30%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 75% 70% at 50% 48%, #000 30%, transparent 100%)',
          }}
        />
      </div>

      {/* 2. 顶部悬浮品牌与外观控制栏 */}
      <header className="relative z-20 flex shrink-0 items-center justify-between px-5 py-4 sm:px-9">
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
          className="flex items-center gap-2.5"
        >
          <BrandLogo className="h-9.5 w-9.5 rounded-xl" />
          <span className="text-[17px] font-bold tracking-tight text-fg">{title}</span>
        </motion.div>

        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, x: 12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
        >
          {toolbar}
        </motion.div>
      </header>

      {/* 3. 居中双栏互动主舞台 */}
      <main className="relative z-10 flex min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-[1100px] grid-cols-1 items-center gap-10 px-5 pb-10 pt-2 sm:px-9 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14">
          {/* 左栏：产品价值标题 + 实时收信验证码动态舞台 + Bento 特性卡 */}
          <div className="hidden flex-col justify-center lg:flex">
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
            >
              <div className="mb-3.5 inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface/75 px-3 py-1 text-xs font-medium text-fg-2 shadow-xs backdrop-blur-md">
                <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_6px_var(--c-accent)]" />
                <span>Cloudflare Edge · Durable Objects WebSocket</span>
              </div>

              <h2 className="text-[40px] font-extrabold leading-[1.14] tracking-tight text-fg xl:text-[44px]">
                {t('heroTitle')}
              </h2>
              <p className="mt-3.5 max-w-[450px] text-[14.5px] leading-relaxed text-fg-2">
                {t('heroDesc')}
              </p>
            </motion.div>

            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.08, ease: EASE_OUT_EXPO }}
              className="mt-7"
            >
              <LiveInboxShowcase
                lang={lang}
                sampleDomain={domains[0] || '@••••••'}
                reducedMotion={prefersReducedMotion}
              />
            </motion.div>

            {/* 底部三联毛玻璃 Bento 特性胶囊 */}
            <div className="mt-6 grid max-w-[460px] grid-cols-3 gap-2.5">
              {features.map(({ icon: Icon, title: ft, desc, squircle }, idx) => (
                <motion.div
                  key={ft}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.45,
                    delay: 0.16 + idx * 0.06,
                    ease: EASE_OUT_EXPO,
                  }}
                  whileHover={prefersReducedMotion ? undefined : { y: -3 }}
                  className="surface-card rounded-2xl p-3 transition-shadow hover:shadow-pop"
                >
                  <span className={cn('rc-squircle h-7 w-7 rounded-[8px]', squircle)}>
                    <Icon className="h-3.5 w-3.5 text-white" />
                  </span>
                  <div className="mt-2 text-[12.5px] font-semibold text-fg">{ft}</div>
                  <div className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-fg-3">
                    {desc}
                  </div>
                </motion.div>
              ))}
            </div>
          </div>

          {/* 右栏：双层液态玻璃边框 + 鼠标聚光灯认证卡片 */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.52, delay: 0.06, ease: EASE_OUT_EXPO }}
            className="flex flex-col items-center justify-center lg:items-end"
          >
            {authGlassCard}
            <p className="mt-5 w-full max-w-[424px] text-center text-xs text-fg-3">
              {t('loginFooter')}
            </p>
          </motion.div>
        </div>
      </main>

      {overlays}
    </div>
  )
}
