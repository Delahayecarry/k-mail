import { useSyncExternalStore } from 'react'
import { APPEARANCE_OPTIONS, type Appearance } from '../../../shared/appearance.mts'

export type ThemeMode = Appearance['mode']
export type VisualStylePref = Appearance['visualStyle']
export type DarkColorThemeId = Appearance['darkColorTheme']
export type LightColorThemeId = Appearance['lightColorTheme']
export type ColorThemePref = DarkColorThemeId | LightColorThemeId
export type AccentColorPref = Appearance['accentColor']

/** 只随品牌主题出现、不作为独立色板展示的强调色 */
export type ThemeAccentId =
  | 'openai'
  | 'github'
  | 'notion'
  | 'linear'
  | 'nord'
  | 'dracula'
  | 'mauve'
  | 'google'
  | 'fluent'
  | 'stripe'
  | 'vercel'
  | 'discord'
  | 'spotify'
  | 'xBlue'
  | 'netflix'

/** 实际写入 data-accent 的强调色 */
export type ResolvedAccent = Exclude<AccentColorPref, 'theme'> | ThemeAccentId

export type GlassIntensityPref = Appearance['glassIntensity']
export type MailboxLayoutPref = 'pinned' | 'domain'
export type UiDensityPref = Appearance['uiDensity']
export type FontScalePref = Appearance['fontScale']
export type ReaderThemePref = Appearance['readerTheme']

/** 邮件翻译显示方式：只看译文 / 原文下方附译文 */
export type TranslateModePref = 'replace' | 'bilingual'

export interface GradientThemeMeta {
  id: ColorThemePref
  mode: 'dark' | 'light'
  name: { zh: string; en: string }
  shortName: { zh: string; en: string }
  ringGradient: string
  swatchGradient: string
  iconColor: string
  metaThemeColor: string
  /** 强调色选「主题原色」时使用的强调色 */
  accent: ResolvedAccent
  /** 品牌灵感主题：配色整体还原，选中时强调色自动切到「主题原色」 */
  brand?: boolean
}

