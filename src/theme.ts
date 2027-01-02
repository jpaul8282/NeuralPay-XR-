import * as xb from 'xrblocks';
import type {ThemeMode} from './types.ts';

export interface ThemePalette {
  mode: ThemeMode;
  label: string;
  cardBg: string;
  captionBg: string;
  panelBg: string;
  panelBorder: string;
  panelInset: string;
  divider: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  inverseText: string;
  emerald: string;
  emeraldSoft: string;
  cyan: string;
  cyanSoft: string;
  gold: string;
  goldSoft: string;
  amber: string;
  amberSoft: string;
  red: string;
  indigo: string;
  indigoSoft: string;
  authBg: string;
}

export const OBSIDIAN_PALETTE: ThemePalette = {
  mode: 'obsidian',
  label: 'Obsidian Dark',
  cardBg: 'rgba(11, 18, 32, 0.93)',
  captionBg: 'rgba(11, 18, 32, 0.86)',
  panelBg: 'rgba(20, 30, 48, 0.88)',
  panelBorder: 'rgba(148, 163, 184, 0.22)',
  panelInset: 'rgba(8, 14, 24, 0.78)',
  divider: 'rgba(148, 163, 184, 0.16)',
  textPrimary: '#f8fafc',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
  inverseText: '#07101d',
  emerald: '#10b981',
  emeraldSoft: 'rgba(16, 185, 129, 0.16)',
  cyan: '#38bdf8',
  cyanSoft: 'rgba(56, 189, 248, 0.16)',
  gold: '#d4af37',
  goldSoft: 'rgba(212, 175, 55, 0.16)',
  amber: '#f59e0b',
  amberSoft: 'rgba(245, 158, 11, 0.16)',
  red: '#f87171',
  indigo: '#818cf8',
  indigoSoft: 'rgba(129, 140, 248, 0.16)',
  authBg: 'rgba(18, 28, 44, 0.96)',
};

export const CHAMPAGNE_PALETTE: ThemePalette = {
  mode: 'champagne',
  label: 'Champagne Light',
  cardBg: 'rgba(246, 240, 229, 0.95)',
  captionBg: 'rgba(246, 240, 229, 0.92)',
  panelBg: 'rgba(235, 226, 209, 0.92)',
  panelBorder: 'rgba(122, 96, 56, 0.26)',
  panelInset: 'rgba(255, 252, 246, 0.92)',
  divider: 'rgba(122, 96, 56, 0.2)',
  textPrimary: '#1f1b16',
  textSecondary: '#473e33',
  textMuted: '#6f6252',
  inverseText: '#fffaf0',
  emerald: '#047857',
  emeraldSoft: 'rgba(4, 120, 87, 0.14)',
  cyan: '#0369a1',
  cyanSoft: 'rgba(3, 105, 161, 0.13)',
  gold: '#9a6b16',
  goldSoft: 'rgba(154, 107, 22, 0.15)',
  amber: '#b45309',
  amberSoft: 'rgba(180, 83, 9, 0.14)',
  red: '#b91c1c',
  indigo: '#4338ca',
  indigoSoft: 'rgba(67, 56, 202, 0.14)',
  authBg: 'rgba(255, 249, 237, 0.98)',
};

export const DAYLIGHT_PALETTE: ThemePalette = {
  mode: 'daylight',
  label: 'Friendly Daylight',
  cardBg: 'rgba(248, 250, 252, 0.96)',
  captionBg: 'rgba(241, 245, 249, 0.94)',
  panelBg: 'rgba(241, 245, 249, 0.95)',
  panelBorder: 'rgba(15, 23, 42, 0.14)',
  panelInset: 'rgba(255, 255, 255, 0.98)',
  divider: 'rgba(15, 23, 42, 0.12)',
  textPrimary: '#0f172a',
  textSecondary: '#334155',
  textMuted: '#64748b',
  inverseText: '#ffffff',
  emerald: '#059669',
  emeraldSoft: 'rgba(5, 150, 105, 0.13)',
  cyan: '#0284c7',
  cyanSoft: 'rgba(2, 132, 199, 0.13)',
  gold: '#b45309',
  goldSoft: 'rgba(180, 83, 9, 0.12)',
  amber: '#d97706',
  amberSoft: 'rgba(217, 119, 6, 0.13)',
  red: '#dc2626',
  indigo: '#4f46e5',
  indigoSoft: 'rgba(79, 70, 229, 0.12)',
  authBg: 'rgba(255, 255, 255, 0.99)',
};

export function getPalette(mode: ThemeMode): ThemePalette {
  if (mode === 'daylight') return DAYLIGHT_PALETTE;
  if (mode === 'champagne') return CHAMPAGNE_PALETTE;
  return OBSIDIAN_PALETTE;
}

/**
 * Updates XR Blocks' global UI theme snapshot so built-in dropdowns, sliders,
 * toggles, scrollbars, and text inputs harmonize with Obsidian, Friendly Daylight, or Champagne Light.
 */
export function applyXbTheme(mode: ThemeMode): void {
  const p = getPalette(mode);
  xb.ui.theme = 'grayGlass';
  xb.ui.setTheme({
    colors: {
      surface: p.cardBg,
      raisedSurface: p.panelBg,
      primary:
        mode === 'daylight' ? '#0284c7' : mode === 'champagne' ? '#9a6b16' : '#38bdf8',
      primaryText: p.inverseText,
      text: p.textPrimary,
      secondaryText: p.textSecondary,
      outline: p.panelBorder,
    },
  });
  if (typeof document !== 'undefined' && document.body) {
    document.body.dataset.theme = mode;
  }
}
