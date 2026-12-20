import React, { useEffect, useRef, useState } from 'react';
import type { CustomBackgroundConfig } from '../lib/appearance';
import { getDeviceMediaUrl } from '../lib/deviceMedia';

interface BackgroundLayerProps {
  config: CustomBackgroundConfig | null;
  className?: string;
}

/**
 * Renders a full-bleed custom image or looping muted video background loaded
 * directly from the user's phone IndexedDB, with a configurable dark scrim.
 */
export const BackgroundLayer: React.FC<BackgroundLayerProps> = ({
  config,
  className = '',
}) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setFailed(false);
    if (!config?.mediaId) {
      setUrl(null);
      return;
    }
    let alive = true;
    getDeviceMediaUrl(config.mediaId).then((resolved) => {
      if (alive) setUrl(resolved);
    });
    return () => {
      alive = false;
    };
  }, [config?.mediaId]);

  useEffect(() => {
    if (config?.mediaType !== 'video' || !url || !videoRef.current) return;
    const vid = videoRef.current;
    // Explicitly enforce DOM muted properties so React/WebViews allow autoplay
    vid.defaultMuted = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.loop = true;

    const tryPlay = () => {
      vid.play().catch(() => {
        // Retry once after next user gesture if autoplay was blocked
      });
    };

    tryPlay();
    vid.addEventListener('loadeddata', tryPlay);
    vid.addEventListener('canplay', tryPlay);

    const onGesture = () => {
      if (vid.paused) tryPlay();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true, once: true });

    return () => {
      vid.removeEventListener('loadeddata', tryPlay);
      vid.removeEventListener('canplay', tryPlay);
      window.removeEventListener('pointerdown', onGesture);
    };
  }, [config?.mediaType, url]);

  if (!config || !url || failed) return null;

  return (
    <div
      key={`${config.mediaId}-${config.mediaType}`}
      className={`anim-bg-fast pointer-events-none absolute inset-0 overflow-hidden z-0 transform-gpu ${className}`}
      aria-hidden="true"
    >
      {config.mediaType === 'video' ? (
        <video
          key={url}
          ref={videoRef}
          src={url}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <img
          key={url}
          src={url}
          alt=""
          decoding="async"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      )}
      <div
        className="absolute inset-0 transition-colors duration-200"
        style={{ backgroundColor: `rgba(12, 13, 12, ${config.dim})` }}
      />
    </div>
  );
};
