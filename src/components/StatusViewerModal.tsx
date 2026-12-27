import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Download,
  Eye,
  EyeOff,
  Forward,
  HardDrive,
  Loader2,
  MoreVertical,
  Send,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ConversationSummary, DbUser, StatusItem } from '../types';
import { api } from '../lib/api';
import { resolveMediaUrl } from '../lib/endpoints';
import {
  downloadDeviceMedia,
  extractLocalMediaId,
  getDeviceMediaUrl,
  getRemoteLocalMediaAlias,
  isLocalMediaRef,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import { parseStatusSlides, type StatusSlide } from '../lib/statusSlides';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';

interface StatusViewerModalProps {
  me: DbUser;
  status: StatusItem;
  conversations?: ConversationSummary[];
  onClose: () => void;
  onReact: (statusId: number, emoji: string | null) => void;
  onDelete: (statusId: number) => void;
  onHide?: (status: StatusItem) => void;
  onNotify?: (title: string, body: string) => void;
}

const REACTION_EMOJIS = ['🔥', '❤️', '😂', '👏', '😮', '✨'];

function renderTextStatusToPngBlob(text: string, bgColor: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }

      ctx.fillStyle = bgColor || '#14532d';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fontSize = text.length > 160 ? 52 : text.length > 80 ? 64 : 76;
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;

      const maxWidth = 880;
      const words = text.split(/\s+/);
      const lines: string[] = [];
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > maxWidth && current) {
          lines.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);

      const lineHeight = fontSize * 1.32;
      const startY = canvas.height / 2 - ((lines.length - 1) * lineHeight) / 2;
      lines.forEach((line, i) => {
        ctx.fillText(line, canvas.width / 2, startY + i * lineHeight);
      });

      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
}

