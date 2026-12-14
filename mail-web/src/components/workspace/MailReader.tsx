import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { api, type EmailItem } from '@/lib/api'
import { getMailInsight, type ActionLink } from '@/lib/mail-insight'
import { EmailDetail, type EmailDetailProps } from '../EmailDetail'

/** 缓存仅随当前阅读区存活；已读、星标等可变状态始终以当前列表为准。 */
export function MailReader({ onActionLink, ...props }: EmailDetailProps & {
  onActionLink: (emailId: number, link: ActionLink) => void
}) {
  const { email, lang, onBack } = props
  const id = email?.summaryOnly ? email.emailId : null
  const cache = useRef(new Map<number, EmailItem>())
  const [loaded, setLoaded] = useState<EmailItem | null>(null)
  const [error, setError] = useState<number | null>(null)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!id) return
    const cached = cache.current.get(id)
    if (cached && (!cached.remoteImages || cached.remoteImages.expiresAt > Date.now() + 5000)) {
      setLoaded(cached)
      return
    }
    const controller = new AbortController()
    setError(null)
    void api.getEmailDetail(id, controller.signal).then(detail => {
      if (controller.signal.aborted) return
      const entries = cache.current
      if (entries.size >= 12) entries.delete(entries.keys().next().value!)
      entries.set(id, detail)
      setLoaded(detail)
    }).catch(() => {
      if (!controller.signal.aborted) setError(id)
    })
    return () => controller.abort()
  }, [id, attempt])

  const detail = useMemo(() => loaded && loaded.emailId === id
    ? { ...loaded, unread: email?.unread ?? loaded.unread, isStar: email?.isStar, status: email?.status ?? loaded.status, message: email?.message }
    : null, [loaded, id, email])

  useEffect(() => {
    if (!detail || email?.actionLink) return
    const { link } = getMailInsight(detail)
    if (link) onActionLink(detail.emailId, link)
  }, [detail, email?.actionLink, onActionLink])

  if (!email || !id) return <EmailDetail {...props} moveToTrash />
  if (!detail) {
    return <div className="flex h-full w-full flex-col items-center justify-center gap-4 text-sm text-fg-2">
      {error === id ? <>
        <p role="alert">{lang === 'zh' ? '邮件加载失败' : 'Could not load this email'}</p>
        <button className="rc-pill-btn px-4 py-1" onClick={() => retry(n => n + 1)}>{lang === 'zh' ? '重试' : 'Retry'}</button>
      </> : <Loader2 className="size-5 animate-spin" />}
      <button onClick={onBack}>{lang === 'zh' ? '返回列表' : 'Back to list'}</button>
    </div>
  }
  return <EmailDetail {...props} email={detail} moveToTrash />
}
