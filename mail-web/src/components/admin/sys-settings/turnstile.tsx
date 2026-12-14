import { useRef, useState } from 'react'
import { ArrowUpRight, CheckCircle2, ChevronDown, Info, KeyRound, Loader2, Pencil, ShieldCheck, TriangleAlert } from 'lucide-react'
import { http } from '@/lib/api'
import type { Lang } from '@/lib/i18n'
import { Button, Modal } from '@/components/ui'
import { Turnstile } from '@/components/auth/Turnstile'
import { fmt, type Tt } from './dict'
import { SYS_SUBGROUP_LABELS } from './sections'
import { Segmented, SettingGroup, SysRow, type SettingData } from './shared'

export const policies = {
  loginVerifyCount: { mode: 'loginVerify', label: 'loginVerification', always: 'verifyLoginAlways', rule: 'verifyLoginRule' },
  regVerifyCount: { mode: 'registerVerify', label: 'signUpVerification', always: 'verifyRegisterAlways', rule: 'verifyRegisterRule' },
  addVerifyCount: { mode: 'addEmailVerify', label: 'addEmailVerification', always: 'verifyMailboxAlways', rule: 'verifyMailboxRule' },
} as const
export type VerifyCountField = keyof typeof policies
type ModeField = (typeof policies)[VerifyCountField]['mode']
const fields = Object.keys(policies) as VerifyCountField[]

export function ruleHint(tt: Tt, field: VerifyCountField, count: number) {
  return fmt(tt(policies[field].rule), { count, next: count + 1 })
}

export function TurnstileSetup({ tt }: { tt: Tt }) {
  return (
    <div className="space-y-1.5 text-xs leading-relaxed text-fg-2">
      <p className="break-words">{fmt(tt('turnstileSetup'), { host: window.location.hostname })}</p>
      <a href="https://dash.cloudflare.com/?to=/:account/turnstile" target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-medium text-accent-ink hover:underline">
        {tt('turnstileDashboard')}<ArrowUpRight className="size-3.5" />
      </a>
    </div>
  )
}

