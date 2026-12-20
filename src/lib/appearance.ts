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
