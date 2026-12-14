import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast, Toaster } from 'sonner'
import { api, ApiError, setUnauthorizedHandler, type UserInfo, type WebsiteConfig } from '@/lib/api'
import { type Lang } from '@/lib/i18n'
import { ThemeProvider, useTheme } from '@/lib/theme'
import { syncAppearance } from '@/lib/appearance-sync'
import { clearTranslationCache } from '@/lib/translate'
import { LoginScreen } from '@/components/LoginScreen'
import { SiteNoticeHost, showSiteNotice } from '@/components/auth/SiteNotice'
import { captureReauthorization, discardOAuthCallback } from '@/components/auth/oauth'
import { MAIL_TOASTER_ID } from '@/lib/toast'
import { LinkConfirmHost } from '@/components/LinkConfirm'
import { needsRenewal } from '../../shared/session-renewal.mts'

const oauthCallback = new URLSearchParams(window.location.search).has('code')
captureReauthorization()

const Workspace = lazy(() => import('@/components/Workspace').then(m => ({ default: m.Workspace })))
const SharedInboxPage = lazy(() => import('@/components/SharedInboxPage').then(m => ({ default: m.SharedInboxPage })))

function Spinner() {
  return <div className="app-frame flex h-full w-full items-center justify-center">
    <Loader2 className="h-6 w-6 animate-spin text-accent" />
  </div>
}

function useLang() {
  const [lang, setLangState] = useState<Lang>(() => {
    const saved = localStorage.getItem('kmail_lang')
    if (saved === 'zh' || saved === 'en') return saved
    return navigator.language.startsWith('zh') ? 'zh' : 'en'
  })

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    localStorage.setItem('kmail_lang', next)
  }, [])

  return [lang, setLang] as const
}

