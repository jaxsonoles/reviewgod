import { DarkTheme, DefaultTheme, type Theme } from 'expo-router/react-navigation';

/**
 * JS mirror of the few tokens in global.css that native APIs need as plain strings
 * (navigation chrome, status bar, splash). Keep in sync with global.css.
 */
export const THEME = {
  light: {
    background: '#ffffff',
    foreground: '#161a1f',
    card: '#ffffff',
    border: '#e0e4e9',
    primary: '#1f4fd1',
    destructive: '#c2332f',
    mutedForeground: '#576170',
  },
  dark: {
    background: '#0e1115',
    foreground: '#e3e7ed',
    card: '#14181e',
    border: '#262c35',
    primary: '#3563e9',
    destructive: '#d23b35',
    mutedForeground: '#96a0ae',
  },
} as const;

export type ThemeName = keyof typeof THEME;

export const NAV_THEME: Record<ThemeName, Theme> = {
  light: {
    ...DefaultTheme,
    colors: {
      background: THEME.light.background,
      border: THEME.light.border,
      card: THEME.light.card,
      notification: THEME.light.destructive,
      primary: THEME.light.primary,
      text: THEME.light.foreground,
    },
  },
  dark: {
    ...DarkTheme,
    colors: {
      background: THEME.dark.background,
      border: THEME.dark.border,
      card: THEME.dark.card,
      notification: THEME.dark.destructive,
      primary: THEME.dark.primary,
      text: THEME.dark.foreground,
    },
  },
};
