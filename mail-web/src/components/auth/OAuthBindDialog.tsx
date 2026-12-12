import React, { useState } from 'react'
import { KeyRound, Link2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, ApiError, type WebsiteConfig } from '@/lib/api'
import { getText, type Lang } from '@/lib/i18n'
import { Button, Modal } from '@/components/ui'
import { authText } from './texts'
import { EmailField, fieldClass, fieldIconClass, fieldInputClass, toFullEmail, useLoginDomain } from './fields'
import { getEmailName, isEmail } from './verify'

/** 第三方账号首次登录时注册并绑定邮箱，对应 mail-vue 登录页的 bind-dialog */
export function OAuthBindDialog({
  open,
  onOpenChange,
  oauthUserId,
  config,
  lang,
  onAuthenticated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  oauthUserId: string
  config: WebsiteConfig
  lang: Lang
  onAuthenticated: (token: string) => void
}) {
  const at = (k: Parameters<typeof authText>[1], v?: Record<string, string | number>) => authText(lang, k, v)
  const { domains, domain, setDomain, hideDomain } = useLoginDomain(config)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (loading) return
    const input = email.trim()
    if (!input) {
      toast.error(at('emptyEmail'))
      return
    }
    const minPrefix = config.minEmailPrefix ?? 0
    if (getEmailName(input).length < minPrefix) {
      toast.error(at('minEmailPrefix', { n: minPrefix }))
      return
    }
    const fullEmail = toFullEmail(input, domain, hideDomain)
    if (!isEmail(fullEmail)) {
      toast.error(at('notEmail'))
      return
    }
    if (config.regKey === 0 && !code.trim()) {
      toast.error(at('emptyRegKey'))
      return
    }
    setLoading(true)
    try {
      const data = await api.oauthBindUser({ email: fullEmail, oauthUserId, code: code.trim() })
      onAuthenticated(data.token)
    } catch (err) {
      toast.error(err instanceof ApiError || err instanceof Error ? err.message : 'Failed')
      setLoading(false)
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={at('oauthBindTitle')}
      description={at('oauthBindDesc')}
      icon={<Link2 className="h-5 w-5" />}
      maxWidth="max-w-[400px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <EmailField
          value={email}
          onChange={setEmail}
          domain={domain}
          onDomainChange={setDomain}
          domains={domains}
          hideDomain={hideDomain}
          placeholder={hideDomain ? at('emailAccount') : getText(lang, 'emailPrefix')}
          selectDomainLabel={getText(lang, 'selectDomain')}
          autoFocus
        />
        {(config.regKey === 0 || config.regKey === 2) && (
          <div className={fieldClass}>
            <div className={fieldIconClass}>
              <KeyRound className="h-4 w-4" />
            </div>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={config.regKey === 0 ? at('regKey') : at('regKeyOptional')}
              className={fieldInputClass}
            />
          </div>
        )}
        <Button type="submit" variant="primary" size="lg" className="mt-2 w-full rounded-xl" disabled={loading}>
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>{at('bind')}</span>
        </Button>
      </form>
    </Modal>
  )
}
