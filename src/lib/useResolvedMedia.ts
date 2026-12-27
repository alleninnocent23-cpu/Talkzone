import { useEffect, useState } from 'react';
import {
  extractLocalMediaId,
  getAvatarPoster,
  getDeviceMedia,
  getDeviceMediaUrl,
  getRemoteLocalMediaAlias,
  isLocalMediaRef,
  registerRemoteLocalMediaAlias,
  saveAvatarPoster,
  saveDeviceMedia,
} from './deviceMedia';
import { resolveMediaUrl } from './endpoints';
import { isVideoMedia } from './media';

const inflightCache = new Map<string, Promise<{ url: string; isVideo: boolean } | null>>();

function makeCacheId(url: string, prefix = 'avcache'): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) {
    hash = ((hash << 5) + hash + url.charCodeAt(i)) | 0;
  }
  return `${prefix}-${Math.abs(hash).toString(36)}-${url.length}`;
}

export function captureVideoPosterFrame(video: HTMLVideoElement, sourceKey: string): string {
  if (!sourceKey || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return '';
  try {
    const existing = getAvatarPoster(sourceKey);
    if (existing) return existing;
    const maxDim = 220;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(32, Math.round(video.videoWidth * scale));
    const h = Math.max(32, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    if (dataUrl && dataUrl.startsWith('data:image/')) {
      saveAvatarPoster(sourceKey, dataUrl);
      return dataUrl;
    }
  } catch {
    // cross-origin canvas taint — skip silently
  }
  return '';
}

function cacheRemoteMediaInBackground(
  rawUrl: string,
  resolvedUrl: string,
  isVideoHint: boolean,
  pinned: boolean
): Promise<{ url: string; isVideo: boolean } | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return Promise.resolve(null);
  }
  if (
    !/^https?:|^\/uploads\/|^\/api\/media\/profiles\//i.test(rawUrl) &&
    !/^https?:|^\/uploads\/|^\/api\/media\/profiles\//i.test(resolvedUrl)
  ) {
    return Promise.resolve(null);
  }
  const existing = inflightCache.get(resolvedUrl);
  if (existing) return existing;

  const task = (async () => {
    try {
      const res = await fetch(resolvedUrl);
      if (!res.ok) return null;
      const blob = await res.blob();
      const mime = (blob.type || (isVideoHint ? 'video/mp4' : 'image/jpeg')).toLowerCase();
      const isVid = isVideoHint || mime.startsWith('video/');
      const maxSize = isVid ? 15 * 1024 * 1024 : 5 * 1024 * 1024;
      if (!blob || blob.size === 0 || blob.size > maxSize) return null;
      const mediaId = makeCacheId(resolvedUrl, isVid ? 'vidcache' : 'imgcache');
      const fileName = isVid ? 'profile-video.mp4' : 'profile-photo.jpg';
      await saveDeviceMedia(mediaId, blob, mime, fileName);
      registerRemoteLocalMediaAlias(rawUrl, mediaId, isVid, undefined, pinned);
      if (resolvedUrl !== rawUrl) {
        registerRemoteLocalMediaAlias(resolvedUrl, mediaId, isVid, undefined, pinned);
      }
      const url = await getDeviceMediaUrl(mediaId);
      return url ? { url, isVideo: isVid } : null;
    } catch {
      return null;
    } finally {
      inflightCache.delete(resolvedUrl);
    }
  })();

  inflightCache.set(resolvedUrl, task);
  return task;
}

export interface UseResolvedMediaOptions {
  /** Cache both remote videos and images in IndexedDB and pin them so profile pics always render offline & online. */
  cacheOffline?: boolean;
}

export function useResolvedMedia(
  src?: string | null,
  options?: UseResolvedMediaOptions
): {
  url: string;
  isVideo: boolean;
  poster: string;
  remoteFallback: string;
  savePoster: (video: HTMLVideoElement) => void;
} {
  const raw = src || '';
  const cacheOffline = Boolean(options?.cacheOffline);
  const alias = getRemoteLocalMediaAlias(raw);
  const directResolved = resolveMediaUrl(raw);
  const fallbackIsVideo = Boolean(alias?.isVideo || isVideoMedia(raw));
  const initialPoster = raw ? getAvatarPoster(raw) || getAvatarPoster(directResolved) : '';

  const [state, setState] = useState<{ url: string; isVideo: boolean; poster: string }>(() => ({
    url: isLocalMediaRef(raw) ? '' : directResolved,
    isVideo: fallbackIsVideo,
    poster: initialPoster,
  }));

  useEffect(() => {
    if (!raw) {
      setState({ url: '', isVideo: false, poster: '' });
      return;
    }

    let alive = true;
    const isVid = Boolean(alias?.isVideo || isVideoMedia(raw));
    const poster = getAvatarPoster(raw) || getAvatarPoster(directResolved);
    const localId = isLocalMediaRef(raw)
      ? extractLocalMediaId(raw)
      : alias?.mediaId ||
        (isVid
          ? makeCacheId(directResolved, 'vidcache')
          : cacheOffline
          ? makeCacheId(directResolved, 'imgcache')
          : '');

    if (!localId) {
      setState({ url: directResolved, isVideo: isVid, poster });
      return;
    }

    if (!isLocalMediaRef(raw)) {
      setState((prev) =>
        prev.url === directResolved && prev.isVideo === isVid && prev.poster === poster
          ? prev
          : { url: directResolved, isVideo: isVid, poster }
      );
    }

    (async () => {
      const [localUrl, rec] = await Promise.all([
        getDeviceMediaUrl(localId),
        getDeviceMedia(localId),
      ]);
      if (!alive) return;
      if (localUrl) {
        const mimeVid = Boolean(rec?.mime?.toLowerCase().startsWith('video/'));
        setState({ url: localUrl, isVideo: mimeVid || isVid, poster });
        return;
      }

      if (!isLocalMediaRef(raw)) {
        setState({ url: directResolved, isVideo: isVid, poster });
        if (isVid || cacheOffline) {
          const cached = await cacheRemoteMediaInBackground(
            raw,
            directResolved,
            isVid,
            cacheOffline
          );
          if (alive && cached) {
            setState({ url: cached.url, isVideo: cached.isVideo, poster });
          }
        }
      } else {
        setState({ url: '', isVideo: isVid, poster });
      }
    })();

    return () => {
      alive = false;
    };
  }, [raw, directResolved, alias?.mediaId, alias?.isVideo, cacheOffline]);

  const savePoster = (video: HTMLVideoElement) => {
    if (!raw) return;
    const captured = captureVideoPosterFrame(video, raw);
    if (captured) {
      if (directResolved && directResolved !== raw) {
        saveAvatarPoster(directResolved, captured);
      }
      setState((prev) => (prev.poster === captured ? prev : { ...prev, poster: captured }));
    }
  };

  return {
    ...state,
    remoteFallback: isLocalMediaRef(raw) ? '' : directResolved,
    savePoster,
  };
}
