import { useEffect, useState } from 'react';
import {
  extractLocalMediaId,
  getDeviceMedia,
  getDeviceMediaUrl,
  getRemoteLocalMediaAlias,
  isLocalMediaRef,
} from './deviceMedia';
import { resolveMediaUrl } from './endpoints';
import { isVideoMedia } from './media';

export function useResolvedMedia(src?: string | null): {
  url: string;
  isVideo: boolean;
} {
  const raw = src || '';
  const alias = getRemoteLocalMediaAlias(raw);
  const directResolved = resolveMediaUrl(raw);
  const fallbackIsVideo = Boolean(alias?.isVideo || isVideoMedia(raw));

  const [state, setState] = useState<{ url: string; isVideo: boolean }>(() => ({
    url: isLocalMediaRef(raw) ? '' : directResolved,
    isVideo: fallbackIsVideo,
  }));

  useEffect(() => {
    if (!raw) {
      setState({ url: '', isVideo: false });
      return;
    }

    let alive = true;
    const localId = isLocalMediaRef(raw)
      ? extractLocalMediaId(raw)
      : alias?.mediaId || '';

    if (!localId) {
      setState({ url: directResolved, isVideo: isVideoMedia(raw) });
      return;
    }

    // Immediate non-local fallback while IndexedDB resolves
    if (!isLocalMediaRef(raw)) {
      setState({ url: directResolved, isVideo: fallbackIsVideo });
    }

    (async () => {
      const [localUrl, rec] = await Promise.all([
        getDeviceMediaUrl(localId),
        getDeviceMedia(localId),
      ]);
      if (!alive) return;
      if (localUrl) {
        const mimeVid = Boolean(rec?.mime?.toLowerCase().startsWith('video/'));
        setState({ url: localUrl, isVideo: mimeVid || fallbackIsVideo });
      } else if (!isLocalMediaRef(raw)) {
        setState({ url: directResolved, isVideo: fallbackIsVideo });
      } else {
        setState({ url: '', isVideo: fallbackIsVideo });
      }
    })();

    return () => {
      alive = false;
    };
  }, [raw, directResolved, alias?.mediaId, fallbackIsVideo]);

  return state;
}
