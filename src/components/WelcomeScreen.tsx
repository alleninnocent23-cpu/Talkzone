import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Pause,
  Play,
} from 'lucide-react';
import vibechatLogo from '../assets/images/vibechat_logo_1797774586860.jpg';
import {
  WelcomePhoneShowcase,
  type WelcomeSlideId,
} from './WelcomePhoneShowcase';

interface WelcomeSlide {
  id: WelcomeSlideId;
  label: string;
  title: string;
  description: string;
  highlights: string[];
  durationMs: number;
  accentGlow: string;
  secondaryGlow: string;
}

const SLIDES: WelcomeSlide[] = [
  {
    id: 'chats',
    label: 'Messaging',
    title: 'Conversations that move at your pace',
    description:
      'Real-time private chats with instant delivery, typing indicators, emoji reactions, and voice notes with adjustable playback speed.',
    highlights: ['Live receipts', '1×–2× voice notes', 'Custom glow themes'],
    durationMs: 5600,
    accentGlow: 'rgba(37, 211, 102, 0.28)',
    secondaryGlow: 'rgba(20, 184, 166, 0.16)',
  },
  {
    id: 'calls',
    label: 'Voice & Video',
    title: 'Face-to-face calls, effortlessly smooth',
    description:
      'Switch between classic full-screen and split-screen for both voice and video calls—plus automatic 3+ group grids, screen sharing, and call links.',
    highlights: ['Voice & video split-screen', 'Screen sharing', 'Shareable call links'],
    durationMs: 7600,
    accentGlow: 'rgba(52, 211, 153, 0.3)',
    secondaryGlow: 'rgba(56, 189, 248, 0.14)',
  },
  {
    id: 'status',
    label: 'Status Stories',
    title: 'Share moments that stay live for 24 hours',
    description:
      'Post photos, videos, and quick thoughts online for friends to see, react to, and reply to—then automatically clear after 24 hours.',
    highlights: ['Auto-clears in 24h', 'Emoji reactions', 'Viewer list'],
    durationMs: 5600,
    accentGlow: 'rgba(245, 158, 11, 0.26)',
    secondaryGlow: 'rgba(37, 211, 102, 0.14)',
  },
  {
    id: 'groups',
    label: 'Groups & Communities',
    title: 'Bring every circle into one room',
    description:
      'Build active group chats and communities with live call notifications so members can jump right into a voice or video call anytime.',
    highlights: ['Join Now call alerts', 'Pinned updates', 'Shared media'],
    durationMs: 5600,
    accentGlow: 'rgba(34, 197, 94, 0.28)',
    secondaryGlow: 'rgba(250, 204, 21, 0.12)',
  },
  {
    id: 'privacy',
    label: 'Built for Everywhere',
    title: 'Private by default, ready on every device',
    description:
      'Sign in smoothly from any phone, browser, or desktop app with Google, Email, or QR code account linking. Protect chats with a PIN lock and keep avatars cached offline.',
    highlights: ['Any-browser sign-in', 'PIN app lock', 'Offline avatar cache'],
    durationMs: 5600,
    accentGlow: 'rgba(37, 211, 102, 0.28)',
    secondaryGlow: 'rgba(16, 185, 129, 0.16)',
  },
];

