// 只同步外观。分栏宽度、侧栏布局等跟当前设备有关的设置留在浏览器。
export const APPEARANCE_OPTIONS = {
  mode: ['light', 'dark', 'system'],
  visualStyle: ['liquidGlass', 'frostedCrystal', 'crispStudio'],
  darkColorTheme: [
    'midnight', 'sky', 'raycastDark', 'sunset', 'aurora', 'crimson', 'oledPitch',
    'claudeDark', 'chatgptDark', 'githubDark', 'linearDark', 'nordDark', 'draculaDark',
    'mochaDark', 'appleDark', 'googleDark', 'fluentDark', 'vercelDark', 'discordDark',
    'spotifyDark', 'xDark', 'netflixDark',
  ],
  lightColorTheme: [
    'skyLight', 'raycastLight', 'dawn', 'mintLight', 'lavenderLight', 'claudeLight',
    'chatgptLight', 'githubLight', 'notionLight', 'latteLight', 'appleLight',
    'googleLight', 'fluentLight', 'stripeLight', 'vercelLight',
  ],
  accentColor: ['indigo', 'appleBlue', 'violet', 'emerald', 'cyan', 'amber', 'clay', 'rose', 'graphite', 'theme'],
  glassIntensity: ['airy', 'balanced', 'deep'],
  ambientGlow: [true, false],
  uiDensity: ['comfortable', 'compact'],
  fontScale: ['small', 'default', 'large'],
  readerTheme: ['auto', 'lightPaper'],
} as const

export type Appearance = { -readonly [K in keyof typeof APPEARANCE_OPTIONS]: typeof APPEARANCE_OPTIONS[K][number] }
export const APPEARANCE_KEYS = Object.keys(APPEARANCE_OPTIONS) as (keyof Appearance)[]

export function isAppearance(value: unknown): value is Appearance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return Object.keys(record).length === APPEARANCE_KEYS.length && APPEARANCE_KEYS.every(
    key => Object.hasOwn(record, key) && APPEARANCE_OPTIONS[key].some(option => option === record[key])
  )
}