export const StatusViewerModal: React.FC<StatusViewerModalProps> = ({
  me,
  status,
  conversations = [],
  onClose,
  onReact,
  onDelete,
  onHide,
  onNotify,
}) => {
  const slides = useMemo(() => parseStatusSlides(status), [status]);
  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0); // 0..1 for current slide
  const [isPaused, setIsPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [mediaState, setMediaState] = useState<'loading' | 'ready' | 'missing'>('ready');
  const [videoDurationMs, setVideoDurationMs] = useState<number | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [showMenu, setShowMenu] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showForwardModal, setShowForwardModal] = useState(false);
  const [forwardSearch, setForwardSearch] = useState('');
  const [forwardSelectedIds, setForwardSelectedIds] = useState<number[]>([]);
  const [forwardingBusy, setForwardingBusy] = useState(false);
  const [floatingBursts, setFloatingBursts] = useState<
    Array<{ id: number; emoji: string; drift: string; left: string; delay: string }>
  >([]);
  const [replyText, setReplyText] = useState('');
  const [replyFocused, setReplyFocused] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [replySent, setReplySent] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const rafRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const lastFrameRef = useRef<number | null>(null);
  const pointerDownAtRef = useRef<number>(0);
  const pointerDownXRef = useRef<number>(0);
  const advancedRef = useRef(false);
  const replyInputRef = useRef<HTMLInputElement>(null);

  const activeSlide: StatusSlide = slides[Math.min(index, slides.length - 1)];
  const effectivelyPaused = isPaused || showMenu || showForwardModal || replyFocused || sendingReply;

  const spawnEmojiBurst = useCallback((emoji: string) => {
    const baseId = Date.now() + Math.random();
    const items = [
      { id: baseId + 1, emoji, drift: '-28px', left: '26%', delay: '0ms' },
      { id: baseId + 2, emoji, drift: '18px', left: '42%', delay: '90ms' },
      { id: baseId + 3, emoji, drift: '-12px', left: '54%', delay: '160ms' },
      { id: baseId + 4, emoji, drift: '30px', left: '66%', delay: '230ms' },
      { id: baseId + 5, emoji, drift: '4px', left: '48%', delay: '310ms' },
    ];
    setFloatingBursts((prev) => [...prev.slice(-10), ...items]);
    window.setTimeout(() => {
      const ids = new Set(items.map((x) => x.id));
      setFloatingBursts((prev) => prev.filter((x) => !ids.has(x.id)));
    }, 2600);
  }, []);

  const handleSendReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = replyText.trim();
    if (!clean || sendingReply || status.userId === me.id) return;
    setSendingReply(true);
    try {
      const existing = conversations.find(
        (c) => c.type === 'direct' && c.otherUser?.id === status.userId
      );
      const targetConv = existing || (await api.startDirectChat(status.userId));
      await api.sendMessage(targetConv.id, {
        type: 'text',
        body: clean,
        metadata: {
          statusReply: true,
          statusId: status.id,
          statusUserName: status.userName,
          statusType: activeSlide.type,
          statusCaption: (activeSlide.caption || '').slice(0, 140),
        },
      });
      setReplyText('');
      setReplySent(true);
      replyInputRef.current?.blur();
      setReplyFocused(false);
      onNotify?.('Reply sent', `Sent to ${status.userName}`);
      window.setTimeout(() => setReplySent(false), 1800);
    } catch {
      onNotify?.('Error', 'Could not send status reply.');
    } finally {
      setSendingReply(false);
    }
  };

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

  const handleSaveSlide = async () => {
    setShowMenu(false);
    if (saving) return;
    setSaving(true);
    try {
      const safeUser = (status.userName || 'status').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 24);
      if (activeSlide.type === 'text') {
        const blob = await renderTextStatusToPngBlob(
          activeSlide.caption || '',
          activeSlide.backgroundColor || '#14532d'
        );
        if (blob) {
          triggerBlobDownload(blob, `vibechat-status-${safeUser}-${Date.now()}.png`);
          onNotify?.('Saved', 'Status image saved to your device.');
        } else {
          onNotify?.('Error', 'Could not save this text status.');
        }
        return;
      }

      const ext = activeSlide.type === 'video' ? 'mp4' : 'jpg';
      const fileName = `vibechat-status-${safeUser}-${Date.now()}.${ext}`;

      if (activeSlide.mediaUrl && isLocalMediaRef(activeSlide.mediaUrl)) {
        const mediaId = extractLocalMediaId(activeSlide.mediaUrl);
        const ok = await downloadDeviceMedia(mediaId, fileName);
        if (ok) {
          onNotify?.('Saved', `Status ${activeSlide.type} saved to your device.`);
          return;
        }
      }

      const targetUrl =
        resolvedUrl ||
        (activeSlide.mediaUrl && !isLocalMediaRef(activeSlide.mediaUrl)
          ? resolveMediaUrl(activeSlide.mediaUrl)
          : '');

      if (!targetUrl) {
        onNotify?.('Error', 'Status media is not ready to save yet.');
        return;
      }

      try {
        const res = await fetch(targetUrl);
        if (res.ok) {
          const blob = await res.blob();
          triggerBlobDownload(blob, fileName);
          onNotify?.('Saved', `Status ${activeSlide.type} saved to your device.`);
          return;
        }
      } catch {
        // Fallback to direct anchor download below
      }

      const a = document.createElement('a');
      a.href = targetUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onNotify?.('Saved', `Downloading status ${activeSlide.type}…`);
    } catch {
      onNotify?.('Error', 'Could not save this status.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmForward = async () => {
    if (forwardSelectedIds.length === 0 || forwardingBusy) return;
    setForwardingBusy(true);
    try {
      const caption = activeSlide.caption?.trim() || '';
      const isMedia =
        (activeSlide.type === 'image' || activeSlide.type === 'video') &&
        Boolean(activeSlide.mediaUrl);
      const bodyText =
        caption ||
        (isMedia
          ? `Status ${activeSlide.type} from ${status.userName}`
          : `Status from ${status.userName}`);

      for (const convId of forwardSelectedIds) {
        await api.sendMessage(convId, {
          type: isMedia ? activeSlide.type : 'text',
          body: bodyText,
          mediaUrl: isMedia ? activeSlide.mediaUrl : null,
          mediaMime: isMedia ? activeSlide.mime || null : null,
          mediaName: isMedia
            ? `status-${activeSlide.type}.${activeSlide.type === 'video' ? 'mp4' : 'jpg'}`
            : null,
          metadata: {
            forwardedFromStatus: true,
            statusUserName: status.userName,
          },
        });
      }

      onNotify?.(
        'Forwarded',
        forwardSelectedIds.length === 1
          ? 'Status forwarded to chat.'
          : `Status forwarded to ${forwardSelectedIds.length} chats.`
      );
      setShowForwardModal(false);
      setForwardSelectedIds([]);
      setForwardSearch('');
    } catch {
      onNotify?.('Error', 'Could not forward status.');
    } finally {
      setForwardingBusy(false);
    }
  };

  const handleHide = () => {
    setShowMenu(false);
    if (onHide) {
      onHide(status);
    } else {
      onClose();
    }
  };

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

    let alive = true;

    if (!isLocalMediaRef(url)) {
      const remoteUrl = resolveMediaUrl(url);
      const alias = getRemoteLocalMediaAlias(url);
      if (alias?.mediaId) {
        setMediaState('loading');
        getDeviceMediaUrl(alias.mediaId)
          .then((localUrl) => {
            if (!alive) return;
            setResolvedUrl(localUrl || remoteUrl);
            setMediaState('ready');
          })
          .catch(() => {
            if (!alive) return;
            setResolvedUrl(remoteUrl);
            setMediaState('ready');
          });
      } else {
        setResolvedUrl(remoteUrl);
        setMediaState('ready');
      }
      return () => {
        alive = false;
      };
    }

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
        let fetched: { blob: Blob; mime: string; fileName: string };
        try {
          fetched = await api.fetchStatusRelayMedia(mediaId);
        } catch {
          fetched = await api.fetchRelayMedia(mediaId);
        }
        if (!alive) return;
        const expMs = new Date(status.expiresAt).getTime();
        await saveDeviceMedia(
          mediaId,
          fetched.blob,
          fetched.mime || activeSlide.mime || (activeSlide.type === 'video' ? 'video/mp4' : 'image/jpeg'),
          fetched.fileName || 'vibechat-status',
          { expiresAt: Number.isFinite(expMs) ? expMs : Date.now() + 24 * 60 * 60 * 1000 }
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
  }, [activeSlide.id, activeSlide.mediaUrl, activeSlide.type, activeSlide.mime, retryTick]);

  // Pause / resume video playback when holding screen or opening menu/forward sheet
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || activeSlide.type !== 'video' || mediaState !== 'ready') return;
    if (effectivelyPaused) {
      vid.pause();
    } else {
      vid.muted = muted;
      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          vid.muted = true;
          setMuted(true);
          vid.play().catch(() => {});
        });
      }
    }
  }, [effectivelyPaused, muted, activeSlide.type, mediaState, resolvedUrl]);

  // Smooth progress line synced to image/text timer OR real video duration
  useEffect(() => {
    if (mediaState === 'loading') return;

    const tick = (now: number) => {
      if (effectivelyPaused) {
        lastFrameRef.current = now;
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      if (activeSlide.type === 'video' && videoRef.current && mediaState === 'ready') {
        const vid = videoRef.current;
        const dur =
          Number.isFinite(vid.duration) && vid.duration > 0
            ? vid.duration * 1000
            : videoDurationMs || activeSlide.durationMs;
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
  }, [effectivelyPaused, mediaState, activeSlide.id, activeSlide.type, activeSlide.durationMs, videoDurationMs, goNext]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, input, [data-status-popup="true"]')) return;
    if (showMenu) {
      setShowMenu(false);
      return;
    }
    if (showForwardModal) return;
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
          <div className="flex flex-col items-center gap-3 text-center px-8 text-zinc-300">
            <HardDrive className="w-8 h-8 text-zinc-400" />
            <p className="text-[13.5px] leading-snug max-w-xs">
              This status is still syncing from {status.userName}&apos;s device. Ask them to open VibeChat once, or try again.
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRetryTick((t) => t + 1);
              }}
              className="liquid-glass-btn px-4 py-1.5 rounded-full text-white text-[12.5px] font-medium"
            >
              Retry
            </button>
          </div>
        )}

        {mediaState === 'ready' && activeSlide.type === 'image' && resolvedUrl && (
          <img
            src={resolvedUrl}
            alt={activeSlide.caption || 'Status image'}
            draggable={false}
            onError={() => {
              const fallbackRemote =
                activeSlide.mediaUrl && !isLocalMediaRef(activeSlide.mediaUrl)
                  ? resolveMediaUrl(activeSlide.mediaUrl)
                  : '';
              if (fallbackRemote && resolvedUrl !== fallbackRemote) {
                setResolvedUrl(fallbackRemote);
              } else {
                setMediaState('missing');
              }
            }}
            className="w-full h-full object-contain"
          />
        )}

        {mediaState === 'ready' && activeSlide.type === 'video' && resolvedUrl && activeSlide.isVoice && (
          <div
            className="w-full h-full flex flex-col items-center justify-center gap-5 px-8 text-center"
            style={{ backgroundColor: activeSlide.backgroundColor || '#14532d' }}
          >
            <div className="w-24 h-24 rounded-full bg-white/15 border-2 border-[#25d366] flex items-center justify-center shadow-[0_0_40px_rgba(37,211,102,0.4)] animate-pulse">
              <Volume2 className="w-10 h-10 text-[#25d366]" />
            </div>
            <div className="flex items-end gap-1.5 h-10">
              {[18, 32, 24, 38, 22, 34, 28, 16, 30, 20].map((h, i) => (
                <div
                  key={i}
                  className="w-1.5 rounded-full bg-[#25d366]/85 animate-pulse"
                  style={{ height: `${h}px`, animationDelay: `${i * 110}ms` }}
                />
              ))}
            </div>
            <p className="text-[14px] font-medium text-white/85">
              Voice status · {muted ? 'Tap speaker to unmute' : 'Playing'}
            </p>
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
              className="w-0 h-0 opacity-0 pointer-events-none"
            />
          </div>
        )}

        {mediaState === 'ready' && activeSlide.type === 'video' && resolvedUrl && !activeSlide.isVoice && (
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
            onError={() => {
              const fallbackRemote =
                activeSlide.mediaUrl && !isLocalMediaRef(activeSlide.mediaUrl)
                  ? resolveMediaUrl(activeSlide.mediaUrl)
                  : '';
              if (fallbackRemote && resolvedUrl !== fallbackRemote) {
                setResolvedUrl(fallbackRemote);
              } else {
                setMediaState('missing');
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
      <FadeHeaderScrim
        height={118}
        className={`z-10 transition-opacity duration-200 ${
          isPaused && !showMenu && !showForwardModal ? 'opacity-0' : 'opacity-100'
        }`}
      />
      <div
        className={`relative z-30 px-3 pt-3 transition-opacity duration-200 ${
          isPaused && !showMenu && !showForwardModal ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        {/* Segmented progress line */}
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

          <div className="relative flex items-center gap-1.5 shrink-0">
            {activeSlide.type === 'video' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMuted((m) => !m);
                }}
                aria-label={muted ? 'Unmute status video' : 'Mute status video'}
                className="w-9 h-9 rounded-full liquid-glass-btn flex items-center justify-center"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            )}

            {/* Quick Save button for status */}
            <button
              type="button"
              disabled={saving}
              onClick={(e) => {
                e.stopPropagation();
                void handleSaveSlide();
              }}
              aria-label="Save status"
              title="Save status"
              className="w-9 h-9 rounded-full liquid-glass-btn flex items-center justify-center disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#25d366]" />
              ) : (
                <Download className="w-4 h-4 text-white" />
              )}
            </button>

            {status.userId === me.id && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(status.id);
                }}
                aria-label="Delete status"
                className="w-9 h-9 rounded-full liquid-glass-btn hover:!bg-rose-500/35 flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4 text-rose-200" />
              </button>
            )}

            {/* 3-dots menu trigger: Save / Forward / Hide */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowMenu((m) => !m);
              }}
              aria-label="Status options"
              className="w-9 h-9 rounded-full liquid-glass-btn flex items-center justify-center"
            >
              <MoreVertical className="w-4.5 h-4.5" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label="Close status"
              className="w-9 h-9 rounded-full liquid-glass-btn flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Floating liquid-glass 3-dots menu */}
            {showMenu && (
              <div
                data-status-popup="true"
                onClick={(e) => e.stopPropagation()}
                className="anim-pop-in liquid-glass-menu absolute top-full right-10 mt-2 z-50 w-44 rounded-2xl overflow-hidden py-1 shadow-[0_16px_40px_rgba(0,0,0,0.72)] border border-white/[0.15]"
              >
                <button
                  type="button"
                  onClick={() => void handleSaveSlide()}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] font-medium text-white hover:bg-white/[0.08]"
                >
                  <Download className="w-4 h-4 text-[#25d366]" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    setForwardSelectedIds([]);
                    setForwardSearch('');
                    setShowForwardModal(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] font-medium text-white hover:bg-white/[0.08]"
                >
                  <Forward className="w-4 h-4 text-[#6ef7a2]" />
                  <span>Forward</span>
                </button>
                <button
                  type="button"
                  onClick={handleHide}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] font-medium text-zinc-200 hover:bg-white/[0.08]"
                >
                  <EyeOff className="w-4 h-4 text-zinc-400" />
                  <span>Hide</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom transparent caption + views / reactions */}
      <div
        className={`relative z-20 px-5 pb-6 pt-10 flex flex-col items-center gap-3.5 transition-opacity duration-200 ${
          isPaused && !showMenu && !showForwardModal ? 'opacity-0 pointer-events-none' : 'opacity-100'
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

        {/* Rising floating emoji burst overlay */}
        {floatingBursts.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-28 h-48 overflow-visible z-40">
            {floatingBursts.map((item) => (
              <span
                key={item.id}
                className="absolute bottom-0 text-[34px] drop-shadow-[0_6px_18px_rgba(0,0,0,0.65)] anim-phone-emoji-rise"
                style={{
                  left: item.left,
                  animationDelay: item.delay,
                  animationIterationCount: 1,
                  animationFillMode: 'forwards',
                  ['--drift-x' as string]: item.drift,
                }}
              >
                {item.emoji}
              </span>
            ))}
          </div>
        )}

        {status.userId === me.id ? (
          <div className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-2 text-[12.5px] text-white/90 bg-transparent drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
              <Eye className="w-4 h-4" />
              <span className="tabular-nums">
                {status.viewCount} view{status.viewCount === 1 ? '' : 's'}
              </span>
              {status.viewers && status.viewers.some((v) => v.reaction) && (
                <span className="text-white/80 tabular-nums">
                  · {status.viewers.filter((v) => v.reaction).length} reaction
                  {status.viewers.filter((v) => v.reaction).length === 1 ? '' : 's'}
                </span>
              )}
            </div>
            {status.viewers && status.viewers.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-sm">
                {status.viewers.map((v) => (
                  <span
                    key={v.viewerId}
                    className="liquid-glass-subtle inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] text-white"
                  >
                    <span className="truncate max-w-[110px]">{v.displayName}</span>
                    {v.reaction && <span className="text-[13px] leading-none">{v.reaction}</span>}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="w-full max-w-md flex flex-col items-center gap-2.5">
            {/* Sleek circular quick reactions matching the welcome preview */}
            <div className="flex items-center justify-center gap-2">
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = status.myReaction === emoji ? null : emoji;
                    if (next) {
                      spawnEmojiBurst(next);
                    }
                    onReact(status.id, next);
                  }}
                  aria-label={`React ${emoji}`}
                  className={`w-10 h-10 rounded-full text-[19px] flex items-center justify-center transition-all backdrop-blur-md border ${
                    status.myReaction === emoji
                      ? 'bg-[#25d366]/22 border-[#25d366]/70 scale-110 shadow-[0_0_22px_rgba(37,211,102,0.35)]'
                      : 'bg-black/40 border-white/[0.16] hover:bg-white/[0.16] active:scale-90'
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>

            {/* Working status reply bar */}
            <form
              onSubmit={(e) => void handleSendReply(e)}
              onClick={(e) => e.stopPropagation()}
              className="w-full flex items-center gap-2"
            >
              <input
                ref={replyInputRef}
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                onFocus={() => setReplyFocused(true)}
                onBlur={() => setReplyFocused(false)}
                placeholder={`Reply to ${status.userName}…`}
                className="flex-1 h-11 px-4 rounded-full bg-black/50 backdrop-blur-md border border-white/[0.22] text-[13.5px] text-white placeholder:text-white/65 focus:outline-none focus:border-[#25d366] transition-colors"
              />
              <button
                type="submit"
                disabled={sendingReply || !replyText.trim()}
                aria-label="Send reply"
                className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition-all ${
                  replySent
                    ? 'bg-[#25d366] text-[#07120a]'
                    : replyText.trim()
                    ? 'bg-[#25d366] hover:bg-[#22c55e] text-[#07120a] active:scale-95'
                    : 'bg-black/45 backdrop-blur-md border border-white/[0.2] text-white/50'
                }`}
              >
                {sendingReply ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : replySent ? (
                  <Check className="w-4 h-4 stroke-[2.5]" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Forward status modal */}
      {showForwardModal && (
        <div
          data-status-popup="true"
          className="anim-backdrop-fade fixed inset-0 z-[140] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            setShowForwardModal(false);
          }}
        >
          <div
            className="anim-modal-pop liquid-glass-menu w-full max-w-sm rounded-[28px] border border-white/[0.14] p-4 space-y-3 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold">Forward status to…</h3>
              <button
                type="button"
                onClick={() => setShowForwardModal(false)}
                className="w-8 h-8 rounded-full liquid-glass-btn flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={forwardSearch}
              onChange={(e) => setForwardSearch(e.target.value)}
              placeholder="Search chats…"
              className="w-full h-9 px-3 rounded-xl bg-white/[0.08] border border-white/[0.1] text-[13px] text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#25d366]"
            />
            <div className="max-h-60 overflow-y-auto divide-y divide-white/[0.06] no-scrollbar">
              {conversations.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-zinc-400">
                  No chats available to forward to yet.
                </p>
              ) : (
                conversations
                  .filter((c) =>
                    c.name.toLowerCase().includes(forwardSearch.trim().toLowerCase())
                  )
                  .map((c) => {
                    const selected = forwardSelectedIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setForwardSelectedIds((prev) =>
                            prev.includes(c.id)
                              ? prev.filter((id) => id !== c.id)
                              : [...prev, c.id]
                          )
                        }
                        className="w-full flex items-center justify-between gap-2.5 py-2.5 px-1.5 hover:bg-white/[0.06] rounded-xl text-left"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar src={c.avatarUrl || undefined} name={c.name} size="sm" />
                          <span className="text-[13.5px] font-medium truncate">{c.name}</span>
                        </div>
                        <span
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            selected
                              ? 'bg-[#25d366] border-[#25d366] text-[#09120b]'
                              : 'border-white/25'
                          }`}
                        >
                          {selected && <Check className="w-3.5 h-3.5" />}
                        </span>
                      </button>
                    );
                  })
              )}
            </div>
            <button
              type="button"
              disabled={forwardSelectedIds.length === 0 || forwardingBusy}
              onClick={() => void handleConfirmForward()}
              className="w-full h-10 rounded-full bg-[#25d366] disabled:opacity-45 text-[#09120b] font-semibold text-[13.5px] flex items-center justify-center gap-1.5"
            >
              {forwardingBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              Send {forwardSelectedIds.length > 0 ? `(${forwardSelectedIds.length})` : ''}
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};
