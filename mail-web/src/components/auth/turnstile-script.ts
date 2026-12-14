export interface TurnstileRenderOptions {
  sitekey: string
  theme?: 'light' | 'dark' | 'auto'
  language?: string
  size?: 'normal' | 'flexible' | 'compact'
  retry?: 'never' | 'auto'
  callback?: (token: string) => void
  'expired-callback'?: () => void
  'timeout-callback'?: () => void
  'error-callback'?: (code?: string) => boolean | void
}

export interface TurnstileApi {
  render: (container: HTMLElement | string, options: TurnstileRenderOptions) => string | undefined
  reset: (widgetId?: string) => void
  remove: (widgetId: string) => void
  getResponse: (widgetId?: string) => string | undefined
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const SCRIPT_SELECTOR = 'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]'

let loadPromise: Promise<TurnstileApi> | null = null

function inject(src: string): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const timeout = window.setTimeout(() => {
      script.remove()
      reject(new Error('Turnstile script load timed out'))
    }, 15000)
    script.src = src
    script.async = true
    script.onload = () => {
      window.clearTimeout(timeout)
      if (window.turnstile?.render) {
        resolve(window.turnstile)
        return
      }
      script.remove()
      reject(new Error('Turnstile API is unavailable'))
    }
    script.onerror = () => {
      window.clearTimeout(timeout)
      script.remove()
      reject(new Error('Turnstile script load failed'))
    }
    document.head.appendChild(script)
  })
}

/** 按需加载 Turnstile 脚本（只加载一次） */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile?.render) return Promise.resolve(window.turnstile)
  if (loadPromise) return loadPromise
  document.querySelectorAll(SCRIPT_SELECTOR).forEach((s) => s.remove())
  loadPromise = inject(SCRIPT_URL).catch((err) => {
    loadPromise = null
    throw err
  })
  return loadPromise
}
