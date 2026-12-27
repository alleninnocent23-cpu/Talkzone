import React, { useState, useRef, useEffect } from 'react';
import {
  ShoppingBag,
  Plus,
  MoreHorizontal,
  Bell,
  BellOff,
  UserCircle,
  Users,
  Send,
  Info,
} from 'lucide-react';
import { TALKZONE_LOGO_URL } from '../data';
import { useResolvedMedia } from '../lib/useResolvedMedia';
import { frameStyle, type AvatarFrame } from '../lib/appearance';

export const HERO_HEIGHT = 304;
const BAR_HEIGHT = 68;
const ICON_SIZE = 40;
const ICON_TOP = 14;
const MENU_LEFT = 16;
const COLLAPSED_AVATAR_LEFT = MENU_LEFT + ICON_SIZE + 10; // 66px

export interface HeaderScrollRefs {
  heroOuterRef: React.RefObject<HTMLDivElement | null>;
  topAvatarRef: React.RefObject<HTMLButtonElement | null>;
  topTitleRef: React.RefObject<HTMLButtonElement | null>;
}

/**
 * Pure GPU-composited scroll sync (no clip-path, no React re-renders).
 */
export function applyHeaderScroll(
  rawProgress: number,
  refs: HeaderScrollRefs,
  skipHero = false
): void {
  const p = Math.min(1, Math.max(0, rawProgress));
  const fastP = 1 - Math.pow(1 - p, 2.25);

  if (!skipHero && refs.heroOuterRef.current) {
    const heroScale = 1 - 0.16 * fastP;
    const heroTranslateY = -56 * fastP;
    const heroOpacity = Math.max(0, 1 - fastP * 1.18);
    refs.heroOuterRef.current.style.opacity = String(heroOpacity);
    refs.heroOuterRef.current.style.transform = `translate3d(0, ${heroTranslateY}px, 0) scale(${heroScale})`;
  }

  const avatarT = Math.min(1, Math.max(0, (fastP - 0.14) / 0.54));
  const easedAvatar = 1 - Math.pow(1 - avatarT, 3);
  const avatarScale = 1.95 - 0.95 * easedAvatar;
  const avatarTranslateX = 40 * (1 - easedAvatar);
  const avatarTranslateY = 28 * (1 - easedAvatar);
  const avatarOpacity = Math.min(1, Math.max(0, (fastP - 0.14) / 0.28));

  if (refs.topAvatarRef.current) {
    refs.topAvatarRef.current.style.opacity = String(avatarOpacity);
    refs.topAvatarRef.current.style.pointerEvents = fastP > 0.38 ? 'auto' : 'none';
    refs.topAvatarRef.current.style.transform = `translate3d(${avatarTranslateX}px, ${avatarTranslateY}px, 0) scale(${avatarScale})`;
  }

  const compactTitleOpacity = Math.min(1, Math.max(0, (fastP - 0.48) / 0.34));
  if (refs.topTitleRef.current) {
    refs.topTitleRef.current.style.opacity = String(compactTitleOpacity);
    refs.topTitleRef.current.style.pointerEvents = p > 0.7 ? 'auto' : 'none';
    refs.topTitleRef.current.style.transform = `translate3d(0, ${(1 - compactTitleOpacity) * 8}px, 0)`;
  }
}

interface HeroBackdropProps {
  scrollProgress?: number;
  outerRef?: React.RefObject<HTMLDivElement | null>;
  profileAvatar: string;
  profileName: string;
  profileFrame?: AvatarFrame;
  hasCustomAppBg?: boolean;
}

/**
 * Layer z-10: Full-bleed profile portrait behind the headline & translucent search bar.
 * Uses pure GPU transform + opacity (zero clip-path rasterization) for 120fps scroll smoothness.
 */