export const GRADIENT_THEMES: readonly GradientThemeMeta[] = [
  {
    id: 'midnight',
    mode: 'dark',
    name: { zh: 'Midnight · 星夜极紫', en: 'Midnight Nebula' },
    shortName: { zh: '星夜极紫', en: 'Midnight' },
    ringGradient: 'linear-gradient(135deg, #C084FC 0%, #6366F1 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #8B5CF6 0%, #241D4E 58%, #111322 100%)',
    iconColor: '#C4B5FD',
    metaThemeColor: '#131426',
    accent: 'indigo',
  },
  {
    id: 'sky',
    mode: 'dark',
    name: { zh: 'Sky · 苍穹海蓝', en: 'Sky Ocean' },
    shortName: { zh: '苍穹海蓝', en: 'Sky' },
    ringGradient: 'linear-gradient(135deg, #60A5FA 0%, #2563EB 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #3B82F6 0%, #162844 58%, #0E1624 100%)',
    iconColor: '#93C5FD',
    metaThemeColor: '#0e1b2e',
    accent: 'appleBlue',
  },
  {
    id: 'raycastDark',
    mode: 'dark',
    name: { zh: 'Raycast · 经典炭黑', en: 'Raycast Charcoal' },
    shortName: { zh: '经典炭黑', en: 'Charcoal' },
    ringGradient: 'linear-gradient(135deg, #9CA3AF 0%, #4B5563 100%)',
    swatchGradient: 'linear-gradient(135deg, #242932 0%, #15181E 100%)',
    iconColor: '#E5E7EB',
    metaThemeColor: '#16191f',
    accent: 'graphite',
  },
  {
    id: 'aurora',
    mode: 'dark',
    name: { zh: 'Aurora · 极光森屿', en: 'Aurora Borealis' },
    shortName: { zh: '极光森屿', en: 'Aurora' },
    ringGradient: 'linear-gradient(135deg, #34D399 0%, #38BDF8 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #14B8A6 0%, #123840 58%, #0E1721 100%)',
    iconColor: '#5EEAD4',
    metaThemeColor: '#0e2226',
    accent: 'emerald',
  },
  {
    id: 'sunset',
    mode: 'dark',
    name: { zh: 'Sunset · 落日暮光', en: 'Sunset Twilight' },
    shortName: { zh: '落日暮光', en: 'Sunset' },
    ringGradient: 'linear-gradient(135deg, #FBBF24 0%, #F43F5E 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #FB7185 0%, #4A1D3B 55%, #171520 100%)',
    iconColor: '#FDBA74',
    metaThemeColor: '#231622',
    accent: 'amber',
  },
  {
    id: 'crimson',
    mode: 'dark',
    name: { zh: 'Crimson · 绯红曜石', en: 'Crimson Velvet' },
    shortName: { zh: '绯红曜石', en: 'Crimson' },
    ringGradient: 'linear-gradient(135deg, #FB7185 0%, #BE123C 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #F43F5E 0%, #451427 58%, #15131B 100%)',
    iconColor: '#FDA4AF',
    metaThemeColor: '#22131c',
    accent: 'rose',
  },
  {
    id: 'oledPitch',
    mode: 'dark',
    name: { zh: 'OLED · 极夜纯黑', en: 'OLED Pitch Black' },
    shortName: { zh: '极夜纯黑', en: 'OLED Black' },
    ringGradient: 'linear-gradient(135deg, #71717A 0%, #18181B 100%)',
    swatchGradient: 'radial-gradient(95% 95% at 20% 20%, #1E2028 0%, #090A0D 62%, #000000 100%)',
    iconColor: '#D4D4D8',
    metaThemeColor: '#050608',
    accent: 'indigo',
  },
  {
    id: 'skyLight',
    mode: 'light',
    name: { zh: 'Sky Light · 晴空冰蓝', en: 'Sky Morning' },
    shortName: { zh: '晴空冰蓝', en: 'Sky Light' },
    ringGradient: 'linear-gradient(135deg, #38BDF8 0%, #6366F1 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #BAE6FD 0%, #E0ECFF 58%, #F8FAFC 100%)',
    iconColor: '#0284C7',
    metaThemeColor: '#e8f2ff',
    accent: 'indigo',
  },
  {
    id: 'raycastLight',
    mode: 'light',
    name: { zh: 'Raycast · 纯净日光', en: 'Raycast Alabaster' },
    shortName: { zh: '纯净日光', en: 'Alabaster' },
    ringGradient: 'linear-gradient(135deg, #CBD5E1 0%, #94A3B8 100%)',
    swatchGradient: 'linear-gradient(135deg, #FFFFFF 0%, #E6ECF5 100%)',
    iconColor: '#334155',
    metaThemeColor: '#f3f5f9',
    accent: 'graphite',
  },
  {
    id: 'dawn',
    mode: 'light',
    name: { zh: 'Dawn · 晨曦桃粉', en: 'Sunrise Dawn' },
    shortName: { zh: '晨曦桃粉', en: 'Dawn' },
    ringGradient: 'linear-gradient(135deg, #FB923C 0%, #F472B6 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #FED7AA 0%, #FCE7F3 58%, #FFFBF7 100%)',
    iconColor: '#EA580C',
    metaThemeColor: '#fceee8',
    accent: 'amber',
  },
  {
    id: 'mintLight',
    mode: 'light',
    name: { zh: 'Mint · 薄荷青雾', en: 'Mint Mist' },
    shortName: { zh: '薄荷青雾', en: 'Mint' },
    ringGradient: 'linear-gradient(135deg, #2DD4BF 0%, #38BDF8 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #A7F3D0 0%, #E0F7F4 58%, #F7FCFB 100%)',
    iconColor: '#0D9488',
    metaThemeColor: '#e6f7f1',
    accent: 'emerald',
  },
  {
    id: 'lavenderLight',
    mode: 'light',
    name: { zh: 'Lavender · 暮云紫雾', en: 'Lavender Silk' },
    shortName: { zh: '暮云紫雾', en: 'Lavender' },
    ringGradient: 'linear-gradient(135deg, #A78BFA 0%, #EC4899 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #DDD6FE 0%, #F3E8FF 58%, #FAF8FF 100%)',
    iconColor: '#7C3AED',
    metaThemeColor: '#efeafd',
    accent: 'violet',
  },

  // 品牌灵感主题：还原各产品的界面底色与强调色
  {
    id: 'claudeLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Claude · 陶土暖白', en: 'Claude Ivory' },
    shortName: { zh: 'Claude 暖白', en: 'Claude' },
    ringGradient: 'linear-gradient(135deg, #E39A7F 0%, #C6613F 100%)',
    swatchGradient: 'linear-gradient(135deg, #FAF9F5 0%, #F0EEE6 100%)',
    iconColor: '#C6613F',
    metaThemeColor: '#faf9f5',
    accent: 'clay',
  },
  {
    id: 'chatgptLight',
    mode: 'light',
    brand: true,
    name: { zh: 'ChatGPT · 极简素白', en: 'ChatGPT Paper' },
    shortName: { zh: 'ChatGPT 素白', en: 'ChatGPT' },
    ringGradient: 'linear-gradient(135deg, #3CCB9F 0%, #10A37F 100%)',
    swatchGradient: 'linear-gradient(90deg, #F9F9F9 0%, #F9F9F9 26%, #FFFFFF 26%, #FFFFFF 100%)',
    iconColor: '#0D0D0D',
    metaThemeColor: '#ffffff',
    accent: 'openai',
  },
  {
    id: 'githubLight',
    mode: 'light',
    brand: true,
    name: { zh: 'GitHub · 代码白昼', en: 'GitHub Light' },
    shortName: { zh: 'GitHub 白昼', en: 'GitHub' },
    ringGradient: 'linear-gradient(135deg, #54AEFF 0%, #0969DA 100%)',
    swatchGradient: 'linear-gradient(180deg, #F6F8FA 0%, #F6F8FA 22%, #FFFFFF 22%, #FFFFFF 100%)',
    iconColor: '#0969DA',
    metaThemeColor: '#f6f8fa',
    accent: 'github',
  },
  {
    id: 'notionLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Notion · 纸墨米白', en: 'Notion Paper' },
    shortName: { zh: 'Notion 纸墨', en: 'Notion' },
    ringGradient: 'linear-gradient(135deg, #787774 0%, #37352F 100%)',
    swatchGradient: 'linear-gradient(90deg, #F7F7F5 0%, #F7F7F5 26%, #FFFFFF 26%, #FFFFFF 100%)',
    iconColor: '#37352F',
    metaThemeColor: '#ffffff',
    accent: 'notion',
  },
  {
    id: 'latteLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Catppuccin · 拿铁', en: 'Catppuccin Latte' },
    shortName: { zh: 'Latte 拿铁', en: 'Latte' },
    ringGradient: 'linear-gradient(135deg, #EA76CB 0%, #8839EF 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 15% 15%, #E6E9EF 0%, #EFF1F5 60%, #DCE0E8 100%)',
    iconColor: '#8839EF',
    metaThemeColor: '#eff1f5',
    accent: 'mauve',
  },
  {
    id: 'appleLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Apple · 铝银', en: 'Apple Aluminum' },
    shortName: { zh: 'Apple 铝银', en: 'Apple' },
    ringGradient: 'linear-gradient(135deg, #64B5FF 0%, #0071E3 100%)',
    swatchGradient: 'linear-gradient(90deg, #E8E8ED 0%, #E8E8ED 26%, #F5F5F7 26%, #FFFFFF 100%)',
    iconColor: '#0071E3',
    metaThemeColor: '#f5f5f7',
    accent: 'appleBlue',
  },
  {
    id: 'googleLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Google · 素雅', en: 'Google Material' },
    shortName: { zh: 'Google 素雅', en: 'Google' },
    ringGradient: 'linear-gradient(135deg, #4285F4 0%, #34A853 35%, #FBBC04 65%, #EA4335 100%)',
    swatchGradient: 'linear-gradient(90deg, #F8FAFD 0%, #F8FAFD 26%, #FFFFFF 26%, #FFFFFF 100%)',
    iconColor: '#0B57D0',
    metaThemeColor: '#f8fafd',
    accent: 'google',
  },
  {
    id: 'fluentLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Microsoft Fluent · 云母', en: 'Microsoft Fluent Mica' },
    shortName: { zh: 'Fluent 云母', en: 'Fluent' },
    ringGradient: 'linear-gradient(135deg, #60CDFF 0%, #0067C0 100%)',
    swatchGradient: 'linear-gradient(135deg, #E9EEF7 0%, #F3F3F3 60%, #F7F3F0 100%)',
    iconColor: '#0067C0',
    metaThemeColor: '#f3f3f3',
    accent: 'fluent',
  },
  {
    id: 'stripeLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Stripe · 晨光', en: 'Stripe Daybreak' },
    shortName: { zh: 'Stripe 晨光', en: 'Stripe' },
    ringGradient: 'linear-gradient(135deg, #00D4FF 0%, #635BFF 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 85% 10%, #DCD9FF 0%, #F6F9FC 55%, #FFFFFF 100%)',
    iconColor: '#635BFF',
    metaThemeColor: '#f6f9fc',
    accent: 'stripe',
  },
  {
    id: 'vercelLight',
    mode: 'light',
    brand: true,
    name: { zh: 'Vercel · 极白', en: 'Vercel Geist Light' },
    shortName: { zh: 'Vercel 极白', en: 'Vercel' },
    ringGradient: 'linear-gradient(135deg, #8F8F8F 0%, #171717 100%)',
    swatchGradient: 'linear-gradient(90deg, #FAFAFA 0%, #FAFAFA 26%, #FFFFFF 26%, #FFFFFF 100%)',
    iconColor: '#171717',
    metaThemeColor: '#fafafa',
    accent: 'vercel',
  },
  {
    id: 'claudeDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Claude · 陶土夜色', en: 'Claude Night' },
    shortName: { zh: 'Claude 夜色', en: 'Claude' },
    ringGradient: 'linear-gradient(135deg, #E39A7F 0%, #C6613F 100%)',
    swatchGradient: 'linear-gradient(90deg, #1F1E1D 0%, #1F1E1D 26%, #262624 26%, #262624 100%)',
    iconColor: '#D97757',
    metaThemeColor: '#262624',
    accent: 'clay',
  },
  {
    id: 'chatgptDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'ChatGPT · 墨灰', en: 'ChatGPT Graphite' },
    shortName: { zh: 'ChatGPT 墨灰', en: 'ChatGPT' },
    ringGradient: 'linear-gradient(135deg, #3CCB9F 0%, #10A37F 100%)',
    swatchGradient: 'linear-gradient(90deg, #171717 0%, #171717 26%, #212121 26%, #212121 100%)',
    iconColor: '#ECECEC',
    metaThemeColor: '#212121',
    accent: 'openai',
  },
  {
    id: 'githubDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'GitHub · 暗夜', en: 'GitHub Dark' },
    shortName: { zh: 'GitHub 暗夜', en: 'GitHub' },
    ringGradient: 'linear-gradient(135deg, #4493F8 0%, #1F6FEB 100%)',
    swatchGradient: 'linear-gradient(180deg, #010409 0%, #010409 22%, #0D1117 22%, #0D1117 100%)',
    iconColor: '#4493F8',
    metaThemeColor: '#010409',
    accent: 'github',
  },
  {
    id: 'linearDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Linear · 深空', en: 'Linear Midnight' },
    shortName: { zh: 'Linear 深空', en: 'Linear' },
    ringGradient: 'linear-gradient(135deg, #8C94FF 0%, #5E6AD2 100%)',
    swatchGradient: 'radial-gradient(95% 95% at 15% 10%, #1C1D2E 0%, #0F1011 55%, #08090A 100%)',
    iconColor: '#A5ACFF',
    metaThemeColor: '#08090a',
    accent: 'linear',
  },
  {
    id: 'nordDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Nord · 北境', en: 'Nord Polar' },
    shortName: { zh: 'Nord 北境', en: 'Nord' },
    ringGradient: 'linear-gradient(135deg, #88C0D0 0%, #5E81AC 100%)',
    swatchGradient: 'linear-gradient(135deg, #3B4252 0%, #2E3440 100%)',
    iconColor: '#88C0D0',
    metaThemeColor: '#2e3440',
    accent: 'nord',
  },
  {
    id: 'draculaDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Dracula · 德古拉', en: 'Dracula' },
    shortName: { zh: 'Dracula', en: 'Dracula' },
    ringGradient: 'linear-gradient(135deg, #FF79C6 0%, #BD93F9 100%)',
    swatchGradient: 'radial-gradient(95% 95% at 15% 10%, #44475A 0%, #282A36 60%, #21222C 100%)',
    iconColor: '#BD93F9',
    metaThemeColor: '#282a36',
    accent: 'dracula',
  },
  {
    id: 'mochaDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Catppuccin · 摩卡', en: 'Catppuccin Mocha' },
    shortName: { zh: 'Mocha 摩卡', en: 'Mocha' },
    ringGradient: 'linear-gradient(135deg, #F5C2E7 0%, #CBA6F7 100%)',
    swatchGradient: 'radial-gradient(95% 95% at 15% 10%, #313244 0%, #1E1E2E 60%, #181825 100%)',
    iconColor: '#CBA6F7',
    metaThemeColor: '#1e1e2e',
    accent: 'mauve',
  },
  {
    id: 'appleDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Apple · 午夜', en: 'Apple Midnight' },
    shortName: { zh: 'Apple 午夜', en: 'Apple' },
    ringGradient: 'linear-gradient(135deg, #64D2FF 0%, #0A84FF 100%)',
    swatchGradient: 'linear-gradient(90deg, #2C2C2E 0%, #2C2C2E 26%, #1C1C1E 26%, #1C1C1E 100%)',
    iconColor: '#0A84FF',
    metaThemeColor: '#1c1c1e',
    accent: 'appleBlue',
  },
  {
    id: 'googleDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Google · 夜幕', en: 'Google Night' },
    shortName: { zh: 'Google 夜幕', en: 'Google' },
    ringGradient: 'linear-gradient(135deg, #4285F4 0%, #9B72CB 55%, #D96570 100%)',
    swatchGradient: 'linear-gradient(90deg, #1E1F20 0%, #1E1F20 26%, #131314 26%, #131314 100%)',
    iconColor: '#A8C7FA',
    metaThemeColor: '#131314',
    accent: 'google',
  },
  {
    id: 'fluentDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Microsoft Fluent · 暗夜', en: 'Microsoft Fluent Dark' },
    shortName: { zh: 'Fluent 暗夜', en: 'Fluent' },
    ringGradient: 'linear-gradient(135deg, #60CDFF 0%, #0078D4 100%)',
    swatchGradient: 'linear-gradient(135deg, #1F2430 0%, #202020 60%, #262222 100%)',
    iconColor: '#60CDFF',
    metaThemeColor: '#202020',
    accent: 'fluent',
  },
  {
    id: 'vercelDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Vercel · 极黑', en: 'Vercel Geist Dark' },
    shortName: { zh: 'Vercel 极黑', en: 'Vercel' },
    ringGradient: 'linear-gradient(135deg, #EDEDED 0%, #0070F3 100%)',
    swatchGradient: 'linear-gradient(90deg, #000000 0%, #000000 26%, #0A0A0A 26%, #0A0A0A 100%)',
    iconColor: '#EDEDED',
    metaThemeColor: '#000000',
    accent: 'vercel',
  },
  {
    id: 'discordDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Discord · 暗灰', en: 'Discord Dark' },
    shortName: { zh: 'Discord', en: 'Discord' },
    ringGradient: 'linear-gradient(135deg, #8C95FF 0%, #5865F2 100%)',
    swatchGradient: 'linear-gradient(90deg, #1E1F22 0%, #1E1F22 12%, #2B2D31 12%, #2B2D31 30%, #313338 30%, #313338 100%)',
    iconColor: '#5865F2',
    metaThemeColor: '#1e1f22',
    accent: 'discord',
  },
  {
    id: 'spotifyDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Spotify · 律动', en: 'Spotify Groove' },
    shortName: { zh: 'Spotify 律动', en: 'Spotify' },
    ringGradient: 'linear-gradient(135deg, #1ED760 0%, #1AA34A 100%)',
    swatchGradient: 'linear-gradient(180deg, #1F3A28 0%, #181818 45%, #121212 100%)',
    iconColor: '#1ED760',
    metaThemeColor: '#000000',
    accent: 'spotify',
  },
  {
    id: 'xDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'X · 纯黑', en: 'X Lights Out' },
    shortName: { zh: 'X 纯黑', en: 'X' },
    ringGradient: 'linear-gradient(135deg, #8ECDF8 0%, #1D9BF0 100%)',
    swatchGradient: 'linear-gradient(135deg, #16181C 0%, #000000 100%)',
    iconColor: '#1D9BF0',
    metaThemeColor: '#000000',
    accent: 'xBlue',
  },
  {
    id: 'netflixDark',
    mode: 'dark',
    brand: true,
    name: { zh: 'Netflix · 影院', en: 'Netflix Cinema' },
    shortName: { zh: 'Netflix 影院', en: 'Netflix' },
    ringGradient: 'linear-gradient(135deg, #FF4B55 0%, #B20710 100%)',
    swatchGradient: 'radial-gradient(90% 90% at 10% 0%, #5A0A0E 0%, #1A1A1A 55%, #141414 100%)',
    iconColor: '#E50914',
    metaThemeColor: '#141414',
    accent: 'netflix',
  },
]

