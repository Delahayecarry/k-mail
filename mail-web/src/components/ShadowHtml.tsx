import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import DOMPurify from 'dompurify'
import { useTheme } from '@/lib/theme'
import type { Lang } from '@/lib/i18n'
import { bodyToPlainText, cn } from '@/lib/utils'
import { applyTranslations, BILINGUAL_CLASS, type TranslateMode } from '@/lib/html-segments'
import { requestOpenLink, type LinkSource } from '@/lib/link-guard'
import { getApiBaseUrl } from '@/lib/api'
import { imagePath, mapMailImages, type ImageGrants } from '../../../shared/mail-media.mts'

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])
const MIN_FIT_ZOOM = 0.5
const MAIL_SANITIZE_OPTIONS = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link'],
  FORBID_ATTR: ['ping', 'attributionsrc'],
  ADD_ATTR: ['target'],
}

/** 从清理过的完整正文复制译文，保留重复段落、验证码、链接目标及未译内容。 */
export function translatedBodyText(html: string, translations: Map<string, string>) {
  const body = DOMPurify.sanitize(html, { ...MAIL_SANITIZE_OPTIONS, RETURN_DOM: true })
  if (!body) return ''
  const { applied } = applyTranslations(body, translations, 'replace')
  return applied ? bodyToPlainText(body) : ''
}

