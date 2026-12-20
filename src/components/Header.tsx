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
import { useResolvedMedia } from '../lib/useResolvedMedia';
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
  const { url: resolvedAvatar, isVideo } = useResolvedMedia(profileAvatar);

  useEffect(() => {
    setImgFailed(false);
  }, [profileAvatar, resolvedAvatar]);

  const p = Math.min(1, Math.max(0, scrollProgress));
  // Snappy ease-out curve so swiping up immediately shrinks the pic header fast
  const fastP = 1 - Math.pow(1 - p, 2.35);
  const safeWidth = Math.max(300, containerWidth);

  const clipTop = ICON_TOP * fastP * 0.85;
  const clipLeft = COLLAPSED_AVATAR_LEFT * Math.pow(fastP, 1.15);
  const clipRight = Math.max(0, safeWidth - (COLLAPSED_AVATAR_LEFT + ICON_SIZE)) * Math.pow(fastP, 1.15);
  const clipBottom = Math.max(0, HERO_HEIGHT - (ICON_TOP + ICON_SIZE)) * Math.pow(fastP, 0.92);
  const clipRadius = 48 * fastP;

  const imgScale = 1 - 0.22 * fastP;
  const imgTranslateY = -36 * fastP;
  const layerOpacity = Math.max(0, 1 - Math.max(0, (fastP - 0.32) / 0.44));

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 right-0 z-10 overflow-hidden will-change-[clip-path,opacity]"
      style={{
        height: `${HERO_HEIGHT}px`,
        opacity: layerOpacity,
        clipPath:
          fastP > 0.004
            ? `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px round ${clipRadius}px)`
            : 'none',
        WebkitClipPath:
          fastP > 0.004
            ? `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px round ${clipRadius}px)`
            : 'none',
      }}
    >
      {/* Pic header media with downward transparent fade */}
      <div
        className="w-full h-full will-change-transform"
        style={{
          transformOrigin: '50% 22%',
          transform: `translate3d(0, ${imgTranslateY}px, 0) scale(${imgScale})`,
          maskImage:
            'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.95) 36%, rgba(0,0,0,0.52) 68%, rgba(0,0,0,0.14) 88%, rgba(0,0,0,0) 100%)',
          WebkitMaskImage:
            'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.95) 36%, rgba(0,0,0,0.52) 68%, rgba(0,0,0,0.14) 88%, rgba(0,0,0,0) 100%)',
        }}
      >
        {imgFailed || !resolvedAvatar ? (
          <div className="w-full h-full bg-gradient-to-br from-zinc-400 via-zinc-500 to-zinc-800 flex items-center justify-center">
            <span className="text-6xl font-semibold text-white/90">
              {profileName.slice(0, 1).toUpperCase()}
            </span>
          </div>
        ) : isVideo ? (
          <video
            key={resolvedAvatar}
            src={resolvedAvatar}
            autoPlay
            muted
            loop
            playsInline
            preload="auto"
            disablePictureInPicture
            style={profileFrame ? frameStyle(profileFrame) : undefined}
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
  const { url: resolvedAvatar, isVideo } = useResolvedMedia(profileAvatar);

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

  // Fast background scrim appearance on swipe-up
  const barBackdropOpacity = Math.min(1, Math.pow(p, 0.62) * 1.45);
  const compactTitleOpacity = Math.min(1, Math.max(0, (fastP - 0.48) / 0.34));

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 right-0 z-30"
      style={{ height: `${BAR_HEIGHT}px` }}
    >
      {/* Fast transparent fade backdrop on swipe-up */}
      <div
        className="pointer-events-none absolute top-0 left-0 right-0 transition-opacity duration-100 ease-out"
        style={{
          height: '96px',
          opacity: barBackdropOpacity,
          background:
            'linear-gradient(180deg, rgba(12,13,12,0.52) 0%, rgba(12,13,12,0.24) 52%, rgba(12,13,12,0) 100%)',
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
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
          {imgFailed || !resolvedAvatar ? (
            <div className="w-full h-full bg-zinc-600 flex items-center justify-center text-white text-sm font-semibold">
              {profileName.slice(0, 1).toUpperCase()}
            </div>
          ) : isVideo ? (
            <video
              key={resolvedAvatar}
              src={resolvedAvatar}
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              disablePictureInPicture
              style={profileFrame ? frameStyle(profileFrame) : undefined}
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
            className="w-10 h-10 rounded-full flex items-center justify-center transition-all duration-150 active:scale-90 backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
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
            <div className="anim-pop-in origin-top-left absolute left-0 top-12 w-60 rounded-2xl bg-[#191a19]/96 border border-white/[0.1] shadow-2xl backdrop-blur-2xl overflow-hidden py-1.5 z-50">
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.06]">
                <img
                  src={TALKZONE_LOGO_URL}
                  alt="ChatHub logo"
                  className="w-8 h-8 rounded-lg object-cover bg-black shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-white truncate">
                    ChatHub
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
                <span>About ChatHub & logo</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenCamera}
            aria-label="Open camera"
            className="w-10 h-10 rounded-full flex items-center justify-center transition-all duration-150 active:scale-90 backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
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
            className="w-10 h-10 rounded-full bg-white hover:bg-zinc-100 active:scale-90 text-[#0e0f0e] flex items-center justify-center shadow-[0_6px_20px_rgba(0,0,0,0.3)] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
          >
            <Plus className="w-5 h-5 stroke-[2.2]" />
          </button>
        </div>
      </div>
    </div>
  );
};