export const COLOR_THEME_MODE = Object.fromEntries(GRADIENT_THEMES.map((t) => [t.id, t.mode])) as Record<
  ColorThemePref,
  'dark' | 'light'
>

/** 图表等需要直接使用颜色值的场景 */
export interface AccentPalette {
  lightHex: string
  darkHex: string
  secondaryHex: string
}

export interface AccentSwatchMeta extends AccentPalette {
  id: AccentColorPref
  name: { zh: string; en: string }
  bgClass: string
  ringClass: string
}

export const ACCENT_SWATCHES: readonly AccentSwatchMeta[] = [
  {
    id: 'indigo',
    name: { zh: '星光靛紫', en: 'Starlight Indigo' },
    bgClass: 'bg-gradient-to-b from-[#7C7AFF] to-[#5856D6]',
    ringClass: 'ring-[#6E6CE8]/45',
    lightHex: '#4f46e5',
    darkHex: '#7c7aff',
    secondaryHex: '#38bdf8',
  },
  {
    id: 'appleBlue',
    name: { zh: '经典天蓝', en: 'Classic Blue' },
    bgClass: 'bg-gradient-to-b from-[#3B9EFF] to-[#007AFF]',
    ringClass: 'ring-[#3B9EFF]/45',
    lightHex: '#2563eb',
    darkHex: '#4d94ff',
    secondaryHex: '#38bdf8',
  },
  {
    id: 'violet',
    name: { zh: '极光魅紫', en: 'Aurora Violet' },
    bgClass: 'bg-gradient-to-b from-[#C96DF8] to-[#9333EA]',
    ringClass: 'ring-[#AF52DE]/45',
    lightHex: '#9333ea',
    darkHex: '#c084fc',
    secondaryHex: '#818cf8',
  },
  {
    id: 'emerald',
    name: { zh: '翡翠青绿', en: 'Emerald Green' },
    bgClass: 'bg-gradient-to-b from-[#34D399] to-[#059669]',
    ringClass: 'ring-[#10B981]/45',
    lightHex: '#059669',
    darkHex: '#34d399',
    secondaryHex: '#38bdf8',
  },
  {
    id: 'cyan',
    name: { zh: '冰川青蓝', en: 'Glacier Cyan' },
    bgClass: 'bg-gradient-to-b from-[#22D3EE] to-[#0284C7]',
    ringClass: 'ring-[#06B6D4]/45',
    lightHex: '#0891b2',
    darkHex: '#22d3ee',
    secondaryHex: '#818cf8',
  },
  {
    id: 'amber',
    name: { zh: '落日琥珀', en: 'Sunset Amber' },
    bgClass: 'bg-gradient-to-b from-[#FBBF24] to-[#D97706]',
    ringClass: 'ring-[#F59E0B]/45',
    lightHex: '#d97706',
    darkHex: '#fbbf24',
    secondaryHex: '#fb7185',
  },
  {
    id: 'clay',
    name: { zh: '陶土暖橙', en: 'Terracotta Clay' },
    bgClass: 'bg-gradient-to-b from-[#E39A7F] to-[#C6613F]',
    ringClass: 'ring-[#D97757]/45',
    lightHex: '#c6613f',
    darkHex: '#d97757',
    secondaryHex: '#e8b48f',
  },
  {
    id: 'rose',
    name: { zh: '胭脂绯红', en: 'Crimson Rose' },
    bgClass: 'bg-gradient-to-b from-[#FB7185] to-[#E11D48]',
    ringClass: 'ring-[#F43F5E]/45',
    lightHex: '#e11d48',
    darkHex: '#fb7185',
    secondaryHex: '#f59e0b',
  },
  {
    id: 'graphite',
    name: { zh: '深空石墨', en: 'Space Graphite' },
    bgClass: 'bg-gradient-to-b from-[#94A3B8] to-[#475569]',
    ringClass: 'ring-[#94A3B8]/45',
    lightHex: '#334155',
    darkHex: '#94a3b8',
    secondaryHex: '#60a5fa',
  },
  {
    id: 'theme',
    name: { zh: '主题原色', en: 'Theme Default' },
    bgClass: 'bg-[conic-gradient(from_200deg,#D97757,#10A37F,#4493F8,#BD93F9,#D97757)]',
    ringClass: 'ring-[#94A3B8]/45',
    // 实际颜色由当前主题决定，见 resolveAccent
    lightHex: '#4f46e5',
    darkHex: '#7c7aff',
    secondaryHex: '#38bdf8',
  },
]

