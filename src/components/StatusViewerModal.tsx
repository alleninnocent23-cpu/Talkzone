import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, HardDrive, Loader2, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import type { DbUser, StatusItem } from '../types';
import { api } from '../lib/api';
import { resolveMediaUrl } from '../lib/endpoints';
import {
  extractLocalMediaId,
  getDeviceMediaUrl,
  isLocalMediaRef,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import { parseStatusSlides, type StatusSlide } from '../lib/statusSlides';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';

interface StatusViewerModalProps {
  me: DbUser;
  status: StatusItem;
  onClose: () => void;
  onReact: (statusId: number, emoji: string) => void;
  onDelete: (statusId: number) => void;
}

const REACTION_EMOJIS = ['❤️', '😂', '👏', '🔥', '😮'];

export const StatusViewerModal: React.FC<StatusViewerModalProps> = ({
  me,
  status,
  onClose,
  onReact,
  onDelete,
}) => {
  const slides = useMemo(() => parseStatusSlides(status), [status]);
  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0); // 0..1 for current slide
  const [isPaused, setIsPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [mediaState, setMediaState] = useState<'loading' | 'ready' | 'missing'>('ready');
  const [videoDurationMs, setVideoDurationMs] = useState<number | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const rafRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const lastFrameRef = useRef<number | null>(null);
  const pointerDownAtRef = useRef<number>(0);
  const pointerDownXRef = useRef<number>(0);
  const advancedRef = useRef(false);

  const activeSlide: StatusSlide = slides[Math.min(index, slides.length - 1)];

  const goNext = useCallback(() => {
    if (index < slides.length - 1) {
      setIndex((i) => i + 1);
      setProgress(0);
      elapsedRef.current = 0;
      lastFrameRef.current = null;
      setVideoDurationMs(null);
      advancedRef.current = false;
    } else {
      onClose();
    }
  }, [index, slides.length, onClose]);

  const goPrev = useCallback(() => {
    if (index > 0) {
      setIndex((i) => i - 1);
      setProgress(0);
      elapsedRef.current = 0;
      lastFrameRef.current = null;
      setVideoDurationMs(null);
      advancedRef.current = false;
    } else {
      setProgress(0);
      elapsedRef.current = 0;
      lastFrameRef.current = null;
      if (videoRef.current) videoRef.current.currentTime = 0;
    }
  }, [index]);

  // Reset per slide & resolve local:<id> media from device storage
  useEffect(() => {
    setProgress(0);
    elapsedRef.current = 0;
    lastFrameRef.current = null;
    setVideoDurationMs(null);
    advancedRef.current = false;

    const url = activeSlide.mediaUrl;
    if (!url || activeSlide.type === 'text') {
      setResolvedUrl(null);
      setMediaState('ready');
      return;
    }

    if (!isLocalMediaRef(url)) {
      setResolvedUrl(resolveMediaUrl(url));
      setMediaState('ready');
      return;
    }

    let alive = true;
    const mediaId = extractLocalMediaId(url);
    setMediaState('loading');
    setResolvedUrl(null);

    const load = async () => {
      const local = await getDeviceMediaUrl(mediaId);
      if (!alive) return;
      if (local) {
        setResolvedUrl(local);
        setMediaState('ready');
        return;
      }
      try {
        const fetched = await api.fetchRelayMedia(mediaId);
        if (!alive) return;
        await saveDeviceMedia(
          mediaId,
          fetched.blob,
          fetched.mime || activeSlide.mime || (activeSlide.type === 'video' ? 'video/mp4' : 'image/jpeg'),
          fetched.fileName || 'chathub-status'
        );
        const saved = await getDeviceMediaUrl(mediaId);
        if (!alive) return;
        if (saved) {
          setResolvedUrl(saved);
          setMediaState('ready');
        } else {
          setMediaState('missing');
        }
      } catch {
        if (alive) setMediaState('missing');
      }
    };

    load();
    return () => {
      alive = false;
    };
  }, [activeSlide.id, activeSlide.mediaUrl, activeSlide.type, activeSlide.mime]);

  // Pause / resume video playback when holding screen
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || activeSlide.type !== 'video' || mediaState !== 'ready') return;
    if (isPaused) {
      vid.pause();
    } else {
      vid.muted = muted;
      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Retry muted if browser blocked autoplay with sound
          vid.muted = true;
          setMuted(true);
          vid.play().catch(() => {});
        });
      }
    }
  }, [isPaused, muted, activeSlide.type, mediaState, resolvedUrl]);

  // Smooth progress line synced to image/text timer OR real video duration
  useEffect(() => {
    if (mediaState === 'loading') return;

    const tick = (now: number) => {
      if (isPaused) {
        lastFrameRef.current = now;
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      if (activeSlide.type === 'video' && videoRef.current && mediaState === 'ready') {
        const vid = videoRef.current;
        const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration * 1000 : videoDurationMs || activeSlide.durationMs;
        if (vid.ended && !advancedRef.current) {
          advancedRef.current = true;
          setProgress(1);
          goNext();
          return;
        }
        if (dur > 0) {
          setProgress(Math.min(1, (vid.currentTime * 1000) / dur));
        }
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      // Image / text / missing media fallback timer
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const delta = now - lastFrameRef.current;
      lastFrameRef.current = now;
      elapsedRef.current += delta;

      const total = activeSlide.durationMs || 5000;
      const nextProgress = Math.min(1, elapsedRef.current / total);
      setProgress(nextProgress);

      if (nextProgress >= 1 && !advancedRef.current) {
        advancedRef.current = true;
        goNext();
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPaused, mediaState, activeSlide.id, activeSlide.type, activeSlide.durationMs, videoDurationMs, goNext]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Ignore taps on interactive buttons inside header / footer
    if ((e.target as HTMLElement).closest('button')) return;
    pointerDownAtRef.current = Date.now();
    pointerDownXRef.current = e.clientX;
    setIsPaused(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPaused) return;
    const heldMs = Date.now() - pointerDownAtRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    setIsPaused(false);

    // Quick tap navigates slides; holding anywhere just pauses until released
    if (heldMs < 230) {
      if (relX < 0.28) {
        goPrev();
      } else if (relX > 0.72) {
        goNext();
      }
    }
  };

  const handlePointerCancel = () => {
    if (isPaused) setIsPaused(false);
  };

  const isTextOnly = activeSlide.type === 'text';

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex flex-col justify-between overflow-hidden select-none touch-none text-white"
      style={{
        backgroundColor: isTextOnly ? activeSlide.backgroundColor || '#14532d' : '#000000',
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerCancel}
    >
      {/* Full-screen media stage */}
      <div className="absolute inset-0 flex items-center justify-center">
        {mediaState === 'loading' && (
          <div className="flex flex-col items-center gap-2 text-zinc-300">
            <Loader2 className="w-7 h-7 animate-spin text-[#25d366]" />
            <span className="text-[12px]">Loading status…</span>
          </div>
        )}

        {mediaState === 'missing' && (
          <div className="flex flex-col items-center gap-2.5 text-center px-8 text-zinc-300">
            <HardDrive className="w-8 h-8 text-zinc-400" />
            <p className="text-[13.5px] leading-snug">
              This status media is stored on the sender&apos;s device only.
            </p>
          </div>
        )}

        {mediaState === 'ready' && activeSlide.type === 'image' && resolvedUrl && (
          <img
            src={resolvedUrl}
            alt={activeSlide.caption || 'Status image'}
            draggable={false}
            className="w-full h-full object-contain"
          />
        )}

        {mediaState === 'ready' && activeSlide.type === 'video' && resolvedUrl && (
          <video
            ref={videoRef}
            key={`${activeSlide.id}-${resolvedUrl}`}
            src={resolvedUrl}
            playsInline
            autoPlay
            muted={muted}
            onLoadedMetadata={(e) => {
              const dur = e.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0) {
                setVideoDurationMs(Math.round(dur * 1000));
              }
            }}
            onEnded={() => {
              if (!advancedRef.current) {
                advancedRef.current = true;
                setProgress(1);
                goNext();
              }
            }}
            className="w-full h-full object-contain bg-black"
          />
        )}

        {isTextOnly && (
          <div className="px-7 text-center max-w-md">
            <p className="text-[28px] font-semibold leading-snug bg-transparent text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.45)]">
              {activeSlide.caption}
            </p>
          </div>
        )}
      </div>

      {/* Transparent fade header with per-slide duration progress line */}
      <FadeHeaderScrim height={118} className={`z-10 transition-opacity duration-200 ${isPaused ? 'opacity-0' : 'opacity-100'}`} />
      <div
        className={`relative z-20 px-3 pt-3 transition-opacity duration-200 ${
          isPaused ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        {/* Segmented progress line above the image/video synced to duration length */}
        <div className="flex items-center gap-1 mb-3">
          {slides.map((s, i) => {
            const fillPct = i < index ? 100 : i === index ? progress * 100 : 0;
            return (
              <div
                key={s.id}
                className="h-[3px] flex-1 rounded-full bg-white/30 overflow-hidden backdrop-blur-sm"
              >
                <div
                  className="h-full bg-white rounded-full"
                  style={{ width: `${Math.min(100, Math.max(0, fillPct))}%` }}
                />
              </div>
            );
          })}
        </div>

        {/* User info & controls */}
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar
              src={status.userAvatar || undefined}
              name={status.userName}
              size="sm"
              zoomGeneratedCircle={false}
            />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-white truncate drop-shadow-[0_1px_6px_rgba(0,0,0,0.75)]">
                {status.userName}
              </p>
              <p className="text-[11px] text-white/80 drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)] tabular-nums">
                {new Date(status.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {slides.length > 1 ? ` · ${index + 1}/${slides.length}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeSlide.type === 'video' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMuted((m) => !m);
                }}
                aria-label={muted ? 'Unmute status video' : 'Mute status video'}
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center transition-colors"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            )}
            {status.userId === me.id && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(status.id);
                }}
                aria-label="Delete status"
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-rose-500/35 backdrop-blur-md flex items-center justify-center transition-colors"
              >
                <Trash2 className="w-4 h-4 text-rose-200" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label="Close status"
              className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom transparent caption + views / reactions */}
      <div
        className={`relative z-20 px-5 pb-6 pt-10 flex flex-col items-center gap-3.5 transition-opacity duration-200 ${
          isPaused ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
        style={{
          background: isTextOnly
            ? 'transparent'
            : 'linear-gradient(0deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 100%)',
        }}
      >
        {!isTextOnly && activeSlide.caption && (
          <p className="w-full max-w-md text-center text-[16.5px] font-medium leading-snug bg-transparent text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
            {activeSlide.caption}
          </p>
        )}

        {status.userId === me.id ? (
          <div className="flex items-center gap-2 text-[12.5px] text-white/90 bg-transparent drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
            <Eye className="w-4 h-4" />
            <span className="tabular-nums">
              {status.viewCount} view{status.viewCount === 1 ? '' : 's'}
            </span>
            {status.viewers && status.viewers.length > 0 && (
              <span className="text-white/75 truncate max-w-[200px]">
                · {status.viewers.map((v) => v.displayName).join(', ')}
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center gap-2.5">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onReact(status.id, emoji);
                }}
                className={`w-11 h-11 rounded-full text-xl flex items-center justify-center transition ${
                  status.myReaction === emoji
                    ? 'bg-white/30 scale-110 backdrop-blur-md'
                    : 'bg-white/10 hover:bg-white/25 backdrop-blur-md'
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