export const HeroBackdrop: React.FC<HeroBackdropProps> = ({
  scrollProgress = 0,
  outerRef,
  profileAvatar,
  profileName,
  profileFrame,
  hasCustomAppBg = false,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const { url: resolvedAvatar, isVideo, poster, savePoster } = useResolvedMedia(profileAvatar, {
    cacheOffline: true,
  });

  useEffect(() => {
    setImgFailed(false);
  }, [profileAvatar, resolvedAvatar]);

  const p = Math.min(1, Math.max(0, scrollProgress));
  const fastP = 1 - Math.pow(1 - p, 2.25);
  const heroScale = 1 - 0.16 * fastP;
  const heroTranslateY = -56 * fastP;
  const heroOpacity = Math.max(0, 1 - fastP * 1.18);

  return (
    <div
      ref={outerRef}
      className="tz-hero-backdrop pointer-events-none absolute top-0 left-0 right-0 z-10 overflow-hidden will-change-[transform,opacity]"
      style={{
        height: `${HERO_HEIGHT}px`,
        transformOrigin: '50% 18%',
        opacity: heroOpacity,
        transform: `translate3d(0, ${heroTranslateY}px, 0) scale(${heroScale})`,
      }}
    >
      {/* Pic header media with downward transparent fade */}
      <div
        className="w-full h-full"
        style={{
          maskImage:
            'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.95) 36%, rgba(0,0,0,0.52) 68%, rgba(0,0,0,0.14) 88%, rgba(0,0,0,0) 100%)',
          WebkitMaskImage:
            'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.95) 36%, rgba(0,0,0,0.52) 68%, rgba(0,0,0,0.14) 88%, rgba(0,0,0,0) 100%)',
        }}
      >
        {(imgFailed || !resolvedAvatar) && !poster ? (
          <div className="w-full h-full bg-gradient-to-br from-zinc-400 via-zinc-500 to-zinc-800 flex items-center justify-center">
            <span className="text-6xl font-semibold text-white/90">
              {profileName.slice(0, 1).toUpperCase()}
            </span>
          </div>
        ) : (imgFailed || !resolvedAvatar) && poster ? (
          <img
            src={poster}
            alt={`${profileName} profile picture`}
            style={profileFrame ? frameStyle(profileFrame) : undefined}
            className="w-full h-full object-cover object-[50%_18%] select-none"
          />
        ) : isVideo ? (
          <video
            key={resolvedAvatar}
            src={resolvedAvatar}
            poster={poster || undefined}
            autoPlay
            muted
            loop
            playsInline
            preload="auto"
            disablePictureInPicture
            style={profileFrame ? frameStyle(profileFrame) : undefined}
            onLoadedData={(e) => {
              savePoster(e.currentTarget);
              e.currentTarget.play().catch(() => {});
            }}
            onCanPlay={(e) => {
              e.currentTarget.play().catch(() => {});
            }}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-[50%_20%] select-none"
          />
        ) : (
          <img
            src={resolvedAvatar}
            alt={`${profileName} profile picture`}
            referrerPolicy="no-referrer"
            style={profileFrame ? frameStyle(profileFrame) : undefined}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-[50%_18%] select-none"
          />
        )}
      </div>

      {/* Measured transparent fade scrim preserving crisp white headline contrast */}
      <div
        className="absolute inset-0"
        style={{
          background: hasCustomAppBg
            ? 'linear-gradient(180deg, rgba(12,13,12,0.06) 0%, rgba(12,13,12,0) 34%, rgba(12,13,12,0.28) 64%, rgba(12,13,12,0.12) 86%, rgba(12,13,12,0) 100%)'
            : 'linear-gradient(180deg, rgba(12,13,12,0.08) 0%, rgba(12,13,12,0) 30%, rgba(12,13,12,0.34) 58%, rgba(12,13,12,0.44) 80%, rgba(12,13,12,0) 100%)',
        }}
      />
    </div>
  );
};

interface TopActionBarProps {
  scrollProgress?: number;
  avatarRef?: React.RefObject<HTMLButtonElement | null>;
  titleRef?: React.RefObject<HTMLButtonElement | null>;
  profileAvatar: string;
  profileName: string;
  unreadCount: number;
  isOnline?: boolean;
  profileFrame?: AvatarFrame;
  onNewChat: () => void;
  onOpenStore: () => void;
  onOpenProfile: () => void;
  onOpenLogo: () => void;
  savedAccountsCount?: number;
  onOpenAccountSwitcher?: () => void;
  pushEnabled: boolean;
  onTogglePush: () => void;
  onTestNotification: () => void;
  onScrollToTop: () => void;
}

/**
 * Layer z-30: Sticky top icon row.
 * As the user scrolls down, the profile photo scales down and glides into a crisp 40px
 * circular avatar matching the exact size & styling of the top action icons.
 */
export const TopActionBar: React.FC<TopActionBarProps> = ({
  scrollProgress = 0,
  avatarRef,
  titleRef,
  profileAvatar,
  profileName,
  unreadCount,
  isOnline = true,
  profileFrame,
  onNewChat,
  onOpenStore,
  onOpenProfile,
  onOpenLogo,
  savedAccountsCount = 1,
  onOpenAccountSwitcher,
  pushEnabled,
  onTogglePush,
  onTestNotification,
  onScrollToTop,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { url: resolvedAvatar, isVideo, poster, savePoster } = useResolvedMedia(profileAvatar, {
    cacheOffline: true,
  });

  useEffect(() => {
    setImgFailed(false);
  }, [profileAvatar, resolvedAvatar]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const p = Math.min(1, Math.max(0, scrollProgress));
  const fastP = 1 - Math.pow(1 - p, 2.25);

  // Fast-settling circular avatar gliding right beside the ··· button
  const avatarT = Math.min(1, Math.max(0, (fastP - 0.14) / 0.54));
  const easedAvatar = 1 - Math.pow(1 - avatarT, 3);
  const avatarScale = 1.95 - 0.95 * easedAvatar;
  const avatarTranslateX = 40 * (1 - easedAvatar);
  const avatarTranslateY = 28 * (1 - easedAvatar);
  const avatarOpacity = Math.min(1, Math.max(0, (fastP - 0.14) / 0.28));

  const compactTitleOpacity = Math.min(1, Math.max(0, (fastP - 0.48) / 0.34));

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 right-0 z-50"
      style={{ height: `${BAR_HEIGHT}px` }}
    >

      {/* Resizing circular profile picture avatar right next to the top icons */}
      <button
        ref={avatarRef}
        type="button"
        onClick={onOpenProfile}
        aria-label="Open profile settings"
        className="absolute rounded-full overflow-visible will-change-[transform,opacity] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
        style={{
          top: `${ICON_TOP}px`,
          left: `${COLLAPSED_AVATAR_LEFT}px`,
          width: `${ICON_SIZE}px`,
          height: `${ICON_SIZE}px`,
          opacity: avatarOpacity,
          pointerEvents: fastP > 0.38 ? 'auto' : 'none',
          transform: `translate3d(${avatarTranslateX}px, ${avatarTranslateY}px, 0) scale(${avatarScale})`,
        }}
      >
        <div
          className="w-full h-full rounded-full overflow-hidden"
          style={{
            border: '1.5px solid rgba(255,255,255,0.28)',
            boxShadow: '0 4px 18px rgba(0,0,0,0.45)',
          }}
        >
          {(imgFailed || !resolvedAvatar) && !poster ? (
            <div className="w-full h-full bg-zinc-600 flex items-center justify-center text-white text-sm font-semibold">
              {profileName.slice(0, 1).toUpperCase()}
            </div>
          ) : (imgFailed || !resolvedAvatar) && poster ? (
            <img
              src={poster}
              alt={profileName}
              style={profileFrame ? frameStyle(profileFrame) : undefined}
              className="w-full h-full object-cover object-[50%_18%] scale-[1.08]"
            />
          ) : isVideo ? (
            <video
              key={resolvedAvatar}
              src={resolvedAvatar}
              poster={poster || undefined}
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              disablePictureInPicture
              style={profileFrame ? frameStyle(profileFrame) : undefined}
              onLoadedData={(e) => {
                savePoster(e.currentTarget);
                e.currentTarget.play().catch(() => {});
              }}
              onCanPlay={(e) => {
                e.currentTarget.play().catch(() => {});
              }}
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <img
              src={resolvedAvatar}
              alt={profileName}
              referrerPolicy="no-referrer"
              style={profileFrame ? frameStyle(profileFrame) : undefined}
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-[50%_18%] scale-[1.08]"
            />
          )}
        </div>
        {isOnline && (
          <span
            aria-label="Online"
            className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#25d366] ring-2 ring-[#0c0d0c]"
          />
        )}
      </button>

      {/* Compact "Chats" title sliding beside the collapsed circular avatar */}
      <button
        ref={titleRef}
        type="button"
        onClick={onScrollToTop}
        className="absolute flex items-center gap-2 will-change-[opacity,transform]"
        style={{
          top: `${ICON_TOP}px`,
          left: `${COLLAPSED_AVATAR_LEFT + ICON_SIZE + 12}px`,
          height: `${ICON_SIZE}px`,
          opacity: compactTitleOpacity,
          pointerEvents: p > 0.7 ? 'auto' : 'none',
          transform: `translate3d(0, ${(1 - compactTitleOpacity) * 8}px, 0)`,
        }}
      >
        <span className="text-[17px] font-semibold tracking-tight text-white">
          Chats
        </span>
        {unreadCount > 0 && (
          <span className="text-xs font-semibold text-[#25d366] tabular-nums">
            {unreadCount}
          </span>
        )}
      </button>

      {/* Top circular icons: More (left), Store & Solid White Plus (right) */}
      <div
        className="pointer-events-auto absolute inset-0 flex items-center justify-between px-4"
        style={{ height: `${BAR_HEIGHT}px` }}
      >
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="More options"
            className="w-10 h-10 rounded-full liquid-glass-btn flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
          >
            <MoreHorizontal className="w-5 h-5 text-white" />
          </button>

          {menuOpen && (
            <div className="anim-pop-in origin-top-left absolute left-0 top-12 w-60 rounded-2xl liquid-glass-menu overflow-hidden py-1.5 z-[70]">
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.06]">
                <img
                  src={TALKZONE_LOGO_URL}
                  alt="VibeChat logo"
                  className="w-8 h-8 rounded-lg object-cover bg-black shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-white truncate">
                    VibeChat
                  </p>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {pushEnabled ? 'Push alerts on' : 'Push alerts off'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onTogglePush();
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 text-[13px] text-zinc-100 hover:bg-white/[0.06] transition-colors text-left"
              >
                {pushEnabled ? (
                  <BellOff className="w-4 h-4 text-zinc-400 shrink-0" />
                ) : (
                  <Bell className="w-4 h-4 text-[#25d366] shrink-0" />
                )}
                <span>
                  {pushEnabled ? 'Mute push notifications' : 'Enable push notifications'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onTestNotification();
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 text-[13px] text-zinc-100 hover:bg-white/[0.06] transition-colors text-left"
              >
                <Send className="w-4 h-4 text-[#25d366] shrink-0" />
                <span>Send test notification</span>
              </button>

              {onOpenAccountSwitcher && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAccountSwitcher();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-[13px] text-zinc-100 hover:bg-white/[0.06] transition-colors text-left"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Users className="w-4 h-4 text-[#25d366] shrink-0" />
                    <span className="truncate">Switch account</span>
                  </span>
                  {savedAccountsCount > 1 && (
                    <span className="text-[11px] font-semibold text-[#25d366] tabular-nums shrink-0">
                      {savedAccountsCount}/4
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onOpenProfile();
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 text-[13px] text-zinc-100 hover:bg-white/[0.06] transition-colors text-left"
              >
                <UserCircle className="w-4 h-4 text-zinc-300 shrink-0" />
                <span>Change profile photo</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onOpenLogo();
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 text-[13px] text-zinc-100 hover:bg-white/[0.06] transition-colors text-left"
              >
                <Info className="w-4 h-4 text-zinc-300 shrink-0" />
                <span>About VibeChat & logo</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenStore}
            aria-label="Open VibeChat Store"
            title="VibeChat Store"
            className="w-10 h-10 rounded-full liquid-glass-btn flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
          >
            <ShoppingBag className="w-[18px] h-[18px] text-white" />
          </button>

          <button
            type="button"
            onClick={onNewChat}
            aria-label="New chat"
            className="w-10 h-10 rounded-full liquid-glass-active text-[#0e0f0e] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
          >
            <Plus className="w-5 h-5 stroke-[2.2]" />
          </button>
        </div>
      </div>
    </div>
  );
};
