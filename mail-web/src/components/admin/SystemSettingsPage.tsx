import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen,
  Check,
  Github,
  ImageIcon,
  List,
  Loader2,
  Megaphone,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { toast } from 'sonner'
import { http, ApiError, getAssetUrl } from '@/lib/api'
import { PROJECT_DOCS_URL } from '@/lib/project-links'
import { Button, Input, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import {
  Badge,
  Select,
  Switch,
  pick,
  useConfirm,
  type AdminPageProps,
} from './kit'
import { PageSkeleton } from './PageBoundary'
import { useOwnerApproval } from './owner-passkey'
import { cacheSettingsPreview, clearSettingsPreview, readSettingsPreview } from './sys-settings/preview'
import { DICT, fmt, type DictKey } from './sys-settings/dict'
import {
  SYS_SETTING_SECTIONS,
  SYS_SUBGROUP_LABELS,
  navigateSysSection,
  readSysSectionFromHash,
  type SysSettingSectionId,
} from './sys-settings/sections'
import {
  NoticeToast,
  NumberField,
  SettingGroup,
  StatusText,
  SysRow,
  SysRowContext,
  splitList,
  sysRowDomId,
  type NoticeData,
  type RowSaveState,
  type SettingData,
} from './sys-settings/shared'
import { SettingsSearch } from './sys-settings/SettingsSearch'
import { TranslateCacheRows } from './sys-settings/translate-cache'
import { LoginPagePreview } from './sys-settings/login-page-preview'
import { LOGIN_OPACITY_MIN, normalizeLoginOpacity } from '@/lib/login-card'
import { TranslateProvidersPanel } from './sys-settings/translate-providers'
import { MailDomainsPanel } from './sys-settings/mail-domains'
import { SubWorkersPanel } from './sys-settings/sub-workers'
import { PageOutline } from './sys-settings/PageOutline'
import type { SearchEntry } from './sys-settings/search'
import {
  DEPLOY_SHORT,
  GITHUB_URL,
  RuntimeRows,
  UpdateRows,
  useRuntimeInfo,
  useUpstreamUpdate,
} from './sys-settings/about'
import {
  AutoCleanForm,
  BackgroundForm,
  BlacklistForm,
  DeliveryTokenForm,
  DeliveryTokenList,
  EmailPrefixForm,
  ForwardEmailForm,
  ForwardRulesForm,
  LoginDomainsForm,
  NoticeForm,
  OAuthForm,
  S3Form,
  TitleForm,
  TrashRetentionForm,
  TranslateLimitForm,
  TurnstileForm,
  VerifyCountForm,
  WebhookForm,
  type OAuthKey,
  type TokenField,
  type VerifyCountField,
} from './sys-settings/dialogs'

const TRASH_DAY_PRESETS = [1, 3, 7, 15, 30, 60, 90]
const PASSKEY_LIMITS = Array.from({ length: 20 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))

const DELIVERY_PROVIDERS = {
  resendTokens: { name: 'Resend', row: 'delivery', label: 'resendToken', hint: 'resendHint' },
  sendflareTokens: { name: 'Sendflare', row: 'sendflare', label: 'sendflareToken', hint: 'sendflareHint' },
} as const

type DialogState =
  | {
      type:
        | 'title'
        | 'loginDomains'
        | 'emailPrefix'
        | 'background'
        | 'blacklist'
        | 'autoClean'
        | 'trashRetentionDays'
        | 'forwardEmail'
        | 'webhook'
        | 'forwardRules'
        | 's3'
        | 'turnstile'
        | 'notice'
        | 'translate'
        | 'translateLimit'
    }
  | { type: 'deliveryToken'; field: TokenField; domain?: string }
  | { type: 'deliveryTokenList'; field: TokenField }
  | { type: 'verify'; field: VerifyCountField }
  | { type: 'oauth'; platform: OAuthKey }

type NumberKey = {
  [K in keyof SettingData]-?: SettingData[K] extends number ? K : never
}[keyof SettingData]

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.96 10.96 0 0 0 12 1 11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"
      />
    </svg>
  )
}

function LinuxDoIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5">
      <clipPath id="sys-linuxdo-clip">
        <circle cx="12" cy="12" r="11" />
      </clipPath>
      <g clipPath="url(#sys-linuxdo-clip)">
        <rect width="24" height="8" fill="#1c1c1e" />
        <rect y="8" width="24" height="8" fill="#f0f0f0" />
        <rect y="16" width="24" height="8" fill="#ffb003" />
      </g>
      <circle cx="12" cy="12" r="11" fill="none" stroke="currentColor" strokeOpacity="0.12" />
    </svg>
  )
}

const OAUTH_PLATFORMS: Array<{ key: OAuthKey; label: string; icon: ReactNode }> = [
  { key: 'google', label: 'Google', icon: <GoogleIcon /> },
  { key: 'github', label: 'GitHub', icon: <Github className="h-5 w-5 text-fg" /> },
  { key: 'linuxdo', label: 'LinuxDo', icon: <LinuxDoIcon /> },
]

function maskSiteKey(value: string | null | undefined) {
  return value ? `${String(value).slice(0, 6)}******` : ''
}

function errMsg(err: unknown) {
  return err instanceof ApiError || err instanceof Error ? err.message : String(err)
}

const VERIFY_ROW: Record<VerifyCountField, string> = {
  regVerifyCount: 'registerVerify',
  loginVerifyCount: 'loginVerify',
  addVerifyCount: 'addEmailVerify',
}

/** 弹窗保存后在对应设置行上显示「已保存」 */
function dialogRowId(d: DialogState): string {
  switch (d.type) {
    case 'deliveryToken':
    case 'deliveryTokenList':
      return DELIVERY_PROVIDERS[d.field].row
    case 'verify':
      return VERIFY_ROW[d.field]
    case 'oauth':
      return `oauth-${d.platform}`
    case 'turnstile':
      return 'siteKey'
    case 'notice':
      return 'noticePopup'
    default:
      return d.type
  }
}