const THEME_ACCENT_PALETTES: Record<ThemeAccentId, AccentPalette> = {
  openai: { lightHex: '#10a37f', darkHex: '#10a37f', secondaryHex: '#7dd3c0' },
  github: { lightHex: '#0969da', darkHex: '#1f6feb', secondaryHex: '#54aeff' },
  notion: { lightHex: '#2383e2', darkHex: '#529cca', secondaryHex: '#93c5fd' },
  linear: { lightHex: '#5e6ad2', darkHex: '#5e6ad2', secondaryHex: '#8c94ff' },
  nord: { lightHex: '#5e81ac', darkHex: '#5e81ac', secondaryHex: '#88c0d0' },
  dracula: { lightHex: '#9d6ff0', darkHex: '#a982f7', secondaryHex: '#ff79c6' },
  mauve: { lightHex: '#8839ef', darkHex: '#a57cf0', secondaryHex: '#f5c2e7' },
  google: { lightHex: '#0b57d0', darkHex: '#4c8df6', secondaryHex: '#a8c7fa' },
  fluent: { lightHex: '#0067c0', darkHex: '#2b88d8', secondaryHex: '#60cdff' },
  stripe: { lightHex: '#635bff', darkHex: '#7a73ff', secondaryHex: '#00d4ff' },
  vercel: { lightHex: '#171717', darkHex: '#0070f3', secondaryHex: '#52a8ff' },
  discord: { lightHex: '#5865f2', darkHex: '#5865f2', secondaryHex: '#eb459e' },
  spotify: { lightHex: '#1aa34a', darkHex: '#1aa34a', secondaryHex: '#1ed760' },
  xBlue: { lightHex: '#1d9bf0', darkHex: '#1d9bf0', secondaryHex: '#8ecdf8' },
  netflix: { lightHex: '#e50914', darkHex: '#e50914', secondaryHex: '#f5a3a7' },
}

