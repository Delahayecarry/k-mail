import { useMemo } from 'react'
import { ExternalLink } from 'lucide-react'
import { guardLinkClick, type LinkSource } from '@/lib/link-guard'
import { translatedTextParts } from '@/lib/translated-text'

export function TranslatedText({
  text,
  original,
  linkSource,
}: {
  text: string
  original: string
  linkSource?: LinkSource
}) {
  const parts = useMemo(() => translatedTextParts(text, original), [text, original])
  return (
    <div className="whitespace-pre-wrap [overflow-wrap:anywhere] text-[13.5px] leading-relaxed text-fg">
      {parts.map(({ text, unverified, host }, index) => {
        if (unverified) {
          return (
            <span key={index} title={text} className="inline-block max-w-[min(40ch,100%)] truncate align-bottom">
              {text}
            </span>
          )
        }
        if (!host) return text
        return (
          <a
            key={index}
            href={text}
            title={text}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={(event) => guardLinkClick(event, text, linkSource)}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 align-middle font-mono text-xs font-medium text-accent-ink hover:underline"
          >
            <bdi dir="ltr">{host}</bdi>
            <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
          </a>
        )
      })}
      {!text && '(Empty)'}
    </div>
  )
}
