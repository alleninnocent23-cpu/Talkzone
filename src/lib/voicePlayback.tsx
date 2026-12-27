import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export type PlaybackSpeed = 1 | 1.5 | 2;

const SPEED_KEY = 'vibechat_voice_speed_v1';
const SPEEDS: PlaybackSpeed[] = [1, 1.5, 2];

export interface VoiceTrack {
  id: string;
  src: string;
  conversationId?: number;
  title: string;
  subtitle?: string;
  durationSec?: number;
}

interface VoicePlaybackContextValue {
  track: VoiceTrack | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  speed: PlaybackSpeed;
  playTrack: (track: VoiceTrack) => Promise<boolean>;
  togglePlayPause: () => Promise<void>;
  seek: (seconds: number) => void;
  cycleSpeed: () => PlaybackSpeed;
  stop: () => void;
}

const VoicePlaybackContext = createContext<VoicePlaybackContextValue | null>(null);

function loadSpeed(): PlaybackSpeed {
  try {
    const raw = Number(localStorage.getItem(SPEED_KEY));
    if (raw === 1.5 || raw === 2) return raw;
  } catch {
    // ignore
  }
  return 1;
}

export const VoicePlaybackProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [track, setTrack] = useState<VoiceTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<PlaybackSpeed>(loadSpeed);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<VoiceTrack | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    trackRef.current = track;
  }, [track]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
    try {
      localStorage.setItem(SPEED_KEY, String(speed));
    } catch {
      // ignore
    }
  }, [speed]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    const tick = () => {
      const el = audioRef.current;
      if (el) {
        setCurrentTime(el.currentTime);
        if (Number.isFinite(el.duration) && el.duration > 0 && el.duration < 36000) {
          setDuration(el.duration);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [playing]);

  const stop = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setTrack(null);
  }, []);

  const playTrack = useCallback(
    async (next: VoiceTrack): Promise<boolean> => {
      const el = audioRef.current;
      if (!el || !next.src) return false;
      const same = trackRef.current?.id === next.id && trackRef.current?.src === next.src;
      if (same) {
        if (!el.paused) {
          el.pause();
          setPlaying(false);
          return true;
        }
        el.playbackRate = speed;
        try {
          await el.play();
          setPlaying(true);
          return true;
        } catch {
          setPlaying(false);
          return false;
        }
      }
      el.pause();
      setTrack(next);
      setCurrentTime(0);
      setDuration(next.durationSec && next.durationSec > 0 ? next.durationSec : 0);
      el.src = next.src;
      el.load();
      el.playbackRate = speed;
      try {
        await el.play();
        setPlaying(true);
        return true;
      } catch {
        setPlaying(false);
        return false;
      }
    },
    [speed]
  );

  const togglePlayPause = useCallback(async () => {
    const el = audioRef.current;
    if (!el || !trackRef.current) return;
    if (!el.paused) {
      el.pause();
      setPlaying(false);
      return;
    }
    el.playbackRate = speed;
    try {
      await el.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  }, [speed]);

  const seek = useCallback((seconds: number) => {
    const el = audioRef.current;
    if (!el) return;
    const max = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    const target = Math.max(0, max > 0 ? Math.min(max, seconds) : seconds);
    try {
      el.currentTime = target;
      setCurrentTime(target);
    } catch {
      // Ignore seek before metadata is ready
    }
  }, [duration]);

  const cycleSpeed = useCallback((): PlaybackSpeed => {
    let nextVal: PlaybackSpeed = 1;
    setSpeed((prev) => {
      const idx = SPEEDS.indexOf(prev);
      nextVal = SPEEDS[(idx + 1) % SPEEDS.length];
      return nextVal;
    });
    if (audioRef.current) {
      audioRef.current.playbackRate = nextVal;
    }
    return nextVal;
  }, []);

  return (
    <VoicePlaybackContext.Provider
      value={{
        track,
        playing,
        currentTime,
        duration,
        speed,
        playTrack,
        togglePlayPause,
        seek,
        cycleSpeed,
        stop,
      }}
    >
      <audio
        ref={audioRef}
        preload="auto"
        playsInline
        className="hidden"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0 && d < 36000) {
            setDuration(d);
          }
          e.currentTarget.playbackRate = speed;
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onError={() => setPlaying(false)}
      />
      {children}
    </VoicePlaybackContext.Provider>
  );
};

export function useVoicePlayback(): VoicePlaybackContextValue {
  const ctx = useContext(VoicePlaybackContext);
  if (!ctx) {
    throw new Error('useVoicePlayback must be used inside VoicePlaybackProvider');
  }
  return ctx;
}
