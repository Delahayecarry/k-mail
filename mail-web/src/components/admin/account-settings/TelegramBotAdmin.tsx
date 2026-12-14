import { useCallback, useEffect, useState } from 'react'
import { Bot, ExternalLink, Link2, Loader2, Repeat, Settings2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { http } from '@/lib/api'
import type { Lang } from '@/lib/i18n'
import { Button, Input, Modal } from '@/components/ui'
import { Field, Select, Switch, pick, useConfirm } from '../kit'
import { DICT as SYS_DICT } from '../sys-settings/dict'
import { TgBotProfileForm } from '../sys-settings/dialogs'
import { TagInput, isNumeric, splitList, type SettingData } from '../sys-settings/shared'
import { TelegramIcon } from './TelegramIcon'
import { DEFAULT_PREVIEW_MINUTES, PREVIEW_MINUTES } from '../../../../../shared/mail-media.mts'

const DICT = {
  zh: {
    title: '站点机器人',
    previewTtl: '邮件预览链接有效期',
    previewHint: '适用于站点和个人机器人新生成的链接。到期后需登录邮箱查看，已推送的消息不会被删除。',
    adminOnly: '仅管理员可见',
    // 机器人
    botMissing: '还没有连接站点机器人',
    botMissingHint: '连接后，用户可以一键绑定 Telegram，也能一键创建自己的机器人',
    connect: '连接机器人',
    botHint: '用户默认通过它绑定和接收邮件',
    profile: '资料',
    replace: '更换',
    remove: '移除',
    removeConfirm: '移除站点机器人？',
    removeDesc: '全站推送会停止，通过它绑定的用户会被解绑；用户自己的机器人不受影响。之后可以随时重新连接。',
    removed: '已移除站点机器人',
    connectTitle: '连接站点机器人',
    replaceTitle: '更换站点机器人',
    connectDesc: '在 @BotFather 建一个机器人，把 Token 粘贴进来',
    step1: '在 Telegram 里打开',
    step2: '发送 /newbot，按提示起名字和用户名（用户名要以 bot 结尾）',
    step3: '把 BotFather 回复里的 Token 粘贴到下面',
    token: '机器人 Token',
    replaceHint: '换成另一个机器人后，原来通过站点机器人绑定的用户需要重新绑定',
    tokenEmpty: '请粘贴机器人 Token',
    connected: '已连接 {name}',
    save: '保存',
    cancel: '取消',
    // 全站推送
    sitePush: '全站推送',
    sitePushDesc: '把全站收到的所有邮件推送到指定的 Chat ID，适合管理员自己监控',
    sitePushChats: '推送到 {n} 个 Chat ID',
    sitePushNoChat: '还没有填写 Chat ID',
    sitePushTitle: '全站推送',
    sitePushModalDesc: '收到的每封邮件都会推送到下面的 Chat ID，仍受系统设置里「转发规则」限制',
    chatIds: '接收的 Chat ID',
    chatIdsHint: '可以填你自己的 Telegram 用户 ID 或群组 ID；先在 Telegram 里和机器人说句话，它才能给你发消息',
    display: '消息里显示',
    from: '发件人',
    to: '收件人',
    body: '邮件正文',
    show: '显示',
    hide: '隐藏',
    onlyName: '仅名字',
    // 链接域名
    domain: '查看链接域名',
    domainDesc: '推送消息里「查看全文」使用的网址',
    domainEmpty: '未设置，使用当前访问的网址',
    domainTitle: '查看链接域名',
    domainModalDesc: '填写这个站点（Worker）的自定义域名，推送里的「查看全文」和机器人的回调都会用它',
    domainPlaceholder: 'mail.example.com',
    edit: '修改',
    settings: '设置',
    saved: '保存成功',
    loadFailed: '无法读取机器人配置',
  },
  en: {
    title: 'Site bot',
    previewTtl: 'Email preview link lifetime',
    previewHint: 'Applies to new links from site and personal bots. After expiry, sign in to read the email. Telegram messages are not deleted.',
    adminOnly: 'Admins only',
    botMissing: 'No site bot connected',
    botMissingHint: 'Once connected, users can link Telegram in one click and create their own bot',
    connect: 'Connect bot',
    botHint: 'Users link and receive mail through it by default',
    profile: 'Profile',
    replace: 'Replace',
    remove: 'Remove',
    removeConfirm: 'Remove the site bot?',
    removeDesc: 'Site-wide push stops and users linked through it are unlinked. Users’ own bots keep working. You can reconnect anytime.',
    removed: 'Site bot removed',
    connectTitle: 'Connect site bot',
    replaceTitle: 'Replace site bot',
    connectDesc: 'Create a bot with @BotFather and paste its token',
    step1: 'In Telegram, open',
    step2: 'Send /newbot and pick a name and a username (must end in "bot")',
    step3: 'Paste the token from BotFather’s reply below',
    token: 'Bot token',
    replaceHint: 'After switching to another bot, users linked through the site bot need to link again',
    tokenEmpty: 'Please paste the bot token',
    connected: 'Connected {name}',
    save: 'Save',
    cancel: 'Cancel',
    sitePush: 'Site-wide push',
    sitePushDesc: 'Push every incoming email on the site to the given Chat IDs, for admin monitoring',
    sitePushChats: 'Pushing to {n} Chat ID(s)',
    sitePushNoChat: 'No Chat IDs yet',
    sitePushTitle: 'Site-wide push',
    sitePushModalDesc: 'Every incoming email is pushed to these Chat IDs, subject to the forwarding rules in System settings',
    chatIds: 'Chat IDs',
    chatIdsHint: 'Your Telegram user ID or a group ID. Say hi to the bot first so it can message you',
    display: 'Show in messages',
    from: 'Sender',
    to: 'Recipient',
    body: 'Body',
    show: 'Show',
    hide: 'Hide',
    onlyName: 'Name only',
    domain: 'Link domain',
    domainDesc: 'Used by the "View email" button in pushes',
    domainEmpty: 'Not set; uses the current site address',
    domainTitle: 'Link domain',
    domainModalDesc: 'This site’s (Worker) custom domain, used by "View email" links and bot callbacks',
    domainPlaceholder: 'mail.example.com',
    edit: 'Edit',
    settings: 'Settings',
    saved: 'Saved',
    loadFailed: 'Could not load bot settings',
  },
}

type DialogKind = 'connect' | 'profile' | 'fresh' | 'push' | 'domain'

/** 个人设置 → Telegram 推送里的管理员区块：站点机器人、全站推送和查看链接域名 */
export function TelegramBotAdmin({
  lang,
  onChanged,
}: {
  lang: Lang
  /** 站点机器人变化后通知上层刷新（例如个人绑定状态） */
  onChanged: () => void
}) {
  const tt = pick(lang, DICT)
  const st = pick(lang, SYS_DICT)
  const { confirm, confirmElement } = useConfirm(lang)
  const [setting, setSetting] = useState<SettingData | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [bot, setBot] = useState<{ username: string; name: string } | null>(null)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const data = await http.get<SettingData>('/setting/query', undefined, AbortSignal.timeout(15_000))
      setSetting(data)
      return data
    } catch {
      setFailed(true)
      return null
    }
  }, [])

  const loadBot = useCallback(async (hasToken: boolean) => {
    if (!hasToken) return setBot(null)
    try {
      const data = await http.get<{ username: string; name: string }>('/setting/tgBotProfile')
      setBot({ username: data.username, name: data.name })
    } catch {
      setBot(null)
    }
  }, [])

  const reload = useCallback(async () => {
    const data = await load()
    if (data) await loadBot(Boolean(data.tgBotToken))
  }, [load, loadBot])

  useEffect(() => {
    void reload()
  }, [reload])

  const saveSetting = async (form: Record<string, unknown>, opts: { toast?: boolean } = {}) => {
    if (saving) return false
    setSaving(true)
    try {
      await http.put('/setting/set', form)
      await load()
      if (opts.toast !== false) toast.success(tt('saved'))
      return true
    } catch (err) {
      toast.error((err as Error).message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleSitePush = (on: boolean) => {
    if (!setting) return
    const prev = setting.tgBotStatus
    setSetting({ ...setting, tgBotStatus: on ? 0 : 1 })
    void saveSetting({ tgBotStatus: on ? 0 : 1 }, { toast: false }).then((ok) => {
      if (!ok) setSetting((s) => (s ? { ...s, tgBotStatus: prev } : s))
    })
  }

  const removeBot = async () => {
    const ok = await confirm({ title: tt('removeConfirm'), description: tt('removeDesc'), confirmText: tt('remove'), danger: true })
    if (!ok) return
    setSaving(true)
    try {
      await http.delete('/setting/tgBot')
      await reload()
      onChanged()
      toast.success(tt('removed'))
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const hasToken = Boolean(setting?.tgBotToken)
  const chats = setting ? splitList(setting.tgChatId) : []

  const dialogMeta: Record<DialogKind, { title: string; desc: string }> = {
    connect: { title: hasToken ? tt('replaceTitle') : tt('connectTitle'), desc: tt('connectDesc') },
    profile: { title: st('tgBotProfile'), desc: st('tgBotProfileDesc') },
    fresh: { title: st('tgBotProfile'), desc: st('tgBotProfileDesc') },
    push: { title: tt('sitePushTitle'), desc: tt('sitePushModalDesc') },
    domain: { title: tt('domainTitle'), desc: tt('domainModalDesc') },
  }

  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 px-0.5 text-[13px] font-semibold tracking-tight text-fg">
        {tt('title')}
        <span className="rounded bg-amber-500/12 px-1.5 py-px text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
          {tt('adminOnly')}
        </span>
      </h3>
      <div className="rc-group">
        {!setting ? (
          <div className="rc-row text-[12.5px] text-fg-3">
            {failed ? (
              <>
                {tt('loadFailed')}
                <Button size="sm" onClick={() => void reload()}>{st('retry')}</Button>
              </>
            ) : <Loader2 className="h-4 w-4 animate-spin" />}
          </div>
        ) : (
          <>
            {/* 站点机器人 */}
            <div className="rc-row flex-wrap">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#37BBFE] to-[#007DBB] text-white">
                  <TelegramIcon className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0">
                  {hasToken ? (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-fg">
                        <span className="truncate">{bot?.name || setting.tgBotToken}</span>
                        {bot?.username && <span className="truncate font-mono text-[12px] font-normal text-fg-3">@{bot.username}</span>}
                      </div>
                      <p className="mt-0.5 text-[12px] text-fg-3">{tt('botHint')}</p>
                    </>
                  ) : (
                    <>
                      <div className="text-[13px] font-medium text-fg">{tt('botMissing')}</div>
                      <p className="mt-0.5 text-[12px] text-fg-3">{tt('botMissingHint')}</p>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {hasToken ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setDialog('profile')} disabled={saving}>
                      <Bot className="h-3.5 w-3.5" />
                      {tt('profile')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDialog('connect')} disabled={saving}>
                      <Repeat className="h-3.5 w-3.5" />
                      {tt('replace')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void removeBot()} disabled={saving}>
                      <Trash2 className="h-3.5 w-3.5" />
                      {tt('remove')}
                    </Button>
                  </>
                ) : (
                  <Button variant="primary" size="sm" onClick={() => setDialog('connect')} disabled={saving}>
                    <Link2 className="h-3.5 w-3.5" />
                    {tt('connect')}
                  </Button>
                )}
              </div>
            </div>

            <div className="rc-row flex-wrap">
              <div className="min-w-40 flex-1">
                <div className="text-[13px] font-medium text-fg">{tt('previewTtl')}</div>
                <p className="mt-0.5 text-[12px] text-fg-3">{tt('previewHint')}</p>
              </div>
              <Select label={tt('previewTtl')} className="w-32" disabled={saving}
                value={setting.tgPreviewMinutes ?? DEFAULT_PREVIEW_MINUTES}
                onChange={value => void saveSetting({ tgPreviewMinutes: value })}
                options={PREVIEW_MINUTES.map(value => ({
                  value, label: value < 60 ? `${value} ${lang === 'zh' ? '分钟' : 'min'}`
                    : value > 1440 ? `${value / 1440} ${lang === 'zh' ? '天' : 'days'}` : `${value / 60} ${lang === 'zh' ? '小时' : 'h'}`
                }))} />
            </div>
            {hasToken && (
              <>
                {/* 全站推送 */}
                <div className="rc-row flex-wrap">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-fg">{tt('sitePush')}</div>
                    <p className="mt-0.5 text-[12px] text-fg-3">
                      {tt('sitePushDesc')}
                      {' · '}
                      {chats.length ? tt('sitePushChats').replace('{n}', String(chats.length)) : tt('sitePushNoChat')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setDialog('push')} disabled={saving}>
                      <Settings2 className="h-3.5 w-3.5" />
                      {tt('settings')}
                    </Button>
                    <Switch checked={setting.tgBotStatus === 0} disabled={saving} onChange={toggleSitePush} />
                  </div>
                </div>

                {/* 查看链接域名 */}
                <div className="rc-row flex-wrap">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-fg">{tt('domain')}</div>
                    <p className="mt-0.5 text-[12px] text-fg-3">
                      {tt('domainDesc')}
                      {' · '}
                      {setting.customDomain ? <span className="font-mono">{setting.customDomain}</span> : tt('domainEmpty')}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setDialog('domain')} disabled={saving}>
                    {tt('edit')}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
      </div>

      <Modal
        open={dialog !== null && Boolean(setting)}
        onOpenChange={(open) => !open && setDialog(null)}
        title={dialog ? dialogMeta[dialog].title : ''}
        description={dialog ? dialogMeta[dialog].desc : undefined}
        maxWidth="max-w-lg"
      >
        {setting && dialog === 'connect' && (
          <ConnectForm
            tt={tt}
            replacing={hasToken}
            onCancel={() => setDialog(null)}
            onDone={async (fresh) => {
              await reload()
              onChanged()
              setDialog(fresh ? 'fresh' : null)
            }}
          />
        )}
        {setting && (dialog === 'profile' || dialog === 'fresh') && (
          <TgBotProfileForm
            key={dialog}
            tt={st}
            canSet
            fresh={dialog === 'fresh'}
            onDone={() => {
              setDialog(null)
              void loadBot(true)
              onChanged()
            }}
          />
        )}
        {setting && dialog === 'push' && (
          <SitePushForm
            tt={tt}
            st={st}
            setting={setting}
            saving={saving}
            onCancel={() => setDialog(null)}
            onSave={async (form) => {
              if (await saveSetting(form)) setDialog(null)
            }}
          />
        )}
        {setting && dialog === 'domain' && (
          <DomainForm
            tt={tt}
            value={setting.customDomain || ''}
            saving={saving}
            onCancel={() => setDialog(null)}
            onSave={async (customDomain) => {
              if (await saveSetting({ customDomain })) setDialog(null)
            }}
          />
        )}
      </Modal>
      {confirmElement}
    </div>
  )
}

type Tt = ReturnType<typeof pick<(typeof DICT)['zh']>>

function ConnectForm({
  tt,
  replacing,
  onCancel,
  onDone,
}: {
  tt: Tt
  replacing: boolean
  onCancel: () => void
  /** fresh：连接了新机器人，接着打开机器人资料起名字 */
  onDone: (fresh: boolean) => void | Promise<void>
}) {
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    const value = token.trim()
    if (!value) return void toast.error(tt('tokenEmpty'))
    setSaving(true)
    try {
      const bot = await http.put<{ username: string; name: string }>('/setting/tgBot', { token: value })
      toast.success(tt('connected').replace('{name}', bot.name || `@${bot.username}`))
      await onDone(true)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <ol className="space-y-2.5 rounded-xl border border-line bg-surface-2/60 px-3.5 py-3">
        {[
          <>
            {tt('step1')}
            <a
              href="https://t.me/BotFather"
              target="_blank"
              rel="noopener noreferrer"
              className="ml-1 inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
            >
              @BotFather
              <ExternalLink className="h-3 w-3" />
            </a>
          </>,
          tt('step2'),
          tt('step3'),
        ].map((text, i) => (
          <li key={i} className="flex items-start gap-2.5 text-[13px] leading-snug text-fg-2">
            <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-ink">
              {i + 1}
            </span>
            <span className="min-w-0 flex-1">{text}</span>
          </li>
        ))}
      </ol>
      <Field label={tt('token')} hint={replacing ? tt('replaceHint') : undefined}>
        <Input
          autoFocus
          value={token}
          spellCheck={false}
          autoComplete="off"
          placeholder="123456789:AAH..."
          onChange={(e) => setToken(e.target.value)}
          className="font-mono text-[13px]"
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {tt('cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {tt('save')}
        </Button>
      </div>
    </form>
  )
}

function SitePushForm({
  tt,
  st,
  setting,
  saving,
  onCancel,
  onSave,
}: {
  tt: Tt
  st: ReturnType<typeof pick<(typeof SYS_DICT)['zh']>>
  setting: SettingData
  saving: boolean
  onCancel: () => void
  onSave: (form: Record<string, unknown>) => void | Promise<void>
}) {
  const [chatIds, setChatIds] = useState(splitList(setting.tgChatId))
  const [msgFrom, setMsgFrom] = useState(setting.tgMsgFrom)
  const [msgTo, setMsgTo] = useState(setting.tgMsgTo)
  const [msgText, setMsgText] = useState(setting.tgMsgText)
  const showHide = [
    { value: 'show', label: tt('show') },
    { value: 'hide', label: tt('hide') },
  ]

  return (
    <div className="space-y-4">
      <Field label={tt('chatIds')} hint={tt('chatIdsHint')}>
        <TagInput value={chatIds} onChange={setChatIds} validate={isNumeric} tt={st} tone="amber" placeholder="123456789" />
      </Field>
      <div>
        <div className="mb-1.5 text-[13px] font-medium text-fg-2">{tt('display')}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={<span className="text-[12px] font-normal text-fg-3">{tt('from')}</span>}>
            <Select
              value={msgFrom}
              onChange={setMsgFrom}
              className="w-full"
              options={[...showHide, { value: 'only-name', label: tt('onlyName') }]}
            />
          </Field>
          <Field label={<span className="text-[12px] font-normal text-fg-3">{tt('to')}</span>}>
            <Select value={msgTo} onChange={setMsgTo} className="w-full" options={showHide} />
          </Field>
          <Field label={<span className="text-[12px] font-normal text-fg-3">{tt('body')}</span>}>
            <Select value={msgText} onChange={setMsgText} className="w-full" options={showHide} />
          </Field>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {tt('cancel')}
        </Button>
        <Button
          variant="primary"
          disabled={saving}
          onClick={() => void onSave({ tgChatId: chatIds.join(','), tgMsgFrom: msgFrom, tgMsgTo: msgTo, tgMsgText: msgText })}
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {tt('save')}
        </Button>
      </div>
    </div>
  )
}

function DomainForm({
  tt,
  value,
  saving,
  onCancel,
  onSave,
}: {
  tt: Tt
  value: string
  saving: boolean
  onCancel: () => void
  onSave: (value: string) => void | Promise<void>
}) {
  const [domain, setDomain] = useState(value)
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void onSave(domain.trim())
      }}
    >
      <Input autoFocus value={domain} placeholder={tt('domainPlaceholder')} onChange={(e) => setDomain(e.target.value)} className="font-mono text-[13px]" />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {tt('cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {tt('save')}
        </Button>
      </div>
    </form>
  )
}