/** 解析出实际生效的强调色：「主题原色」取当前主题自带的强调色 */
export function resolveAccent(prefs: UiPreferences, isDark: boolean): ResolvedAccent {
  if (prefs.accentColor !== 'theme') return prefs.accentColor
  const themeId = resolveEffectiveColorTheme(prefs, isDark)
  return GRADIENT_THEMES.find((t) => t.id === themeId)?.accent ?? 'indigo'
}

export function getAccentPalette(accent: ResolvedAccent): AccentPalette {
  return (
    ACCENT_SWATCHES.find((s) => s.id === accent) ??
    THEME_ACCENT_PALETTES[accent as ThemeAccentId] ??
    ACCENT_SWATCHES[0]
  )
}

export interface UiPreferences extends Omit<Appearance, 'mode'> {
  mailSplitWidth: number
  mailboxRailOpen: boolean
  mailboxRailWidth: number
  mailboxLayout: MailboxLayoutPref
  translateMode: TranslateModePref
  autoLoadImages: boolean
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  visualStyle: 'liquidGlass',
  darkColorTheme: 'midnight',
  lightColorTheme: 'raycastLight',
  accentColor: 'indigo',
  glassIntensity: 'balanced',
  ambientGlow: true,
  mailSplitWidth: 348,
  mailboxRailOpen: true,
  mailboxRailWidth: 248,
  mailboxLayout: 'pinned',
  uiDensity: 'comfortable',
  fontScale: 'default',
  readerTheme: 'auto',
  translateMode: 'replace',
  autoLoadImages: true,
}

