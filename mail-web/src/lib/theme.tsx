import React, { createContext, useCallback, useContext, useLayoutEffect, useSyncExternalStore } from 'react'
import {
  applyAppearanceAttributes,
  DEFAULT_THEME_MODE,
  selectColorTheme,
  setThemeMode,
  useThemeMode,
  type ColorThemePref,
  type ThemeMode,
} from '@/lib/preferences'

export { DEFAULT_THEME_MODE, type ThemeMode }

interface ThemeContextValue {
  mode: ThemeMode
  isDark: boolean
  setMode: (mode: ThemeMode) => void
  toggleQuick: () => void
  applyColorTheme: (themeId: ColorThemePref) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: DEFAULT_THEME_MODE,
  isDark: false,
  setMode: () => {},
  toggleQuick: () => {},
  applyColorTheme: () => {},
})

const systemTheme = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)')
function subscribeSystemTheme(listener: () => void) {
  if (!systemTheme) return () => {}
  systemTheme.addEventListener?.('change', listener)
  return () => systemTheme.removeEventListener?.('change', listener)
}

export function ThemeProvider({
  children,
  forced,
}: {
  children: React.ReactNode
  /** 登录页预览只改变当前页面的明暗，不写入任何偏好。 */
  forced?: 'light' | 'dark'
}) {
  const storedMode = useThemeMode()
  const mode = forced ?? storedMode
  const systemDark = useSyncExternalStore(subscribeSystemTheme, () => !!systemTheme && systemTheme.matches)
  const isDark = mode === 'system' ? systemDark : mode === 'dark'

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', isDark)
    applyAppearanceAttributes()
  }, [isDark])

  const setMode = useCallback((next: ThemeMode) => {
    if (!forced) setThemeMode(next)
  }, [forced])

  const toggleQuick = useCallback(() => setMode(isDark ? 'light' : 'dark'), [isDark, setMode])

  const applyColorTheme = useCallback((themeId: ColorThemePref) => {
    if (forced) return
    const target = selectColorTheme(themeId)
    // 选中的主题与系统明暗一致时，保留跟随系统的选择。
    if (mode !== 'system' || isDark !== (target === 'dark')) setThemeMode(target)
  }, [forced, mode, isDark])

  return (
    <ThemeContext.Provider value={{ mode, isDark, setMode, toggleQuick, applyColorTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  return useContext(ThemeContext)
}
