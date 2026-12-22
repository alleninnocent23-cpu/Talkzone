// Device-local sticker catalog & Web Audio sound effects.
// Custom sticker metadata, images, videos, and sound clips are stored in the user's
// IndexedDB storage (deviceMedia.ts) with a localStorage fast mirror.

import { deleteDeviceMedia, getUserKv, setUserKv } from './deviceMedia';

export type StickerSoundPreset =
  | 'pop'
  | 'chime'
  | 'airhorn'
  | 'laugh'
  | 'sparkle'
  | 'bass';

export interface StickerItem {
  id: string;
  section: string;
  label: string;
  kind: 'emoji' | 'image' | 'video';
  emoji?: string;
  bg?: string;
  mediaId?: string;
  mediaMime?: string;
  soundMediaId?: string;
  soundMime?: string;
  soundPreset?: StickerSoundPreset;
  isCustom?: boolean;
  createdAt: number;
}

const CUSTOM_STICKERS_KEY = 'tz_custom_stickers_v1';
const STICKERS_KV_KEY = 'vibechat_custom_stickers_v1';
const STICKERS_EVENT = 'tz-stickers-changed';

export function onStickersChange(listener: () => void): () => void {
  window.addEventListener(STICKERS_EVENT, listener);
  return () => window.removeEventListener(STICKERS_EVENT, listener);
}

function emitStickersChange() {
  window.dispatchEvent(new CustomEvent(STICKERS_EVENT));
}

export const STICKER_SOUND_PRESETS: Array<{ id: StickerSoundPreset; label: string }> = [
  { id: 'pop', label: 'Pop' },
  { id: 'chime', label: 'Ding' },
  { id: 'sparkle', label: 'Sparkle' },
  { id: 'bass', label: 'Boom' },
  { id: 'airhorn', label: 'Horn' },
  { id: 'laugh', label: 'Giggle' },
];