const STORAGE_KEY = 'kmail_ui_prefs_v1'
const MODE_KEY = 'kmail_theme'
export const DEFAULT_THEME_MODE: ThemeMode = 'system'

const VALID_VISUAL_STYLES = new Set(APPEARANCE_OPTIONS.visualStyle)
const VALID_DARK_THEMES = new Set(APPEARANCE_OPTIONS.darkColorTheme)
const VALID_LIGHT_THEMES = new Set(APPEARANCE_OPTIONS.lightColorTheme)
const VALID_ACCENTS = new Set(APPEARANCE_OPTIONS.accentColor)
const VALID_INTENSITIES = new Set(APPEARANCE_OPTIONS.glassIntensity)
const VALID_MAILBOX_LAYOUTS = new Set<MailboxLayoutPref>(['pinned', 'domain'])
const VALID_DENSITIES = new Set(APPEARANCE_OPTIONS.uiDensity)
const VALID_FONT_SCALES = new Set(APPEARANCE_OPTIONS.fontScale)
const VALID_READER_THEMES = new Set(APPEARANCE_OPTIONS.readerTheme)
const VALID_TRANSLATE_MODES = new Set<TranslateModePref>(['replace', 'bilingual'])

function normalizePreferences(raw: unknown): UiPreferences {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_UI_PREFERENCES }
  const obj = raw as Record<string, unknown>
  const splitWidth =
    typeof obj.mailSplitWidth === 'number' && Number.isFinite(obj.mailSplitWidth)
      ? Math.max(260, Math.min(520, Math.round(obj.mailSplitWidth)))
      : DEFAULT_UI_PREFERENCES.mailSplitWidth
  const railWidth =
    typeof obj.mailboxRailWidth === 'number' && Number.isFinite(obj.mailboxRailWidth)
      ? Math.max(208, Math.min(340, Math.round(obj.mailboxRailWidth)))
      : DEFAULT_UI_PREFERENCES.mailboxRailWidth

  return {
    visualStyle: VALID_VISUAL_STYLES.has(obj.visualStyle as VisualStylePref)
      ? (obj.visualStyle as VisualStylePref)
      : DEFAULT_UI_PREFERENCES.visualStyle,
    darkColorTheme: VALID_DARK_THEMES.has(obj.darkColorTheme as DarkColorThemeId)
      ? (obj.darkColorTheme as DarkColorThemeId)
      : DEFAULT_UI_PREFERENCES.darkColorTheme,
    lightColorTheme: VALID_LIGHT_THEMES.has(obj.lightColorTheme as LightColorThemeId)
      ? (obj.lightColorTheme as LightColorThemeId)
      : DEFAULT_UI_PREFERENCES.lightColorTheme,
    accentColor: VALID_ACCENTS.has(obj.accentColor as AccentColorPref)
      ? (obj.accentColor as AccentColorPref)
      : DEFAULT_UI_PREFERENCES.accentColor,
    glassIntensity: VALID_INTENSITIES.has(obj.glassIntensity as GlassIntensityPref)
      ? (obj.glassIntensity as GlassIntensityPref)
      : DEFAULT_UI_PREFERENCES.glassIntensity,
    ambientGlow:
      typeof obj.ambientGlow === 'boolean' ? obj.ambientGlow : DEFAULT_UI_PREFERENCES.ambientGlow,
    mailSplitWidth: splitWidth,
    mailboxRailOpen:
      typeof obj.mailboxRailOpen === 'boolean'
        ? obj.mailboxRailOpen
        : DEFAULT_UI_PREFERENCES.mailboxRailOpen,
    mailboxRailWidth: railWidth,
    mailboxLayout: VALID_MAILBOX_LAYOUTS.has(obj.mailboxLayout as MailboxLayoutPref)
      ? (obj.mailboxLayout as MailboxLayoutPref)
      : DEFAULT_UI_PREFERENCES.mailboxLayout,
    uiDensity: VALID_DENSITIES.has(obj.uiDensity as UiDensityPref)
      ? (obj.uiDensity as UiDensityPref)
      : DEFAULT_UI_PREFERENCES.uiDensity,
    fontScale: VALID_FONT_SCALES.has(obj.fontScale as FontScalePref)
      ? (obj.fontScale as FontScalePref)
      : DEFAULT_UI_PREFERENCES.fontScale,
    readerTheme: VALID_READER_THEMES.has(obj.readerTheme as ReaderThemePref)
      ? (obj.readerTheme as ReaderThemePref)
      : DEFAULT_UI_PREFERENCES.readerTheme,
    translateMode: VALID_TRANSLATE_MODES.has(obj.translateMode as TranslateModePref)
      ? (obj.translateMode as TranslateModePref)
      : DEFAULT_UI_PREFERENCES.translateMode,
    autoLoadImages: typeof obj.autoLoadImages === 'boolean' ? obj.autoLoadImages : DEFAULT_UI_PREFERENCES.autoLoadImages,
  }
}