export default function SystemSettingsPage({
  lang,
  user,
  hasPerm,
  onRefreshConfig,
}: AdminPageProps) {
  const tt = pick(lang, DICT)
  const sg = SYS_SUBGROUP_LABELS[lang]
  const canSet = hasPerm('setting:set')
  const { confirm, confirmElement } = useConfirm(lang)
  const approve = useOwnerApproval(lang)

  const [activeSection, setActiveSection] = useState<SysSettingSectionId>(readSysSectionFromHash)
  const scrollRef = useRef<HTMLDivElement>(null)

  const [setting, setSetting] = useState(() => readSettingsPreview(user))
  const [checking, setChecking] = useState(true)
  const request = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const dialogRef = useRef<DialogState | null>(null)
  dialogRef.current = dialog
  const [dialogOpen, setDialogOpen] = useState(false)
  const [notice, setNotice] = useState<(NoticeData & { id: number }) | null>(null)
  const [opacity, setOpacity] = useState(() => normalizeLoginOpacity(setting?.loginOpacity))
  const [titleDraft, setTitleDraft] = useState(setting?.title || 'K-Mail')
  const opacityTimer = useRef<number | undefined>(undefined)
  const [bgBroken, setBgBroken] = useState(false)

  const { state: updateState, check: checkUpdate } = useUpstreamUpdate(activeSection === 'about')
  const hasUpdate = updateState.status === 'ok' && updateState.relation === 'behind'
  const runtime = useRuntimeInfo(activeSection === 'about' && Boolean(setting), setting)

  // 行内保存状态：saving → saved（1.5s 后淡出）
  const [rowState, setRowState] = useState<Record<string, RowSaveState>>({})
  const rowTimers = useRef<Record<string, number>>({})
  const markRow = useCallback((id: string, state: RowSaveState | null) => {
    window.clearTimeout(rowTimers.current[id])
    const drop = () =>
      setRowState((prev) => {
        if (!(id in prev)) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
    if (!state) {
      drop()
      return
    }
    setRowState((prev) => ({ ...prev, [id]: state }))
    if (state === 'saved') rowTimers.current[id] = window.setTimeout(drop, 1500)
  }, [])

  useEffect(() => {
    const timers = rowTimers.current
    return () => Object.values(timers).forEach((t) => window.clearTimeout(t))
  }, [])

  // 搜索跳转：切换模块后滚动到目标行并短暂高亮
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const flashTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!jump) return
    const timer = window.setTimeout(() => {
      setJump(null)
      const el = document.getElementById(sysRowDomId(jump.id))
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setFlashId(jump.id)
      window.clearTimeout(flashTimer.current)
      flashTimer.current = window.setTimeout(() => setFlashId(null), 1800)
    }, 80)
    return () => window.clearTimeout(timer)
  }, [jump, activeSection])

  useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  const jumpToEntry = (entry: SearchEntry) => {
    if (entry.section !== activeSection) {
      setActiveSection(entry.section)
      navigateSysSection(entry.section)
    }
    setJump({ id: entry.id, n: Date.now() })
  }

  useLayoutEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [activeSection])

  useEffect(() => {
    const syncFromUrl = () => setActiveSection(readSysSectionFromHash())
    window.addEventListener('hashchange', syncFromUrl)
    window.addEventListener('kmail:sys-sec', syncFromUrl)
    return () => {
      window.removeEventListener('hashchange', syncFromUrl)
      window.removeEventListener('kmail:sys-sec', syncFromUrl)
    }
  }, [])

  const selectMobileSection = (sec: SysSettingSectionId) => {
    setActiveSection(sec)
    navigateSysSection(sec)
  }

  const refreshConfigRef = useRef(onRefreshConfig)
  refreshConfigRef.current = onRefreshConfig
  const refreshConfig = useCallback(() => {
    refreshConfigRef.current().catch(() => {})
  }, [])

  // 切换语言时不要重新获取设置覆盖正在编辑的内容。
  const timeoutText = useRef(tt('loadTimeout'))
  timeoutText.current = tt('loadTimeout')

  const invalidate = useCallback(() => {
    request.current?.abort()
    request.current = null
    clearSettingsPreview(user)
  }, [user])

  const load = useCallback(async (silent = false) => {
    if (!mounted.current) return
    if (silent) clearSettingsPreview(user)
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const timer = window.setTimeout(() => controller.abort(), 15_000)
    setLoadError('')
    try {
      const data = await http.get<SettingData>('/setting/query', undefined, controller.signal)
      if (request.current !== controller) return
      cacheSettingsPreview(user, data)
      setSetting(data)
      setTitleDraft(data.title || 'K-Mail')
      setOpacity(normalizeLoginOpacity(data.loginOpacity))
    } catch (err) {
      if (request.current !== controller) return
      clearSettingsPreview(user)
      const timeout = controller.signal.aborted
      const message = timeout ? timeoutText.current : errMsg(err)
      console.warn('[K-Mail] Settings query failed', timeout ? 'timeout' : err instanceof ApiError ? err.code : 'network')
      if (silent && !(err instanceof ApiError && (err.code === 401 || err.code === 403))) {
        toast.error(message)
      } else {
        setSetting(null)
        setLoadError(message)
      }
    } finally {
      window.clearTimeout(timer)
      if (request.current === controller) {
        request.current = null
        setChecking(false)
      }
    }
  }, [user])

  useEffect(() => {
    mounted.current = true
    void load()
    return () => {
      mounted.current = false
      request.current?.abort()
      request.current = null
    }
  }, [load])

  useEffect(() => () => window.clearTimeout(opacityTimer.current), [])

  useEffect(() => {
    setBgBroken(false)
  }, [setting?.background])

  const openDialog = (d: DialogState) => {
    setDialog(d)
    setDialogOpen(true)
  }

  const save = useCallback(
    async (
      form: Record<string, unknown>,
      opts: { refresh?: boolean; close?: boolean; silentSuccess?: boolean } = {}
    ) => {
      const { refresh = true, close = true, silentSuccess = false } = opts
      if (savingRef.current) return false
      invalidate()
      savingRef.current = true
      setSaving(true)
      try {
        if (form.passwordLogin === 1) {
          const proof = await approve({ action: 'disablePassword' })
          if (!proof) return false
          await http.put('/setting/set', { passwordLogin: 1, proof })
        } else {
          await http.put('/setting/set', form)
        }
        if (!silentSuccess) toast.success(tt('saveSuccess'))
        if (close) setDialogOpen(false)
        if (refresh) await load(true)
        refreshConfig()
        return true
      } catch (err) {
        toast.error(errMsg(err))
        return false
      } finally {
        savingRef.current = false
        setSaving(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [load, refreshConfig, lang, invalidate, approve]
  )

  const dialogSave = useCallback(
    async (form: Record<string, unknown>) => {
      const d = dialogRef.current
      const ok = await save(form)
      if (ok && d) markRow(dialogRowId(d), 'saved')
      return ok
    },
    [save, markRow]
  )

  const deleteDeliveryToken = async (field: TokenField, domain: string) => {
    const provider = DELIVERY_PROVIDERS[field].name
    const ok = await confirm({
      title: fmt(tt('deleteTokenConfirm'), { domain, provider }),
      description: tt('deleteTokenDesc'),
      confirmText: tt('delete'),
      danger: true,
    })
    if (!ok) return
    if (await save({ [field]: { [domain]: '' } }, { close: false, silentSuccess: true })) {
      toast.success(tt('delSuccess'))
    }
  }

  /** 高风险开关：切换前二次确认 */
  const dangerConfirm = (key: NumberKey, value: number) => {
    if ((key === 'passwordLogin' || key === 'passkeyLogin') && value === 1) {
      return {
        title: tt(key === 'passwordLogin' ? 'passwordLoginConfirmTitle' : 'passkeyLoginConfirmTitle'),
        description: tt(key === 'passwordLogin' ? 'passwordLoginConfirmDesc' : 'passkeyLoginConfirmDesc'),
        confirmText: tt(key === 'passwordLogin' ? 'verifyDisablePassword' : 'confirmDisable'),
        danger: true,
      }
    }
    if (key === 'syncDelete' && value === 0) {
      return {
        title: tt('syncDeleteConfirmTitle'),
        description: tt('syncDeleteConfirmDesc'),
        confirmText: tt('confirmEnable'),
        danger: true,
      }
    }
    if (key === 'receive' && value === 1) {
      return {
        title: tt('receiveOffConfirmTitle'),
        description: tt('receiveOffConfirmDesc'),
        confirmText: tt('confirmDisable'),
        danger: true,
      }
    }
    return null
  }

  const changeField = async (key: NumberKey, value: number) => {
    if (!setting || savingRef.current) return
    const guard = dangerConfirm(key, value)
    if (guard && !(await confirm(guard))) return
    if (savingRef.current) return
    const prev = setting[key]
    setSetting((s) => (s ? { ...s, [key]: value } : s))
    markRow(key, 'saving')
    const ok = await save({ [key]: value }, { refresh: false, close: false, silentSuccess: true })
    if (!ok) setSetting((s) => (s ? { ...s, [key]: prev } : s))
    markRow(key, ok ? 'saved' : null)
  }

  const saveTitle = async () => {
    const next = titleDraft.trim() || 'K-Mail'
    setTitleDraft(next)
    markRow('title', 'saving')
    const ok = await save({ title: next }, { close: false, silentSuccess: true })
    markRow('title', ok ? 'saved' : null)
  }

  const changeOpacity = (value: number) => {
    const v = normalizeLoginOpacity(Math.round(value * 100) / 100)
    setOpacity(v)
    window.clearTimeout(opacityTimer.current)
    opacityTimer.current = window.setTimeout(async () => {
      markRow('loginOpacity', 'saving')
      const ok = await save(
        { loginOpacity: v },
        { refresh: false, close: false, silentSuccess: true }
      )
      markRow('loginOpacity', ok ? 'saved' : null)
      if (ok) setSetting((s) => (s ? { ...s, loginOpacity: v } : s))
      else setOpacity((cur) => (cur === v ? normalizeLoginOpacity(setting?.loginOpacity) : cur))
    }, 1000)
  }

  const saveBackground = async (image: string) => {
    if (savingRef.current) return false
    invalidate()
    savingRef.current = true
    setSaving(true)
    try {
      const key = await http.put<string>('/setting/setBackground', { background: image })
      setSetting((s) => (s ? { ...s, background: key } : s))
      setDialogOpen(false)
      toast.success(tt('saveSuccess'))
      markRow('background', 'saved')
      refreshConfig()
      return true
    } catch (err) {
      toast.error(errMsg(err))
      return false
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const removeBackground = async () => {
    const ok = await confirm({
      title: tt('delBackgroundConfirm'),
      danger: true,
      confirmText: tt('delete'),
    })
    if (!ok) return
    try {
      invalidate()
      await http.delete('/setting/deleteBackground')
      setSetting((s) => (s ? { ...s, background: null } : s))
      toast.success(tt('delSuccess'))
      markRow('background', 'saved')
      refreshConfig()
    } catch (err) {
      toast.error(errMsg(err))
    }
  }

  const saveBlacklist = async (form: {
    blackFrom: string
    blackSubject: string
    blackContent: string
  }) => {
    if (savingRef.current) return false
    invalidate()
    savingRef.current = true
    setSaving(true)
    try {
      await http.put('/setting/setBlacklist', form)
      toast.success(tt('setSuccess'))
      setDialogOpen(false)
      markRow('blacklist', 'saved')
      await load(true)
      return true
    } catch (err) {
      toast.error(errMsg(err))
      return false
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const clearS3 = async () => {
    const ok = await save({
      bucket: '',
      endpoint: '',
      region: '',
      s3AccessKey: '',
      s3SecretKey: '',
      forcePathStyle: 1,
    })
    if (ok) markRow('s3', 'saved')
    return ok
  }

  // 翻译服务列表通过专门的接口修改，改完重新拉取设置并刷新站点配置（翻译按钮是否可用）
  const reloadTranslateProviders = async () => {
    await load(true)
    refreshConfig()
    markRow('translate', 'saved')
  }

  const showSavedNotice = () => {
    if (!setting) return
    if (setting.notice === 1) {
      toast.info(tt('noticeDisabledTip'))
      return
    }
    setNotice({
      id: Date.now(),
      notice: setting.notice,
      noticeWidth: setting.noticeWidth,
      noticeTitle: setting.noticeTitle,
      noticeContent: setting.noticeContent,
      noticeType: setting.noticeType,
      noticeDuration: setting.noticeDuration,
      noticePosition: setting.noticePosition,
      noticeOffset: setting.noticeOffset,
    })
  }

  const closeNotice = useCallback(() => setNotice(null), [])

  const sw = (field: NumberKey, on = 0, off = 1) =>
    setting && (
      <Switch
        checked={setting[field] === on}
        disabled={!canSet || saving}
        onChange={(checked) => changeField(field, checked ? on : off)}
      />
    )

  const configBtn = (
    onClick: () => void,
    label: string = tt('configure'),
    icon: ReactNode = <Settings2 className="h-3.5 w-3.5" />
  ) => (
    <Button variant="secondary" size="sm" onClick={onClick}>
      {icon}
      {label}
    </Button>
  )

  const verifyOptions = [
    { value: 0, label: tt('enable') },
    { value: 1, label: tt('disable') },
    { value: 2, label: tt('rulesVerify') },
  ]

  const verifyRow = (label: DictKey, field: NumberKey, countField: VerifyCountField) =>
    setting && (
      <SysRow
        id={field}
        label={tt(label)}
        hint={fmt(tt('verifyHint'), { count: setting[countField] ?? 1 })}
      >
        <Button
          variant="soft"
          size="sm"
          title={fmt(tt('rulesVerifyTitle'), { count: setting[countField] ?? 1 })}
          disabled={!canSet}
          onClick={() => openDialog({ type: 'verify', field: countField })}
        >
          {fmt(tt('verifyCountBtn'), { count: setting[countField] ?? 1 })}
        </Button>
        <Select
          value={setting[field]}
          onChange={(v) => changeField(field, v)}
          options={verifyOptions}
          disabled={!canSet || saving}
          className="w-28"
        />
      </SysRow>
    )

  const renderDialog = () => {
    if (!dialog || !setting) return null
    const base = { setting, saving, onSave: dialogSave, tt, canSet }
    switch (dialog.type) {
      case 'title':
        return { title: tt('changeTitle'), body: <TitleForm {...base} /> }
      case 'loginDomains':
        return {
          title: tt('loginDomains'),
          desc: tt('loginDomainsDesc'),
          width: 'max-w-lg',
          body: <LoginDomainsForm {...base} />,
        }
      case 'emailPrefix':
        return {
          title: tt('emailPrefix'),
          desc: tt('emailPrefixHint'),
          body: <EmailPrefixForm {...base} />,
        }
      case 'background':
        return {
          title: tt('backgroundTitle'),
          desc: tt('backgroundWarning'),
          body: (
            <BackgroundForm
              setting={setting}
              saving={saving}
              tt={tt}
              canSet={canSet}
              onSaveBackground={saveBackground}
            />
          ),
        }
      case 'deliveryToken': {
        const { field, domain } = dialog
        const { name, hint } = DELIVERY_PROVIDERS[field]
        return {
          title: fmt(tt(domain ? 'editToken' : 'addToken'), { provider: name }),
          desc: field === 'sendflareTokens' ? tt('sendflarePriority') : tt(hint),
          body: <DeliveryTokenForm key={field + domain} {...base} field={field} initialDomain={domain} />,
        }
      }
      case 'deliveryTokenList': {
        const { field } = dialog
        return {
          title: fmt(tt('tokenList'), { provider: DELIVERY_PROVIDERS[field].name }),
          width: 'max-w-xl',
          body: (
            <DeliveryTokenList
              setting={setting}
              field={field}
              tt={tt}
              canSet={canSet}
              onEdit={(domain) => setDialog({ type: 'deliveryToken', field, domain })}
              onDelete={(domain) => deleteDeliveryToken(field, domain)}
            />
          ),
        }
      }
      case 'blacklist':
        return {
          title: tt('blackList'),
          desc: tt('blackListDesc'),
          width: 'max-w-lg',
          body: (
            <BlacklistForm
              setting={setting}
              saving={saving}
              tt={tt}
              canSet={canSet}
              onSaveBlacklist={saveBlacklist}
            />
          ),
        }
      case 'trashRetentionDays':
        return {
          title: tt('trashRetentionDays'),
          desc: tt('trashRetentionHint'),
          body: <TrashRetentionForm {...base} />,
        }
      case 'autoClean':
        return {
          title: tt('autoClean'),
          desc: tt('autoCleanDesc'),
          width: 'max-w-lg',
          body: <AutoCleanForm {...base} />,
        }
      case 'forwardEmail':
        return {
          title: tt('otherEmail'),
          desc: tt('otherEmailDesc'),
          width: 'max-w-lg',
          body: <ForwardEmailForm {...base} />,
        }
      case 'webhook':
        return {
          title: tt('webhook'),
          desc: tt('webhookDesc'),
          width: 'max-w-lg',
          body: <WebhookForm {...base} />,
        }
      case 'forwardRules':
        return {
          title: tt('forwardingRules'),
          desc: tt('forwardingRulesDesc'),
          width: 'max-w-lg',
          body: <ForwardRulesForm {...base} />,
        }
      case 's3':
        return {
          title: tt('s3Configuration'),
          desc: tt('s3Hint'),
          width: 'max-w-lg',
          body: <S3Form {...base} onClear={clearS3} />,
        }
      case 'verify':
        return {
          title: fmt(tt('rulesVerifyTitle'), { count: setting[dialog.field] ?? 1 }),
          body: <VerifyCountForm key={dialog.field} {...base} field={dialog.field} />,
        }
      case 'turnstile':
        return { title: tt('addTurnstileSecret'), body: <TurnstileForm {...base} /> }
      case 'notice':
        return {
          title: tt('noticePopup'),
          desc: tt('noticePopupHint'),
          width: 'max-w-2xl',
          body: (
            <NoticeForm
              {...base}
              onPreview={(data) => setNotice({ ...data, id: Date.now() })}
            />
          ),
        }
      case 'translate':
        return {
          title: tt('translateService'),
          width: 'max-w-xl',
          body: (
            <TranslateProvidersPanel
              providers={setting.translateProviders || []}
              fallbackAi={setting.translateFallbackAi === 0 && Boolean(setting.hasAi)}
              canSet={canSet}
              tt={tt}
              onChanged={reloadTranslateProviders}
            />
          ),
        }
      case 'translateLimit':
        return { title: tt('translateLimit'), body: <TranslateLimitForm {...base} /> }
      case 'oauth': {
        const p = OAUTH_PLATFORMS.find((x) => x.key === dialog.platform)
        return {
          title: `${tt('oauthSetting')} · ${p?.label ?? ''}`,
          icon: p?.icon,
          body: <OAuthForm key={dialog.platform} {...base} platform={dialog.platform} />,
        }
      }
    }
  }

  const activeMeta =
    SYS_SETTING_SECTIONS.find((sec) => sec.id === activeSection) ?? SYS_SETTING_SECTIONS[0]
  const ActiveIcon = activeMeta.icon

  if (!setting) {
    if (!loadError) return <PageSkeleton lang={lang} title={tt('pageTitle')} />
    return (
      <div role="alert" className="rc-canvas flex h-full min-w-0 flex-1 overflow-auto p-6">
        <div className="m-auto flex flex-col items-center gap-3 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/12 text-red-500">
            <TriangleAlert className="h-5 w-5" />
          </div>
          <div className="text-[14px] font-medium text-fg">{tt('loadFailed')}</div>
          <div className="max-w-sm text-xs text-fg-3">{loadError}</div>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {tt('retry')}
          </Button>
        </div>
      </div>
    )
  }

  const dlg = renderDialog()
  const s = setting
  const passwordOff = s.passwordLogin === 1
  const needsPasskeys = !passwordOff && (s.passkeyLogin === 1 || s.passkeyRegister === 1)
  const trashDays = s.trashRetentionDays ?? 30
  const customTrashDays = !TRASH_DAY_PRESETS.includes(trashDays)
  const trashDayLabel = (n: number) => n === 1 ? tt('trashOneDay') : fmt(tt('trashDays'), { n })
  const availableDomains = new Set(s.domainList)
  const loginDomains = s.loginDomains?.filter(domain => availableDomains.has(domain)) ?? s.domainList
  const deliveryRow = (field: TokenField) => {
    const { row, label, hint } = DELIVERY_PROVIDERS[field]
    const count = Object.keys(s[field] || {}).length
    return (
      <SysRow id={row} label={tt(label)} hint={tt(hint)}>
        {configBtn(
          () => openDialog({ type: 'deliveryTokenList', field }),
          `${tt('view')} · ${fmt(tt('tokenCount'), { n: count })}`,
          <List className="h-3.5 w-3.5" />
        )}
        <Button
          variant="soft"
          size="sm"
          disabled={!canSet}
          onClick={() => openDialog({ type: 'deliveryToken', field })}
        >
          <Plus className="h-3.5 w-3.5" />
          {tt('add')}
        </Button>
      </SysRow>
    )
  }
  const blackCount =
    splitList(s.blackFrom).length +
    splitList(s.blackSubject).length +
    splitList(s.blackContent).length
  const s3Configured = Boolean(s.bucket && s.endpoint)
  const activeProviders = (s.translateProviders || []).filter((p) => p.enabled && p.baseUrl && p.model)
  const translateProvider =
    activeProviders.length > 0
      ? 'api'
      : s.translateFallbackAi === 0 && s.hasAi
        ? 'ai'
        : null
  const bgUrl = s.background ? getAssetUrl(s.background) : ''

  return (
    <SysRowContext.Provider value={{ rowState, flashId, tt }}>
    <div className="rc-canvas relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      {checking && (
        <div role="status" className="glass-capsule absolute bottom-4 left-1/2 z-30 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs text-fg">
          <Loader2 className="size-4 animate-spin text-accent" />{tt('updatingPreview')}
        </div>
      )}
      {/* 仅在移动端（侧边栏收起时）展示紧凑型二级子页切换条；桌面端完全通过左侧边栏二级列表切换 */}
      <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line bg-surface/35 px-3.5 py-2 md:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {SYS_SETTING_SECTIONS.map((sec) => {
          const SecIcon = sec.icon
          const active = activeSection === sec.id
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => selectMobileSection(sec.id)}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                active
                  ? 'bg-accent text-white shadow-xs'
                  : 'bg-surface/80 text-fg-2 hover:text-fg'
              )}
            >
              <SecIcon className="h-3.5 w-3.5" />
              <span>{sec.shortLabel[lang]}</span>
            </button>
          )
        })}
      </div>

      {/* 右侧独立单模块设置画布：主栏 + 宽屏「本页目录」 */}
      <div ref={scrollRef} inert={checking} aria-busy={checking} className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5 sm:py-6 lg:px-10">
        <div className="mx-auto flex w-full max-w-[1060px] justify-center gap-10">
          <div className="flex w-full min-w-0 max-w-[800px] flex-col gap-6 pb-12">
            {/* Raycast 风格当前配置模块专属横幅头（含全局设置搜索；下拉需溢出，故覆盖 rc-group 的 overflow） */}
            <div
              className="rc-group relative z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5"
              style={{ overflow: 'visible' }}
            >
              <div className="flex min-w-0 flex-1 basis-64 items-center gap-3.5">
                <div
                  className={cn(
                    'relative flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_12px_rgba(0,0,0,0.22)]',
                    activeMeta.squircleClass
                  )}
                >
                  <div className="absolute inset-0 bg-gradient-to-tr from-black/30 via-transparent to-white/20" />
                  <ActiveIcon className="relative h-5 w-5 text-white drop-shadow" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg-3">
                    <span>{tt('pageTitle')}</span>
                    <span>/</span>
                    <span className="text-accent-ink">{activeMeta.shortLabel[lang]}</span>
                  </div>
                  <h1 className="truncate text-[15px] font-semibold tracking-tight text-fg">
                    {activeMeta.label[lang]}
                  </h1>
                  <p className="mt-0.5 line-clamp-1 text-[12px] text-fg-3">
                    {activeMeta.desc[lang]}
                  </p>
                </div>
              </div>

              <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
                {activeSection === 'storage' && (
                  <Badge tone="blue" className="px-2.5 py-1 text-xs">
                    {s.storageType || 'R2 / KV'}
                  </Badge>
                )}
                {activeSection === 'notice' && (
                  <Button variant="soft" size="sm" onClick={showSavedNotice}>
                    <Megaphone className="h-3.5 w-3.5" />
                    {tt('popUpBtn')}
                  </Button>
                )}
                {activeSection === 'about' && (
                  <Badge tone={hasUpdate ? 'red' : 'green'} className="px-2.5 py-1 font-mono text-xs">
                    {DEPLOY_SHORT}
                  </Badge>
                )}
                <SettingsSearch
                  lang={lang}
                  tt={tt}
                  onSelect={jumpToEntry}
                  className="min-w-0 flex-1 sm:w-60 sm:flex-none"
                />
              </div>
            </div>

            {!canSet && (
              <div className="flex items-center gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-[13px] text-amber-600 dark:text-amber-300">
                <TriangleAlert className="h-4 w-4 shrink-0" />
                {tt('readOnly')}
              </div>
            )}

            <div key={activeSection} className="flex flex-col gap-6">
          {/* ==================== 1. 基本设置 ==================== */}
          {activeSection === 'general' && (
            <>
              <SettingGroup id="access" title={sg.access}>
                <SysRow id="register" label={tt('websiteReg')} hint={tt(passwordOff ? 'websiteRegPaused' : 'websiteRegHint')}>
                  <Switch
                    aria-label={tt('websiteReg')}
                    checked={!passwordOff && s.register === 0}
                    disabled={!canSet || saving || passwordOff}
                    onChange={on => changeField('register', on ? 0 : 1)}
                  />
                </SysRow>
                <SysRow id="loginDomain" label={tt('loginDomain')} hint={tt('loginDomainHint')}>
                  {sw('loginDomain', 1, 0)}
                </SysRow>
                <SysRow id="loginDomains" label={tt('loginDomains')} hint={tt(s.loginDomain === 1 ? 'loginDomainsHidden' : 'loginDomainsHint')}>
                  <span
                    className={cn('max-w-48 truncate text-xs text-fg-3', !loginDomains.length && 'text-amber-600 dark:text-amber-400')}
                    title={loginDomains[0]}
                  >
                    {s.loginDomains == null
                      ? tt('loginDomainsAll')
                      : fmt(tt('loginDomainsCount'), { n: loginDomains.length, total: availableDomains.size })}
                    {loginDomains[0] && ` · ${tt('loginDomainsDefault')} ${loginDomains[0]}`}
                  </span>
                  {configBtn(() => openDialog({ type: 'loginDomains' }), tt(canSet ? 'configure' : 'view'))}
                </SysRow>
                <SysRow id="regKey" label={tt('regKey')} hint={tt('regKeyHint')}>
                  <Select
                    value={s.regKey}
                    onChange={(v) => changeField('regKey', v)}
                    disabled={!canSet || saving}
                    className="w-28"
                    options={[
                      { value: 0, label: tt('enable') },
                      { value: 1, label: tt('disable') },
                      { value: 2, label: tt('optional') },
                    ]}
                  />
                </SysRow>
              </SettingGroup>

              <SettingGroup id="signInMethods" title={sg.signInMethods}>
                {(['passkeyLogin', 'passkeyRegister'] as const).map(key => (
                  <SysRow key={key} id={key} label={tt(key)} hint={tt(passwordOff ? 'passkeyRequired' : `${key}Hint`)}>
                    <Switch
                      aria-label={tt(key)}
                      checked={s[key] !== 1}
                      disabled={!canSet || saving || passwordOff}
                      onChange={on => changeField(key, on ? 0 : 1)}
                    />
                  </SysRow>
                ))}
                <SysRow id="passkeyMax" label={tt('passkeyMax')} hint={tt('passkeyMaxHint')}>
                  <Select
                    label={tt('passkeyMax')}
                    value={s.passkeyMax ?? 10}
                    onChange={n => changeField('passkeyMax', n)}
                    options={PASSKEY_LIMITS}
                    searchable={false}
                    disabled={!canSet || saving}
                    className="w-28"
                  />
                </SysRow>
                <SysRow
                  id="passwordLogin"
                  label={tt('passwordLogin')}
                  hint={tt(needsPasskeys ? 'passwordLoginNeedsPasskeys' : 'passwordLoginHint')}
                >
                  <Switch
                    aria-label={tt('passwordLogin')}
                    checked={!passwordOff}
                    disabled={!canSet || !hasPerm('*') || saving || needsPasskeys}
                    onChange={on => changeField('passwordLogin', on ? 0 : 1)}
                  />
                </SysRow>
              </SettingGroup>

              <SettingGroup id="mailboxPolicy" title={sg.mailboxPolicy}>
                <SysRow id="addEmail" label={tt('addAccount')} hint={tt('addAccountHint')}>
                  {sw('addEmail')}
                </SysRow>
                <SysRow id="manyEmail" label={tt('multipleEmail')} hint={tt('multipleEmailDesc')}>
                  {sw('manyEmail')}
                </SysRow>
                <SysRow
                  id="syncDelete"
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      {tt('syncDelete')}
                      <TriangleAlert className="h-3.5 w-3.5 text-amber-500" />
                    </span>
                  }
                  hint={tt('syncDeleteDesc')}
                >
                  {sw('syncDelete')}
                </SysRow>
                <SysRow id="emailPrefix" label={tt('emailPrefix')} hint={tt('emailPrefixHint')}>
                  <span className="text-xs text-fg-3">
                    {fmt(tt('prefixSummary'), { n: Math.max(1, s.minEmailPrefix || 1) })}
                    {s.emailPrefixFilter?.length ? ` · ${s.emailPrefixFilter.length}` : ''}
                  </span>
                  {configBtn(() => openDialog({ type: 'emailPrefix' }))}
                </SysRow>
              </SettingGroup>
            </>
          )}

          {/* ==================== 2. 个性化 ==================== */}
          {activeSection === 'custom' && (
            <>
              <SettingGroup id="brand" title={sg.brand}>
                <SysRow id="title" label={tt('websiteTitle')} hint={tt('websiteTitleHint')} wide>
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Input
                      value={titleDraft}
                      disabled={!canSet}
                      placeholder="K-Mail"
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void saveTitle()
                        }
                      }}
                      className="h-9 min-w-0 flex-1 text-[13px] sm:w-56 sm:flex-none"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!canSet || saving || (titleDraft.trim() || 'K-Mail') === (s.title || 'K-Mail')}
                      onClick={() => void saveTitle()}
                    >
                      {saving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      {tt('save')}
                    </Button>
                  </div>
                </SysRow>
              </SettingGroup>

              <SettingGroup id="loginCard" title={sg.loginCard}>
                <SysRow id="background" label={tt('loginBackground')} hint={tt('loginBackgroundHint')} wide>
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {bgUrl && !bgBroken ? (
                      <a
                        href={bgUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block min-w-0 overflow-hidden rounded-xl border border-line max-sm:flex-1"
                      >
                        <img
                          src={bgUrl}
                          alt=""
                          onError={() => setBgBroken(true)}
                          className="h-[92px] w-full object-cover transition-transform hover:scale-105 sm:w-40"
                        />
                      </a>
                    ) : (
                      <div className="flex h-[92px] w-40 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line-strong bg-surface-2 text-fg-3 max-sm:min-w-0 max-sm:flex-1">
                        <ImageIcon className="h-5 w-5" strokeWidth={1.6} />
                        <span className="text-[11px]">{tt('noBackground')}</span>
                      </div>
                    )}
                    <div className="flex flex-col gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canSet}
                        onClick={() => openDialog({ type: 'background' })}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        {tt('edit')}
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={!canSet || !s.background}
                        onClick={removeBackground}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {tt('delete')}
                      </Button>
                    </div>
                  </div>
                </SysRow>
                <SysRow
                  id="loginOpacity"
                  label={tt('loginBoxOpacity')}
                  hint={tt('loginBoxOpacityHint')}
                  wide
                >
                  {!s.background && (
                    <span className="max-sm:w-full">
                      <Badge tone="amber">{tt('loginBoxOpacityNeedBg')}</Badge>
                    </span>
                  )}
                  <input
                    type="range"
                    min={LOGIN_OPACITY_MIN * 100}
                    max={100}
                    step={1}
                    value={Math.round(opacity * 100)}
                    disabled={!canSet}
                    aria-label={tt('loginBoxOpacity')}
                    onChange={(e) => changeOpacity(Number(e.target.value) / 100)}
                    className="w-32 cursor-pointer accent-[var(--c-accent)] disabled:cursor-not-allowed disabled:opacity-50 max-sm:min-w-0 max-sm:flex-1"
                  />
                  <NumberField
                    value={Math.round(opacity * 100)}
                    onChange={(v) => changeOpacity(v / 100)}
                    min={LOGIN_OPACITY_MIN * 100}
                    max={100}
                    suffix="%"
                    disabled={!canSet}
                    className="h-9 w-24"
                  />
                </SysRow>
                <SysRow
                  id="loginPreview"
                  label={tt('loginPreview')}
                  hint={tt('loginPreviewHint')}
                  extra={<LoginPagePreview opacity={opacity} background={s.background} lang={lang} tt={tt} />}
                />
              </SettingGroup>
            </>
          )}

          {/* ==================== 3. 邮件设置 ==================== */}
          {activeSection === 'email' && (
            <>
              <SettingGroup id="mailCore" title={sg.mailCore}>
                <SysRow id="receive" label={tt('receiveEmail')} hint={tt('receiveEmailHint')}>
                  {sw('receive')}
                </SysRow>
                <SysRow id="autoRefresh" label={tt('autoRefresh')} hint={tt('autoRefreshDesc')}>
                  {sw('autoRefresh', 2, 1)}
                </SysRow>
                <SysRow id="send" label={tt('sendEmail')} hint={tt('sendEmailHint')}>
                  {sw('send')}
                </SysRow>
                <SysRow id="noRecipient" label={tt('noRecipientTitle')} hint={tt('noRecipientDesc')}>
                  {sw('noRecipient')}
                </SysRow>
              </SettingGroup>

              <SettingGroup id="delivery" title={sg.delivery}>
                {s.hasCfEmail ? (
                  <SysRow id="delivery" label={tt('cloudflareEmailSending')} hint={tt('cfEmailHint')}>
                    <Badge tone="green">{tt('enabled')}</Badge>
                  </SysRow>
                ) : deliveryRow('resendTokens')}
                {deliveryRow('sendflareTokens')}
              </SettingGroup>

              <SettingGroup id="governance" title={sg.governance}>
                <SysRow id="blacklist" label={tt('blackList')} hint={tt('blackListDesc')}>
                  {blackCount > 0 && (
                    <span className="text-xs text-fg-3">
                      {fmt(tt('blackSummary'), { n: blackCount })}
                    </span>
                  )}
                  {configBtn(() => openDialog({ type: 'blacklist' }))}
                </SysRow>
                <SysRow id="autoClean" label={tt('autoClean')} hint={tt('autoCleanDesc')}>
                  {s.autoCleanDays > 0 ? (
                    <Badge tone="blue">
                      {fmt(tt('autoCleanRetain'), { days: s.autoCleanDays })}
                    </Badge>
                  ) : (
                    <StatusText on={false} tt={tt} />
                  )}
                  {configBtn(() => openDialog({ type: 'autoClean' }))}
                </SysRow>
                <SysRow id="trashRetentionDays" label={tt('trashRetentionDays')} hint={tt('trashRetentionHint')}>
                  <Select
                    label={tt('trashRetentionDays')}
                    value={customTrashDays ? 0 : trashDays}
                    onChange={(days) => {
                      if (days === 0) openDialog({ type: 'trashRetentionDays' })
                      else if (days !== trashDays) void changeField('trashRetentionDays', days)
                    }}
                    disabled={!canSet || saving}
                    className="w-44"
                    options={[
                      ...TRASH_DAY_PRESETS.map((days) => ({ value: days, label: trashDayLabel(days) })),
                      {
                        value: 0,
                        label: customTrashDays
                          ? `${tt('trashRetentionCustom')} · ${trashDayLabel(trashDays)}`
                          : tt('trashRetentionCustom'),
                      },
                    ]}
                  />
                </SysRow>
              </SettingGroup>
            </>
          )}

          {/* ==================== 邮箱域名 ==================== */}
          {activeSection === 'domains' && (
            <>
              <SettingGroup id="mailDomains" title={sg.mailDomains}>
                <div id={sysRowDomId('mailDomains')} className="p-4">
                  <MailDomainsPanel
                    lang={lang}
                    tt={tt}
                    canSet={canSet}
                    listClassName="max-h-[62vh]"
                    onChanged={() => {
                      void load(true)
                      refreshConfig()
                    }}
                  />
                </div>
              </SettingGroup>

              <SettingGroup id="subWorkers" title={sg.subWorkers}>
                <div id={sysRowDomId('subWorkers')} className="p-4">
                  <SubWorkersPanel
                    lang={lang}
                    tt={tt}
                    canSet={canSet}
                    onChanged={() => {
                      void load(true)
                      refreshConfig()
                    }}
                  />
                </div>
              </SettingGroup>
            </>
          )}

          {/* ==================== 4. 邮件推送 ==================== */}
          {activeSection === 'push' && (
            <>
              <SettingGroup id="pushChannels" title={sg.pushChannels}>
                <SysRow id="forwardEmail" label={tt('otherEmail')} hint={tt('otherEmailDesc')}>
                  <StatusText on={s.forwardStatus === 0} tt={tt} />
                  {configBtn(() => openDialog({ type: 'forwardEmail' }))}
                </SysRow>
                <SysRow id="webhook" label={tt('webhook')} hint={tt('webhookDesc')}>
                  <StatusText on={s.webhookStatus === 0} tt={tt} />
                  {configBtn(() => openDialog({ type: 'webhook' }))}
                </SysRow>
              </SettingGroup>

              <SettingGroup id="pushScope" title={sg.pushScope}>
                <SysRow id="forwardRules" label={tt('forwardingRules')} hint={tt('forwardingRulesDesc')}>
                  <Badge tone={s.ruleType === 0 ? 'gray' : 'violet'}>
                    {s.ruleType === 0 ? tt('forwardAll') : tt('rules')}
                  </Badge>
                  {configBtn(() => openDialog({ type: 'forwardRules' }))}
                </SysRow>
              </SettingGroup>
            </>
          )}

          {/* ==================== 5. 对象存储 ==================== */}
          {activeSection === 'storage' && (
            <SettingGroup id="storageEngine" title={sg.storageEngine}>
              <SysRow id="storageType" label={tt('storageType')} hint={tt('storageTypeHint')}>
                <Badge tone="blue" className="px-2.5 text-xs">
                  {s.storageType || '—'}
                </Badge>
              </SysRow>
              <SysRow id="s3" label={tt('s3Configuration')} hint={tt('s3Hint')}>
                {s3Configured && <Badge tone="green">{tt('s3Configured')}</Badge>}
                {configBtn(() => openDialog({ type: 's3' }))}
              </SysRow>
            </SettingGroup>
          )}

          {/* ==================== 6. Turnstile 人机验证 ==================== */}
          {activeSection === 'turnstile' && (
            <>
              <SettingGroup id="turnstilePolicy" title={sg.turnstilePolicy}>
                {verifyRow('signUpVerification', 'registerVerify', 'regVerifyCount')}
                {verifyRow('loginVerification', 'loginVerify', 'loginVerifyCount')}
                {verifyRow('addEmailVerification', 'addEmailVerify', 'addVerifyCount')}
              </SettingGroup>

              <SettingGroup id="turnstileKeys" title={sg.turnstileKeys}>
                <SysRow id="siteKey" label={tt('siteKey')}>
                  <span className="font-mono text-xs text-fg-2">
                    {maskSiteKey(s.siteKey) || (
                      <span className="font-sans text-fg-3">{tt('notSet')}</span>
                    )}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canSet}
                    onClick={() => openDialog({ type: 'turnstile' })}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {tt('edit')}
                  </Button>
                </SysRow>
                <SysRow id="secretKey" label={tt('secretKey')}>
                  <span className="font-mono text-xs text-fg-2">
                    {s.secretKey || (
                      <span className="font-sans text-fg-3">{tt('notSet')}</span>
                    )}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canSet}
                    onClick={() => openDialog({ type: 'turnstile' })}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {tt('edit')}
                  </Button>
                </SysRow>
              </SettingGroup>
            </>
          )}

          {/* ==================== 7. 系统公告 ==================== */}
          {activeSection === 'notice' && (
            <SettingGroup id="noticeConfig" title={sg.noticeConfig}>
              <SysRow id="noticePopup" label={tt('noticePopup')} hint={tt('noticePopupHint')}>
                <StatusText on={s.notice === 0} tt={tt} />
                {configBtn(() => openDialog({ type: 'notice' }))}
              </SysRow>
              <SysRow id="popUp" label={tt('popUp')} hint={tt('popUpHint')}>
                <Button variant="soft" size="sm" onClick={showSavedNotice}>
                  <Megaphone className="h-3.5 w-3.5" />
                  {tt('popUpBtn')}
                </Button>
              </SysRow>
            </SettingGroup>
          )}

          {/* ==================== 8. AI 翻译 ==================== */}
          {activeSection === 'ai' && (
            <>
            <SettingGroup id="aiTranslate" title={sg.aiTranslate}>
              <SysRow id="aiTranslate" label={tt('emailTranslate')} hint={tt('emailTranslateHint')}>
                {s.aiTranslate === 0 && !translateProvider && (
                  <Badge tone="amber">{tt('translateNoService')}</Badge>
                )}
                {sw('aiTranslate')}
              </SysRow>
              <SysRow id="translate" label={tt('translateService')} hint={tt('translateServiceHint')}>
                {translateProvider === 'api' ? (
                  <>
                    <Badge tone="green" className="max-w-44">
                      <span className="truncate">{activeProviders[0].name || activeProviders[0].model}</span>
                    </Badge>
                    {activeProviders.length > 1 && (
                      <Badge tone="gray" className="font-mono">+{activeProviders.length - 1}</Badge>
                    )}
                  </>
                ) : translateProvider === 'ai' ? (
                  <Badge tone="blue">{tt('translateUsingAi')}</Badge>
                ) : (
                  <span className="text-xs text-fg-3">{tt('notSet')}</span>
                )}
                {configBtn(() => openDialog({ type: 'translate' }))}
              </SysRow>
              <SysRow id="translateFallbackAi" label={tt('translateFallback')} hint={tt('translateFallbackHint')}>
                {!s.hasAi && <Badge tone="amber">{tt('noAiBinding')}</Badge>}
                {sw('translateFallbackAi')}
              </SysRow>
              <SysRow id="translateLimit" label={tt('translateLimit')} hint={tt('translateLimitHint')}>
                <span className="text-xs text-fg-3">
                  {s.translateDailyLimit > 0
                    ? fmt(tt('translateLimitSummary'), { n: s.translateDailyLimit })
                    : tt('unlimited')}
                </span>
                {configBtn(() => openDialog({ type: 'translateLimit' }))}
              </SysRow>
            </SettingGroup>

            <SettingGroup id="translateCache" title={sg.translateCache}>
              <TranslateCacheRows
                setting={s}
                canSet={canSet}
                saving={saving}
                tt={tt}
                lang={lang}
                confirm={confirm}
                onChangeDays={(days) => changeField('translateCacheDays', days)}
              />
            </SettingGroup>
            </>
          )}

          {/* ==================== 9. OAuth2 登录 ==================== */}
          {activeSection === 'oauth' && (
            <SettingGroup id="oauthProviders" title={sg.oauthProviders}>
              {OAUTH_PLATFORMS.map((p) => (
                <SysRow
                  key={p.key}
                  id={`oauth-${p.key}`}
                  label={
                    <span className="inline-flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-2">
                        {p.icon}
                      </span>
                      {p.label}
                    </span>
                  }
                >
                  <StatusText on={s[`${p.key}Switch`] === 0} tt={tt} />
                  {configBtn(() => openDialog({ type: 'oauth', platform: p.key }))}
                </SysRow>
              ))}
            </SettingGroup>
          )}

          {/* ==================== 10. 关于系统 ==================== */}
          {activeSection === 'about' && (
            <>
              <SettingGroup id="versionUpdate" title={sg.versionUpdate}>
                <UpdateRows
                  state={updateState}
                  onCheck={() => void checkUpdate(true)}
                  tt={tt}
                  lang={lang}
                />
              </SettingGroup>

              <SettingGroup id="runtimeEnv" title={sg.runtimeEnv}>
                <RuntimeRows info={runtime.info} fallback={runtime.fallback} tt={tt} />
              </SettingGroup>

              <SettingGroup id="aboutInfo" title={sg.aboutInfo}>
                <SysRow id="community" label={tt('community')}>
                  <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                    <Button variant="secondary" size="sm" tabIndex={-1}>
                      <Github className="h-3.5 w-3.5" />
                      GitHub
                    </Button>
                  </a>
                </SysRow>
                <SysRow id="help" label={tt('help')}>
                  <a href={PROJECT_DOCS_URL} target="_blank" rel="noopener noreferrer">
                    <Button variant="secondary" size="sm" tabIndex={-1}>
                      <BookOpen className="h-3.5 w-3.5" />
                      {tt('document')}
                    </Button>
                  </a>
                </SysRow>
              </SettingGroup>
            </>
          )}
            </div>
          </div>

          <aside className="hidden w-52 shrink-0 xl:block">
            <PageOutline scrollRef={scrollRef} contentKey={activeSection} tt={tt} />
          </aside>
        </div>
      </div>

      <Modal
        open={dialogOpen && Boolean(dlg)}
        onOpenChange={setDialogOpen}
        title={dlg?.title || ''}
        description={dlg && 'desc' in dlg ? dlg.desc : undefined}
        icon={dlg && 'icon' in dlg ? dlg.icon : undefined}
        maxWidth={(dlg && 'width' in dlg && dlg.width) || 'max-w-md'}
      >
        {dlg?.body}
      </Modal>

      {confirmElement}
      <NoticeToast data={notice} onClose={closeNotice} />
    </div>
    </SysRowContext.Provider>
  )
}
