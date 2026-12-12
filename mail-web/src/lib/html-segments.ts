import {
  BILINGUAL_CLASS, collectRuns, isTranslatable, PLACEHOLDER_RE, sameStructure, serializeRun, unescapeText,
} from '../../../shared/html-segments.mts'

export { BILINGUAL_CLASS, plainOf } from '../../../shared/html-segments.mts'
export type TranslateMode = 'replace' | 'bilingual'

/** 按占位符把译文还原成 DOM：成对的克隆原元素（不含子节点）后填入译文，自闭合的整个克隆 */
function buildFragment(doc: Document, dst: string, elements: (Element | null)[]): DocumentFragment | null {
  const fragment = doc.createDocumentFragment()
  const stack: { index: string; node: Node }[] = [{ index: '', node: fragment }]
  let last = 0
  const pushText = (text: string) => {
    if (text) stack[stack.length - 1].node.appendChild(doc.createTextNode(unescapeText(text)))
  }
  for (const match of dst.matchAll(PLACEHOLDER_RE)) {
    pushText(dst.slice(last, match.index))
    last = (match.index ?? 0) + match[0].length
    const [, close, index, self] = match
    const source = elements[Number(index)]
    if (!source) return null
    if (self) {
      stack[stack.length - 1].node.appendChild(source.cloneNode(true))
    } else if (close) {
      if (stack.length < 2 || stack[stack.length - 1].index !== index) return null
      stack.pop()
    } else {
      const clone = source.cloneNode(false)
      stack[stack.length - 1].node.appendChild(clone)
      stack.push({ index, node: clone })
    }
  }
  pushText(dst.slice(last))
  return stack.length === 1 ? fragment : null
}

/**
 * 把译文应用到 root 下的邮件内容，返回 { applied, total }：
 * total 是页面上所有可翻译的段落数，applied 是实际替换成功的段落数。
 */
export function applyTranslations(root: Element, translations: Map<string, string>, mode: TranslateMode) {
  const doc = root.ownerDocument
  let applied = 0
  let total = 0
  for (const run of collectRuns(root)) {
    const { src, elements } = serializeRun(run)
    if (!isTranslatable(src)) continue
    total++
    const dst = translations.get(src)
    if (!dst || !sameStructure(src, dst)) continue
    const fragment = buildFragment(doc, dst, elements)
    if (!fragment) continue
    const first = run[0]
    const parent = first.parentNode
    if (!parent) continue
    if (mode === 'bilingual') {
      const wrap = doc.createElement('span')
      wrap.className = BILINGUAL_CLASS
      wrap.appendChild(fragment)
      const lastNode = run[run.length - 1]
      lastNode.parentNode?.insertBefore(wrap, lastNode.nextSibling)
    } else {
      parent.insertBefore(fragment, first)
      run.forEach((node) => node.parentNode?.removeChild(node))
    }
    applied++
  }
  return { applied, total }
}