function readStoredPreferences(): UiPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_UI_PREFERENCES }
    return normalizePreferences(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_UI_PREFERENCES }
  }
}

function readMode(): ThemeMode {
  try {
    const mode = localStorage.getItem(MODE_KEY)
    if (mode === 'light' || mode === 'dark' || mode === 'system') return mode
  } catch { /* 无本地存储时跟随系统 */ }
  return DEFAULT_THEME_MODE
}

let currentMode = readMode()
let currentPrefs: UiPreferences = readStoredPreferences()
const listeners = new Set<() => void>()
const edits = new Set<() => void>()

// 只监听用户主动编辑。恢复账号偏好、跨标签页同步和系统明暗变化不触发保存。
export function onAppearanceEdit(listener: () => void) {
  edits.add(listener)
  return () => { edits.delete(listener) }
}

export function getAppearance(mode = currentMode, prefs = currentPrefs): Appearance {
  const { visualStyle, darkColorTheme, lightColorTheme, accentColor, glassIntensity,
    ambientGlow, uiDensity, fontScale, readerTheme } = prefs
  return { mode, visualStyle, darkColorTheme, lightColorTheme, accentColor, glassIntensity,
    ambientGlow, uiDensity, fontScale, readerTheme }
}

export function readStoredAppearance(): Appearance {
  return getAppearance(readMode(), readStoredPreferences())
}

