import type { Lang } from '@/lib/i18n'

const dict = {
  zh: {
    emailAccount: '完整邮箱地址',
    emptyEmail: '邮箱不能为空',
    notEmail: '输入的邮箱不合法',
    emptyPwd: '密码不能为空',
    pwdLength: '密码至少六位',
    minEmailPrefix: '邮箱名至少{n}位',
    confirmPwdFail: '两次密码输入不一致',
    emptyRegKey: '注册码不能为空',
    regKey: '注册码',
    regKeyOptional: '注册码（可选）',
    regSuccess: '注册成功',
    botVerify: '请完成人机验证',
    verifyFailed: '人机验证加载失败',
    verifyRetry: '重新加载',
    verifyLoading: '正在加载人机验证…',
    verifyTitle: '人机验证',
    verifyDesc: '完成验证后将自动继续',
    orContinueWith: '或使用以下方式',
    oauthSigningIn: '正在通过第三方账号登录…',
    oauthBindTitle: '注册邮箱',
    oauthBindDesc: '首次使用第三方账号登录，请注册并绑定一个邮箱',
    oauthBindHint: '请注册绑定一个邮箱',
    bind: '绑定',
    projectLink: '项目地址',
    close: '关闭',
  },
  en: {
    emailAccount: 'Full email address',
    emptyEmail: 'Email cannot be empty',
    notEmail: 'Invalid email',
    emptyPwd: 'Password cannot be empty',
    pwdLength: 'Password must be at least 6 characters',
    minEmailPrefix: 'Email must be at least {n} characters',
    confirmPwdFail: 'The two passwords do not match',
    emptyRegKey: 'Invite code cannot be empty',
    regKey: 'Invite code',
    regKeyOptional: 'Invite code (Optional)',
    regSuccess: 'Sign up successful',
    botVerify: 'Please verify that you are human',
    verifyFailed: 'Verification failed to load',
    verifyRetry: 'Reload',
    verifyLoading: 'Loading verification…',
    verifyTitle: 'Human verification',
    verifyDesc: 'We will continue automatically once verified',
    orContinueWith: 'Or continue with',
    oauthSigningIn: 'Signing in with your account…',
    oauthBindTitle: 'Register email',
    oauthBindDesc: 'First time signing in with this account. Register an email to bind it.',
    oauthBindHint: 'Please register and bind an email',
    bind: 'Bind',
    projectLink: 'Project',
    close: 'Close',
  },
} as const

export type AuthTextKey = keyof typeof dict.zh

export function authText(lang: Lang, key: AuthTextKey, vars?: Record<string, string | number>): string {
  let text: string = dict[lang]?.[key] ?? dict.zh[key]
  if (vars) {
    Object.entries(vars).forEach(([k, v]) => {
      text = text.replace(`{${k}}`, String(v))
    })
  }
  return text
}
