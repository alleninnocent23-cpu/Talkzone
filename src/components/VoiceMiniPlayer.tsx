import React from 'react';
import { Mic, Pause, Play, X } from 'lucide-react';
import { useVoicePlayback } from '../lib/voicePlayback';

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

interface VoiceMiniPlayerProps {
  activeChatId: number | null;
  onOpenChat?: (conversationId: number) => void;
  bottomOffsetClass?: string;
}

export const VoiceMiniPlayer: React.FC<VoiceMiniPlayerProps> = ({
  activeChatId,
  onOpenChat,
  bottomOffsetClass = 'bottom-20',
}) => {
  const { track, playing, currentTime, duration, speed, togglePlayPause, seek, cycleSpeed, stop } =
    useVoicePlayback();

  if (!track) return null;
  // Hide when the user is currently inside the exact chat playing this voice note
  if (track.conversationId && activeChatId === track.conversationId) {
    return null;
  }

  const effectiveDur = duration > 0 ? duration : track.durationSec || 1;
  const pct = Math.min(100, Math.max(0, (currentTime / effectiveDur) * 100));

  return (
    <div
      className={`anim-pop-in fixed left-3 right-3 md:left-auto md:right-5 md:bottom-5 md:w-[360px] ${bottomOffsetClass} z-[65] max-w-[440px] mx-auto md:mx-0 liquid-glass-menu rounded-2xl px-3 py-2 flex items-center gap-2.5 shadow-2xl border border-white/[0.12]`}
    >
      <button
        type="button"
        onClick={() => void togglePlayPause()}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className="w-9 h-9 rounded-full bg-[#25d366] text-[#07130a] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
      >
        {playing ? (
          <Pause className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 fill-current translate-x-[0.5px]" />
        )}
      </button>

      <div className="flex-1 min-w-0">
        <button
          type="button"
          onClick={() => {
            if (track.conversationId && onOpenChat) {
              onOpenChat(track.conversationId);
            }
          }}
          className="w-full text-left flex items-center gap-1.5 min-w-0"
        >
          <Mic className={`w-3.5 h-3.5 shrink-0 ${playing ? 'text-[#25d366] animate-pulse' : 'text-zinc-400'}`} />
          <span className="text-[12.5px] font-semibold text-white truncate">{track.title}</span>
          {track.subtitle && (
            <span className="text-[11px] text-zinc-400 truncate hidden sm:inline">
              · {track.subtitle}
            </span>
          )}
          <span className="ml-auto text-[10.5px] text-zinc-300 tabular-nums shrink-0">
            {formatTime(currentTime)} / {formatTime(effectiveDur)}
          </span>
        </button>

        <button
          type="button"
          aria-label="Seek voice note"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
            seek(ratio * effectiveDur);
          }}
          className="mt-1.5 w-full h-2 flex items-center cursor-pointer"
        >
          <span className="w-full h-1 rounded-full bg-white/15 overflow-hidden block">
            <span
              className="block h-full bg-[#25d366] rounded-full transition-[width] duration-75"
              style={{ width: `${pct}%` }}
            />
          </span>
        </button>
      </div>

      <button
        type="button"
        onClick={() => cycleSpeed()}
        aria-label={`Playback speed ${speed}x`}
        className="h-7 min-w-[36px] px-2 rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-[11px] font-semibold text-white tabular-nums shrink-0 transition-colors active:scale-95"
      >
        {speed}×
      </button>

      <button
        type="button"
        onClick={stop}
        aria-label="Close voice player"
        className="w-7 h-7 rounded-full hover:bg-white/[0.12] text-zinc-300 hover:text-white flex items-center justify-center shrink-0 transition-colors"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