interface WelcomeScreenProps {
  onComplete: () => void;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({ onComplete }) => {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [holding, setHolding] = useState(false);
  const [cycleKey, setCycleKey] = useState(0);

  const activeSlide = SLIDES[index];
  const isLastSlide = index === SLIDES.length - 1;
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const remainingRef = useRef<number>(activeSlide.durationMs);
  const startedAtRef = useRef<number>(Date.now());
  const isPaused = paused || holding;

  const goTo = useCallback((nextIndex: number) => {
    const wrapped = (nextIndex + SLIDES.length) % SLIDES.length;
    remainingRef.current = SLIDES[wrapped].durationMs;
    startedAtRef.current = Date.now();
    setIndex(wrapped);
    setCycleKey((k) => k + 1);
  }, []);

  const handleNext = useCallback(() => goTo(index + 1), [goTo, index]);
  const handlePrev = useCallback(() => goTo(index - 1), [goTo, index]);

  // Pause-aware JS timer guarantees reliable auto-advance even offline and under reduced-motion.
  useEffect(() => {
    if (isPaused) {
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(120, remainingRef.current - elapsed);
      return;
    }
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      goTo(index + 1);
    }, remainingRef.current);
    return () => window.clearTimeout(timer);
  }, [index, isPaused, cycleKey, goTo]);

  // Keyboard navigation for desktop accessibility.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === ' ') {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === 'Escape') {
        onComplete();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev, onComplete]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    setHolding(true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setHolding(false);
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) handleNext();
      else handlePrev();
    }
  };

  const formattedIndex = `${String(index + 1).padStart(2, '0')} / ${String(SLIDES.length).padStart(2, '0')}`;

  return (
    <div
      className="relative min-h-[100dvh] h-[100dvh] w-full bg-[#060706] text-white overflow-hidden select-none"
      onMouseEnter={() => setHolding(true)}
      onMouseLeave={() => setHolding(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => setHolding(false)}
    >
      {/* Full-viewport atmospheric studio background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.14]"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.24) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0 transition-colors duration-700"
        style={{
          background: `radial-gradient(ellipse 68% 58% at 50% 42%, ${activeSlide.accentGlow} 0%, ${activeSlide.secondaryGlow} 42%, transparent 74%)`,
        }}
      />

      {/* Full-stage live animated phone behind the overlaid text */}
      <div className="absolute inset-0 z-10 flex items-center justify-center pb-24 sm:pb-20 lg:pb-12 overflow-visible">
        <div className="relative scale-[0.94] sm:scale-[1.04] lg:scale-[1.12] origin-center">
          <WelcomePhoneShowcase
            key={`${activeSlide.id}-${cycleKey}`}
            slideId={activeSlide.id}
            paused={isPaused}
          />
        </div>
      </div>

      {/* Measured contrast scrims so overlaid text stays razor sharp over the animation */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-28 z-20 bg-gradient-to-b from-[#060706]/85 via-[#060706]/35 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[56%] sm:h-[52%] lg:h-[50%] z-20 bg-gradient-to-t from-[#060706] via-[#060706]/86 to-transparent" />

      {/* Invisible mobile tap zones */}
      <button
        type="button"
        onClick={handlePrev}
        aria-label="Previous slide"
        className="lg:hidden absolute left-0 top-20 bottom-64 w-[24%] z-20 focus:outline-none"
      />
      <button
        type="button"
        onClick={handleNext}
        aria-label="Next slide"
        className="lg:hidden absolute right-0 top-20 bottom-64 w-[24%] z-20 focus:outline-none"
      />

      {/* Foreground Overlaid UI: Top Progress + Brand + Bottom Copy & CTA */}
      <div className="relative z-30 flex flex-col justify-between h-full w-full max-w-[1200px] mx-auto px-6 pt-5 pb-7 sm:px-10 sm:py-8 lg:px-12 lg:py-9 pointer-events-none">
        {/* Top Bar overlay */}
        <div className="space-y-3.5 pointer-events-auto">
          <div
            className="grid grid-cols-5 gap-1.5"
            role="tablist"
            aria-label="Welcome feature slides"
          >
            {SLIDES.map((slide, i) => {
              const isPast = i < index;
              const isCurrent = i === index;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`View slide ${i + 1}: ${slide.label}`}
                  onClick={() => goTo(i)}
                  className="group relative py-2 -my-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366] rounded-full"
                >
                  <span className="block h-[3px] w-full rounded-full bg-white/25 overflow-hidden">
                    {isPast && <span className="block h-full w-full bg-white" />}
                    {isCurrent && (
                      <span
                        key={`${slide.id}-${cycleKey}`}
                        className="block h-full w-full bg-[#25d366] origin-left anim-welcome-progress"
                        style={{
                          animationDuration: `${slide.durationMs}ms`,
                          animationPlayState: isPaused ? 'paused' : 'running',
                        }}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={vibechatLogo}
                alt="VibeChat logo"
                className="w-8 h-8 rounded-[10px] object-cover shrink-0 border border-white/[0.14]"
              />
              <span className="text-[16px] font-semibold tracking-[-0.02em] text-white whitespace-nowrap shrink-0 drop-shadow">
                VibeChat
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? 'Resume slideshow' : 'Pause slideshow'}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/30 backdrop-blur-md text-zinc-100 hover:bg-white/[0.16] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
              >
                {paused ? <Play className="w-4 h-4 fill-current" /> : <Pause className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={onComplete}
                className="min-h-[44px] px-4 rounded-full bg-black/30 backdrop-blur-md text-[13.5px] font-medium text-zinc-100 hover:bg-white/[0.16] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
              >
                Skip
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Text & Actions Overlaid Directly Over the Animation */}
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5 lg:gap-10 pointer-events-auto">
          <div
            key={`${activeSlide.id}-copy`}
            className="anim-welcome-copy max-w-[540px] space-y-2.5"
          >
            <div className="flex items-center gap-2.5 text-[13px] font-medium text-zinc-200 tracking-[0.01em] drop-shadow">
              <span className="text-[#4ade80]">{activeSlide.label}</span>
              <span aria-hidden="true" className="text-zinc-500">·</span>
              <span className="tabular-nums text-zinc-300">{formattedIndex}</span>
            </div>

            <h1
              className="text-[28px] sm:text-[36px] lg:text-[42px] font-semibold leading-[1.08] tracking-[-0.03em] text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.85)]"
              style={{ textWrap: 'balance' }}
            >
              {activeSlide.title}
            </h1>

            <p className="text-[14px] sm:text-[15px] text-zinc-200/95 leading-[1.55] max-w-[48ch] drop-shadow-[0_2px_14px_rgba(0,0,0,0.85)]">
              {activeSlide.description}
            </p>

            {/* Clean unboxed inline metadata */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[12.5px] sm:text-[13px] text-zinc-300/90">
              {activeSlide.highlights.map((item, idx) => (
                <React.Fragment key={item}>
                  {idx > 0 && <span aria-hidden="true" className="text-zinc-500">·</span>}
                  <span className="whitespace-nowrap">{item}</span>
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* Primary CTA + Prev/Next controls overlaid at bottom right */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Previous slide"
              className="hidden lg:flex w-12 h-12 rounded-full bg-black/45 backdrop-blur-md border border-white/[0.16] text-white hover:bg-white/[0.16] items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onComplete}
              className="flex-1 lg:flex-none lg:min-w-[208px] h-12 px-7 rounded-full bg-white hover:bg-zinc-100 active:scale-[0.985] text-[#070807] font-semibold text-[15px] flex items-center justify-center gap-2 transition-all shadow-[0_14px_38px_rgba(0,0,0,0.65)] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
            >
              <span>{isLastSlide ? 'Get started' : 'Continue to sign in'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleNext}
              aria-label="Next feature slide"
              className="h-12 w-12 rounded-full bg-white/[0.14] hover:bg-white/[0.22] backdrop-blur-md border border-white/[0.18] text-white flex items-center justify-center transition-colors shrink-0 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
