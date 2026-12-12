// Worker 和浏览器在不同 DOM 上提取同一段原文。只序列化可翻译文本和编号，
// 属性（包括图片和按钮的地址）始终留在本地原节点上。
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'caption', 'center', 'dd', 'details', 'dialog', 'div',
  'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hr', 'html', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'tr', 'ul',
])
const BLOCK_SELECTOR = [...BLOCK_TAGS].join(',')
const IGNORE_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link', 'base', 'iframe', 'object', 'embed', 'svg', 'math'])
const KEEP_TAGS = new Set(['code', 'kbd', 'samp', 'var'])
const TRANSPARENT_TAGS = new Set(['form'])

/** 双语对照时插入的译文块 class，样式由 ShadowHtml 提供 */
export const BILINGUAL_CLASS = 'kmail-tr'

const tagOf = (node: Node) => ((node as Element).localName || node.nodeName || '').toLowerCase()
const isTransparent = (tag: string) => TRANSPARENT_TAGS.has(tag) || tag.includes(':') || tag.includes('-')
const noTranslate = (el: Element) =>
  el.getAttribute('translate') === 'no' || /\bnotranslate\b/.test(el.getAttribute('class') || '')
// mso-hide 只对 Outlook 生效，浏览器仍会展示这些按钮。
export const hiddenInMail = (el: Element) =>
  el.hasAttribute('hidden') || /(?:^|;)\s*display\s*:\s*none\b/i.test(el.getAttribute('style') || '')
const hasBlock = (el: Element) => Boolean(el.querySelector(BLOCK_SELECTOR))
const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const unescapeText = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

export function collectRuns(root: Node): Node[][] {
  const runs: Node[][] = []
  const visit = (parent: Node) => {
    let run: Node[] = []
    const flush = () => {
      // 独立按钮直接翻译它的内容。双语时两个标签共用原按钮，模型无需复述链接的占位符。
      const visible = run.filter((node) => node.nodeType !== 3 || node.nodeValue?.trim())
      if (visible.length === 1 && tagOf(visible[0]) === 'a') {
        const anchor = visible[0] as Element
        if (!noTranslate(anchor)) visit(anchor)
      } else if (visible.length) {
        runs.push(run)
      }
      run = []
    }
    const walk = (nodes: NodeListOf<ChildNode>) => {
      for (const node of Array.from(nodes)) {
        if (node.nodeType === 3) {
          run.push(node)
          continue
        }
        if (node.nodeType !== 1) continue
        const el = node as Element
        const tag = tagOf(el)
        if (IGNORE_TAGS.has(tag) || hiddenInMail(el)) continue
        if (isTransparent(tag)) {
          walk(el.childNodes)
          continue
        }
        if (BLOCK_TAGS.has(tag) || hasBlock(el)) {
          flush()
          if (tag !== 'pre' && !noTranslate(el) && !el.classList.contains(BILINGUAL_CLASS)) visit(el)
          continue
        }
        run.push(node)
      }
    }
    walk(parent.childNodes)
    flush()
  }
  visit(root)
  return runs
}

export function serializeRun(run: Node[]) {
  const elements: (Element | null)[] = [null]
  const ser = (node: Node): string => {
    if (node.nodeType === 3) return escapeText(node.nodeValue || '')
    if (node.nodeType !== 1) return ''
    const el = node as Element
    const tag = tagOf(el)
    if (IGNORE_TAGS.has(tag) || hiddenInMail(el)) return ''
    if (isTransparent(tag)) return Array.from(el.childNodes).map(ser).join('')
    const index = elements.push(el) - 1
    if (KEEP_TAGS.has(tag) || noTranslate(el) || !(el.textContent || '').trim()) return `<${index}/>`
    return `<${index}>${Array.from(el.childNodes).map(ser).join('')}</${index}>`
  }
  // linkedom 会把字符实体拆成多个文本节点，浏览器则会合并。拼好后再归一化空白。
  return { src: run.map(ser).join('').replace(/\s+/g, ' ').trim(), elements }
}

export const PLACEHOLDER_RE = /<(\/?)(\d+)(\/?)>/g

export function plainOf(src: string) {
  return unescapeText(src.replace(PLACEHOLDER_RE, ''))
}

export function isTranslatable(src: string) {
  const text = plainOf(src).replace(/https?:\/\/\S+/gi, ' ').replace(/[\w.+%'-]{1,64}@[\w-]+(?:\.[\w-]+)+/g, ' ')
  return /\p{L}/u.test(text)
}

// 允许语序变化，同级标签可调换，但不能把子标签移进另一个链接。
export function placeholderSignature(text: string) {
  const tokens: string[] = []
  const stack: string[] = []
  const tags = /<(\/?)(\d+)(\/?)>|\{\{[A-Z]+_\d+\}\}/g
  for (const [token, close, index, self] of text.matchAll(tags)) {
    const parent = stack.at(-1) ?? ''
    if (!index) {
      tokens.push(`${parent}:${token}`)
    } else if (close) {
      if (self || stack.pop() !== index) return null
    } else {
      tokens.push(`${parent}:${index}${self}`)
      if (!self) stack.push(index)
    }
  }
  return stack.length ? null : tokens.sort().join(',')
}

export function sameStructure(src: string, dst: string) {
  // 空的成对标签通常意味着链接文字被移到了链接外面。
  if (/<(\d+)>\s*<\/\1>/.test(dst)) return false
  const signature = placeholderSignature(src)
  return signature !== null && signature === placeholderSignature(dst)
}
