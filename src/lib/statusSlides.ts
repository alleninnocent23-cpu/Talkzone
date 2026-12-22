import type { StatusItem } from '../types';

export interface StatusSlide {
  id: string;
  type: 'image' | 'video' | 'text';
  mediaUrl?: string | null;
  mime?: string | null;
  caption?: string;
  backgroundColor?: string;
  isVoice?: boolean;
  /** Playback duration in milliseconds (images/text default 5000ms; videos/voice use actual length) */
  durationMs: number;
}

const DEFAULT_IMAGE_DURATION_MS = 5000;
const DEFAULT_TEXT_DURATION_MS = 5000;
const MIN_DURATION_MS = 2000;
const MAX_VIDEO_DURATION_MS = 120_000;

interface SerializedSlidesPayload {
  tzSlides: StatusSlide[];
}

export function serializeStatusSlides(slides: StatusSlide[]): string {
  const payload: SerializedSlidesPayload = {
    tzSlides: slides.map((s) => ({
      id: s.id,
      type: s.type,
      mediaUrl: s.mediaUrl || null,
      mime: s.mime || null,
      caption: s.caption || '',
      backgroundColor: s.backgroundColor || '#14532d',
      ...(s.isVoice ? { isVoice: true } : {}),
      durationMs: clampDurationMs(s.durationMs, s.type),
    })),
  };
  return JSON.stringify(payload);
}

export function clampDurationMs(raw: number | undefined, type: StatusSlide['type']): number {
  const fallback = type === 'video' ? 10_000 : type === 'image' ? DEFAULT_IMAGE_DURATION_MS : DEFAULT_TEXT_DURATION_MS;
  if (!raw || !Number.isFinite(raw) || raw <= 0) return fallback;
  const max = type === 'video' ? MAX_VIDEO_DURATION_MS : 15_000;
  return Math.max(MIN_DURATION_MS, Math.min(max, Math.round(raw)));
}

export function parseStatusSlides(status: StatusItem): StatusSlide[] {
  const raw = (status.content || '').trim();
  if (raw.startsWith('{"tzSlides":') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<SerializedSlidesPayload>;
      if (Array.isArray(parsed.tzSlides) && parsed.tzSlides.length > 0) {
        return parsed.tzSlides.map((s, idx) => ({
          id: s.id || `slide-${status.id}-${idx}`,
          type: s.type === 'video' || s.type === 'image' ? s.type : 'text',
          mediaUrl: s.mediaUrl ?? null,
          mime: s.mime ?? null,
          caption: typeof s.caption === 'string' ? s.caption : '',
          backgroundColor: s.backgroundColor || status.backgroundColor || '#14532d',
          ...(s.isVoice ? { isVoice: true } : {}),
          durationMs: clampDurationMs(s.durationMs, s.type === 'video' || s.type === 'image' ? s.type : 'text'),
        }));
      }
    } catch {
      // Fallback to legacy single-slide parsing
    }
  }

  // Legacy single-item status
  if (status.mediaUrl) {
    const isVid = status.type === 'video';
    return [
      {
        id: `legacy-${status.id}`,
        type: isVid ? 'video' : 'image',
        mediaUrl: status.mediaUrl,
        mime: isVid ? 'video/mp4' : 'image/jpeg',
        caption: status.caption || '',
        backgroundColor: status.backgroundColor || '#090a09',
        durationMs: isVid ? 10_000 : DEFAULT_IMAGE_DURATION_MS,
      },
    ];
  }

  return [
    {
      id: `legacy-${status.id}`,
      type: 'text',
      mediaUrl: null,
      caption: status.content || status.caption || '',
      backgroundColor: status.backgroundColor || '#14532d',
      durationMs: DEFAULT_TEXT_DURATION_MS,
    },
  ];
}

export function getStatusPreviewSlide(status: StatusItem): StatusSlide {
  return parseStatusSlides(status)[0];
}

export function detectVideoDurationMs(objectUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    vid.muted = true;
    const done = (ms: number) => {
      vid.src = '';
      resolve(clampDurationMs(ms, 'video'));
    };
    const timer = window.setTimeout(() => done(10_000), 3500);
    vid.onloadedmetadata = () => {
      window.clearTimeout(timer);
      if (Number.isFinite(vid.duration) && vid.duration > 0) {
        done(Math.round(vid.duration * 1000));
      } else {
        done(10_000);
      }
    };
    vid.onerror = () => {
      window.clearTimeout(timer);
      done(10_000);
    };
    vid.src = objectUrl;
  });
}

export function formatDurationBadge(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}