/** 检测邮件是否自带复杂的固定背景色表格模板（如营销邮件），此类邮件在浅色信纸上可读性最佳 */
function hasHardcodedTemplateBg(rawHtml: string): boolean {
  return /\bbgcolor\s*=|background(?:-color)?\s*:\s*(?:#[0-9a-f]{3,8}|rgb|white)/i.test(rawHtml)
}

export function ShadowHtml({
  html,
  images,
  lang,
  forcePaper,
  translations,
  translateMode = 'replace',
  onTranslationApplied,
  linkSource,
}: {
  html: string
  images?: ImageGrants
  lang: Lang
  /** 'light' 强制白底信纸；'dark' 强制深色阅读；'auto' 智能判断 */
  forcePaper?: 'auto' | 'light' | 'dark'
  /** 段落译文（src → dst），传入时渲染后就地替换 */
  translations?: Map<string, string> | null
  translateMode?: TranslateMode
  /** 译文应用完成后回调：applied 为替换成功的段落数 */
  onTranslationApplied?: (result: { applied: number; total: number }) => void
  /** 正文链接来自哪个邮箱，显示在打开确认窗里 */
  linkSource?: LinkSource
}) {
  const linkSourceRef = useRef(linkSource)
  linkSourceRef.current = linkSource
  const hostRef = useRef<HTMLDivElement>(null)
  const failed = useRef(new Map<HTMLImageElement, string>())
  const [failedCount, setFailedCount] = useState(0)
  const [expired, setExpired] = useState(false)
  const appliedRef = useRef(onTranslationApplied)
  appliedRef.current = onTranslationApplied
  const { isDark } = useTheme()

  function retryImages() {
    if (!images || images.expiresAt <= Date.now()) {
      setExpired(true)
      return
    }
    // 仅重试失败的代理请求，不重新加载已成功的图片，也不回退到发件人原地址。
    const attempt = String(Date.now())
    for (const [img, src] of failed.current) {
      const url = new URL(src)
      url.searchParams.set('retry', attempt)
      // picture 和 srcset 会优先于 src，重试时沿用浏览器已选中的图片。
      img.closest('picture')?.querySelectorAll('source').forEach(source => source.removeAttribute('srcset'))
      img.removeAttribute('srcset')
      img.src = url.href
    }
    failed.current.clear()
    setFailedCount(0)
  }

  const useDarkSurface = useMemo(() => {
    if (!isDark) return false
    if (forcePaper === 'light') return false
    if (forcePaper === 'dark') return true
    return !hasHardcodedTemplateBg(html)
  }, [html, isDark, forcePaper])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })

    // 先在未挂载的文档内处理资源，再插入 shadow tree，避免浏览器抢先直连外链。
    const clean = DOMPurify.sanitize(html, { ...MAIL_SANITIZE_OPTIONS, RETURN_DOM_FRAGMENT: true }) ?? document.createDocumentFragment()
    const origin = new URL(getApiBaseUrl()).origin
    const stale = !!images && images.expiresAt <= Date.now()
    setExpired(stale)
    setFailedCount(0)
    const failures = failed.current
    mapMailImages(clean, url => {
      const grant = images?.tokens[url]
      return grant && !stale ? origin + imagePath(url, grant) : ''
    }, origin)
    clean.querySelectorAll('img').forEach(img => { img.referrerPolicy = 'no-referrer' })

    const fg = useDarkSurface ? '#e8ecf4' : '#18181b'
    const heading = useDarkSurface ? '#f8fafc' : '#09090b'
    const link = useDarkSurface ? '#7daeff' : '#2563eb'
    const linkHover = useDarkSurface ? '#a5c7ff' : '#1d4ed8'
    const hrColor = useDarkSurface ? 'rgba(255,255,255,0.1)' : '#e4e4e7'
    const quoteBorder = useDarkSurface ? 'rgba(255,255,255,0.22)' : '#d4d4d8'
    const quoteText = useDarkSurface ? '#a6b0c3' : '#52525b'
    const preBg = useDarkSurface ? 'rgba(255,255,255,0.06)' : '#f4f4f5'
    const preBorder = useDarkSurface ? 'rgba(255,255,255,0.1)' : '#e4e4e7'

    shadow.innerHTML = `
      <style>
        :host {
          display: block;
          width: 100%;
          color: ${fg};
          font-family: "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
          font-size: 13.5px;
          line-height: 1.7;
          word-break: break-word;
          overflow-wrap: anywhere;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        *, *::before, *::after {
          box-sizing: border-box;
        }
        .mail-body {
          min-width: 0;
          max-width: 100%;
        }
        .mail-body > :first-child {
          margin-top: 0;
        }
        .mail-body > :last-child {
          margin-bottom: 0;
        }
        h1, h2, h3, h4 {
          color: ${heading};
          letter-spacing: -0.015em;
          line-height: 1.32;
        }
        p {
          margin: 0.75em 0;
        }
        img, svg, video {
          max-width: 100%;
          height: auto;
          border-radius: 6px;
        }
        a {
          color: ${link};
          text-decoration-thickness: 1px;
          text-underline-offset: 2px;
          transition: color 120ms ease;
        }
        a:hover {
          color: ${linkHover};
        }
        hr {
          border: 0;
          border-top: 1px solid ${hrColor};
          margin: 1.25em 0;
        }
        blockquote {
          margin: 1em 0;
          padding: 0.25em 1em;
          border-left: 3px solid ${quoteBorder};
          color: ${quoteText};
        }
        pre {
          background: ${preBg};
          border: 1px solid ${preBorder};
          border-radius: 9px;
          padding: 12px 14px;
          overflow-x: auto;
          font-size: 12.5px;
          line-height: 1.55;
        }
        code {
          font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        }
        pre, code {
          white-space: pre-wrap;
          word-break: break-word;
        }
        table {
          max-width: 100% !important;
          border-collapse: collapse;
        }
        td, th {
          word-break: break-word;
        }
        .${BILINGUAL_CLASS} {
          display: block;
          margin-top: 0.3em;
          opacity: 0.82;
        }
      </style>
      <div class="mail-body"></div>
    `
    const onImageResult = (event: Event) => {
      const img = event.target
      if (!(img instanceof HTMLImageElement)) return
      const src = img.currentSrc || img.src
      if (event.type === 'error' && src.startsWith(`${origin}/proxy?`)) {
        failures.set(img, src)
        setFailedCount(failures.size)
      } else if (failures.delete(img)) {
        setFailedCount(failures.size)
      }
    }
    shadow.addEventListener('error', onImageResult, true)
    shadow.addEventListener('load', onImageResult, true)
    shadow.querySelector('.mail-body')!.append(clean)

    shadow.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
      const rawHref = a.getAttribute('href')?.trim() || ''
      if (!rawHref || rawHref.startsWith('#')) return
      try {
        const parsed = new URL(rawHref, window.location.origin)
        if (!SAFE_PROTOCOLS.has(parsed.protocol)) {
          a.removeAttribute('href')
          return
        }
        a.setAttribute('target', '_blank')
        a.setAttribute('rel', 'noopener noreferrer nofollow')
        if (
          !a.getAttribute('title') &&
          (parsed.protocol === 'http:' || parsed.protocol === 'https:')
        ) {
          a.setAttribute('title', parsed.hostname)
        }
      } catch {
        a.removeAttribute('href')
      }
    })

    const body = shadow.querySelector('.mail-body')
    if (body && translations && translations.size > 0) {
      appliedRef.current?.(applyTranslations(body, translations, translateMode))
    }

    // 正文里的网页链接先弹窗确认再打开（mailto: 等交给浏览器）
    const onClick = (e: Event) => {
      const anchor = (e.target as Element | null)?.closest?.('a[href]')
      const href = anchor?.getAttribute('href')?.trim()
      if (!href || href.startsWith('#')) return
      if (requestOpenLink(href, linkSourceRef.current)) e.preventDefault()
    }
    shadow.addEventListener('click', onClick)

    // 固定宽度的邮件模板（常见 600px 表格）在窄屏上按比例缩小到容器宽度，
    // 缩到下限仍放不下时，剩余部分由外层横向滚动
    const fitWidth = () => {
      if (!(body instanceof HTMLElement)) return
      body.style.zoom = ''
      const avail = host.clientWidth
      const need = body.scrollWidth
      if (avail > 0 && need > avail + 1) body.style.zoom = String(Math.max(MIN_FIT_ZOOM, avail / need))
    }
    fitWidth()
    let lastWidth = host.clientWidth
    const ro = new ResizeObserver(() => {
      if (host.clientWidth === lastWidth) return
      lastWidth = host.clientWidth
      fitWidth()
    })
    ro.observe(host)
    // 图片加载完成后宽度可能变化
    shadow.addEventListener('load', fitWidth, true)

    return () => {
      failures.clear()
      shadow.removeEventListener('error', onImageResult, true)
      shadow.removeEventListener('load', onImageResult, true)
      shadow.removeEventListener('click', onClick)
      shadow.removeEventListener('load', fitWidth, true)
      ro.disconnect()
    }
  }, [html, images, useDarkSurface, translations, translateMode])

  return (
    <div
      className={cn(
        'overflow-hidden rounded-[14px] transition-colors',
        useDarkSurface
          ? 'bg-transparent text-fg'
          : 'bg-[#f8fafc] text-zinc-900 ring-1 ring-black/6 dark:bg-[#f4f6fb] dark:ring-white/12'
      )}
    >
      {images && (expired || failedCount > 0) && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 bg-surface-2 px-3 py-2 text-xs text-fg-2">
          <span>{expired
            ? (lang === 'zh' ? '图片链接已过期，请重新打开邮件。' : 'Image links expired. Reopen the message to refresh them.')
            : (lang === 'zh' ? `${failedCount} 张图片未能加载` : `Images not loaded: ${failedCount}`)}</span>
          {!expired && (
            <button type="button" onClick={retryImages} className="inline-flex cursor-pointer items-center gap-1 font-medium text-accent-ink hover:underline">
              <RefreshCw className="size-3.5" />{lang === 'zh' ? '重试图片' : 'Retry images'}
            </button>
          )}
        </div>
      )}
      <div className={cn('overflow-x-auto', useDarkSurface ? 'p-1' : 'p-3 sm:p-5')}>
        <div ref={hostRef} />
      </div>
    </div>
  )
}