function VerificationTest({ siteKey, lang, tt }: { siteKey: string; lang: Lang; tt: Tt }) {
  const [state, setState] = useState<'widget' | 'checking' | 'passed' | 'failed'>('widget')
  const [error, setError] = useState('')
  const checking = useRef(false)
  async function verify(token: string) {
    if (checking.current) return
    checking.current = true
    setState('checking')
    try {
      await http.post('/setting/turnstileTest', { token })
      setState('passed')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setState('failed')
    } finally {
      checking.current = false
    }
  }
  if (state === 'widget') return <Turnstile siteKey={siteKey} lang={lang} onToken={verify} />
  if (state === 'checking') return (
    <div role="status" className="flex items-center gap-2 text-sm text-fg-2">
      <Loader2 className="size-4 animate-spin" />{tt('turnstileChecking')}
    </div>
  )
  return (
    <div className="space-y-4">
      {state === 'passed' ? (
        <div role="status" className="flex items-start gap-2 rounded-xl bg-emerald-500/10 p-3 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-5 shrink-0" />
          <div className="text-sm font-medium">{tt('turnstilePassed')}
            <p className="mt-1 text-xs font-normal leading-relaxed">{tt('turnstilePassedHint')}</p>
          </div>
        </div>
      ) : <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex justify-end"><Button size="sm" onClick={() => setState('widget')}>{tt('turnstileRetry')}</Button></div>
    </div>
  )
}

export function TurnstilePanel({ setting, lang, tt, canSet, saving, onKeys, onLimit, onMode }: {
  setting: SettingData
  lang: Lang
  tt: Tt
  canSet: boolean
  saving: boolean
  onKeys: () => void
  onLimit: (field: VerifyCountField) => void
  onMode: (field: ModeField, value: number) => void
}) {
  const [testing, setTesting] = useState(false)
  const siteKey = setting.siteKey?.trim() || ''
  const configured = !!(siteKey && setting.secretKey)
  const disabled = !canSet || saving
  const groups = SYS_SUBGROUP_LABELS[lang]
  const paused = {
    loginVerify: setting.passwordLogin === 1,
    registerVerify: setting.passwordLogin === 1 || setting.register === 1,
    addEmailVerify: setting.addEmail === 1 || setting.manyEmail === 1,
  }
  const options = [
    { value: 1, label: tt('disable') },
    { value: 2, label: tt('rulesVerify'), disabled: !configured },
    { value: 0, label: tt('verifyAlways'), disabled: !configured },
  ]
  return (
    <>
      <SettingGroup id="turnstileKeys" title={groups.turnstileKeys}>
        <SysRow id="siteKey"
          label={<span className="inline-flex items-center gap-2">
            {configured ? <KeyRound className="size-4 text-accent" /> : <TriangleAlert className="size-4 text-amber-500" />}
            {tt(configured ? 'turnstileStored' : 'turnstileMissing')}
          </span>}
          hint={configured ? <span className="font-mono">Site key · {siteKey.slice(0, 6)}…{siteKey.slice(-4)}</span> : tt('turnstileMissingHint')}>
          {configured && <Button size="sm" variant="soft" disabled={disabled} onClick={() => setTesting(true)}>
            <ShieldCheck className="size-3.5" />{tt('turnstileTest')}
          </Button>}
          <Button size="sm" variant={configured ? 'secondary' : 'primary'} disabled={disabled} onClick={onKeys}>
            <Pencil className="size-3.5" />{tt(configured ? 'edit' : 'addTurnstileSecret')}
          </Button>
        </SysRow>
        <details key={String(configured)} open={!configured} className="group px-4 py-3 sm:px-5">
          <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-fg-2 [&::-webkit-details-marker]:hidden">
            {tt('turnstileGuide')}<ChevronDown className="size-4 transition-transform group-open:rotate-180" />
          </summary>
          <div className="mt-3 space-y-2">
            <TurnstileSetup tt={tt} />
            <p className="text-xs leading-relaxed text-fg-2">{tt('turnstileExplain')}</p>
          </div>
        </details>
      </SettingGroup>
      <SettingGroup id="turnstilePolicy" title={groups.turnstilePolicy}>
        {fields.map(field => {
          const { mode, label, always } = policies[field]
          const value = setting[mode]
          const count = setting[field] || 1
          const description = value === 2 ? ruleHint(tt, field, count) : tt(value === 0 ? always : 'verifyOff')
          return (
            <SysRow key={field} id={mode} label={tt(label)}
              hint={<>
                {description}
                {paused[mode] && <div className="text-amber-700 dark:text-amber-300">{tt('verifyPaused')}</div>}
              </>}>
              {value === 2 && (
                <Button size="sm" variant="soft" title={tt('verifyCountEdit')} disabled={disabled || !configured} onClick={() => onLimit(field)}>
                  {fmt(tt('verifyCountBtn'), { count })}<Pencil className="size-3" />
                </Button>
              )}
              <Segmented label={tt(label)} value={value} options={options} disabled={disabled}
                onChange={next => {
                  if (next === 2) onLimit(field)
                  else if (next !== value) onMode(mode, next)
                }} />
            </SysRow>
          )
        })}
        <div className="flex items-start gap-2 bg-surface-2/50 px-4 py-3 text-xs leading-relaxed text-fg-2 sm:px-5">
          <Info className="mt-0.5 size-3.5 shrink-0 text-fg-3" />
          <div className="space-y-1">
            <p>{tt('verifyExceptions')}</p>
            {fields.some(field => setting[policies[field].mode] === 2) && <p>{tt('verifyReset')}</p>}
          </div>
        </div>
      </SettingGroup>
      <Modal open={testing} onOpenChange={setTesting} title={tt('turnstileTest')}
        icon={<ShieldCheck className="size-5" />} description={tt('turnstileTestHint')}>
        {testing && <VerificationTest siteKey={siteKey} lang={lang} tt={tt} />}
      </Modal>
    </>
  )
}
