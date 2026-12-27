import React from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Eye,
  Heart,
  Link2,
  Lock,
  Mic,
  MonitorUp,
  Phone,
  PhoneIncoming,
  Play,
  Send,
  ShieldCheck,
  Users,
  Video,
  WifiOff,
  Globe,
} from 'lucide-react';
import vibechatLogo from '../assets/images/vibechat_logo_1797774586860.jpg';

export type WelcomeSlideId = 'chats' | 'calls' | 'status' | 'groups' | 'privacy';

interface WelcomePhoneShowcaseProps {
  slideId: WelcomeSlideId;
  paused: boolean;
}

const WAVEFORM_BARS = [0.45, 0.85, 0.6, 1, 0.72, 0.92, 0.5, 0.78, 0.95, 0.4, 0.68, 0.88, 0.52, 0.75, 0.42];

const PhoneShell: React.FC<{
  paused: boolean;
  children: React.ReactNode;
  overlays?: React.ReactNode;
}> = ({ paused, children, overlays }) => (
  <div
    className="relative flex items-center justify-center w-[248px] h-[496px] sm:w-[272px] sm:h-[544px] lg:w-[292px] lg:h-[584px] overflow-visible anim-phone-float"
    style={{ animationPlayState: paused ? 'paused' : 'running' }}
  >
    {/* Grounded soft ambient shadow */}
    <div
      className="pointer-events-none absolute -bottom-7 inset-x-6 h-12 rounded-full blur-2xl opacity-70"
      style={{ background: 'radial-gradient(ellipse, rgba(0,0,0,0.95) 0%, transparent 72%)' }}
    />

    {/* Outer titanium hardware bezel */}
    <div className="relative w-full h-full rounded-[44px] lg:rounded-[48px] p-[9px] bg-gradient-to-b from-[#343835] via-[#1c1f1d] to-[#111312] shadow-[0_32px_90px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.22),inset_0_-1px_0_rgba(255,255,255,0.08)]">
      {/* Side hardware buttons */}
      <span className="pointer-events-none absolute -left-[3px] top-24 w-[3px] h-9 rounded-l-sm bg-[#2c302d]" />
      <span className="pointer-events-none absolute -left-[3px] top-36 w-[3px] h-12 rounded-l-sm bg-[#2c302d]" />
      <span className="pointer-events-none absolute -right-[3px] top-28 w-[3px] h-16 rounded-r-sm bg-[#2c302d]" />

      {/* Inner clipped display */}
      <div className="relative w-full h-full rounded-[36px] lg:rounded-[39px] overflow-hidden bg-[#0a0c0b] flex flex-col">
        {/* Status bar + Dynamic Island */}
        <div className="relative z-30 flex items-center justify-between px-5 pt-2.5 pb-1.5 text-[10.5px] font-semibold text-white/90 shrink-0">
          <span className="tabular-nums">9:41</span>
          <div className="w-[74px] h-[20px] rounded-full bg-black border border-white/[0.08] flex items-center justify-end pr-2">
            <span className="w-2 h-2 rounded-full bg-[#171d1a] ring-1 ring-white/[0.12]" />
          </div>
          <div className="flex items-center gap-1">
            <span className="flex items-end gap-[1.5px] h-2.5">
              <span className="w-[2px] h-1 bg-white/80 rounded-full" />
              <span className="w-[2px] h-1.5 bg-white/80 rounded-full" />
              <span className="w-[2px] h-2 bg-white/80 rounded-full" />
              <span className="w-[2px] h-2.5 bg-white/80 rounded-full" />
            </span>
            <span className="w-4 h-2.5 rounded-[3px] border border-white/60 p-[1px] flex items-center">
              <span className="w-full h-full bg-[#25d366] rounded-[1px]" />
            </span>
          </div>
        </div>

        {/* Active app screen */}
        <div className="relative flex-1 min-h-0 flex flex-col">{children}</div>

        {/* Home indicator bar */}
        <div className="relative z-30 flex justify-center py-2 shrink-0">
          <span className="w-24 h-1 rounded-full bg-white/30" />
        </div>

        {/* Subtle diagonal glass sheen */}
        <div
          className="pointer-events-none absolute inset-0 z-40 opacity-20"
          style={{
            background:
              'linear-gradient(125deg, rgba(255,255,255,0.22) 0%, transparent 28%, transparent 100%)',
          }}
        />
      </div>
    </div>

    {/* Elements that literally pop out past the phone bezel */}
    {overlays && <div className="pointer-events-none absolute inset-0 z-30 overflow-visible">{overlays}</div>}
  </div>
);

