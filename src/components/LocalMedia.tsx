import React, { useEffect, useState } from 'react';
import { Download, HardDrive, Loader2, Play } from 'lucide-react';
import { api } from '../lib/api';
import { resolveMediaUrl } from '../lib/endpoints';
import {
  downloadDeviceMedia,
  extractLocalMediaId,
  getDeviceMediaUrl,
  isLocalMediaRef,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import {
  generateVideoThumbnail,
  saveVideoThumbnailFromElement,
  useVideoThumbnail,
} from '../lib/videoThumbnail';

interface LocalMediaProps {
  mediaUrl: string;
  mediaType: 'image' | 'video';
  fileName?: string | null;
  mime?: string | null;
  onOpenViewer?: (resolvedUrl: string, type: 'image' | 'video', fileName?: string) => void;
  onTapMenu?: () => void;
  bare?: boolean;
}

export const LocalMedia: React.FC<LocalMediaProps> = ({
  mediaUrl,
  mediaType,
  fileName,
  mime,
  onOpenViewer,
  onTapMenu,
  bare = false,
}) => {
  const localRef = isLocalMediaRef(mediaUrl);
  const mediaId = localRef ? extractLocalMediaId(mediaUrl) : '';
  const directRemoteUrl = localRef ? null : resolveMediaUrl(mediaUrl);
  const thumbCacheKey = mediaType === 'video' ? (localRef ? mediaId : directRemoteUrl || mediaUrl) : '';

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(directRemoteUrl);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>(
    localRef ? 'loading' : 'ready'
  );
  const [inlinePlaying, setInlinePlaying] = useState(false);

  const videoThumb = useVideoThumbnail(
    mediaType === 'video' ? thumbCacheKey : '',
    mediaType === 'video' ? resolvedUrl : null
  );

  useEffect(() => {
    setInlinePlaying(false);
    if (!localRef) {
      setResolvedUrl(resolveMediaUrl(mediaUrl));
      setStatus('ready');
      return;
    }

    let alive = true;

    const load = async () => {
      // 1. Check phone-local IndexedDB first
      const cached = await getDeviceMediaUrl(mediaId);
      if (!alive) return;
      if (cached) {
        setResolvedUrl(cached);
        setStatus('ready');
        if (mediaType === 'video') {
          void generateVideoThumbnail(cached, mediaId);
        }
        return;
      }

      // 2. If not saved yet on this phone, fetch once from temporary server relay
      try {
        const fetched = await api.fetchRelayMedia(mediaId);
        if (!alive) return;
        const resolvedMime =
          fetched.mime || mime || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
        const resolvedName = fetched.fileName || fileName || 'vibechat-media';
        try {
          await saveDeviceMedia(mediaId, fetched.blob, resolvedMime, resolvedName);
          const savedUrl = await getDeviceMediaUrl(mediaId);
          if (!alive) return;
          if (savedUrl) {
            // Only ack-delete large videos once saved; keep photos cached for other devices & cloud playback
            if (mediaType === 'video') {
              api.ackRelayMedia(mediaId).catch(() => {});
            }
            setResolvedUrl(savedUrl);
            setStatus('ready');
            if (mediaType === 'video') {
              void generateVideoThumbnail(savedUrl, mediaId);
            }
            return;
          }
        } catch {
          // Huge video exceeded WebView IndexedDB quota — stream directly from fetched blob
        }
        const fallbackUrl = URL.createObjectURL(fetched.blob);
        setResolvedUrl(fallbackUrl);
        setStatus('ready');
        if (mediaType === 'video') {
          void generateVideoThumbnail(fallbackUrl, mediaId);
        }
      } catch {
        if (alive) setStatus('missing');
      }
    };

    load();

    return () => {
      alive = false;
    };
  }, [localRef, mediaId, mediaUrl, mediaType, mime, fileName]);

  if (status === 'loading' && !videoThumb) {
    if (bare) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-white/[0.06] animate-pulse">
          <Loader2 className="w-4 h-4 animate-spin text-[#25d366]/80" />
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2 px-3 py-4 rounded-xl bg-black/25 text-[12px] text-zinc-300 min-w-[180px]">
        <Loader2 className="w-4 h-4 animate-spin text-[#25d366] shrink-0" />
        <span>Saving {mediaType} to device…</span>
      </div>
    );
  }

  if ((status === 'missing' || !resolvedUrl) && !videoThumb) {
    if (bare) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-black/40 text-zinc-500">
          <HardDrive className="w-5 h-5" />
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2.5 px-3 py-3 rounded-xl bg-black/25 border border-white/[0.08] text-[12px] text-zinc-300 max-w-[230px]">
        <HardDrive className="w-4 h-4 text-zinc-400 shrink-0" />
        <span className="leading-snug">
          Stored on device only — no longer available on the temporary relay.
        </span>
      </div>
    );
  }

  if (bare) {
    const handleBareClick =
      onOpenViewer && resolvedUrl
        ? (e: React.MouseEvent) => {
            e.stopPropagation();
            onOpenViewer(resolvedUrl, mediaType, fileName || undefined);
          }
        : undefined;

    if (mediaType === 'video') {
      return (
        <div
          onClick={handleBareClick}
          className={`relative w-full h-full bg-black ${handleBareClick ? 'cursor-pointer' : ''}`}
        >
          {videoThumb ? (
            <img
              src={videoThumb}
              alt={fileName || 'Video thumbnail'}
              draggable={false}
              className="w-full h-full object-cover select-none block"
            />
          ) : resolvedUrl ? (
            <video
              src={resolvedUrl}
              muted
              playsInline
              preload="metadata"
              onLoadedData={(e) => {
                saveVideoThumbnailFromElement(e.currentTarget, thumbCacheKey);
              }}
              className="w-full h-full object-cover block"
            />
          ) : null}
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20">
            <span className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shadow">
              <Play className="w-4 h-4 fill-white ml-0.5" />
            </span>
          </span>
        </div>
      );
    }
    return (
      <img
        src={resolvedUrl || ''}
        alt={fileName || 'Shared photo'}
        draggable={false}
        onClick={handleBareClick}
        className={`w-full h-full object-cover select-none block ${handleBareClick ? 'cursor-pointer' : ''}`}
      />
    );
  }

  if (mediaType === 'video') {
    const canOpenViewer = Boolean(onOpenViewer && resolvedUrl);
    return (
      <div className="relative rounded-[18px] overflow-hidden">
        <div className="relative rounded-[18px] overflow-hidden bg-black shadow-[0_12px_28px_rgba(0,0,0,0.45)] min-w-[200px]">
          {inlinePlaying && resolvedUrl && !onTapMenu ? (
            <video
              src={resolvedUrl}
              poster={videoThumb || undefined}
              playsInline
              autoPlay
              controls
              className="max-h-72 min-h-[140px] w-full max-w-[270px] object-cover rounded-[18px] bg-black block"
            />
          ) : (
            <>
              {videoThumb ? (
                <img
                  src={videoThumb}
                  alt={fileName || 'Video thumbnail'}
                  draggable={false}
                  className="max-h-72 min-h-[140px] w-full max-w-[270px] object-cover rounded-[18px] bg-black block select-none"
                />
              ) : resolvedUrl ? (
                <video
                  src={resolvedUrl}
                  playsInline
                  muted
                  preload="metadata"
                  onLoadedData={(e) => {
                    saveVideoThumbnailFromElement(e.currentTarget, thumbCacheKey);
                  }}
                  className="max-h-72 min-h-[140px] w-full max-w-[270px] object-cover rounded-[18px] bg-black block"
                />
              ) : (
                <div className="min-h-[140px] w-full max-w-[270px] bg-black/70" />
              )}

              {onTapMenu && (
                <div
                  data-tap-menu="true"
                  className="absolute inset-0 bg-black/15 cursor-pointer"
                  aria-label="Open message options"
                />
              )}

              <button
                type="button"
                aria-label="Play video"
                disabled={!resolvedUrl}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!resolvedUrl) return;
                  if (canOpenViewer) {
                    onOpenViewer?.(resolvedUrl, 'video', fileName || undefined);
                  } else {
                    setInlinePlaying(true);
                  }
                }}
                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-12 h-12 rounded-full bg-black/55 border border-white/30 backdrop-blur-md text-white flex items-center justify-center shadow-lg hover:bg-black/75 active:scale-95 transition-all disabled:opacity-70"
              >
                {status === 'loading' ? (
                  <Loader2 className="w-5 h-5 animate-spin text-white" />
                ) : (
                  <Play className="w-5 h-5 fill-white ml-0.5" />
                )}
              </button>
            </>
          )}

          {resolvedUrl && (
            <button
              type="button"
              aria-label="Save video"
              onClick={(e) => {
                e.stopPropagation();
                if (localRef) {
                  downloadDeviceMedia(mediaId, fileName || 'vibechat-video.mp4');
                } else {
                  const a = document.createElement('a');
                  a.href = resolvedUrl;
                  a.download = fileName || 'vibechat-video.mp4';
                  a.click();
                }
              }}
              className="absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-white/90 hover:text-white flex items-center justify-center"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative rounded-[18px] overflow-hidden">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (resolvedUrl) {
            onOpenViewer?.(resolvedUrl, 'image', fileName || undefined);
          }
        }}
        className="block rounded-[18px] overflow-hidden bg-black/30 shadow-[0_12px_28px_rgba(0,0,0,0.45)]"
      >
        <img
          src={resolvedUrl || ''}
          alt={fileName || 'Shared photo'}
          className="max-h-72 min-h-[120px] w-full max-w-[270px] object-cover rounded-[18px] block"
        />
      </button>
      {localRef && (
        <button
          type="button"
          aria-label="Save photo"
          onClick={(e) => {
            e.stopPropagation();
            downloadDeviceMedia(mediaId, fileName || 'vibechat-photo.jpg');
          }}
          className="absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-white/90 hover:text-white flex items-center justify-center"
        >
          <Download className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
