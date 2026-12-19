import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  Plus,
  MoreHorizontal,
  Bell,
  BellOff,
  UserCircle,
  Send,
  Info,
} from 'lucide-react';
import { TALKZONE_LOGO_URL } from '../data';
import { isVideoMedia } from '../lib/media';
import { frameStyle, type AvatarFrame } from '../lib/appearance';

export const HERO_HEIGHT = 304;
const BAR_HEIGHT = 68;
const ICON_SIZE = 40;
const ICON_TOP = 14;
const MENU_LEFT = 16;
const COLLAPSED_AVATAR_LEFT = MENU_LEFT + ICON_SIZE + 10; // 66px

interface HeroBackdropProps {
  scrollProgress: number;
  containerWidth: number;
  profileAvatar: string;
  profileName: string;
  profileFrame?: AvatarFrame;
  hasCustomAppBg?: boolean;
}

/**
 * Layer z-10: Full-bleed profile portrait behind the headline & translucent search bar.
 * As the user scrolls down, it gently shrinks and fades toward the top-bar circle slot.
 */
export const HeroBackdrop: React.FC<HeroBackdropProps> = ({
  scrollProgress,
  containerWidth,
  profileAvatar,
  profileName,
  profileFrame,
  hasCustomAppBg = false,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [profileAvatar]);

  const p = Math.min(1, Math.max(0, scrollProgress));
  const safeWidth = Math.max(300, containerWidth);

  const clipTop = ICON_TOP * p * 0.85;
  const clipLeft = COLLAPSED_AVATAR_LEFT * Math.pow(p, 1.35);
  const clipRight = Math.max(0, safeWidth - (COLLAPSED_AVATAR_LEFT + ICON_SIZE)) * Math.pow(p, 1.35);
  const clipBottom = Math.max(0, HERO_HEIGHT - (ICON_TOP + ICON_SIZE)) * Math.pow(p, 1.05);
  const clipRadius = 48 * p;

  const imgScale = 1 - 0.14 * p;
  const imgTranslateY = -28 * p;
  const layerOpacity = Math.max(0, 1 - Math.max(0, (p - 0.42) / 0.48));

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 right-0 z-10 overflow-hidden"
      style={{
        height: `${HERO_HEIGHT}px`,
        opacity: layerOpacity,
        clipPath:
          p > 0.005
            ? `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px round ${clipRadius}px)`
            : 'none',
        WebkitClipPath:
          p > 0.005
            ? `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px round ${clipRadius}px)`
            : 'none',
      }}
    >
      <div
        className="w-full h-full will-change-transform"
        style={{
          transformOrigin: '50% 24%',
          transform: `translate3d(0, ${imgTranslateY}px, 0) scale(${imgScale})`,
        }}
      >
        {imgFailed ? (
          <div className="w-full h-full bg-gradient-to-br from-zinc-400 via-zinc-500 to-zinc-800 flex items-center justify-center">
            <span className="text-6xl font-semibold text-white/90">
              {profileName.slice(0, 1).toUpperCase()}
            </span>
          </div>
        ) : isVideoMedia(profileAvatar) ? (
          <video
            src={profileAvatar}
            autoPlay
            muted
            loop
            playsInline
            style={profileFrame ? frameStyle(profileFrame) : undefined}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-[50%_20%] select-none"
          />
        ) : (
          <img
            src={profileAvatar}
            alt={`${profileName} profile picture`}
            referrerPolicy="no-referrer"
            style={profileFrame ? frameStyle(profileFrame) : undefined}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-[50%_18%] select-none"
          />
        )}
      </div>

      {/* Measured gradient scrim fading portrait softly into dark obsidian or custom UI background */}
      <div
        className="absolute inset-0"
        style={{
          background: hasCustomAppBg
            ? 'linear-gradient(180deg, rgba(12,13,12,0.08) 0%, rgba(12,13,12,0.0) 35%, rgba(12,13,12,0.22) 65%, rgba(12,13,12,0.42) 88%, rgba(12,13,12,0.0) 100%)'
            : 'linear-gradient(180deg, rgba(12,13,12,0.10) 0%, rgba(12,13,12,0.0) 30%, rgba(12,13,12,0.34) 58%, rgba(12,13,12,0.86) 84%, rgba(12,13,12,1) 100%)',
        }}
      />
    </div>
  );
};

