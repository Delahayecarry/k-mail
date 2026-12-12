import { useState } from 'react'
import { Eraser, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { http } from '@/lib/api'
import { Button, Input, Modal } from '@/components/ui'
import { Field, Select } from '../kit'
import type { AllEmailT } from '../AllEmailPage'
import { matchLabels, type TextMatch } from './filters'
import { localDateToUtc } from './shared'

const EMPTY = { sendName: '', subject: '', sendEmail: '', toEmail: '', startDate: '', endDate: '' }
const TEXT_FIELDS = [
  ['sendName', 'cSendName', ''],
  ['sendEmail', 'cSendEmail', 'sender@example.com'],
  ['toEmail', 'cToEmail', 'user@example.com'],
  ['subject', 'cSubject', ''],
] as const
type Preview = { count: number; maxEmailId: number; preview: string }
type CleanupResult = { deleted: number; next: Preview | null }

export function ClearEmailModal({
  open,
  onOpenChange,
  tt,
  onCleared,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tt: AllEmailT
  onCleared: () => void
}) {
  const [form, setForm] = useState(EMPTY)
  const [type, setType] = useState<TextMatch>('eq')
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<{ page: Preview; filters: Record<string, string> } | null>(null)
  const [deleted, setDeleted] = useState(0)

  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  const reset = () => {
    setForm(EMPTY)
    setType('eq')
    setPreview(null)
    setDeleted(0)
  }

  const handleOpenChange = (next: boolean) => {
    if (loading) return
    if (!next) reset()
    onOpenChange(next)
  }

  const submit = async () => {
    if (loading) return
    const { startDate, endDate } = form
    if (Boolean(startDate) !== Boolean(endDate)) {
      toast.error(tt('rangeIncomplete'))
      return
    }
    if (endDate < startDate) {
      toast.error(tt('rangeInvalid'))
      return
    }
    const filters: Record<string, string> = { type }
    for (const [field] of TEXT_FIELDS) {
      const value = form[field].trim()
      if (value) filters[field] = value
    }
    if (startDate) {
      filters.startTime = localDateToUtc(startDate)
      filters.endTime = localDateToUtc(endDate, false, 1)
    } else if (!TEXT_FIELDS.some(([field]) => filters[field])) {
      toast.error(tt('cEmpty'))
      return
    }
    setLoading(true)
    try {
      const page = await http.get<Preview>('/allEmail/batchDelete/preview', filters)
      if (!page.count) {
        toast.info(tt('empty'))
        return
      }
      setPreview({ page, filters })
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const remove = async () => {
    if (!preview || loading) return
    setLoading(true)
    let total = 0
    try {
      let page: Preview | null = preview.page
      while (page) {
        const result: CleanupResult = await http.delete('/allEmail/batchDelete', { ...preview.filters, ...page })
        total += result.deleted
        setDeleted(total)
        page = result.next
      }
      toast.success(tt('cleanSuccess').replace('{n}', String(total)))
      reset()
      onCleared()
    } catch (err) {
      if (total) {
        toast.error(tt('cleanInterrupted').replace('{n}', String(total)))
        reset()
        onCleared()
      } else {
        toast.error((err as Error).message)
        setPreview(null)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={handleOpenChange}
      title={preview ? tt('cleanConfirm').replace('{n}', String(preview.page.count)) : tt('cleanTitle')}
      description={preview ? tt('delDesc') : tt('cleanDesc')}
      icon={<Eraser className="h-5 w-5" />}
      maxWidth="max-w-lg"
    >
      {preview ? (
        <>
          <dl className="space-y-2 rounded-xl bg-surface-2 p-3 text-[13px]">
            {TEXT_FIELDS.some(([key]) => preview.filters[key]) && (
              <div className="flex justify-between gap-3">
                <dt className="text-fg-3">{tt('cMatch')}</dt>
                <dd>{tt(matchLabels[type])}</dd>
              </div>
            )}
            {TEXT_FIELDS.map(([key, label]) => preview.filters[key] && (
              <div key={key} className="flex justify-between gap-3">
                <dt className="shrink-0 text-fg-3">{tt(label)}</dt>
                <dd className="whitespace-pre-wrap break-all text-right">{preview.filters[key]}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-fg-3">{tt('cRange')}</dt>
              <dd className="text-right">
                {form.startDate ? `${form.startDate} ${tt('rangeTo')} ${form.endDate}` : tt('cAllDates')}
              </dd>
            </div>
          </dl>
          <div className="mt-4 flex items-center justify-end gap-2">
            {loading && <span role="status" className="mr-auto text-xs text-fg-3">{tt('cleanProgress').replace('{n}', String(deleted))}</span>}
            <Button variant="ghost" disabled={loading} onClick={() => setPreview(null)}>{tt('cBack')}</Button>
            <Button
              variant="danger"
              className="bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:text-white dark:hover:bg-red-500"
              disabled={loading}
              onClick={() => void remove()}
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {tt('cSubmit')}
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
          <fieldset disabled={loading} className="min-w-0 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {TEXT_FIELDS.map(([key, label, placeholder]) => (
                <Field key={key} label={tt(label)}>
                  <Input value={form[key]} onChange={set(key)} placeholder={placeholder || tt(label)} />
                </Field>
              ))}
            </div>
            <Field label={tt('cRange')} hint={tt('cRangeHint')}>
              <div className="flex items-center gap-2">
                <Input type="date" value={form.startDate} onChange={set('startDate')} className="min-w-0 flex-1" />
                <span className="shrink-0 text-xs text-fg-3">{tt('rangeTo')}</span>
                <Input type="date" value={form.endDate} min={form.startDate || undefined} onChange={set('endDate')} className="min-w-0 flex-1" />
              </div>
            </Field>
            <Field label={tt('cMatch')} hint={tt('cMatchHint')}>
              <Select<TextMatch>
                value={type}
                onChange={setType}
                disabled={loading}
                className="w-full"
                options={[
                  { value: 'eq', label: tt('mEq') },
                  { value: 'left', label: tt('mLeft') },
                  { value: 'include', label: tt('mInclude') },
                ]}
              />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => handleOpenChange(false)}>{tt('cancel')}</Button>
              <Button type="submit" variant="primary">
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {tt('cPreview')}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </Modal>
  )
}
