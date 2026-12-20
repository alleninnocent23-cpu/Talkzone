import React from 'react';
import { X, Download } from 'lucide-react';
import { useResolvedMedia } from '../lib/useResolvedMedia';

interface MediaViewerProps {
  url: string;
  mime?: string | null;
  name?: string | null;
  onClose: () => void;
}

export const MediaViewer: React.FC<MediaViewerProps> = ({ url, mime, name, onClose }) => {
  const { url: resolvedUrl, isVideo: resolvedVideo } = useResolvedMedia(url);
  const isVideo = Boolean(mime?.startsWith('video/') || resolvedVideo);

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[125] bg-black/95 flex flex-col items-center justify-between p-4"
      onClick={onClose}
    >
      <div
        className="w-full flex items-center justify-between"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-[13px] text-zinc-200 truncate max-w-[70%]">{name || 'Media'}</p>
        <div className="flex items-center gap-2">
          <a
            href={resolvedUrl}
            download={name || 'chathub-media'}
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-90 text-white flex items-center justify-center transition-all"
            aria-label="Download media"
          >
            <Download className="w-4 h-4" />
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-90 text-white flex items-center justify-center transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div
        className="anim-modal-pop flex-1 flex items-center justify-center w-full max-w-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {isVideo ? (
          <video
            key={resolvedUrl}
            src={resolvedUrl}
            controls
            autoPlay
            playsInline
            className="max-h-[82vh] max-w-full rounded-2xl"
          />
        ) : (
          <img
            src={resolvedUrl}
            alt={name || 'Shared media'}
            referrerPolicy="no-referrer"
            className="max-h-[82vh] max-w-full rounded-2xl object-contain"
          />
        )}
      </div>

      <div className="h-4" />
    </div>
  );
};
