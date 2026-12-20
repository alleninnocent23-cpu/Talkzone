// Synthesized Web Audio chat sound effects (inspired by sticker sound presets).
// Works offline and inside the Android APK WebView with zero external audio assets.

export type ChatSoundKind =
  | 'send'
  | 'receive'
  | 'typing'
  | 'peerTyping'
  | 'emojiPopup'
  | 'react'
  | 'menuOpen'
  | 'swipeReply'
  | 'trayOpen'
  | 'recordDing'
  | 'recordStart'
  | 'recordStop';

const CHAT_SOUNDS_KEY = 'tz_chat_sounds_enabled';

let sharedCtx: AudioContext | null = null;
let listenersAttached = false;
let lastTypingSoundAt = 0;
let lastPeerTypingSoundAt = 0;

export function isChatSoundsEnabled(): boolean {
  try {
    return localStorage.getItem(CHAT_SOUNDS_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setChatSoundsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CHAT_SOUNDS_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedCtx) {
      sharedCtx = new Ctx();
    }
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume().catch(() => {});
    }
    if (!listenersAttached) {
      listenersAttached = true;
      const unlock = () => {
        if (sharedCtx && sharedCtx.state === 'suspended') {
          sharedCtx.resume().catch(() => {});
        }
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function tone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  duration: number,
  type: OscillatorType = 'sine',
  delay = 0,
  gainPeak = 0.14
): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freqStart), now + delay);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + delay + duration);
  gain.gain.setValueAtTime(0.0008, now + delay);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + delay + Math.min(0.015, duration * 0.35));
  gain.gain.exponentialRampToValueAtTime(0.0008, now + delay + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now + delay);
  osc.stop(now + delay + duration + 0.02);
}

export function playChatSound(kind: ChatSoundKind, force = false): void {
  if (!force && !isChatSoundsEnabled()) return;

  const nowMs = Date.now();
  if (kind === 'typing') {
    if (nowMs - lastTypingSoundAt < 85) return;
    lastTypingSoundAt = nowMs;
  } else if (kind === 'peerTyping') {
    if (nowMs - lastPeerTypingSoundAt < 1800) return;
    lastPeerTypingSoundAt = nowMs;
  }

  const ctx = ensureAudioContext();
  if (!ctx) return;

  switch (kind) {
    case 'send':
      // Crisp sticker-style rising bubble pop when sending a message
      tone(ctx, 320, 740, 0.11, 'triangle', 0, 0.15);
      tone(ctx, 560, 940, 0.12, 'sine', 0.045, 0.11);
      break;

    case 'receive':
      // Warm two-note incoming bubble chime
      tone(ctx, 640, 880, 0.13, 'sine', 0, 0.13);
      tone(ctx, 960, 1280, 0.16, 'sine', 0.06, 0.1);
      break;

    case 'typing':
      // Subtle, soft tactile bubble tap as you type
      tone(ctx, 420, 560, 0.036, 'triangle', 0, 0.042);
      break;

    case 'peerTyping':
      // Gentle double-blip when a contact starts typing
      tone(ctx, 460, 620, 0.075, 'sine', 0, 0.055);
      tone(ctx, 580, 760, 0.08, 'sine', 0.055, 0.045);
      break;

    case 'emojiPopup':
      // Bouncy sticker-pop when holding a message to show emoji bar
      tone(ctx, 360, 780, 0.1, 'triangle', 0, 0.14);
      tone(ctx, 680, 1080, 0.11, 'sine', 0.04, 0.1);
      break;

    case 'react':
      // Sparkle chime when picking an emoji reaction
      tone(ctx, 880, 1320, 0.11, 'sine', 0, 0.12);
      tone(ctx, 1320, 1760, 0.14, 'sine', 0.05, 0.09);
      break;

    case 'menuOpen':
      // Soft bubble pop when opening message options
      tone(ctx, 460, 680, 0.065, 'triangle', 0, 0.085);
      break;

    case 'swipeReply':
      // Quick upward slide chirp when swiping a message to reply
      tone(ctx, 380, 780, 0.09, 'sine', 0, 0.11);
      break;

    case 'trayOpen':
      // Gentle pop when toggling emoji / attach / sticker drawer
      tone(ctx, 420, 690, 0.075, 'sine', 0, 0.08);
      break;

    case 'recordDing':
      // Signature sticker "Ding" chime before starting voice note recording
      tone(ctx, 880, 880, 0.42, 'sine', 0, 0.2);
      tone(ctx, 1320, 1320, 0.48, 'sine', 0.08, 0.14);
      break;

    case 'recordStart':
      tone(ctx, 440, 660, 0.09, 'sine', 0, 0.11);
      break;

    case 'recordStop':
      tone(ctx, 660, 440, 0.1, 'sine', 0, 0.11);
      break;
  }
}
