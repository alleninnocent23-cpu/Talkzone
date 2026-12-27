import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Mic, Pause, Play, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import {
  extractLocalMediaId,
  getDeviceMediaUrl,
  isLocalMediaRef,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import { resolveApiUrl } from '../lib/endpoints';
import { useVoicePlayback } from '../lib/voicePlayback';

export interface VoiceWordTiming {
  word: string;
  startSec: number;
  endSec: number;
}

interface VoiceMessagePlayerProps {
  src: string;
  durationSec?: number;
  waveform?: number[];
  transcript?: string;
  wordTimings?: VoiceWordTiming[];
  mine?: boolean;
  compact?: boolean;
  /** Enables background mini-player persistence when leaving the chat */
  trackId?: string;
  conversationId?: number;
  senderName?: string;
  chatName?: string;
}

const BAR_COUNT = 28;

export function normalizeWaveform(raw?: number[], count = BAR_COUNT): number[] {
  if (!raw || raw.length === 0) {
    return Array.from({ length: count }, (_, i) => {
      const wave = 0.28 + 0.52 * Math.abs(Math.sin(i * 0.55 + 0.7)) * Math.cos(i * 0.18);
      return Math.min(1, Math.max(0.18, Number(wave.toFixed(2))));
    });
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * raw.length) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * raw.length) / count));
    let maxVal = 0;
    for (let j = start; j < end && j < raw.length; j++) {
      if (raw[j] > maxVal) maxVal = raw[j];
    }
    out.push(Math.min(1, Math.max(0.16, maxVal)));
  }
  return out;
}

