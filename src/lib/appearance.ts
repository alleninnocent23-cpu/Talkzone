import type React from 'react';

// Local appearance settings for custom UI backgrounds, per-chat backgrounds,
// global chat backgrounds for all chats, and user-adjustable profile image/video framing (pan + zoom).
// Media files themselves live in IndexedDB via deviceMedia.ts.

export interface AvatarFrame {
  posX: number; // 0..100 (%)
  posY: number; // 0..100 (%)
  zoom: number; // 1..2.5
}

export interface CustomBackgroundConfig {
  mediaId: string;
  mediaType: 'image' | 'video';
  dim: number; // 0.15..0.85 dark overlay opacity for crisp legibility
}

export const DEFAULT_AVATAR_FRAME: AvatarFrame = {
  posX: 50,
  posY: 20,
  zoom: 1,
};

const AVATAR_FRAME_KEY = 'tz_avatar_frame_v1';
const APP_BG_KEY = 'tz_app_bg_v1';
const GLOBAL_CHAT_BG_KEY = 'tz_global_chat_bg_v1';
const APPEARANCE_EVENT = 'tz-appearance-changed';

export function emitAppearanceChange() {
  window.dispatchEvent(new CustomEvent(APPEARANCE_EVENT));
}

export function onAppearanceChange(listener: () => void): () => void {
  window.addEventListener(APPEARANCE_EVENT, listener);
  return () => window.removeEventListener(APPEARANCE_EVENT, listener);
}

export function loadAvatarFrame(): AvatarFrame {
  try {
    const raw = localStorage.getItem(AVATAR_FRAME_KEY);
    if (!raw) return DEFAULT_AVATAR_FRAME;
    const parsed = JSON.parse(raw) as Partial<AvatarFrame>;
    return {
      posX: clamp(Number(parsed.posX ?? 50), 0, 100),
      posY: clamp(Number(parsed.posY ?? 20), 0, 100),
      zoom: clamp(Number(parsed.zoom ?? 1), 1, 2.5),
    };
  } catch {
    return DEFAULT_AVATAR_FRAME;
  }
}

export function saveAvatarFrame(frame: AvatarFrame) {
  const safe: AvatarFrame = {
    posX: clamp(frame.posX, 0, 100),
    posY: clamp(frame.posY, 0, 100),
    zoom: clamp(frame.zoom, 1, 2.5),
  };
  try {
    localStorage.setItem(AVATAR_FRAME_KEY, JSON.stringify(safe));
  } catch {
    // ignore storage errors
  }
  emitAppearanceChange();
}

export function loadAppBackground(): CustomBackgroundConfig | null {
  return loadBgKey(APP_BG_KEY);
}

export function saveAppBackground(config: CustomBackgroundConfig | null) {
  saveBgKey(APP_BG_KEY, config);
}

export function loadGlobalChatBackground(): CustomBackgroundConfig | null {
  return loadBgKey(GLOBAL_CHAT_BG_KEY);
}

export function saveGlobalChatBackground(config: CustomBackgroundConfig | null) {
  saveBgKey(GLOBAL_CHAT_BG_KEY, config);
}

export function loadChatBackground(conversationId: number): CustomBackgroundConfig | null {
  const explicitRaw = localStorage.getItem(`tz_chat_bg_v1_${conversationId}`);
  if (explicitRaw === 'none') {
    return null;
  }
  const perChat = loadBgKey(`tz_chat_bg_v1_${conversationId}`);
  if (perChat) {
    return perChat;
  }
  return loadGlobalChatBackground();
}

export function saveChatBackground(
  conversationId: number,
  config: CustomBackgroundConfig | null,
  forAllChats = false
) {
  if (forAllChats) {
    saveBgKey(GLOBAL_CHAT_BG_KEY, config);
    // Clear any per-chat override so it inherits global
    localStorage.removeItem(`tz_chat_bg_v1_${conversationId}`);
  } else {
    saveBgKey(`tz_chat_bg_v1_${conversationId}`, config);
    if (!config) {
      localStorage.setItem(`tz_chat_bg_v1_${conversationId}`, 'none');
    }
  }
}

function loadBgKey(key: string): CustomBackgroundConfig | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomBackgroundConfig>;
    if (!parsed.mediaId || (parsed.mediaType !== 'image' && parsed.mediaType !== 'video')) {
      return null;
    }
    return {
      mediaId: parsed.mediaId,
      mediaType: parsed.mediaType,
      dim: clamp(Number(parsed.dim ?? 0.4), 0.1, 0.88),
    };
  } catch {
    return null;
  }
}