function AppShell() {
  const { isDark } = useTheme()
  const [lang, handleChangeLang] = useLang()

  const [booting, setBooting] = useState(true)
  const [bootFailed, setBootFailed] = useState(false)
  const bootId = useRef(0)
  const appearance = useRef<ReturnType<typeof syncAppearance> | null>(null)
  const [config, setConfig] = useState<WebsiteConfig | null>(null)
  const [user, setUser] = useState<UserInfo | null>(null)

  const bootstrap = useCallback(async () => {
    const id = ++bootId.current
    clearTranslationCache()
    appearance.current?.stop()
    appearance.current = null
    setBooting(true)
    setBootFailed(false)
    try {
      const cfg = await api.getWebsiteConfig()
      if (id !== bootId.current) return
      setConfig(cfg)
      document.title = cfg.title || 'K-Mail'

      let token = localStorage.getItem('token')
      if (token) {
        try {
          // 只在工作台挂载前续期，避免打断编辑、通行密钥签名或 OAuth 重新授权。
          if (needsRenewal(token) && !oauthCallback) {
            const renewed = await api.refreshSession()
            if (id !== bootId.current || token !== localStorage.getItem('token')) return
            if (renewed?.token) {
              token = renewed.token
              localStorage.setItem('token', token)
            }
          }
          const info = await api.getUserInfo()
          const current = () => id === bootId.current && token === localStorage.getItem('token')
          if (!current()) return
          appearance.current = syncAppearance(info, current, api.saveAppearance, () => {
            const lang = localStorage.getItem('kmail_lang') || navigator.language
            toast.warning(lang.startsWith('zh') ? '外观已在本机生效，未能同步到账号。' : 'Appearance applied locally. Could not sync to your account.',
              { id: 'appearance-sync-error' })
          })
          setUser(info)
        } catch (error) {
          if (id !== bootId.current) return
          if (!(error instanceof ApiError && error.code === 401)) throw error
          setUser(null)
        }
      } else {
        setUser(null)
      }
    } catch (err) {
      if (id === bootId.current) setBootFailed(true)
      console.error('Bootstrap failed:', err)
    } finally {
      if (id === bootId.current) setBooting(false)
    }
  }, [])

  const refreshConfig = useCallback(async () => {
    const id = bootId.current
    try {
      const cfg = await api.getWebsiteConfig()
      if (id !== bootId.current) return
      setConfig(cfg)
      document.title = cfg.title || 'K-Mail'
    } catch (err) {
      console.error('Refresh config failed:', err)
    }
  }, [])

  // 登录态变化时重新获取配置，避免登录页沿用工作台的全量域名。
  const reloadSession = useCallback(() => {
    setUser(null)
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    setUnauthorizedHandler(reloadSession)
    void bootstrap()
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== 'token' && event.key !== null)) return
      reloadSession()
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void bootstrap()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      bootId.current++
      appearance.current?.stop()
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [bootstrap, reloadSession])

  const noticePendingRef = useRef(false)
  useEffect(() => {
    if (!noticePendingRef.current || !user || !config) return
    noticePendingRef.current = false
    showSiteNotice(config)
  }, [user, config])

  useEffect(() => {
    if (!booting && user) discardOAuthCallback()
  }, [booting, user])

  const handleAuthenticated = async (token: string) => {
    localStorage.setItem('token', token)
    noticePendingRef.current = true
    await bootstrap()
  }

  const handleLogout = async () => {
    const token = localStorage.getItem('token')
    try {
      // 注销账户已撤销会话并清掉本地令牌，无需再次请求退出。
      await appearance.current?.settled()
      if (token && token === localStorage.getItem('token')) await api.logout()
    } catch {
      // ignore
    }
    if (token === localStorage.getItem('token')) localStorage.removeItem('token')
    reloadSession()
  }

  return (
    <>
      <Toaster
        position="top-center"
        offset={{ top: 58 }}
        mobileOffset={{ top: 56, right: 12, left: 12 }}
        theme={isDark ? 'dark' : 'light'}
        className="app-toaster"
        closeButton
        richColors
      />
      {/* 新邮件卡片单独在右下角，不和顶部的操作提示叠在一起 */}
      <Toaster
        key={user?.userId}
        id={MAIL_TOASTER_ID}
        position="bottom-right"
        expand
        offset={{ bottom: 16, right: 16 }}
        mobileOffset={{ bottom: 12, right: 12, left: 12 }}
        visibleToasts={3}
        theme={isDark ? 'dark' : 'light'}
        className="app-toaster"
      />
      <SiteNoticeHost lang={lang} />
      <LinkConfirmHost lang={lang} />

      {bootFailed ? (
        <div className="app-frame flex h-full flex-col items-center justify-center gap-4 text-fg">
          <p role="alert">{lang === 'zh' ? '暂时无法连接邮箱服务，请检查网络后重试。' : 'Unable to connect. Check your connection and try again.'}</p>
          <button className="rc-pill-btn px-4 py-2" onClick={() => void bootstrap()}>{lang === 'zh' ? '重试' : 'Retry'}</button>
        </div>
      ) : booting || !config ? (
        <Spinner />
      ) : user ? (
        <Workspace
          config={config}
          user={user}
          lang={lang}
          onChangeLang={handleChangeLang}
          onLogout={handleLogout}
          onRefreshConfig={refreshConfig}
        />
      ) : (
        <LoginScreen
          config={config}
          lang={lang}
          onToggleLang={() => handleChangeLang(lang === 'zh' ? 'en' : 'zh')}
          onAuthenticated={handleAuthenticated}
        />
      )}
    </>
  )
}

// 分享收件箱页：免登录，不走登录态初始化。
function ShareShell() {
  const { isDark } = useTheme()
  const [lang, setLang] = useLang()

  return (
    <>
      <Toaster position="bottom-right" theme={isDark ? 'dark' : 'light'} className="app-toaster" closeButton richColors />
      <SharedInboxPage lang={lang} onToggleLang={() => setLang(lang === 'zh' ? 'en' : 'zh')} />
      <LinkConfirmHost lang={lang} />
    </>
  )
}

export default function App() {
  const isSharePage = window.location.pathname.replace(/\/+$/, '') === '/share'
  return <ThemeProvider><Suspense fallback={<Spinner />}>{isSharePage ? <ShareShell /> : <AppShell />}</Suspense></ThemeProvider>
}