export function buildWordTimings(
  transcript: string,
  totalDurationSec: number,
  recordedTimings?: VoiceWordTiming[]
): VoiceWordTiming[] {
  const clean = transcript.trim();
  if (!clean) return [];

  if (recordedTimings && recordedTimings.length > 0) {
    const rawWords = clean.split(/\s+/);
    const sameWords =
      rawWords.length === recordedTimings.length &&
      rawWords.every((w, i) => w === recordedTimings[i].word);
    if (sameWords) {
      return recordedTimings;
    }
  }

  const words = clean.split(/\s+/);
  const safeDur = Math.max(0.6, totalDurationSec || Math.max(1.2, words.length * 0.42));
  const weights = words.map((w) => Math.max(2, w.length + 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = 0;
  return words.map((word, idx) => {
    const span = (weights[idx] / totalWeight) * safeDur;
    const startSec = cursor;
    const endSec = idx === words.length - 1 ? safeDur : cursor + span;
    cursor = endSec;
    return { word, startSec, endSec };
  });
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export const VoiceMessagePlayer: React.FC<VoiceMessagePlayerProps> = ({
  src,
  durationSec = 0,
  waveform,
  transcript = '',
  wordTimings,
  mine = false,
  compact = false,
  trackId,
  conversationId,
  senderName,
  chatName,
}) => {
  const globalAudio = useVoicePlayback();
  const useGlobal = Boolean(!compact && trackId);
  const isLocal = isLocalMediaRef(src);
  const [resolvedSrc, setResolvedSrc] = useState<string>(() => {
    if (isLocal) return '';
    if (src.startsWith('blob:') || src.startsWith('data:')) return src;
    return resolveApiUrl(src);
  });
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'ready' | 'error'>(() =>
    isLocal ? 'loading' : 'ready'
  );
  const [playError, setPlayError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    if (!isLocal) {
      setResolvedSrc(
        src.startsWith('blob:') || src.startsWith('data:') ? src : resolveApiUrl(src)
      );
      setLoadState('ready');
      setPlayError(null);
      return;
    }
    let alive = true;
    const mediaId = extractLocalMediaId(src);
    setLoadState('loading');
    setPlayError(null);
    const load = async () => {
      const cached = await getDeviceMediaUrl(mediaId);
      if (!alive) return;
      if (cached) {
        setResolvedSrc(cached);
        setLoadState('ready');
        return;
      }
      try {
        const fetched = await api.fetchRelayMedia(mediaId);
        if (!alive) return;
        const cleanMime = (fetched.mime || 'audio/mp4').split(';')[0].trim() || 'audio/mp4';
        const typedBlob =
          fetched.blob.type === cleanMime
            ? fetched.blob
            : new Blob([fetched.blob], { type: cleanMime });
        await saveDeviceMedia(
          mediaId,
          typedBlob,
          cleanMime,
          fetched.fileName || (cleanMime.includes('mp4') ? 'voice-note.m4a' : 'voice-note.webm')
        );
        // Do NOT ack-delete audio relays so other devices of the same account can also play them.
        const savedUrl = await getDeviceMediaUrl(mediaId);
        if (alive && savedUrl) {
          setResolvedSrc(savedUrl);
          setLoadState('ready');
        } else if (alive) {
          setLoadState('error');
          setPlayError('Audio unavailable');
        }
      } catch {
        if (alive) {
          setLoadState('error');
          setPlayError('Voice note expired or unavailable');
        }
      }
    };
    load();
    return () => {
      alive = false;
    };
  }, [src, isLocal, retryToken]);

  const bars = useMemo(() => normalizeWaveform(waveform, BAR_COUNT), [waveform]);

  const [localPlaying, setLocalPlaying] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [actualDuration, setActualDuration] = useState(durationSec > 0 ? durationSec : 0);
  const [liveEnergy, setLiveEnergy] = useState(0);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const handleSummarizeVoice = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const clean = transcript.trim();
    if (clean.length < 50 || summaryLoading) return;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const res = await api.summarizeText({ mode: 'voice', text: clean });
      setSummaryText(res);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Could not summarize');
    } finally {
      setSummaryLoading(false);
    }
  };

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const isGlobalActive = useGlobal && globalAudio.track?.id === trackId;
  const playing = isGlobalActive ? globalAudio.playing : useGlobal ? false : localPlaying;
  const currentTime = isGlobalActive ? globalAudio.currentTime : useGlobal ? 0 : localTime;
  const displayDuration =
    isGlobalActive && globalAudio.duration > 0 ? globalAudio.duration : actualDuration;

  useEffect(() => {
    if (durationSec > 0 && actualDuration <= 0) {
      setActualDuration(durationSec);
    }
  }, [durationSec, actualDuration]);

  useEffect(() => {
    if (!useGlobal && audioRef.current) {
      audioRef.current.playbackRate = globalAudio.speed;
    }
  }, [globalAudio.speed, useGlobal]);

  useEffect(() => {
    if (useGlobal) return;
    setLocalPlaying(false);
    setLocalTime(0);
    setLiveEnergy(0);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [resolvedSrc, useGlobal]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setLiveEnergy(0);
      return;
    }

    const tick = () => {
      if (useGlobal) {
        const idx = Math.min(
          bars.length - 1,
          Math.max(
            0,
            Math.floor(
              ((globalAudio.currentTime || 0) / Math.max(0.5, displayDuration || 1)) * bars.length
            )
          )
        );
        const pulse = 0.45 + 0.55 * Math.abs(Math.sin(performance.now() * 0.015));
        setLiveEnergy(Math.min(1, (bars[idx] || 0.5) * pulse));
      } else {
        const el = audioRef.current;
        if (el) {
          setLocalTime(el.currentTime);
          if (Number.isFinite(el.duration) && el.duration > 0 && el.duration < 36000) {
            setActualDuration(el.duration);
          }
          const idx = Math.min(
            bars.length - 1,
            Math.max(
              0,
              Math.floor(
                ((el.currentTime || 0) / Math.max(0.5, actualDuration || 1)) * bars.length
              )
            )
          );
          const pulse = 0.45 + 0.55 * Math.abs(Math.sin(performance.now() * 0.015));
          setLiveEnergy(Math.min(1, (bars[idx] || 0.5) * pulse));
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, bars, actualDuration, displayDuration, useGlobal, globalAudio.currentTime]);

  const togglePlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!resolvedSrc) {
      if (loadState === 'error') {
        setRetryToken((t) => t + 1);
      }
      return;
    }
    setPlayError(null);
    if (useGlobal && trackId) {
      const ok = await globalAudio.playTrack({
        id: trackId,
        src: resolvedSrc,
        conversationId,
        title: senderName || 'Voice note',
        subtitle: chatName,
        durationSec: actualDuration || durationSec,
      });
      if (!ok) {
        setPlayError('Unable to play audio on this device');
      }
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    if (localPlaying) {
      el.pause();
      setLocalPlaying(false);
      return;
    }
    el.playbackRate = globalAudio.speed;
    try {
      await el.play();
      setLocalPlaying(true);
    } catch {
      setLocalPlaying(false);
      setPlayError('Unable to play audio on this device');
    }
  };

  const handleSeek = (barIdx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const dur = displayDuration || durationSec || 0;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const targetSec = Math.min(dur, Math.max(0, ((barIdx + 0.5) / bars.length) * dur));
    if (isGlobalActive) {
      globalAudio.seek(targetSec);
      return;
    }
    if (useGlobal && trackId && resolvedSrc) {
      void globalAudio
        .playTrack({
          id: trackId,
          src: resolvedSrc,
          conversationId,
          title: senderName || 'Voice note',
          subtitle: chatName,
          durationSec: dur,
        })
        .then(() => globalAudio.seek(targetSec));
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = targetSec;
    setLocalTime(el.currentTime);
  };

  const handleCycleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = globalAudio.cycleSpeed();
    if (!useGlobal && audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  };

  const effectiveDuration = displayDuration > 0 ? displayDuration : durationSec > 0 ? durationSec : 1;
  const progress = Math.min(1, Math.max(0, currentTime / effectiveDuration));

  const syncedWords = useMemo(
    () => buildWordTimings(transcript, effectiveDuration, wordTimings),
    [transcript, effectiveDuration, wordTimings]
  );

  const activeWordIdx = useMemo(() => {
    if (!playing && currentTime <= 0.02) return -1;
    for (let i = 0; i < syncedWords.length; i++) {
      if (currentTime >= syncedWords[i].startSec && currentTime <= syncedWords[i].endSec) {
        return i;
      }
    }
    if (currentTime > 0 && syncedWords.length > 0) {
      return syncedWords.length - 1;
    }
    return -1;
  }, [playing, currentTime, syncedWords]);

  return (
    <div
      className={`flex flex-col gap-2 ${compact ? 'w-full' : 'min-w-[238px] max-w-[280px]'}`}
      onClick={(e) => e.stopPropagation()}
    >
      {!useGlobal && (
        <audio
          ref={audioRef}
          src={resolvedSrc || undefined}
          preload="auto"
          playsInline
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0 && d < 36000) {
              setActualDuration(d);
            }
            e.currentTarget.playbackRate = globalAudio.speed;
          }}
          onEnded={() => {
            setLocalPlaying(false);
            setLocalTime(0);
            setLiveEnergy(0);
          }}
          onPause={() => setLocalPlaying(false)}
          onError={() => {
            setLocalPlaying(false);
            if (resolvedSrc) setPlayError('Unable to play audio on this device');
          }}
        />
      )}

      <div className="flex items-center gap-2.5">
        {/* Animated Play/Pause button with voice aura ring */}
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause voice note' : 'Play voice note'}
          className={`relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
            mine
              ? 'bg-white text-[#0f2416] shadow-md'
              : 'bg-[#25d366] text-[#08120a] shadow-md'
          }`}
        >
          {playing && (
            <span
              className="pointer-events-none absolute inset-0 rounded-full border-2 border-[#25d366]/70 animate-ping"
              style={{ opacity: 0.25 + liveEnergy * 0.55 }}
            />
          )}
          {playing ? (
            <Pause className="w-4.5 h-4.5 fill-current" />
          ) : (
            <Play className="w-4.5 h-4.5 fill-current translate-x-[1px]" />
          )}
        </button>

        {/* Interactive voice waveform bars + time + playback speed */}
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-[2.5px] h-7">
            {bars.map((amp, i) => {
              const barPct = (i + 0.5) / bars.length;
              const filled = barPct <= progress;
              const distanceFromHead = Math.abs(barPct - progress);
              const activeBoost =
                playing && distanceFromHead < 0.14
                  ? 1 + liveEnergy * (0.48 - distanceFromHead * 2.2)
                  : 1;
              const heightPct = Math.min(100, Math.max(18, Math.round(amp * 92 * activeBoost)));
              return (
                <button
                  key={i}
                  type="button"
                  onClick={(e) => handleSeek(i, e)}
                  aria-label={`Seek to ${Math.round(barPct * 100)}%`}
                  className="flex-1 h-full flex items-center justify-center cursor-pointer"
                >
                  <span
                    className={`w-[3px] rounded-full transition-[height,background-color] duration-100 ${
                      filled
                        ? mine
                          ? 'bg-white'
                          : 'bg-[#25d366]'
                        : mine
                        ? 'bg-white/35'
                        : 'bg-zinc-500/55'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-1.5 text-[10.5px] tabular-nums opacity-90">
            <span className="flex items-center gap-1">
              <Mic
                className={`w-3 h-3 ${
                  playing ? 'text-[#25d366] animate-pulse' : 'opacity-75'
                }`}
              />
              {playing || currentTime > 0
                ? formatSec(currentTime)
                : formatSec(displayDuration || durationSec)}
            </span>

            {playing && (
              <span className="flex items-center gap-0.5 h-3" aria-hidden="true">
                {[0.55, 0.9, 0.65, 0.8].map((mult, idx) => (
                  <span
                    key={idx}
                    className={`w-[2px] rounded-full transition-all duration-75 ${
                      mine ? 'bg-white' : 'bg-[#25d366]'
                    }`}
                    style={{
                      height: `${Math.max(3, Math.round((4 + liveEnergy * 8) * mult))}px`,
                    }}
                  />
                ))}
              </span>
            )}

            <div className="flex items-center gap-1.5">
              <span>{formatSec(displayDuration || durationSec)}</span>
              <button
                type="button"
                onClick={handleCycleSpeed}
                aria-label={`Playback speed ${globalAudio.speed}x`}
                className={`h-5 min-w-[30px] px-1.5 rounded-full text-[10px] font-semibold leading-none flex items-center justify-center transition-colors active:scale-95 ${
                  mine
                    ? 'bg-white/20 hover:bg-white/30 text-white'
                    : 'bg-white/12 hover:bg-white/20 text-zinc-100'
                }`}
              >
                {globalAudio.speed}×
              </button>
            </div>
          </div>
        </div>
      </div>

      {playError && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (isLocal && !resolvedSrc) {
              setRetryToken((t) => t + 1);
            } else {
              void togglePlay(e);
            }
          }}
          className={`text-[10.5px] text-left underline underline-offset-2 ${
            mine ? 'text-white/85' : 'text-red-300'
          }`}
        >
          {playError} · Retry
        </button>
      )}

      {/* Speech-synced animated transcript / spoken text */}
      {syncedWords.length > 0 && (
        <div
          className={`rounded-2xl px-2.5 py-1.5 text-[12.5px] leading-relaxed transition-colors ${
            mine ? 'bg-black/25' : 'bg-white/[0.05]'
          }`}
        >
          <div className="flex flex-wrap gap-x-1 gap-y-0.5 items-baseline">
            {syncedWords.map((item, idx) => {
              const isCurrent = idx === activeWordIdx;
              const isSpoken = activeWordIdx >= 0 && idx < activeWordIdx;
              return (
                <span
                  key={`${idx}-${item.word}`}
                  className={`inline-block transition-all duration-150 ${
                    isCurrent
                      ? mine
                        ? 'text-[#bbf7d0] font-semibold scale-[1.08] -translate-y-[1px] drop-shadow-[0_0_8px_rgba(187,247,208,0.65)]'
                        : 'text-[#25d366] font-semibold scale-[1.08] -translate-y-[1px] drop-shadow-[0_0_8px_rgba(37,211,102,0.6)]'
                      : isSpoken
                      ? 'text-white font-medium'
                      : playing
                      ? 'text-zinc-400/75'
                      : 'text-zinc-200/90'
                  }`}
                >
                  {item.word}
                </span>
              );
            })}
          </div>
          {!compact && transcript.trim().length >= 50 && (
            <div className="mt-1.5 pt-1.5 border-t border-white/[0.08]">
              {summaryText ? (
                <p className={`text-[11px] leading-snug ${mine ? 'text-[#dcfce7]' : 'text-zinc-200'}`}>
                  <span className="font-semibold text-[#4ade80]">Summary: </span>
                  {summaryText}
                </p>
              ) : (
                <button
                  type="button"
                  disabled={summaryLoading}
                  onClick={handleSummarizeVoice}
                  className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                    mine ? 'text-[#bbf7d0] hover:text-white' : 'text-[#4ade80] hover:text-[#86efac]'
                  } disabled:opacity-60`}
                >
                  {summaryLoading ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>{summaryLoading ? 'Summarizing…' : 'Summarize voice note'}</span>
                </button>
              )}
              {summaryError && (
                <p className="text-[10.5px] text-red-300 mt-0.5">{summaryError}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
