import { useEffect, useState } from 'react';
import { getUserKv, setUserKv } from './deviceMedia';

const KV_PREFIX = 'vthumb:';
const memoryCache = new Map<string, string>();
const inflightMap = new Map<string, Promise<string>>();

function normalizeKey(cacheKey?: string | null): string {
  return (cacheKey || '').trim();
}

export function getCachedVideoThumbnailSync(cacheKey?: string | null): string {
  const key = normalizeKey(cacheKey);
  if (!key) return '';
  return memoryCache.get(key) || '';
}

export async function getCachedVideoThumbnail(cacheKey?: string | null): Promise<string> {
  const key = normalizeKey(cacheKey);
  if (!key) return '';
  const hit = memoryCache.get(key);
  if (hit) return hit;
  try {
    const stored = await getUserKv<string>(`${KV_PREFIX}${key}`);
    if (typeof stored === 'string' && stored.startsWith('data:image/')) {
      memoryCache.set(key, stored);
      return stored;
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

export async function saveVideoThumbnail(cacheKey: string, dataUrl: string): Promise<void> {
  const key = normalizeKey(cacheKey);
  if (!key || !dataUrl || !dataUrl.startsWith('data:image/')) return;
  if (dataUrl.length > 260_000) return;
  memoryCache.set(key, dataUrl);
  try {
    await setUserKv<string>(`${KV_PREFIX}${key}`, dataUrl);
  } catch {
    // ignore storage quota errors
  }
}

export function captureVideoFrameToDataUrl(
  video: HTMLVideoElement,
  maxDim = 420,
  quality = 0.72
): string {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return '';
  }
  try {
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(48, Math.round(video.videoWidth * scale));
    const height = Math.max(48, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return dataUrl.startsWith('data:image/') ? dataUrl : '';
  } catch {
    // cross-origin tainted canvas or decoder unavailable
    return '';
  }
}

export function saveVideoThumbnailFromElement(
  video: HTMLVideoElement,
  cacheKey?: string | null
): string {
  const key = normalizeKey(cacheKey);
  if (!key) return '';
  const existing = memoryCache.get(key);
  if (existing) return existing;
  const dataUrl = captureVideoFrameToDataUrl(video);
  if (dataUrl) {
    void saveVideoThumbnail(key, dataUrl);
  }
  return dataUrl;
}

function isCrossOriginHttpUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (typeof window === 'undefined') return false;
  try {
    return new URL(url, window.location.origin).origin !== window.location.origin;
  } catch {
    return false;
  }
}

export function generateVideoThumbnail(
  videoSrc: string,
  cacheKey: string
): Promise<string> {
  const key = normalizeKey(cacheKey);
  if (!videoSrc || !key) return Promise.resolve('');
  const mem = memoryCache.get(key);
  if (mem) return Promise.resolve(mem);

  const existingPromise = inflightMap.get(key);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    const persisted = await getCachedVideoThumbnail(key);
    if (persisted) return persisted;

    return await new Promise<string>((resolve) => {
      let settled = false;
      let timer = 0;
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      if (isCrossOriginHttpUrl(videoSrc)) {
        video.crossOrigin = 'anonymous';
      }

      const cleanup = () => {
        if (timer) window.clearTimeout(timer);
        video.removeEventListener('loadedmetadata', onLoadedMetadata);
        video.removeEventListener('loadeddata', onLoadedData);
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('error', onError);
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // ignore cleanup errors
        }
      };

      const finish = (dataUrl: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (dataUrl) {
          void saveVideoThumbnail(key, dataUrl);
        }
        resolve(dataUrl);
      };

      const captureNow = () => {
        const shot = captureVideoFrameToDataUrl(video);
        if (shot) {
          finish(shot);
          return true;
        }
        return false;
      };

      const onSeeked = () => {
        captureNow();
      };

      const onLoadedData = () => {
        // Fallback if seek fails or frame 0 is already decoded
        if (video.currentTime >= 0.05) {
          captureNow();
        } else {
          window.setTimeout(() => {
            if (!settled) captureNow();
          }, 120);
        }
      };

      const onLoadedMetadata = () => {
        try {
          const dur = Number.isFinite(video.duration) ? video.duration : 0;
          const target = dur > 0.2 ? Math.min(0.45, Math.max(0.1, dur * 0.1)) : 0.1;
          video.currentTime = target;
        } catch {
          captureNow();
        }
      };

      const onError = () => {
        finish('');
      };

      video.addEventListener('loadedmetadata', onLoadedMetadata);
      video.addEventListener('loadeddata', onLoadedData);
      video.addEventListener('seeked', onSeeked);
      video.addEventListener('error', onError);

      timer = window.setTimeout(() => {
        if (!settled) {
          if (!captureNow()) finish('');
        }
      }, 8000);

      try {
        video.src = videoSrc;
        video.load();
      } catch {
        finish('');
      }
    });
  })().finally(() => {
    inflightMap.delete(key);
  });

  inflightMap.set(key, task);
  return task;
}

export function useVideoThumbnail(
  cacheKey?: string | null,
  videoSrc?: string | null
): string {
  const key = normalizeKey(cacheKey);
  const [thumb, setThumb] = useState<string>(() => getCachedVideoThumbnailSync(key));

  useEffect(() => {
    if (!key) {
      setThumb('');
      return;
    }

    let alive = true;
    const syncHit = getCachedVideoThumbnailSync(key);
    if (syncHit) {
      setThumb(syncHit);
      return;
    }

    (async () => {
      const persisted = await getCachedVideoThumbnail(key);
      if (!alive) return;
      if (persisted) {
        setThumb(persisted);
        return;
      }
      if (videoSrc) {
        const generated = await generateVideoThumbnail(videoSrc, key);
        if (alive && generated) {
          setThumb(generated);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [key, videoSrc]);

  return thumb;
}
