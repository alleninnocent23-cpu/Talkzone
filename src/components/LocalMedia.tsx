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

interface LocalMediaProps {
  mediaUrl: string;
  mediaType: 'image' | 'video';
  fileName?: string | null;
  mime?: string | null;
  onOpenViewer?: (resolvedUrl: string, type: 'image' | 'video', fileName?: string) => void;
  onTapMenu?: () => void;
}

export const LocalMedia: React.FC<LocalMediaProps> = ({
  mediaUrl,
  mediaType,
  fileName,
  mime,
  onOpenViewer,
  onTapMenu,
}) => {
  const localRef = isLocalMediaRef(mediaUrl);
  const mediaId = localRef ? extractLocalMediaId(mediaUrl) : '';
  const directRemoteUrl = localRef ? null : resolveMediaUrl(mediaUrl);

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(directRemoteUrl);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>(
    localRef ? 'loading' : 'ready'
  );

  useEffect(() => {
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
        return;
      }

      // 2. If not saved yet on this phone, fetch once from temporary server relay
      try {
        const fetched = await api.fetchRelayMedia(mediaId);
        if (!alive) return;
        await saveDeviceMedia(
          mediaId,
          fetched.blob,
          fetched.mime || mime || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg'),
          fetched.fileName || fileName || 'vibechat-media'
        );
        const savedUrl = await getDeviceMediaUrl(mediaId);
        if (!alive) return;
        if (savedUrl) {
          // Only tell the temporary relay to wipe its copy AFTER this phone confirms save
          api.ackRelayMedia(mediaId).catch(() => {});
          setResolvedUrl(savedUrl);
          setStatus('ready');
        } else {
          setStatus('missing');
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

  if (status === 'loading') {
    return (
      <div className="flex items-center gap-2 px-3 py-4 rounded-xl bg-black/25 text-[12px] text-zinc-300 min-w-[180px]">
        <Loader2 className="w-4 h-4 animate-spin text-[#25d366] shrink-0" />
        <span>Saving {mediaType} to device…</span>
      </div>
    );
  }

  if (status === 'missing' || !resolvedUrl) {
    return (
      <div className="flex items-center gap-2.5 px-3 py-3 rounded-xl bg-black/25 border border-white/[0.08] text-[12px] text-zinc-300 max-w-[230px]">
        <HardDrive className="w-4 h-4 text-zinc-400 shrink-0" />
        <span className="leading-snug">
          Stored on device only — no longer available on the temporary relay.
        </span>
      </div>
    );
  }

  if (mediaType === 'video') {
    return (
      <div className="relative mb-1 rounded-xl overflow-hidden">
        <div className="relative rounded-xl overflow-hidden bg-black">
          <video
            src={resolvedUrl}
            playsInline
            preload="metadata"
            controls={!onTapMenu}
            className="max-h-60 w-full rounded-xl bg-black block"
          />
          {onTapMenu && (
            <>
              <div
                data-tap-menu="true"
                className="absolute inset-0 bg-black/20 cursor-pointer"
                aria-label="Open message options"
              />
              <button
                type="button"
                aria-label="Play video full screen"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenViewer?.(resolvedUrl, 'video', fileName || undefined);
                }}
                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-12 h-12 rounded-full bg-black/65 border border-white/25 backdrop-blur-md text-white flex items-center justify-center shadow-lg hover:bg-black/80 active:scale-95 transition-all"
              >
                <Play className="w-5 h-5 fill-white ml-0.5" />
              </button>
            </>
          )}
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenViewer?.(resolvedUrl, 'video', fileName || undefined);
            }}
            className="text-[#25d366] hover:underline"
          >
            Play full screen
          </button>
          <button
            type="button"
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
            className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
          >
            <Download className="w-3 h-3" /> Save
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative mb-1">
      <button
        type="button"
        onClick={() => onOpenViewer?.(resolvedUrl, 'image', fileName || undefined)}
        className="block rounded-xl overflow-hidden"
      >
        <img
          src={resolvedUrl}
          alt={fileName || 'Shared photo'}
          className="max-h-60 w-auto object-cover rounded-xl"
        />
      </button>
      {localRef && (
        <div className="mt-1 flex items-center justify-between text-[10.5px] text-zinc-300/80">
          <span className="inline-flex items-center gap-1">
            <HardDrive className="w-2.5 h-2.5 text-[#25d366]" /> On device
          </span>
          <button
            type="button"
            onClick={() => downloadDeviceMedia(mediaId, fileName || 'vibechat-photo.jpg')}
            className="inline-flex items-center gap-1 hover:text-white"
          >
            <Download className="w-2.5 h-2.5" /> Save
          </button>
        </div>
      )}
    </div>
  );
};