interface TopActionBarProps {
  scrollProgress: number;
  profileAvatar: string;
  profileName: string;
  unreadCount: number;
  isOnline?: boolean;
  profileFrame?: AvatarFrame;
  onNewChat: () => void;
  onOpenCamera: () => void;
  onOpenProfile: () => void;
  onOpenLogo: () => void;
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
  scrollProgress,
  profileAvatar,
  profileName,
  unreadCount,
  isOnline = true,
  profileFrame,
  onNewChat,
  onOpenCamera,
  onOpenProfile,
  onOpenLogo,
  pushEnabled,
  onTogglePush,
  onTestNotification,
  onScrollToTop,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImgFailed(false);
  }, [profileAvatar]);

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

  // Progress for circular avatar settling right beside the ··· button
  const avatarT = Math.min(1, Math.max(0, (p - 0.28) / 0.58));
  const easedAvatar = 1 - Math.pow(1 - avatarT, 3);
  const avatarScale = 2.05 - 1.05 * easedAvatar;
  const avatarTranslateX = 48 * (1 - easedAvatar);
  const avatarTranslateY = 34 * (1 - easedAvatar);
  const avatarOpacity = Math.min(1, Math.max(0, (p - 0.28) / 0.34));

  const barBackdropOpacity = Math.min(1, Math.max(0, (p - 0.42) / 0.38));
  const compactTitleOpacity = Math.min(1, Math.max(0, (p - 0.68) / 0.28));

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 right-0 z-30"
      style={{ height: `${BAR_HEIGHT}px` }}
    >
      {/* Soft light transparent fade (no solid background or hard border) */}
      <div
        className="pointer-events-none absolute top-0 left-0 right-0"
        style={{
          height: '96px',
          opacity: barBackdropOpacity,
          background:
            'linear-gradient(180deg, rgba(12,13,12,0.46) 0%, rgba(12,13,12,0.2) 52%, rgba(12,13,12,0) 100%)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          maskImage:
            'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.45) 55%, rgba(0,0,0,0) 100%)',
          WebkitMaskImage:
            'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.45) 55%, rgba(0,0,0,0) 100%)',
        }}
      />

      {/* Resizing circular profile picture avatar right next to the top icons */}
      <button
        type="button"
        onClick={onOpenProfile}
        aria-label="Open profile settings"
        className="absolute rounded-full overflow-visible will-change-[transform,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
        style={{
          top: `${ICON_TOP}px`,
          left: `${COLLAPSED_AVATAR_LEFT}px`,
          width: `${ICON_SIZE}px`,
          height: `${ICON_SIZE}px`,
          opacity: avatarOpacity,
          pointerEvents: p > 0.5 ? 'auto' : 'none',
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
          {imgFailed ? (
            <div className="w-full h-full bg-zinc-600 flex items-center justify-center text-white text-sm font-semibold">
              {profileName.slice(0, 1).toUpperCase()}
            </div>
          ) : isVideoMedia(profileAvatar) ? (
            <video
              src={profileAvatar}
              autoPlay
              muted
              loop
              playsInline
              style={profileFrame ? frameStyle(profileFrame) : undefined}
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <img
              src={profileAvatar}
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

      {/* Top circular icons: More (left), Camera & Solid White Plus (right) */}
      <div
        className="pointer-events-auto absolute inset-0 flex items-center justify-between px-4"
        style={{ height: `${BAR_HEIGHT}px` }}
      >
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="More options"
            className="w-10 h-10 rounded-full flex items-center justify-center transition-colors duration-200 backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
            style={{
              backgroundColor:
                p < 0.5
                  ? `rgba(255, 255, 255, ${0.28 - p * 0.18})`
                  : 'rgba(255, 255, 255, 0.12)',
              border: '1px solid rgba(255,255,255,0.16)',
            }}
          >
            <MoreHorizontal className="w-5 h-5 text-white" />
          </button>

          {menuOpen && (
            <div className="absolute left-0 top-12 w-60 rounded-2xl bg-[#191a19]/96 border border-white/[0.1] shadow-2xl backdrop-blur-2xl overflow-hidden py-1.5 z-50">
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.06]">
                <img
                  src={TALKZONE_LOGO_URL}
                  alt="TalkZone logo"
                  className="w-8 h-8 rounded-lg object-cover bg-black shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-white truncate">
                    TalkZone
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
                <span>About TalkZone & logo</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenCamera}
            aria-label="Open camera"
            className="w-10 h-10 rounded-full flex items-center justify-center transition-colors duration-200 backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
            style={{
              backgroundColor:
                p < 0.5
                  ? `rgba(255, 255, 255, ${0.28 - p * 0.18})`
                  : 'rgba(255, 255, 255, 0.12)',
              border: '1px solid rgba(255,255,255,0.16)',
            }}
          >
            <Camera className="w-[18px] h-[18px] text-white" />
          </button>

          <button
            type="button"
            onClick={onNewChat}
            aria-label="New chat"
            className="w-10 h-10 rounded-full bg-white hover:bg-zinc-100 active:scale-95 text-[#0e0f0e] flex items-center justify-center shadow-[0_6px_20px_rgba(0,0,0,0.3)] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
          >
            <Plus className="w-5 h-5 stroke-[2.2]" />
          </button>
        </div>
      </div>
    </div>
  );
};
