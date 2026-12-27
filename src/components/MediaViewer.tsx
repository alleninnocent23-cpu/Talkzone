import React from 'react';
import { X, Download } from 'lucide-react';
import { useResolvedMedia } from '../lib/useResolvedMedia';
import { extractLocalMediaId, isLocalMediaRef } from '../lib/deviceMedia';
import { saveVideoThumbnailFromElement, useVideoThumbnail } from '../lib/videoThumbnail';

interface MediaViewerProps {
  url: string;
  mime?: string | null;
  name?: string | null;
  viewOnce?: boolean;
  onClose: () => void;
}

export const MediaViewer: React.FC<MediaViewerProps> = ({
  url,
  mime,
  name,
  viewOnce = false,
  onClose,
}) => {
  const { url: resolvedUrl, isVideo: resolvedVideo } = useResolvedMedia(url);
  const isVideo = Boolean(mime?.startsWith('video/') || resolvedVideo);
  const thumbKey = isVideo ? (isLocalMediaRef(url) ? extractLocalMediaId(url) : resolvedUrl || url) : '';
  const videoThumb = useVideoThumbnail(isVideo ? thumbKey : '', isVideo ? resolvedUrl : null);

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[125] bg-black/95 flex flex-col items-center justify-between p-4"
      onClick={onClose}
    >
      <div
        className="w-full flex items-center justify-between"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 min-w-0 max-w-[70%]">
          {viewOnce && (
            <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#25d366]/20 border border-[#25d366]/45 text-[#25d366] text-[11px] font-semibold">
              <span className="w-4 h-4 rounded-full border border-[#25d366] flex items-center justify-center text-[10px]">
                1
              </span>
              View once
            </span>
          )}
          <p className="text-[13px] text-zinc-200 truncate">{viewOnce ? 'Private media' : name || 'Media'}</p>
        </div>
        <div className="flex items-center gap-2">
          {!viewOnce && (
            <a
              href={resolvedUrl}
              download={name || 'vibechat-media'}
              className="w-10 h-10 rounded-full liquid-glass-btn text-white flex items-center justify-center"
              aria-label="Download media"
            >
              <Download className="w-4 h-4" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            className="w-10 h-10 rounded-full liquid-glass-btn text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div
        className="anim-modal-pop flex-1 flex items-center justify-center w-full max-w-3xl select-none"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={viewOnce ? (e) => e.preventDefault() : undefined}
      >
        {isVideo ? (
          <video
            key={resolvedUrl}
            src={resolvedUrl}
            poster={videoThumb || undefined}
            controls
            controlsList={viewOnce ? 'nodownload' : undefined}
            autoPlay
            playsInline
            onLoadedData={(e) => {
              if (!viewOnce) {
                saveVideoThumbnailFromElement(e.currentTarget, thumbKey);
              }
            }}
            className="max-h-[82vh] max-w-full rounded-2xl"
          />
        ) : (
          <img
            src={resolvedUrl}
            alt={name || 'Shared media'}
            referrerPolicy="no-referrer"
            draggable={!viewOnce}
            className="max-h-[82vh] max-w-full rounded-2xl object-contain"
          />
        )}
      </div>

      <div className="h-4 flex items-center justify-center">
        {viewOnce && (
          <p className="text-[11.5px] text-zinc-400">
            This media will disappear after you close it.
          </p>
        )}
      </div>
    </div>
  );
};
