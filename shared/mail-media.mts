export const PREVIEW_MINUTES = [15, 30, 60, 360, 1440, 10080]
export const IMAGE_LIMITS_MB = [1, 2, 5, 10, 20]
export const DEFAULT_PREVIEW_MINUTES = 1440
export const DEFAULT_IMAGE_MB = 10

/** 只随完成授权的邮件详情返回。原文、转发和翻译均不携带签名。 */
export interface ImageGrants {
  expiresAt: number
  tokens: Record<string, string>
}

export function imagePath(url: string, grant: string) {
  return '/proxy?' + new URLSearchParams({ url, grant })
}

// 链接还原也要兼容旧编辑器已经保存的 /proxy?url=...&emailId=...。
export function originalImage(value: string) {
  if (!value?.includes('proxy?')) return null
  try {
    const parsed = new URL(value, 'https://proxy.invalid/')
    const url = parsed.searchParams.get('url')
    return parsed.pathname === '/proxy' && url && /^https?:\/\//i.test(url) ? url : null
  } catch {
    return null
  }
}

function resource(value: string, remote: (url: string) => string, origin: string) {
  const raw = value.trim()
  if (/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z\d+/=\s]+$/i.test(raw)) return raw
  const local = raw.replace(/^\{\{domain\}\}/, '/')
  if (/^\/(?:oss\/)?(?:attachments|static)\/[a-z\d_./-]+$/i.test(local) && !local.includes('..')) {
    return origin + local
  }
  const target = originalImage(raw) || raw
  if (target.length > 8192 || !/^(?:https?:)?\/\//i.test(target)) return ''
  try {
    const url = new URL(target, 'https://proxy.invalid/')
    url.hash = ''
    return remote(url.href)
  } catch {
    return ''
  }
}

/** 服务端从图片位置收集候选地址，浏览器在挂载前只允许已签名的地址和内嵌资源。 */
export function mapMailImages(root: ParentNode, remote: (url: string) => string, origin = '') {
  const resolve = (value: string) => resource(value, remote, origin)
  // 不让 CSS 导入外部样式表或用另一种语法绕过图片开关。
  const css = (value: string) => {
    if (/\\|\/\*|@import|image-set\s*\(|\bimage\s*\(|\bsrc\s*\(/i.test(value)) return ''
    const pattern = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^()'"]*))\s*\)/gi
    if (/url\s*\(/i.test(value.replace(pattern, ''))) return ''
    return value.replace(pattern, (_, a, b, c) => {
      const path = resolve(a ?? b ?? c)
      return path ? `url("${path}")` : 'none'
    })
  }
  root.querySelectorAll('link,base,meta,iframe,object,embed,script').forEach(node => node.remove())
  root.querySelectorAll('img').forEach(img => {
    const dimension = (attr: 'width' | 'height') => (img.style?.[attr] || img.getAttribute(attr) || '').trim()
    const [w, h] = [dimension('width'), dimension('height')]
    if (/^0(?:px)?$/i.test(w) || /^0(?:px)?$/i.test(h) || (/^1(?:px)?$/i.test(w) && /^1(?:px)?$/i.test(h))) {
      ;(img.closest('picture') || img).remove()
    }
  })
  root.querySelectorAll('[src],[srcset],[poster],[background],[data-src],[data-original],[data-lazy-src]').forEach(el => {
    const image = el.localName === 'img' || (el.localName === 'source' && el.parentElement?.localName === 'picture')
    for (const attr of ['src', 'poster', 'background', 'data-src', 'data-original', 'data-lazy-src']) {
      const raw = el.getAttribute(attr)
      if (raw == null) continue
      const url = image || attr === 'poster' || attr === 'background' ? resolve(raw) : ''
      if (url) el.setAttribute(attr, url)
      else el.removeAttribute(attr)
    }
    const srcset = el.getAttribute('srcset')
    if (srcset == null) return
    const items = image ? srcset.split(',').map(entry => {
      const [src, descriptor, extra] = entry.trim().split(/\s+/)
      if (extra || (descriptor && !/^(?:\d+w|\d*\.?\d+x)$/.test(descriptor))) return ''
      const path = resolve(src)
      return path && descriptor ? `${path} ${descriptor}` : path
    }).filter(Boolean) : []
    if (items.length) el.setAttribute('srcset', items.join(', '))
    else el.removeAttribute('srcset')
  })
  root.querySelectorAll('[style]').forEach(el => el.setAttribute('style', css(el.getAttribute('style') || '')))
  root.querySelectorAll('style').forEach(el => { el.textContent = css(el.textContent || '') })
}
