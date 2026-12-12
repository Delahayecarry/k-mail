import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

// 卡片高度受语言、容器宽度和附件影响。按块测量，离开视口时保留实际高度。
function Block({ estimate, columns, keep, children }: { estimate: number; columns?: number; keep: boolean; children: () => ReactNode }) {
  const ref = useRef<HTMLElement | null>(null)
  const height = useRef(estimate)
  const [intersecting, setVisible] = useState(false)
  const visible = keep || intersecting
  useLayoutEffect(() => {
    const el = ref.current!
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && el.contains(document.activeElement)) return
      setVisible(entry.isIntersecting)
    }, { rootMargin: '800px 0px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height) height.current = entry.contentRect.height
    })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [visible])
  if (columns) return <tbody ref={el => { ref.current = el }} className="divide-y divide-line">
    {visible ? children() : <tr aria-hidden><td colSpan={columns} style={{ height: height.current }} /></tr>}
  </tbody>
  return <div ref={el => { ref.current = el }} style={visible ? undefined : { height: height.current }}>
    {visible ? children() : null}
  </div>
}

export function WindowedRows<T>({ items, estimate, gap, columns, windowed = items.length > 60, keepIndex = -1, children }: {
  items: T[]
  estimate: number
  gap?: string
  columns?: number
  /** 分组时按整个列表的规模决定是否虚拟化，保留当前邮箱所在块以便定位。 */
  windowed?: boolean
  keepIndex?: number
  children: (item: T, index: number) => ReactNode
}) {
  if (!windowed) return columns
    ? <tbody className="divide-y divide-line">{items.map(children)}</tbody>
    : <>{items.map(children)}</>
  const blocks = []
  for (let start = 0; start < items.length; start += 20) {
    const rows = items.slice(start, start + 20)
    blocks.push(
      <Block key={start} estimate={estimate * rows.length} columns={columns} keep={keepIndex >= start && keepIndex < start + rows.length}>
        {() => {
          const nodes = rows.map((row, i) => children(row, start + i))
          return columns ? nodes : <div className={gap}>{nodes}</div>
        }}
      </Block>
    )
  }
  return <>{blocks}</>
}
