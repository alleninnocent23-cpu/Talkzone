import React from 'react';
import type { CallLogEntry } from '../types';
import { PhoneIncoming, PhoneOutgoing, PhoneMissed, Video, Phone, Plus } from 'lucide-react';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';

interface CallScreenProps {
  callLogs: CallLogEntry[];
  onStartNewCall: () => void;
  onCallBack: (call: CallLogEntry) => void;
}

export const CallScreen: React.FC<CallScreenProps> = ({
  callLogs,
  onStartNewCall,
  onCallBack,
}) => {
  const missedCount = callLogs.filter((c) => c.direction === 'missed').length;

  return (
    <div className="anim-screen-enter relative z-10 flex flex-col h-full bg-transparent text-[#f4f5f4] overflow-hidden">
      <FadeHeaderScrim height={104} />
      <div className="pointer-events-auto absolute top-0 left-0 right-0 z-20 px-4 pt-5 pb-3 flex items-end justify-between">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight leading-none text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
            Calls
          </h1>
          <p className="text-[13px] text-zinc-300/90 mt-1.5 drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)]">
            {missedCount > 0 ? `${missedCount} missed` : 'Voice and video history'}
          </p>
        </div>
        <button
          type="button"
          onClick={onStartNewCall}
          aria-label="New call"
          className="w-10 h-10 rounded-full liquid-glass-active text-[#0d0e0d] flex items-center justify-center"
        >
          <Plus className="w-5 h-5 stroke-[2.2]" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pt-24 pb-28 no-scrollbar">
        {callLogs.length === 0 ? (
          <div className="rounded-[28px] bg-[#181918]/95 border border-white/[0.06] py-14 px-6 text-center">
            <Phone className="w-6 h-6 text-zinc-500 mx-auto mb-2.5" />
            <p className="text-[14px] font-medium text-zinc-200">No calls yet</p>
            <p className="text-[12.5px] text-zinc-500 mt-1">
              Open any chat to place a WebRTC voice or video call.
            </p>
          </div>
        ) : (
          <div className="rounded-[28px] bg-[#181918]/95 border border-white/[0.06] overflow-hidden">
            {callLogs.map((call, idx) => {
              const directionLabel =
                call.direction === 'outgoing'
                  ? 'Called'
                  : call.direction === 'missed'
                  ? call.status === 'rejected'
                    ? 'Declined'
                    : 'Missed'
                  : 'Incoming';
              const mins = Math.floor(call.durationSeconds / 60);
              const secs = call.durationSeconds % 60;
              const durationStr =
                call.durationSeconds > 0
                  ? mins > 0
                    ? `${mins}m ${secs}s`
                    : `${secs}s`
                  : call.direction === 'outgoing' && call.status === 'rejected'
                  ? 'Declined'
                  : call.direction === 'outgoing' && call.status === 'missed'
                  ? 'No answer'
                  : '';
              return (
                <div
                  key={call.id}
                  style={idx < 10 ? { animationDelay: `${idx * 24}ms` } : undefined}
                  className={`anim-row-in flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors ${
                    idx !== callLogs.length - 1 ? 'border-b border-white/[0.045]' : ''
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <Avatar src={call.otherAvatar || undefined} name={call.otherName} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <h3
                          className={`text-[15px] font-semibold truncate ${
                            call.direction === 'missed' ? 'text-rose-400' : 'text-white'
                          }`}
                        >
                          {call.otherName}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide shrink-0 border ${
                            call.isVideo
                              ? 'bg-sky-500/15 text-sky-300 border-sky-400/30'
                              : 'bg-[#25d366]/12 text-[#6ef7a2] border-[#25d366]/25'
                          }`}
                        >
                          {call.isVideo ? (
                            <Video className="w-2.5 h-2.5" />
                          ) : (
                            <Phone className="w-2.5 h-2.5" />
                          )}
                          {call.isVideo ? 'Video' : 'Voice'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[12px] text-zinc-400 tabular-nums">
                        {call.direction === 'incoming' && (
                          <PhoneIncoming className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
                        )}
                        {call.direction === 'outgoing' && (
                          <PhoneOutgoing className="w-3.5 h-3.5 text-[#25d366]/85 shrink-0" />
                        )}
                        {call.direction === 'missed' && (
                          <PhoneMissed className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        )}
                        <span
                          className={`font-medium shrink-0 ${
                            call.direction === 'missed'
                              ? 'text-rose-400/90'
                              : call.direction === 'outgoing'
                              ? 'text-zinc-200'
                              : 'text-[#25d366]/90'
                          }`}
                        >
                          {directionLabel}
                        </span>
                        <span className="truncate">
                          · {new Date(call.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {durationStr && (
                          <span className="shrink-0 text-zinc-300">· {durationStr}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {call.otherUserId && (
                    <button
                      type="button"
                      onClick={() => onCallBack(call)}
                      aria-label={
                        call.isVideo
                          ? `Video call ${call.otherName}`
                          : `Voice call ${call.otherName}`
                      }
                      title={call.isVideo ? 'Video call back' : 'Voice call back'}
                      className={`w-10 h-10 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${
                        call.isVideo
                          ? 'bg-sky-500/15 hover:bg-sky-400 hover:text-[#06121a] text-sky-300 border border-sky-400/25'
                          : 'bg-[#242524] hover:bg-[#22c55e] hover:text-[#09120b] text-[#6ef7a2] border border-[#25d366]/20'
                      }`}
                    >
                      {call.isVideo ? (
                        <Video className="w-[18px] h-[18px]" />
                      ) : (
                        <Phone className="w-[18px] h-[18px]" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