export function restoreAppearance({ mode, ...appearance }: Appearance) {
  currentMode = mode
  currentPrefs = normalizePreferences({ ...currentPrefs, ...appearance })
  try {
    localStorage.setItem(MODE_KEY, mode)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentPrefs))
  } catch { /* 保留当前页中的偏好 */ }
  notify()
}

export function setThemeMode(mode: ThemeMode) {
  if (mode === currentMode) return
  currentMode = mode
  try { localStorage.setItem(MODE_KEY, mode) } catch { /* 保留当前页中的偏好 */ }
  notify()
  for (const edit of edits) edit()
}

export function resolveEffectiveColorTheme(
  prefs: UiPreferences,
  isDark: boolean
): ColorThemePref {
  return isDark ? prefs.darkColorTheme : prefs.lightColorTheme
}

export function applyAppearanceAttributes(prefs: UiPreferences = currentPrefs): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const isDark = root.classList.contains('dark')
  const effectiveTheme = resolveEffectiveColorTheme(prefs, isDark)
  root.dataset.style = prefs.visualStyle
  root.dataset.colorTheme = effectiveTheme
  root.dataset.accent = resolveAccent(prefs, isDark)
  root.dataset.glassIntensity = prefs.glassIntensity
  root.dataset.ambient = String(prefs.ambientGlow)
  root.dataset.density = prefs.uiDensity
  root.dataset.fontScale = prefs.fontScale
  root.style.colorScheme = isDark ? 'dark' : 'light'

  const meta = GRADIENT_THEMES.find((t) => t.id === effectiveTheme)
  if (meta) {
    document.getElementById('theme-color-meta')?.setAttribute('content', meta.metaThemeColor)
  }
}

if (typeof document !== 'undefined') {
  applyAppearanceAttributes(currentPrefs)
}

function notify() {
  applyAppearanceAttributes(currentPrefs)
  for (const listener of listeners) listener()
}

export function getUiPreferences(): UiPreferences {
  return currentPrefs
}

export function updateUiPreferences(patch: Partial<UiPreferences>): void {
  currentPrefs = normalizePreferences({ ...currentPrefs, ...patch })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentPrefs))
  } catch {
    /* private mode */
  }
  notify()
  if (Object.keys(patch).some(key => Object.hasOwn(APPEARANCE_OPTIONS, key))) {
    for (const edit of edits) edit()
  }
}

export function selectColorTheme(themeId: ColorThemePref): 'dark' | 'light' {
  const mode = COLOR_THEME_MODE[themeId]
  const patch: Partial<UiPreferences> =
    mode === 'dark'
      ? { darkColorTheme: themeId as DarkColorThemeId }
      : { lightColorTheme: themeId as LightColorThemeId }
  // 品牌主题连同其强调色一起还原
  if (GRADIENT_THEMES.find((t) => t.id === themeId)?.brand) patch.accentColor = 'theme'
  updateUiPreferences(patch)
  return mode
}

export function resetUiPreferences(): void {
  currentPrefs = { ...DEFAULT_UI_PREFERENCES }
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* private mode */
  }
  notify()
  for (const edit of edits) edit()
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY && event.key !== MODE_KEY && event.key !== null) return
    currentMode = readMode()
    currentPrefs = readStoredPreferences()
    notify()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useUiPreferences(): UiPreferences {
  return useSyncExternalStore(subscribe, getUiPreferences, getUiPreferences)
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribe, () => currentMode)
}
