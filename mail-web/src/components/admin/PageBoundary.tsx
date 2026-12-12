import { Component, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Inbox, Loader2, RefreshCw, TriangleAlert } from 'lucide-react'
import type { Lang } from '@/lib/i18n'
import { Button } from '@/components/ui'
import type { AdminViewDef } from './registry'
import { PageImportError } from './page-loader'
import { hasDeploymentChanged, pageBuild, reservePageReload } from './page-version'

type PageProps = { lang: Lang; view: AdminViewDef; onBack: () => void }

export function PageSkeleton({ lang, title }: { lang: Lang; title: string }) {
  return (
    <div className="rc-canvas min-w-0 flex-1 overflow-hidden px-5 py-6 lg:px-10" role="status">
      <div className="mx-auto max-w-[800px] space-y-5">
        <div className="rc-group flex items-center gap-3 px-5 py-4 text-[14px] font-medium text-fg">
          <Loader2 aria-hidden className="h-5 w-5 animate-spin text-accent" />
          {lang === 'zh' ? `正在加载${title}…` : `Loading ${title}…`}
        </div>
        <div className="rc-group divide-y divide-line motion-safe:animate-pulse" aria-hidden>
          {[45, 60, 40, 55].map(width => (
            <div key={width} className="flex items-center justify-between gap-4 p-5">
              <div className="space-y-2" style={{ width: width + '%' }}>
                <div className="h-3 w-24 rounded-full bg-fg/10" />
                <div className="h-2.5 rounded-full bg-fg/5" />
              </div>
              <div className="h-6 w-12 rounded-full bg-fg/10" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function PageNotice({ lang, view, onBack, slow, outdated }: PageProps & { slow?: boolean; outdated?: boolean }) {
  const zh = lang === 'zh'
  const title = view.label[lang]
  return (
    <div className="rc-canvas flex min-w-0 flex-1 overflow-auto p-5">
      <div className="m-auto flex max-w-md flex-col items-center gap-3 py-4 text-center">
        {slow
          ? <Loader2 aria-hidden className="h-6 w-6 animate-spin text-accent" />
          : <TriangleAlert aria-hidden className="h-6 w-6 text-amber-500" />}
        <div role={slow ? 'status' : 'alert'}>
          <h2 className="text-[15px] font-semibold text-fg">
            {outdated
              ? (zh ? '站点已更新' : 'An update is available')
              : slow
              ? (zh ? `${title}加载时间较长` : `${title} is taking longer than expected`)
              : (zh ? `无法打开${title}` : `Could not open ${title}`)}
          </h2>
          <p className="mt-1 text-[13px] text-fg-2">
            {outdated
              ? (zh ? `请先保存未完成的操作，再刷新页面打开${title}。` : `Save your work, then reload to open ${title}.`)
              : slow
              ? (zh ? '可以继续等待，或检查网络后刷新页面。' : 'You can wait, or check your connection and reload.')
              : (zh ? '请检查网络后刷新页面，或先返回邮箱。' : 'Check your connection and reload, or return to your inbox.')}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={onBack}><Inbox className="h-4 w-4" />{zh ? '返回邮箱' : 'Back to mail'}</Button>
          <Button variant="primary" onClick={() => window.location.reload()}>
            <RefreshCw className="h-4 w-4" />{zh ? '刷新页面' : 'Reload page'}
          </Button>
        </div>
      </div>
    </div>
  )
}

function PageWait(props: PageProps) {
  const [slow, setSlow] = useState(false)
  const { view, lang } = props
  useEffect(() => {
    const timer = window.setTimeout(() => {
      console.warn('[K-Mail] Page still loading', view.id)
      setSlow(true)
    }, 10_000)
    return () => window.clearTimeout(timer)
  }, [view.id])
  return slow ? <PageNotice {...props} slow /> : <PageSkeleton lang={lang} title={view.label[lang]} />
}

// 按页面挂载边界，错误只影响内容区。模块加载失败时才检查是否已发布其他版本。
export class PageBoundary extends Component<PageProps & { children: ReactNode; canReload: () => boolean }> {
  state = { failed: false, outdated: false }
  private versionCheck?: AbortController

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error) {
    console.error('[K-Mail] Page failed', this.props.view.id, error)
    if (error instanceof PageImportError && import.meta.env.PROD) void this.checkVersion()
  }

  componentWillUnmount() {
    this.versionCheck?.abort()
  }

  private async checkVersion() {
    const controller = new AbortController()
    this.versionCheck = controller
    const timer = window.setTimeout(() => controller.abort(), 4000)
    const changed = await hasDeploymentChanged(pageBuild().buildTime, controller.signal)
    window.clearTimeout(timer)
    if (!changed || controller.signal.aborted) return
    this.setState({ outdated: true })
    // 只恢复当前正在访问的页面。预加载失败、切走或正在编辑时不会打断用户。
    if (!document.hidden && this.props.canReload() && reservePageReload()) window.location.reload()
  }

  render() {
    const { children, canReload, ...props } = this.props
    if (this.state.failed) return <PageNotice {...props} outdated={this.state.outdated} />
    return <Suspense fallback={<PageWait {...props} />}>{children}</Suspense>
  }
}
