import React, { useEffect, useRef, useState } from 'react';
import type { CustomBackgroundConfig } from '../lib/appearance';
import { getAvatarPoster, getDeviceMediaUrl } from '../lib/deviceMedia';
import { captureVideoPosterFrame } from '../lib/useResolvedMedia';

interface BackgroundLayerProps {
  config: CustomBackgroundConfig | null;
  className?: string;
}

/**
 * Renders a silky-smooth, GPU-isolated full-bleed custom image or looping muted
 * video background loaded directly from the device's IndexedDB with cached poster
 * frame, smooth fade-in, and automatic resume when returning to the app.
 */
export const BackgroundLayer: React.FC<BackgroundLayerProps> = ({
  config,
  className = '',
}) => {
  const [url, setUrl] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const posterKey = config?.mediaId ? `bgposter:${config.mediaId}` : '';
  const [poster, setPoster] = useState<string>(() => (posterKey ? getAvatarPoster(posterKey) : ''));

  useEffect(() => {
    setFailed(false);
    setReady(false);
    setPoster(posterKey ? getAvatarPoster(posterKey) : '');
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
  }, [config?.mediaId, posterKey]);

  useEffect(() => {
    if (config?.mediaType !== 'video' || !url || !videoRef.current) return;
    const vid = videoRef.current;
    // Explicitly enforce DOM muted properties so React/WebViews allow seamless autoplay
    vid.defaultMuted = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.loop = true;

    const tryPlay = () => {
      if (vid.paused && document.visibilityState === 'visible') {
        vid.play().catch(() => {
          // Retry on next gesture if WebView blocked autoplay
        });
      }
    };

    tryPlay();
    vid.addEventListener('loadeddata', tryPlay);
    vid.addEventListener('canplay', tryPlay);
    document.addEventListener('visibilitychange', tryPlay);
    window.addEventListener('focus', tryPlay);

    const onGesture = () => {
      if (vid.paused) tryPlay();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true, once: true });

    return () => {
      vid.removeEventListener('loadeddata', tryPlay);
      vid.removeEventListener('canplay', tryPlay);
      document.removeEventListener('visibilitychange', tryPlay);
      window.removeEventListener('focus', tryPlay);
      window.removeEventListener('pointerdown', onGesture);
    };
  }, [config?.mediaType, url]);

  if (!config || !url || (failed && !poster)) return null;

  return (
    <div
      key={`${config.mediaId}-${config.mediaType}`}
      className={`pointer-events-none absolute inset-0 overflow-hidden z-0 ${className}`}
      style={{
        contain: 'strict',
        isolation: 'isolate',
        transform: 'translate3d(0, 0, 0)',
        backfaceVisibility: 'hidden',
      }}
      aria-hidden="true"
    >
      {/* Cached instant poster frame behind video so wallpapers never flash black */}
      {config.mediaType === 'video' && poster && (
        <img
          src={poster}
          alt=""
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover"
          style={{
            transform: 'translate3d(0, 0, 0)',
            backfaceVisibility: 'hidden',
          }}
        />
      )}

      {config.mediaType === 'video' && !failed ? (
        <video
          key={url}
          ref={videoRef}
          src={url}
          poster={poster || undefined}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          onLoadedData={(e) => {
            setReady(true);
            if (posterKey) {
              const captured = captureVideoPosterFrame(e.currentTarget, posterKey);
              if (captured) setPoster(captured);
            }
            e.currentTarget.play().catch(() => {});
          }}
          onCanPlay={(e) => {
            setReady(true);
            e.currentTarget.play().catch(() => {});
          }}
          onError={() => setFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ease-out ${
            ready ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            transform: 'translate3d(0, 0, 0)',
            willChange: 'transform, opacity',
            backfaceVisibility: 'hidden',
          }}
        />
      ) : !failed ? (
        <img
          key={url}
          src={url}
          alt=""
          loading="eager"
          decoding="async"
          fetchPriority="high"
          onLoad={() => setReady(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ease-out ${
            ready ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            transform: 'translate3d(0, 0, 0)',
            willChange: 'opacity',
            backfaceVisibility: 'hidden',
          }}
        />
      ) : null}

      <div
        className="absolute inset-0 bg-[#0c0d0c] transition-opacity duration-200 ease-out"
        style={{
          opacity: config.dim,
          transform: 'translate3d(0, 0, 0)',
        }}
      />
    </div>
  );
};