const ChatsPhone: React.FC<{ paused: boolean }> = ({ paused }) => {
  const playState = paused ? 'paused' : 'running';
  return (
    <PhoneShell
      paused={paused}
      overlays={
        <>
          {/* Incoming notification card popping out top-right */}
          <div
            className="absolute -top-3 -right-7 sm:-right-14 w-[212px] sm:w-[232px] rounded-2xl bg-[#161a17]/95 backdrop-blur-xl border border-white/[0.14] p-2.5 shadow-[0_22px_50px_rgba(0,0,0,0.68),0_0_24px_rgba(37,211,102,0.18)] flex items-center gap-2.5 anim-popout-right"
            style={{ animationDelay: '180ms', animationPlayState: playState }}
          >
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-400 to-teal-700 flex items-center justify-center text-[11px] font-bold text-[#08120c] shrink-0">
              AM
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-white truncate">Amara</span>
                <span className="text-[9.5px] text-[#4ade80] shrink-0">now</span>
              </div>
              <p className="text-[10.5px] text-zinc-300 truncate">Sent you a voice note · 0:18</p>
            </div>
          </div>

          {/* Floating reaction pill popping out bottom-left */}
          <div
            className="absolute bottom-24 -left-7 sm:-left-12 rounded-full bg-[#191d1a]/95 backdrop-blur-xl border border-white/[0.14] px-3 py-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.65)] flex items-center gap-1.5 text-[14px] anim-popout-left"
            style={{ animationDelay: '520ms', animationPlayState: playState }}
          >
            <span>🔥</span>
            <span>❤️</span>
            <span>😂</span>
            <span className="text-[10.5px] font-semibold text-[#4ade80] pl-1">+4</span>
          </div>

          {/* Speed badge popping out middle-right */}
          <div
            className="absolute bottom-44 -right-6 sm:-right-10 rounded-full bg-[#25d366] text-[#07110a] px-2.5 py-1 text-[10.5px] font-bold shadow-[0_12px_28px_rgba(37,211,102,0.42)] anim-popout-right"
            style={{ animationDelay: '780ms', animationPlayState: playState }}
          >
            1.5× speed
          </div>
        </>
      }
    >
      {/* Chat room header */}
      <div className="px-3.5 py-2 flex items-center justify-between border-b border-white/[0.06] bg-white/[0.02]">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-emerald-400 to-teal-700 flex items-center justify-center text-[10px] font-bold text-[#08120c]">
            AM
          </div>
          <div>
            <div className="text-[11.5px] font-semibold text-white leading-tight">Amara</div>
            <div className="text-[9.5px] text-[#4ade80]">online</div>
          </div>
        </div>
        <div className="flex items-center gap-2 text-zinc-300">
          <Video className="w-3.5 h-3.5" />
          <Phone className="w-3.5 h-3.5" />
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 px-3 py-3 space-y-2.5 overflow-hidden flex flex-col justify-end">
        <div
          className="self-start max-w-[82%] rounded-2xl rounded-bl-md bg-[#1d201e] border border-white/[0.08] px-3 py-2 text-[11px] text-zinc-100 anim-popout-right"
          style={{ animationDelay: '80ms', animationPlayState: playState }}
        >
          Are we still on for tonight?
          <div className="text-[9px] text-zinc-500 mt-0.5 text-right">9:39</div>
        </div>

        <div
          className="self-end max-w-[84%] rounded-2xl rounded-br-md tz-bubble-out px-3 py-2 text-[11px] text-white anim-popout-left"
          style={{ animationDelay: '280ms', animationPlayState: playState }}
        >
          100% — on my way now ✨
          <div className="flex items-center justify-end gap-1 text-[9px] text-emerald-200/80 mt-0.5">
            <span>9:40</span>
            <CheckCheck className="w-3 h-3 text-[#4ade80]" />
          </div>
        </div>

        {/* Voice note bubble */}
        <div
          className="self-start w-[88%] rounded-2xl rounded-bl-md bg-[#1d201e] border border-white/[0.08] p-2.5 flex items-center gap-2 anim-popout-right"
          style={{ animationDelay: '480ms', animationPlayState: playState }}
        >
          <span className="w-7 h-7 rounded-full bg-[#25d366] text-[#07120a] flex items-center justify-center shrink-0">
            <Play className="w-3 h-3 fill-current ml-0.5" />
          </span>
          <div className="flex items-center gap-[2.5px] flex-1 h-5">
            {WAVEFORM_BARS.map((height, idx) => (
              <span
                key={idx}
                className="flex-1 rounded-full bg-[#4ade80] anim-wave-bar"
                style={{
                  height: `${Math.round(height * 18)}px`,
                  animationDelay: `${idx * 60}ms`,
                  animationPlayState: playState,
                }}
              />
            ))}
          </div>
          <span className="text-[9.5px] tabular-nums text-zinc-400 shrink-0">0:18</span>
        </div>

        {/* Typing indicator bubble */}
        <div
          className="self-start rounded-2xl rounded-bl-md bg-[#1d201e] border border-white/[0.08] px-3 py-2 flex items-center gap-1 anim-popout-right"
          style={{ animationDelay: '720ms', animationPlayState: playState }}
        >
          <span className="w-1.5 h-1.5 rounded-full tz-typing-dot tz-typing-dot-color" style={{ animationPlayState: playState }} />
          <span className="w-1.5 h-1.5 rounded-full tz-typing-dot tz-typing-dot-2 tz-typing-dot-color" style={{ animationPlayState: playState }} />
          <span className="w-1.5 h-1.5 rounded-full tz-typing-dot tz-typing-dot-3 tz-typing-dot-color" style={{ animationPlayState: playState }} />
        </div>
      </div>

      {/* Composer */}
      <div className="px-3 pb-1 flex items-center gap-1.5">
        <div className="flex-1 h-8 rounded-full bg-white/[0.07] border border-white/[0.08] px-3 flex items-center text-[10.5px] text-zinc-500">
          Message…
        </div>
        <span className="w-8 h-8 rounded-full bg-[#25d366] text-[#07110a] flex items-center justify-center shrink-0">
          <Mic className="w-3.5 h-3.5" />
        </span>
      </div>
    </PhoneShell>
  );
};

const CallsPhone: React.FC<{ paused: boolean }> = ({ paused }) => {
  const playState = paused ? 'paused' : 'running';
  return (
    <PhoneShell
      paused={paused}
      overlays={
        <>
          {/* Incoming call toast popping out top */}
          <div
            className="absolute -top-4 -left-7 sm:-left-12 w-[234px] sm:w-[254px] rounded-2xl bg-[#141815]/95 backdrop-blur-xl border border-[#25d366]/35 p-2.5 shadow-[0_22px_50px_rgba(0,0,0,0.72),0_0_26px_rgba(37,211,102,0.22)] flex items-center gap-2.5 anim-popout-top"
            style={{ animationDelay: '160ms', animationPlayState: playState }}
          >
            <span className="w-8 h-8 rounded-full bg-[#25d366] text-[#08120c] flex items-center justify-center shrink-0">
              <PhoneIncoming className="w-4 h-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-white truncate">Voice & Video Split</div>
              <div className="text-[9.5px] text-[#4ade80]">Auto split-screen at 3+ callers</div>
            </div>
          </div>

          {/* Share link pill popping out right */}
          <div
            className="absolute top-36 -right-7 sm:-right-14 rounded-2xl bg-[#181c19]/95 backdrop-blur-xl border border-white/[0.14] px-3 py-2 shadow-[0_18px_42px_rgba(0,0,0,0.68)] flex items-center gap-2 anim-popout-right"
            style={{ animationDelay: '520ms', animationPlayState: playState }}
          >
            <Link2 className="w-3.5 h-3.5 text-[#4ade80]" />
            <span className="text-[10.5px] font-medium text-white whitespace-nowrap">Call link copied</span>
          </div>

          {/* Screen sharing badge popping out bottom-left */}
          <div
            className="absolute bottom-24 -left-7 sm:-left-12 rounded-2xl bg-[#181c19]/95 backdrop-blur-xl border border-white/[0.14] px-3 py-2 shadow-[0_18px_42px_rgba(0,0,0,0.68)] flex items-center gap-2 anim-popout-left"
            style={{ animationDelay: '800ms', animationPlayState: playState }}
          >
            <MonitorUp className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-[10.5px] font-medium text-white whitespace-nowrap">Sharing screen</span>
          </div>
        </>
      }
    >
      <div className="relative flex-1 m-2 rounded-[26px] overflow-hidden bg-[#0a0f0c]">
        {/* Phase 1: Classic 1:1 Video Full-screen + Corner PiP */}
        <div
          className="absolute inset-0 anim-call-phase-1"
          style={{ animationPlayState: playState }}
        >
          <div
            className="w-full h-full flex flex-col items-center justify-center"
            style={{
              background:
                'radial-gradient(circle at 50% 35%, rgba(16,185,129,0.42), #0d1411 65%, #070a09 100%)',
            }}
          >
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-emerald-400 to-teal-700 ring-2 ring-[#25d366]/70 shadow-[0_0_32px_rgba(37,211,102,0.35)] flex items-center justify-center text-[24px] font-bold text-[#07110a]">
              LK
            </div>
            <div className="mt-3 text-[13px] font-semibold text-white">Liam & Maya</div>
            <div className="text-[10.5px] tabular-nums text-[#4ade80]">04:18 · HD Video</div>
          </div>
          {/* Corner PiP */}
          <div className="absolute top-3 right-3 w-[60px] h-[82px] rounded-2xl bg-gradient-to-b from-zinc-700 to-zinc-900 border border-white/25 shadow-xl flex flex-col items-center justify-center">
            <div className="w-8 h-8 rounded-full bg-emerald-500/30 border border-emerald-400/50 flex items-center justify-center text-[10px] font-semibold text-white">
              You
            </div>
          </div>
        </div>

        {/* Phase 2: Video Call Split-Screen Grid */}
        <div
          className="absolute inset-0 flex flex-col gap-1.5 p-1.5 bg-[#070a08] anim-call-phase-2"
          style={{ animationPlayState: playState }}
        >
          <div className="text-center text-[9.5px] font-medium text-[#4ade80] py-0.5">
            Video call · Split screen
          </div>
          <div className="flex-1 grid grid-cols-2 grid-rows-2 gap-1.5">
            {[
              { name: 'Liam', initials: 'LK', grad: 'from-emerald-500/55 to-teal-950', speaking: true },
              { name: 'Maya', initials: 'MR', grad: 'from-sky-500/45 to-slate-950', speaking: false },
              { name: 'Tariq', initials: 'TA', grad: 'from-amber-500/45 to-stone-950', speaking: false },
              { name: 'You', initials: 'YO', grad: 'from-zinc-600/55 to-zinc-950', speaking: false },
            ].map((person) => (
              <div
                key={person.name}
                className={`relative rounded-[20px] bg-gradient-to-br ${person.grad} flex flex-col items-center justify-center ${
                  person.speaking
                    ? 'ring-2 ring-[#25d366] shadow-[0_0_20px_rgba(37,211,102,0.35)]'
                    : 'border border-white/10'
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-black/35 border border-white/20 flex items-center justify-center text-[11px] font-bold text-white">
                  {person.initials}
                </div>
                <span className="mt-1.5 px-2 py-0.5 rounded-full bg-black/45 text-[9px] font-medium text-white/95">
                  {person.name}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Phase 3: Voice Call Split-Screen Grid with live speaker waveforms */}
        <div
          className="absolute inset-0 flex flex-col gap-1.5 p-1.5 bg-[#060907] anim-call-phase-3"
          style={{ animationPlayState: playState }}
        >
          <div className="text-center text-[9.5px] font-medium text-[#4ade80] py-0.5">
            Voice call · Split screen
          </div>
          <div className="flex-1 grid grid-cols-2 grid-rows-2 gap-1.5">
            {[
              { name: 'Liam', initials: 'LK', speaking: true },
              { name: 'Maya', initials: 'MR', speaking: false },
              { name: 'Tariq', initials: 'TA', speaking: true },
              { name: 'You', initials: 'YO', speaking: false },
            ].map((person) => (
              <div
                key={person.name}
                className={`relative rounded-[20px] flex flex-col items-center justify-center gap-1.5 ${
                  person.speaking
                    ? 'bg-gradient-to-b from-emerald-950/75 via-[#111915] to-[#0a0f0c] ring-2 ring-[#25d366] shadow-[0_0_20px_rgba(37,211,102,0.35)]'
                    : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/10'
                }`}
              >
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center text-[11px] font-bold text-white ${
                    person.speaking
                      ? 'bg-[#25d366]/25 border border-[#25d366]'
                      : 'bg-white/10 border border-white/15'
                  }`}
                >
                  {person.initials}
                </div>
                <div className="flex items-center gap-[2px] h-3">
                  {[0.4, 0.9, 0.65, 1, 0.5].map((h, idx) => (
                    <span
                      key={idx}
                      className={`w-[2.5px] rounded-full ${
                        person.speaking ? 'bg-[#4ade80] anim-wave-bar' : 'bg-white/25'
                      }`}
                      style={{
                        height: `${person.speaking ? Math.round(h * 12) : 4}px`,
                        animationDelay: `${idx * 90}ms`,
                        animationPlayState: playState,
                      }}
                    />
                  ))}
                </div>
                <span className="text-[9px] font-medium text-white/90">{person.name}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom call controls glass pill dock */}
        <div className="absolute bottom-3 inset-x-4 h-11 rounded-full bg-black/55 backdrop-blur-md border border-white/[0.14] flex items-center justify-around px-2 z-20">
          <span className="w-8 h-8 rounded-full bg-white/12 flex items-center justify-center text-white">
            <Mic className="w-3.5 h-3.5" />
          </span>
          <span className="w-8 h-8 rounded-full bg-white/12 flex items-center justify-center text-white">
            <Video className="w-3.5 h-3.5" />
          </span>
          <span className="w-8 h-8 rounded-full bg-white/12 flex items-center justify-center text-white">
            <MonitorUp className="w-3.5 h-3.5" />
          </span>
          <span className="w-8 h-8 rounded-full bg-rose-500 flex items-center justify-center text-white">
            <Phone className="w-3.5 h-3.5 rotate-[135deg]" />
          </span>
        </div>
      </div>
    </PhoneShell>
  );
};

const StatusPhone: React.FC<{ paused: boolean }> = ({ paused }) => {
  const playState = paused ? 'paused' : 'running';
  return (
    <PhoneShell
      paused={paused}
      overlays={
        <>
          {/* Reply notification popping out top-right */}
          <div
            className="absolute -top-3 -right-7 sm:-right-14 w-[206px] sm:w-[224px] rounded-2xl bg-[#181917]/95 backdrop-blur-xl border border-white/[0.14] p-2.5 shadow-[0_22px_48px_rgba(0,0,0,0.72)] flex items-center gap-2.5 anim-popout-right"
            style={{ animationDelay: '220ms', animationPlayState: playState }}
          >
            <span className="w-8 h-8 rounded-full bg-amber-500/25 border border-amber-400/50 text-amber-300 flex items-center justify-center shrink-0">
              <Heart className="w-4 h-4 fill-current" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-white truncate">Noah reacted</div>
              <div className="text-[9.5px] text-zinc-300 truncate">“Incredible view tonight!”</div>
            </div>
          </div>

          {/* 24h indicator popping out left */}
          <div
            className="absolute top-36 -left-7 sm:-left-11 rounded-2xl bg-[#171917]/95 backdrop-blur-xl border border-amber-400/35 px-3 py-2 shadow-[0_18px_40px_rgba(0,0,0,0.68)] flex items-center gap-2 anim-popout-left"
            style={{ animationDelay: '480ms', animationPlayState: playState }}
          >
            <span className="text-[11px] font-bold tabular-nums text-amber-300">24h</span>
            <span className="text-[10.5px] text-zinc-200 whitespace-nowrap">Live online</span>
          </div>

          {/* Floating emojis popping upward out of the right edge */}
          <div className="absolute bottom-24 right-1 sm:-right-3 flex items-center gap-1">
            {[
              { emoji: '🔥', delay: '0s', drift: '14px' },
              { emoji: '❤️', delay: '0.6s', drift: '28px' },
              { emoji: '👏', delay: '1.2s', drift: '4px' },
              { emoji: '😍', delay: '1.8s', drift: '22px' },
            ].map((item) => (
              <span
                key={item.emoji}
                className="text-[22px] drop-shadow-[0_6px_12px_rgba(0,0,0,0.75)] anim-phone-emoji-rise"
                style={{
                  animationDelay: item.delay,
                  animationPlayState: playState,
                  ['--drift-x' as string]: item.drift,
                }}
              >
                {item.emoji}
              </span>
            ))}
          </div>
        </>
      }
    >
      <div
        className="relative flex-1 m-1.5 rounded-[28px] overflow-hidden flex flex-col justify-between p-3"
        style={{
          background:
            'linear-gradient(165deg, #2b1d14 0%, #6e3d21 38%, #1f2d28 72%, #0a0d0b 100%)',
        }}
      >
        {/* Top story progress bars + user row */}
        <div className="space-y-2.5">
          <div className="grid grid-cols-3 gap-1">
            <span className="h-[2.5px] rounded-full bg-white" />
            <span className="h-[2.5px] rounded-full bg-white/30 overflow-hidden">
              <span
                className="block h-full w-full bg-white origin-left anim-welcome-progress"
                style={{ animationDuration: '5.5s', animationPlayState: playState }}
              />
            </span>
            <span className="h-[2.5px] rounded-full bg-white/30" />
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-full ring-2 ring-[#25d366] bg-gradient-to-br from-amber-300 to-rose-500 flex items-center justify-center text-[10px] font-bold text-black">
                ZN
              </div>
              <div>
                <div className="text-[11px] font-semibold text-white leading-tight">Zara</div>
                <div className="text-[9px] text-white/70">2h ago</div>
              </div>
            </div>
            <div className="flex items-center gap-1 text-[9.5px] text-white/80">
              <Eye className="w-3 h-3" />
              <span className="tabular-nums">28</span>
            </div>
          </div>
        </div>

        {/* Center story art */}
        <div className="my-auto text-center px-2 space-y-2">
          <div className="text-[20px] font-semibold tracking-[-0.02em] text-white leading-snug drop-shadow">
            Golden hour from the rooftop
          </div>
          <p className="text-[10.5px] text-amber-100/80">Auto-expires after 24 hours online</p>
        </div>

        {/* Bottom quick reply bar */}
        <div className="space-y-2">
          <div className="flex justify-center gap-2.5 text-[15px]">
            {['🔥', '❤️', '😂', '👏', '✨'].map((e) => (
              <span key={e} className="w-7 h-7 rounded-full bg-black/35 backdrop-blur-md flex items-center justify-center border border-white/15">
                {e}
              </span>
            ))}
          </div>
          <div className="h-8 rounded-full bg-black/45 backdrop-blur-md border border-white/20 px-3 flex items-center justify-between text-[10px] text-white/75">
            <span>Reply to Zara…</span>
            <Send className="w-3 h-3 text-[#4ade80]" />
          </div>
        </div>
      </div>
    </PhoneShell>
  );
};

const GroupsPhone: React.FC<{ paused: boolean }> = ({ paused }) => {
  const playState = paused ? 'paused' : 'running';
  return (
    <PhoneShell
      paused={paused}
      overlays={
        <>
          {/* Signature Group Call Join Now notification popping dramatically out the top */}
          <div
            className="absolute -top-6 left-1/2 -translate-x-1/2 w-[262px] sm:w-[292px] rounded-2xl bg-[#131814]/95 backdrop-blur-xl border border-[#25d366]/45 p-3 shadow-[0_24px_56px_rgba(0,0,0,0.78),0_0_28px_rgba(37,211,102,0.22)] flex items-center gap-2.5 anim-popout-top"
            style={{ animationDelay: '180ms', animationPlayState: playState }}
          >
            <span className="w-9 h-9 rounded-full bg-[#25d366]/20 text-[#4ade80] flex items-center justify-center shrink-0">
              <Video className="w-4 h-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-white truncate">Weekend Crew</div>
              <div className="text-[9.5px] text-zinc-300 truncate">is in a Video call</div>
            </div>
            <span className="px-2.5 py-1.5 rounded-full bg-[#25d366] text-[#07120a] text-[10px] font-bold whitespace-nowrap shrink-0">
              Join Now
            </span>
          </div>

          {/* Member joined badge popping out bottom-right */}
          <div
            className="absolute bottom-24 -right-6 sm:-right-12 rounded-2xl bg-[#181b19]/95 backdrop-blur-xl border border-white/[0.14] px-3 py-2 shadow-[0_18px_40px_rgba(0,0,0,0.68)] flex items-center gap-2 anim-popout-right"
            style={{ animationDelay: '600ms', animationPlayState: playState }}
          >
            <Users className="w-3.5 h-3.5 text-[#4ade80]" />
            <span className="text-[10.5px] font-medium text-white whitespace-nowrap">14 members active</span>
          </div>
        </>
      }
    >
      {/* Group header */}
      <div className="px-3.5 py-2.5 flex items-center justify-between border-b border-white/[0.06] bg-white/[0.02]">
        <div className="flex items-center gap-2">
          <div className="flex -space-x-2">
            <span className="w-6 h-6 rounded-full bg-emerald-500 text-[9px] font-bold text-black flex items-center justify-center ring-2 ring-[#0a0c0b]">A</span>
            <span className="w-6 h-6 rounded-full bg-amber-400 text-[9px] font-bold text-black flex items-center justify-center ring-2 ring-[#0a0c0b]">M</span>
            <span className="w-6 h-6 rounded-full bg-sky-400 text-[9px] font-bold text-black flex items-center justify-center ring-2 ring-[#0a0c0b]">K</span>
          </div>
          <div>
            <div className="text-[11px] font-semibold text-white leading-tight">Weekend Crew</div>
            <div className="text-[9px] text-zinc-400">14 members</div>
          </div>
        </div>
        <Video className="w-3.5 h-3.5 text-[#4ade80]" />
      </div>

      {/* Group feed */}
      <div className="flex-1 px-3 py-3 space-y-2.5 flex flex-col justify-end overflow-hidden">
        <div
          className="rounded-xl bg-white/[0.06] border border-white/[0.08] px-2.5 py-1.5 text-[9.5px] text-zinc-300 flex items-center justify-between anim-popout-top"
          style={{ animationDelay: '320ms', animationPlayState: playState }}
        >
          <span>📌 Meetup moved to 7:30 PM</span>
        </div>

        <div
          className="self-start max-w-[85%] rounded-2xl rounded-bl-md bg-[#1d201e] border border-white/[0.08] px-3 py-2 text-[10.5px] text-zinc-100 anim-popout-right"
          style={{ animationDelay: '400ms', animationPlayState: playState }}
        >
          <div className="text-[9px] font-semibold text-amber-300 mb-0.5">Maya</div>
          Hopping on video to plan the trip!
        </div>

        <div
          className="self-end max-w-[85%] rounded-2xl rounded-br-md tz-bubble-out px-3 py-2 text-[10.5px] text-white anim-popout-left"
          style={{ animationDelay: '580ms', animationPlayState: playState }}
        >
          Count me in — joining now
        </div>

        <div
          className="grid grid-cols-2 gap-1.5 pt-0.5 anim-popout-top"
          style={{ animationDelay: '740ms', animationPlayState: playState }}
        >
          <div className="h-14 rounded-xl bg-gradient-to-br from-emerald-900/70 to-zinc-900 border border-white/[0.08] flex items-end p-1.5 text-[8.5px] text-zinc-300">
            Shared photos
          </div>
          <div className="h-14 rounded-xl bg-gradient-to-br from-amber-900/60 to-zinc-900 border border-white/[0.08] flex items-end p-1.5 text-[8.5px] text-zinc-300">
            Call recording
          </div>
        </div>
      </div>

      {/* Group call pill inside screen bottom */}
      <div className="px-3 pb-1">
        <div className="h-8 rounded-full bg-[#25d366]/15 border border-[#25d366]/35 px-3 flex items-center justify-between text-[10px]">
          <span className="text-[#4ade80] font-medium">Live group call · 3 in</span>
          <span className="text-white font-semibold">Join</span>
        </div>
      </div>
    </PhoneShell>
  );
};

const PrivacyPhone: React.FC<{ paused: boolean }> = ({ paused }) => {
  const playState = paused ? 'paused' : 'running';
  return (
    <PhoneShell
      paused={paused}
      overlays={
        <>
          {/* Browser sign-in badge popping out top-left */}
          <div
            className="absolute -top-3 -left-7 sm:-left-14 rounded-2xl bg-[#161a17]/95 backdrop-blur-xl border border-white/[0.14] px-3 py-2 shadow-[0_20px_46px_rgba(0,0,0,0.72)] flex items-center gap-2 anim-popout-left"
            style={{ animationDelay: '180ms', animationPlayState: playState }}
          >
            <Globe className="w-4 h-4 text-[#4ade80] shrink-0" />
            <div>
              <div className="text-[10.5px] font-semibold text-white whitespace-nowrap">Works in any browser</div>
              <div className="text-[9px] text-zinc-400 whitespace-nowrap">Chrome · Firefox · Safari · Edge</div>
            </div>
          </div>

          {/* Offline cache badge popping out middle-right */}
          <div
            className="absolute top-40 -right-7 sm:-right-13 rounded-2xl bg-[#161a17]/95 backdrop-blur-xl border border-white/[0.14] px-3 py-2 shadow-[0_20px_46px_rgba(0,0,0,0.72)] flex items-center gap-2 anim-popout-right"
            style={{ animationDelay: '480ms', animationPlayState: playState }}
          >
            <WifiOff className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-[10.5px] font-medium text-white whitespace-nowrap">Offline avatars ready</span>
          </div>

          {/* Protected toast popping out bottom-left */}
          <div
            className="absolute bottom-16 -left-6 sm:-left-11 rounded-2xl bg-[#25d366] text-[#07110a] px-3 py-2 shadow-[0_18px_40px_rgba(37,211,102,0.38)] flex items-center gap-2 anim-popout-left"
            style={{ animationDelay: '740ms', animationPlayState: playState }}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span className="text-[10.5px] font-bold whitespace-nowrap">PIN Lock Active</span>
          </div>
        </>
      }
    >
      <div className="flex-1 flex flex-col items-center justify-center px-5 text-center space-y-5">
        {/* App logo + lock badge */}
        <div className="relative">
          <img
            src={vibechatLogo}
            alt="VibeChat logo"
            className="w-16 h-16 rounded-2xl object-cover border border-white/[0.14] shadow-[0_16px_40px_rgba(34,197,94,0.22)]"
          />
          <span
            className="absolute -bottom-2 -right-2 w-7 h-7 rounded-full bg-[#25d366] text-[#07110a] flex items-center justify-center shadow-lg anim-shield-pop"
            style={{ animationPlayState: playState }}
          >
            <Check className="w-4 h-4 stroke-[3]" />
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-center gap-1.5 text-[12px] font-semibold text-white">
            <Lock className="w-3.5 h-3.5 text-[#4ade80]" />
            <span>Protected by PIN</span>
          </div>
          <p className="text-[10px] text-zinc-400">Your chats stay locked on this device</p>
        </div>

        {/* Animated 4-dot PIN */}
        <div className="flex items-center gap-3">
          {[0, 1, 2, 3].map((dot) => (
            <span
              key={dot}
              className="w-3.5 h-3.5 rounded-full anim-pin-fill"
              style={{
                animationDelay: `${dot * 220}ms`,
                animationPlayState: playState,
              }}
            />
          ))}
        </div>

        {/* Compact sign-in methods inside phone */}
        <div className="w-full space-y-1.5 pt-2">
          <div className="h-8 rounded-full bg-white text-[#07110a] text-[10px] font-semibold flex items-center justify-center gap-1.5">
            <span>Google Sign-In</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="h-7 rounded-full bg-white/[0.08] border border-white/[0.1] text-[9.5px] text-zinc-200 flex items-center justify-center">
              Email
            </div>
            <div className="h-7 rounded-full bg-[#25d366]/15 border border-[#25d366]/35 text-[9.5px] text-[#4ade80] flex items-center justify-center">
              Link account
            </div>
          </div>
        </div>
      </div>

      {/* Subtle notification bell row */}
      <div className="px-4 pb-2 flex items-center justify-center gap-1.5 text-[9.5px] text-zinc-400">
        <Bell className="w-3 h-3 text-[#4ade80]" />
        <span>Instant push alerts enabled</span>
      </div>
    </PhoneShell>
  );
};

export const WelcomePhoneShowcase: React.FC<WelcomePhoneShowcaseProps> = ({
  slideId,
  paused,
}) => {
  switch (slideId) {
    case 'chats':
      return <ChatsPhone paused={paused} />;
    case 'calls':
      return <CallsPhone paused={paused} />;
    case 'status':
      return <StatusPhone paused={paused} />;
    case 'groups':
      return <GroupsPhone paused={paused} />;
    case 'privacy':
      return <PrivacyPhone paused={paused} />;
  }
};