export const BUILTIN_STICKERS: StickerItem[] = [
  // Sound stickers
  {
    id: 'snd-boom',
    section: 'Sound',
    label: 'Boom',
    kind: 'emoji',
    emoji: '💥',
    bg: 'linear-gradient(135deg, #f97316, #b91c1c)',
    soundPreset: 'bass',
    createdAt: 1,
  },
  {
    id: 'snd-sparkle',
    section: 'Sound',
    label: 'Sparkle',
    kind: 'emoji',
    emoji: '✨',
    bg: 'linear-gradient(135deg, #8b5cf6, #ec4899)',
    soundPreset: 'sparkle',
    createdAt: 2,
  },
  {
    id: 'snd-chime',
    section: 'Sound',
    label: 'Ding',
    kind: 'emoji',
    emoji: '🔔',
    bg: 'linear-gradient(135deg, #22c55e, #0d9488)',
    soundPreset: 'chime',
    createdAt: 3,
  },
  {
    id: 'snd-pop',
    section: 'Sound',
    label: 'Party',
    kind: 'emoji',
    emoji: '🎉',
    bg: 'linear-gradient(135deg, #eab308, #f97316)',
    soundPreset: 'pop',
    createdAt: 4,
  },
  {
    id: 'snd-horn',
    section: 'Sound',
    label: 'Horn',
    kind: 'emoji',
    emoji: '🎺',
    bg: 'linear-gradient(135deg, #ef4444, #f59e0b)',
    soundPreset: 'airhorn',
    createdAt: 5,
  },
  {
    id: 'snd-laugh',
    section: 'Sound',
    label: 'Haha',
    kind: 'emoji',
    emoji: '😆',
    bg: 'linear-gradient(135deg, #06b6d4, #3b82f6)',
    soundPreset: 'laugh',
    createdAt: 6,
  },
  // Reactions section
  {
    id: 'rx-laugh',
    section: 'Reactions',
    label: 'LOL',
    kind: 'emoji',
    emoji: '😂',
    bg: 'linear-gradient(135deg, #1f2937, #111827)',
    createdAt: 10,
  },
  {
    id: 'rx-fire',
    section: 'Reactions',
    label: 'Fire',
    kind: 'emoji',
    emoji: '🔥',
    bg: 'linear-gradient(135deg, #451a03, #7c2d12)',
    createdAt: 11,
  },
  {
    id: 'rx-love',
    section: 'Reactions',
    label: 'Love',
    kind: 'emoji',
    emoji: '❤️',
    bg: 'linear-gradient(135deg, #4c0519, #881337)',
    createdAt: 12,
  },
  {
    id: 'rx-clap',
    section: 'Reactions',
    label: 'GG',
    kind: 'emoji',
    emoji: '👏',
    bg: 'linear-gradient(135deg, #064e3b, #065f46)',
    createdAt: 13,
  },
  {
    id: 'rx-mind',
    section: 'Reactions',
    label: 'Whoa',
    kind: 'emoji',
    emoji: '🤯',
    bg: 'linear-gradient(135deg, #312e81, #4c1d95)',
    createdAt: 14,
  },
  {
    id: 'rx-cry',
    section: 'Reactions',
    label: 'Sad',
    kind: 'emoji',
    emoji: '😭',
    bg: 'linear-gradient(135deg, #0c4a6e, #1e3a8a)',
    createdAt: 15,
  },
  // Vibes section
  {
    id: 'vb-rocket',
    section: 'Vibes',
    label: 'Let’s go',
    kind: 'emoji',
    emoji: '🚀',
    bg: 'linear-gradient(135deg, #0f172a, #1d4ed8)',
    createdAt: 20,
  },
  {
    id: 'vb-crown',
    section: 'Vibes',
    label: 'Legend',
    kind: 'emoji',
    emoji: '👑',
    bg: 'linear-gradient(135deg, #422006, #a16207)',
    createdAt: 21,
  },
  {
    id: 'vb-100',
    section: 'Vibes',
    label: 'Facts',
    kind: 'emoji',
    emoji: '💯',
    bg: 'linear-gradient(135deg, #7f1d1d, #991b1b)',
    createdAt: 22,
  },
  {
    id: 'vb-coffee',
    section: 'Vibes',
    label: 'Chill',
    kind: 'emoji',
    emoji: '☕',
    bg: 'linear-gradient(135deg, #292524, #57534e)',
    createdAt: 23,
  },
  {
    id: 'vb-moon',
    section: 'Vibes',
    label: 'Night',
    kind: 'emoji',
    emoji: '🌙',
    bg: 'linear-gradient(135deg, #09090b, #312e81)',
    createdAt: 24,
  },
  {
    id: 'vb-game',
    section: 'Vibes',
    label: 'Game',
    kind: 'emoji',
    emoji: '🎮',
    bg: 'linear-gradient(135deg, #14532d, #0f766e)',
    createdAt: 25,
  },
];