function saveBgKey(key: string, config: CustomBackgroundConfig | null) {
  try {
    if (!config) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
  emitAppearanceChange();
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

export function frameStyle(frame?: AvatarFrame | null): React.CSSProperties {
  if (!frame) return {};
  return {
    objectPosition: `${frame.posX}% ${frame.posY}%`,
    transform: frame.zoom > 1 ? `scale(${frame.zoom})` : undefined,
    transformOrigin: `${frame.posX}% ${frame.posY}%`,
  };
}

// ---------- Personalization: colors & glass/blur style ----------

export type GlassMode = 'liquid' | 'normal';

export interface PersonalizationConfig {
  accentColor: string;
  bubbleColor: string;
  glassMode: GlassMode;
}

export const DEFAULT_PERSONALIZATION: PersonalizationConfig = {
  accentColor: '#25d366',
  bubbleColor: '#1c3d29',
  glassMode: 'normal',
};

export const ACCENT_PRESETS: Array<{ label: string; color: string }> = [
  { label: 'Emerald', color: '#25d366' },
  { label: 'Ocean', color: '#38bdf8' },
  { label: 'Indigo', color: '#818cf8' },
  { label: 'Violet', color: '#c084fc' },
  { label: 'Rose', color: '#fb7185' },
  { label: 'Amber', color: '#f59e0b' },
  { label: 'Teal', color: '#2dd4bf' },
  { label: 'Coral', color: '#fb923c' },
];

export const BUBBLE_PRESETS: Array<{ label: string; color: string }> = [
  { label: 'Forest', color: '#1c3d29' },
  { label: 'Deep Sea', color: '#123447' },
  { label: 'Slate', color: '#253042' },
  { label: 'Plum', color: '#351f42' },
  { label: 'Wine', color: '#421e2b' },
  { label: 'Espresso', color: '#3b2b1e' },
];

const PERSONALIZATION_KEY = 'tz_personalization_v1';

function normalizeHex(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex, '#25d366').slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function shiftRgb(rgb: [number, number, number], target: number, amount: number): [number, number, number] {
  return [
    Math.round(rgb[0] + (target - rgb[0]) * amount),
    Math.round(rgb[1] + (target - rgb[1]) * amount),
    Math.round(rgb[2] + (target - rgb[2]) * amount),
  ];
}

function deriveBubbleGlowRgb(bubbleRgb: [number, number, number]): [number, number, number] {
  const [r, g, b] = bubbleRgb;
  const max = Math.max(r, g, b, 1);
  const min = Math.min(r, g, b);
  if (max - min < 18) {
    return shiftRgb(bubbleRgb, 255, 0.55);
  }
  const boosted: [number, number, number] = [
    Math.min(255, Math.round((r / max) * 245)),
    Math.min(255, Math.round((g / max) * 245)),
    Math.min(255, Math.round((b / max) * 245)),
  ];
  return shiftRgb(boosted, 255, 0.22);
}

function getReadableInk(rgb: [number, number, number]): string {
  const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return luminance > 0.56 ? '#09120b' : '#ffffff';
}

export function loadPersonalization(): PersonalizationConfig {
  try {
    const raw = localStorage.getItem(PERSONALIZATION_KEY);
    if (!raw) return DEFAULT_PERSONALIZATION;
    const parsed = JSON.parse(raw) as Partial<PersonalizationConfig>;
    return {
      accentColor: normalizeHex(parsed.accentColor, DEFAULT_PERSONALIZATION.accentColor),
      bubbleColor: normalizeHex(parsed.bubbleColor, DEFAULT_PERSONALIZATION.bubbleColor),
      glassMode: 'normal',
    };
  } catch {
    return DEFAULT_PERSONALIZATION;
  }
}

export function savePersonalization(config: PersonalizationConfig) {
  const safe: PersonalizationConfig = {
    accentColor: normalizeHex(config.accentColor, DEFAULT_PERSONALIZATION.accentColor),
    bubbleColor: normalizeHex(config.bubbleColor, DEFAULT_PERSONALIZATION.bubbleColor),
    glassMode: config.glassMode === 'normal' ? 'normal' : 'liquid',
  };
  try {
    localStorage.setItem(PERSONALIZATION_KEY, JSON.stringify(safe));
  } catch {
    // ignore storage errors
  }
  applyPersonalization(safe);
  emitAppearanceChange();
}

export function applyPersonalization(config: PersonalizationConfig, extraEl?: HTMLElement | null) {
  if (typeof document === 'undefined') return;
  const accent = normalizeHex(config.accentColor, DEFAULT_PERSONALIZATION.accentColor);
  const bubble = normalizeHex(config.bubbleColor, DEFAULT_PERSONALIZATION.bubbleColor);
  const glassMode: GlassMode = config.glassMode === 'normal' ? 'normal' : 'liquid';

  const rgb = hexToRgb(accent);
  const lightRgb = shiftRgb(rgb, 255, 0.42);
  const darkRgb = shiftRgb(rgb, 0, 0.28);
  const bubbleRgb = hexToRgb(bubble);
  const bubbleGlowRgb = deriveBubbleGlowRgb(bubbleRgb);
  const ink = getReadableInk(rgb);
  const isCustomAccent = accent !== DEFAULT_PERSONALIZATION.accentColor;
  const isCustomBubble = bubble !== DEFAULT_PERSONALIZATION.bubbleColor;

  const targets: HTMLElement[] = [document.documentElement];
  if (extraEl && extraEl !== document.documentElement) targets.push(extraEl);

  for (const el of targets) {
    el.setAttribute('data-glass', glassMode);
    if (isCustomAccent) {
      el.setAttribute('data-custom-accent', '1');
    } else {
      el.removeAttribute('data-custom-accent');
    }
    if (isCustomBubble) {
      el.setAttribute('data-custom-bubble', '1');
    } else {
      el.removeAttribute('data-custom-bubble');
    }

    el.style.setProperty('--tz-accent', accent);
    el.style.setProperty('--tz-accent-rgb', `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`);
    el.style.setProperty('--tz-accent-light-rgb', `${lightRgb[0]}, ${lightRgb[1]}, ${lightRgb[2]}`);
    el.style.setProperty('--tz-accent-dark-rgb', `${darkRgb[0]}, ${darkRgb[1]}, ${darkRgb[2]}`);
    el.style.setProperty('--tz-accent-ink', ink);
    el.style.setProperty('--tz-bubble-out', bubble);
    el.style.setProperty('--tz-bubble-out-rgb', `${bubbleRgb[0]}, ${bubbleRgb[1]}, ${bubbleRgb[2]}`);
    el.style.setProperty(
      '--tz-bubble-out-glow-rgb',
      `${bubbleGlowRgb[0]}, ${bubbleGlowRgb[1]}, ${bubbleGlowRgb[2]}`
    );
  }
}

// ---------- Per-chat theme overrides (accent + outgoing bubble color) ----------

export interface ChatThemeOverride {
  accentColor?: string;
  bubbleColor?: string;
}

export function loadChatTheme(conversationId: number): ChatThemeOverride | null {
  try {
    const raw = localStorage.getItem(`tz_chat_theme_v1_${conversationId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ChatThemeOverride;
    const accentColor = parsed.accentColor
      ? normalizeHex(parsed.accentColor, DEFAULT_PERSONALIZATION.accentColor)
      : undefined;
    const bubbleColor = parsed.bubbleColor
      ? normalizeHex(parsed.bubbleColor, DEFAULT_PERSONALIZATION.bubbleColor)
      : undefined;
    if (!accentColor && !bubbleColor) return null;
    return { accentColor, bubbleColor };
  } catch {
    return null;
  }
}

export function saveChatTheme(
  conversationId: number,
  theme: ChatThemeOverride | null
): void {
  try {
    if (!theme || (!theme.accentColor && !theme.bubbleColor)) {
      localStorage.removeItem(`tz_chat_theme_v1_${conversationId}`);
    } else {
      localStorage.setItem(`tz_chat_theme_v1_${conversationId}`, JSON.stringify(theme));
    }
  } catch {
    // ignore storage errors
  }
  emitAppearanceChange();
}

export function getChatThemeStyle(theme: ChatThemeOverride | null): React.CSSProperties {
  if (!theme) return {};
  const vars: Record<string, string> = {};
  if (theme.accentColor) {
    const accent = normalizeHex(theme.accentColor, DEFAULT_PERSONALIZATION.accentColor);
    const rgb = hexToRgb(accent);
    const lightRgb = shiftRgb(rgb, 255, 0.42);
    const darkRgb = shiftRgb(rgb, 0, 0.28);
    vars['--tz-accent'] = accent;
    vars['--tz-accent-rgb'] = `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`;
    vars['--tz-accent-light-rgb'] = `${lightRgb[0]}, ${lightRgb[1]}, ${lightRgb[2]}`;
    vars['--tz-accent-dark-rgb'] = `${darkRgb[0]}, ${darkRgb[1]}, ${darkRgb[2]}`;
    vars['--tz-accent-ink'] = getReadableInk(rgb);
  }
  if (theme.bubbleColor) {
    const bubble = normalizeHex(theme.bubbleColor, DEFAULT_PERSONALIZATION.bubbleColor);
    const bubbleRgb = hexToRgb(bubble);
    const bubbleGlowRgb = deriveBubbleGlowRgb(bubbleRgb);
    vars['--tz-bubble-out'] = bubble;
    vars['--tz-bubble-out-rgb'] = `${bubbleRgb[0]}, ${bubbleRgb[1]}, ${bubbleRgb[2]}`;
    vars['--tz-bubble-out-glow-rgb'] = `${bubbleGlowRgb[0]}, ${bubbleGlowRgb[1]}, ${bubbleGlowRgb[2]}`;
  }
  return vars as React.CSSProperties;
}


