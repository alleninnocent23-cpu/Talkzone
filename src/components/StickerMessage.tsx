import React, { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { api } from '../lib/api';
import {
  extractLocalMediaId,
  getDeviceMediaUrl,
  isLocalMediaRef,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import {
  playStickerSoundPreset,
  type StickerSoundPreset,
} from '../lib/stickers';

interface StickerMetadata {
  isSticker?: boolean;
  kind?: 'emoji' | 'image' | 'video';
  emoji?: string;
  bg?: string;
  label?: string;
  soundMediaId?: string;
  soundPreset?: StickerSoundPreset;
  hasSound?: boolean;
}

interface StickerMessageProps {
  mediaUrl: string | null;
  metadata: StickerMetadata;
  onTap?: () => void;
}

/**
 * Renders a sticker floating cleanly in the chat with a transparent frosted
 * mute/unmute button overlaid whenever the sticker has sound or video audio.
 */
export const StickerMessage: React.FC<StickerMessageProps> = ({
  mediaUrl,
  metadata,
  onTap,
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(
    mediaUrl && !isLocalMediaRef(mediaUrl) ? mediaUrl : null
  );
  const [soundUrl, setSoundUrl] = useState<string | null>(null);
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const kind = metadata.kind || (mediaUrl ? 'image' : 'emoji');
  const hasSound = Boolean(
    metadata.hasSound ||
      metadata.soundPreset ||
      metadata.soundMediaId ||
      kind === 'video'
  );

  useEffect(() => {
    if (!mediaUrl) return;
    if (!isLocalMediaRef(mediaUrl)) {
      setResolvedUrl(mediaUrl);
      return;
    }
    let alive = true;
    const id = extractLocalMediaId(mediaUrl);
    const load = async () => {
      const cached = await getDeviceMediaUrl(id);
      if (!alive) return;
      if (cached) {
        setResolvedUrl(cached);
        return;
      }
      try {
        const fetched = await api.fetchRelayMedia(id);
        if (!alive) return;
        await saveDeviceMedia(
          id,
          fetched.blob,
          fetched.mime || (kind === 'video' ? 'video/mp4' : 'image/webp'),
          fetched.fileName || metadata.label || 'sticker'
        );
        api.ackRelayMedia(id).catch(() => {});
        const savedUrl = await getDeviceMediaUrl(id);
        if (alive && savedUrl) setResolvedUrl(savedUrl);
      } catch {
        // Fallback label renders cleanly if expired
      }
    };
    load();
    return () => {
      alive = false;
    };
  }, [mediaUrl, kind, metadata.label]);

  useEffect(() => {
    if (!metadata.soundMediaId) return;
    let alive = true;
    const soundId = metadata.soundMediaId;
    const loadSound = async () => {
      const cached = await getDeviceMediaUrl(soundId);
      if (!alive) return;
      if (cached) {
        setSoundUrl(cached);
        return;
      }
      try {
        const fetched = await api.fetchRelayMedia(soundId);
        if (!alive) return;
        await saveDeviceMedia(
          soundId,
          fetched.blob,
          fetched.mime || 'audio/webm',
          fetched.fileName || 'sticker-sound'
        );
        api.ackRelayMedia(soundId).catch(() => {});
        const savedUrl = await getDeviceMediaUrl(soundId);
        if (alive && savedUrl) setSoundUrl(savedUrl);
      } catch {
        // ignore if relay expired
      }
    };
    loadSound();
    return () => {
      alive = false;
    };
  }, [metadata.soundMediaId]);

  const toggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMuted = !muted;
    setMuted(nextMuted);

    if (kind === 'video' && videoRef.current) {
      videoRef.current.muted = nextMuted;
      if (!nextMuted) {
        videoRef.current.currentTime = 0;
        videoRef.current.play().catch(() => {});
      }
    }

    if (nextMuted) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      return;
    }

    if (metadata.soundPreset) {
      playStickerSoundPreset(metadata.soundPreset);
    } else if (soundUrl) {
      if (!audioRef.current) {
        audioRef.current = new Audio(soundUrl);
      } else {
        audioRef.current.src = soundUrl;
      }
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => {});
    }
  };

  return (
    <div
      role={onTap ? 'button' : undefined}
      tabIndex={onTap ? 0 : undefined}
      aria-label={onTap ? `Tap to add ${metadata.label || 'sticker'} to your sticker pack` : undefined}
      onClick={
        onTap
          ? (e) => {
              e.stopPropagation();
              onTap();
            }
          : undefined
      }
      onKeyDown={
        onTap
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onTap();
              }
            }
          : undefined
      }
      className={`relative w-32 h-32 rounded-[26px] overflow-hidden shadow-[0_8px_24px_rgba(0,0,0,0.42)] select-none ${
        onTap ? 'cursor-pointer active:scale-95 transition-transform' : ''
      }`}
    >
      {kind === 'emoji' ? (
        <div
          className="w-full h-full flex flex-col items-center justify-center p-2"
          style={{
            background: metadata.bg || 'linear-gradient(135deg, #22c55e, #0f766e)',
          }}
        >
          <span className="text-[54px] leading-none drop-shadow">
            {metadata.emoji || '✨'}
          </span>
          {metadata.label && (
            <span className="mt-1 text-[10.5px] font-bold uppercase tracking-wider text-white/95 drop-shadow truncate max-w-full">
              {metadata.label}
            </span>
          )}
        </div>
      ) : kind === 'video' && resolvedUrl ? (
        <video
          ref={videoRef}
          src={resolvedUrl}
          autoPlay
          loop
          muted={muted}
          playsInline
          className="w-full h-full object-cover"
        />
      ) : resolvedUrl ? (
        <img
          src={resolvedUrl}
          alt={metadata.label || 'Sticker'}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full bg-white/[0.06] flex items-center justify-center text-[11px] text-zinc-400">
          {metadata.label || 'Sticker'}
        </div>
      )}

      {hasSound && (
        <button
          type="button"
          onClick={toggleSound}
          aria-label={muted ? 'Unmute sticker sound' : 'Mute sticker sound'}
          className="absolute bottom-2 right-2 w-8 h-8 rounded-full bg-black/32 hover:bg-black/48 backdrop-blur-md border border-white/25 flex items-center justify-center text-white transition-colors"
        >
          {muted ? (
            <VolumeX className="w-4 h-4" />
          ) : (
            <Volume2 className="w-4 h-4 text-[#25d366]" />
          )}
        </button>
      )}
    </div>
  );
};
