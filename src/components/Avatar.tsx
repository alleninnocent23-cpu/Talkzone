import React, { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Crown, Gem, Sparkles } from 'lucide-react';
import { useResolvedMedia } from '../lib/useResolvedMedia';
import { frameStyle, type AvatarFrame } from '../lib/appearance';
import { getStoreItemById } from '../lib/monetizationCatalog';

interface AvatarProps {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  zoomGeneratedCircle?: boolean;
  isOnline?: boolean;
  frame?: AvatarFrame;
  frameId?: string | null;
  effectId?: string | null;
  badgeId?: string | null;
}

const sizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-12 h-12 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-28 h-28 text-2xl',
};

const dotSizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-2.5 h-2.5',
  md: 'w-3 h-3',
  lg: 'w-3.5 h-3.5',
  xl: 'w-4 h-4',
};

const badgeSizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-4 h-4 text-[9px]',
  md: 'w-4.5 h-4.5 text-[10px]',
  lg: 'w-5 h-5 text-[11px]',
  xl: 'w-6.5 h-6.5 text-[13px]',
};

const paletteFromName = (name: string): string => {
  const palettes = [
    'from-emerald-700 to-teal-900 text-emerald-100',
    'from-zinc-600 to-zinc-800 text-zinc-100',
    'from-amber-700 to-stone-900 text-amber-100',
    'from-sky-700 to-slate-900 text-sky-100',
    'from-rose-700 to-neutral-900 text-rose-100',
    'from-violet-700 to-neutral-900 text-violet-100',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return palettes[Math.abs(hash) % palettes.length];
};

const getInitials = (name: string): string => {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/);
  if (!parts[0]) return 'T';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
};

export const Avatar: React.FC<AvatarProps> = ({
  src,
  name,
  size = 'md',
  className = '',
  zoomGeneratedCircle = true,
  isOnline = false,
  frame,
  frameId,
  effectId,
  badgeId,
}) => {
  const [failed, setFailed] = useState(false);
  const [triedFallback, setTriedFallback] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const { url: resolvedSrc, isVideo, poster, remoteFallback, savePoster } = useResolvedMedia(src, {
    cacheOffline: true,
  });

  useEffect(() => {
    setFailed(false);
    setTriedFallback(false);
  }, [src, resolvedSrc]);

  const activeVideoSrc = triedFallback && remoteFallback ? remoteFallback : resolvedSrc;
  const showFallback = (!activeVideoSrc && !poster) || (failed && !poster);
  const showPosterOnly = Boolean(poster) && (failed || (!activeVideoSrc && !isVideo) || (!activeVideoSrc && isVideo));
  const shouldZoom =
    !isVideo && zoomGeneratedCircle && !!resolvedSrc && resolvedSrc.includes('/avatar_');

  const storeFrame = frameId ? getStoreItemById(frameId) : undefined;
  const storeEffect = effectId ? getStoreItemById(effectId) : undefined;
  const storeBadge = badgeId ? getStoreItemById(badgeId) : undefined;

  const ringGradient = (storeFrame?.previewConfig?.ringGradient as string | undefined) || undefined;
  const ringGlow = (storeFrame?.previewConfig?.glow as string | undefined) || undefined;
  const effectColors = (storeEffect?.previewConfig?.colors as string[] | undefined) || undefined;
  const badgeSymbol = (storeBadge?.previewConfig?.symbol as string | undefined) || undefined;
  const badgeColor = (storeBadge?.previewConfig?.color as string | undefined) || '#25d366';

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center">
      {effectColors && effectColors.length > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-1 rounded-full opacity-55 blur-[5px] animate-pulse"
          style={{
            background: `linear-gradient(135deg, ${effectColors.join(', ')})`,
          }}
        />
      )}
      <div
        className={`relative rounded-full shrink-0 flex items-center justify-center ${
          ringGradient ? 'p-[2.5px]' : ''
        }`}
        style={ringGradient ? { background: ringGradient, boxShadow: ringGlow } : undefined}
      >
        <div
          className={`relative rounded-full overflow-hidden shrink-0 flex items-center justify-center bg-gradient-to-br ${
            paletteFromName(name)
          } ${sizeClasses[size]} ${className}`}
        >
          {showFallback ? (
            <span className="font-semibold tracking-wide select-none">
              {getInitials(name)}
            </span>
          ) : showPosterOnly ? (
            <img
              src={poster}
              alt={name}
              style={frame ? frameStyle(frame) : undefined}
              className="w-full h-full object-cover object-center"
            />
          ) : isVideo ? (
            <video
              ref={videoRef}
              key={activeVideoSrc}
              src={activeVideoSrc}
              poster={poster || undefined}
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              disablePictureInPicture
              style={{
                ...(frame ? frameStyle(frame) : {}),
                transform:
                  frame && frame.zoom > 1
                    ? `${frameStyle(frame).transform} translateZ(0)`
                    : 'translateZ(0)',
                willChange: 'transform',
                backfaceVisibility: 'hidden',
              }}
              onLoadedData={(e) => {
                savePoster(e.currentTarget);
                e.currentTarget.play().catch(() => {});
              }}
              onCanPlay={(e) => {
                e.currentTarget.play().catch(() => {});
              }}
              onError={() => {
                if (!triedFallback && remoteFallback && remoteFallback !== resolvedSrc && navigator.onLine) {
                  setTriedFallback(true);
                } else {
                  setFailed(true);
                }
              }}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <img
              src={resolvedSrc}
              alt={name}
              referrerPolicy="no-referrer"
              style={frame ? frameStyle(frame) : undefined}
              onError={() => {
                if (!triedFallback && remoteFallback && remoteFallback !== resolvedSrc && navigator.onLine) {
                  setTriedFallback(true);
                } else {
                  setFailed(true);
                }
              }}
              className={`w-full h-full object-cover object-center ${
                !frame && shouldZoom ? 'scale-[1.12]' : ''
              }`}
            />
          )}
        </div>
      </div>
      {Boolean(badgeSymbol || storeBadge?.previewConfig?.icon) && (() => {
        const iconType = String(storeBadge?.previewConfig?.icon || '');
        return (
          <span
            title={storeBadge?.title}
            className={`absolute -top-0.5 -right-0.5 flex items-center justify-center font-bold leading-none drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] ${badgeSizeClasses[size]}`}
            style={{ color: badgeColor }}
          >
            {iconType === 'verified' ? (
              <BadgeCheck className="w-[92%] h-[92%] text-[#25d366]" />
            ) : iconType === 'crown' ? (
              <Crown className="w-[88%] h-[88%] text-amber-400" />
            ) : iconType === 'sparkles' ? (
              <Sparkles className="w-[88%] h-[88%] text-[#4ade80]" />
            ) : iconType === 'gem' ? (
              <Gem className="w-[88%] h-[88%] text-sky-400" />
            ) : (
              badgeSymbol
            )}
          </span>
        );
      })()}
      {isOnline && (
        <span
          aria-label="Online"
          className={`absolute bottom-0 right-0 rounded-full bg-[#25d366] ring-2 ring-[#0c0d0c] ${dotSizeClasses[size]}`}
        />
      )}
    </div>
  );
};