export function loadCustomStickers(): StickerItem[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STICKERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StickerItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function loadCustomStickersAsync(): Promise<StickerItem[]> {
  const fromLocal = loadCustomStickers();
  const fromKv = await getUserKv<StickerItem[]>(STICKERS_KV_KEY);
  const kvList = Array.isArray(fromKv) ? fromKv : [];

  if (kvList.length === 0 && fromLocal.length > 0) {
    // Migrate legacy localStorage stickers into IndexedDB user storage
    await setUserKv(STICKERS_KV_KEY, fromLocal).catch(() => {});
    return fromLocal;
  }

  // Merge deduplicated by id (preferring IndexedDB entries)
  const seen = new Set(kvList.map((s) => s.id));
  const merged = [...kvList, ...fromLocal.filter((s) => !seen.has(s.id))];
  if (merged.length > kvList.length) {
    await setUserKv(STICKERS_KV_KEY, merged).catch(() => {});
  }
  return merged;
}

export async function saveCustomStickerAsync(item: StickerItem): Promise<StickerItem[]> {
  const existing = await loadCustomStickersAsync();
  const next = [item, ...existing.filter((s) => s.id !== item.id)];

  let savedAnywhere = false;
  try {
    await setUserKv(STICKERS_KV_KEY, next);
    savedAnywhere = true;
  } catch {
    // Fall through to localStorage fallback
  }

  try {
    localStorage.setItem(CUSTOM_STICKERS_KEY, JSON.stringify(next));
    savedAnywhere = true;
  } catch {
    // Ignore localStorage quota failure if IndexedDB succeeded
  }

  if (!savedAnywhere) {
    throw new Error('Device storage is full or unavailable');
  }

  emitStickersChange();
  return next;
}

export async function deleteCustomStickerAsync(id: string): Promise<StickerItem[]> {
  const existing = await loadCustomStickersAsync();
  const target = existing.find((s) => s.id === id);
  const next = existing.filter((s) => s.id !== id);

  try {
    await setUserKv(STICKERS_KV_KEY, next);
  } catch {
    // ignore
  }
  try {
    localStorage.setItem(CUSTOM_STICKERS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  if (target?.mediaId) {
    deleteDeviceMedia(target.mediaId).catch(() => {});
  }
  if (target?.soundMediaId) {
    deleteDeviceMedia(target.soundMediaId).catch(() => {});
  }

  emitStickersChange();
  return next;
}

export function saveCustomSticker(item: StickerItem): StickerItem[] {
  const existing = loadCustomStickers();
  const next = [item, ...existing.filter((s) => s.id !== item.id)];
  try {
    localStorage.setItem(CUSTOM_STICKERS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  setUserKv(STICKERS_KV_KEY, next).catch(() => {});
  emitStickersChange();
  return next;
}

export function deleteCustomSticker(id: string): StickerItem[] {
  const next = loadCustomStickers().filter((s) => s.id !== id);
  try {
    localStorage.setItem(CUSTOM_STICKERS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  deleteCustomStickerAsync(id).catch(() => {});
  return next;
}

export function getAllStickers(customList?: StickerItem[]): StickerItem[] {
  return [...(customList ?? loadCustomStickers()), ...BUILTIN_STICKERS];
}

export function getStickerSections(stickers: StickerItem[]): string[] {
  const defaults = ['My Stickers', 'Sound', 'Reactions', 'Vibes'];
  const extras = new Set<string>();
  for (const s of stickers) {
    if (s.section && !defaults.includes(s.section)) {
      extras.add(s.section);
    }
  }
  return [...defaults, ...Array.from(extras)];
}

export function stickerHasSound(sticker: {
  kind?: string;
  soundMediaId?: string;
  soundPreset?: StickerSoundPreset;
  hasSound?: boolean;
}): boolean {
  return Boolean(
    sticker.hasSound ||
      sticker.soundMediaId ||
      sticker.soundPreset ||
      sticker.kind === 'video'
  );
}

let audioCtx: AudioContext | null = null;
function getAudioCtx(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function playStickerSoundPreset(preset: StickerSoundPreset) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  const tone = (
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    delay = 0,
    gainPeak = 0.22
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now + delay);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + delay + duration);
    gain.gain.setValueAtTime(0.001, now + delay);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + delay + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + delay);
    osc.stop(now + delay + duration + 0.02);
  };

  switch (preset) {
    case 'pop':
      tone(320, 740, 0.14, 'triangle', 0, 0.22);
      tone(540, 880, 0.16, 'sine', 0.07, 0.16);
      break;
    case 'chime':
      tone(880, 880, 0.45, 'sine', 0, 0.2);
      tone(1320, 1320, 0.5, 'sine', 0.08, 0.14);
      break;
    case 'sparkle':
      tone(1046, 1568, 0.18, 'sine', 0, 0.16);
      tone(1318, 2093, 0.2, 'sine', 0.07, 0.14);
      tone(1568, 2637, 0.25, 'sine', 0.14, 0.12);
      break;
    case 'bass':
      tone(150, 38, 0.42, 'sine', 0, 0.35);
      tone(95, 32, 0.35, 'triangle', 0, 0.18);
      break;
    case 'airhorn':
      tone(440, 440, 0.16, 'sawtooth', 0, 0.12);
      tone(440, 440, 0.16, 'sawtooth', 0.18, 0.12);
      tone(440, 420, 0.42, 'sawtooth', 0.36, 0.14);
      break;
    case 'laugh':
      tone(520, 680, 0.1, 'triangle', 0, 0.18);
      tone(560, 720, 0.1, 'triangle', 0.13, 0.18);
      tone(600, 760, 0.12, 'triangle', 0.26, 0.16);
      break;
  }
}
