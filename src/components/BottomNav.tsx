import React from 'react';
import { Phone, Radio, MessageCircle, Users, Settings } from 'lucide-react';
import { TALKZONE_LOGO_URL } from '../data';
import { Avatar } from './Avatar';

export type NavTab = 'calls' | 'updates' | 'chats' | 'communities' | 'settings';

interface BottomNavProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  callBadgeCount?: number;
  unreadChatCount?: number;
}

interface DesktopNavRailProps extends BottomNavProps {
  profileAvatar?: string | null;
  profileName?: string;
  onOpenProfile?: () => void;
  onLogoClick?: () => void;
}

const navItems: Array<{
  id: NavTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'chats', label: 'Chats', icon: MessageCircle },
  { id: 'updates', label: 'Updates', icon: Radio },
  { id: 'communities', label: 'Groups', icon: Users },
  { id: 'calls', label: 'Calls', icon: Phone },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const mobileNavItems: Array<{
  id: NavTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'calls', label: 'Calls', icon: Phone },
  { id: 'updates', label: 'Updates', icon: Radio },
  { id: 'chats', label: 'Chats', icon: MessageCircle },
  { id: 'communities', label: 'Groups', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const DesktopNavRail: React.FC<DesktopNavRailProps> = ({
  activeTab,
  setActiveTab,
  callBadgeCount = 0,
  unreadChatCount = 0,
  profileAvatar,
  profileName = 'Profile',
  onOpenProfile,
  onLogoClick,
}) => {
  return (
    <aside
      aria-label="Primary navigation"
      className="hidden md:flex flex-col items-center justify-between w-[72px] shrink-0 h-full py-4 bg-[#080908] border-r border-white/[0.08] z-40 select-none"
    >
      <div className="flex flex-col items-center gap-5 w-full">
        <button
          type="button"
          onClick={onLogoClick}
          title="VibeChat"
          aria-label="VibeChat home"
          className="w-10 h-10 rounded-[13px] overflow-hidden border border-[#25d366]/35 bg-black shadow-[0_8px_24px_rgba(37,211,102,0.22)] hover:scale-105 active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
        >
          <img
            src={TALKZONE_LOGO_URL}
            alt="VibeChat"
            className="w-full h-full object-cover"
          />
        </button>

        <nav className="flex flex-col items-center gap-2 w-full px-2">
          {navItems.map(({ id, label, icon: Icon }) => {
            const isActive = activeTab === id;
            const badge =
              id === 'chats' ? unreadChatCount : id === 'calls' ? callBadgeCount : 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                title={label}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                className={`group relative w-full h-12 rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366] ${
                  isActive
                    ? 'bg-[#25d366]/18 text-[#4ade80] border border-[#25d366]/35 shadow-[0_4px_16px_rgba(37,211,102,0.14)]'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] border border-transparent'
                }`}
              >
                <Icon
                  className={`w-[20px] h-[20px] shrink-0 ${
                    isActive ? 'stroke-[2.2]' : 'stroke-[1.75]'
                  }`}
                />
                <span className="text-[10px] font-medium leading-none tracking-tight whitespace-nowrap">
                  {label}
                </span>
                {badge > 0 && (
                  <span className="absolute top-1 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#22c55e] text-[#09120b] font-bold text-[9.5px] tabular-nums flex items-center justify-center border border-[#080908]">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {onOpenProfile && (
        <button
          type="button"
          onClick={onOpenProfile}
          title={profileName}
          aria-label="Open profile"
          className="rounded-full p-0.5 hover:ring-2 hover:ring-[#25d366]/55 transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
        >
          <Avatar
            src={profileAvatar || undefined}
            name={profileName}
            size="sm"
            className="w-10 h-10"
          />
        </button>
      )}
    </aside>
  );
};

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  setActiveTab,
  callBadgeCount = 0,
  unreadChatCount = 0,
}) => {
  return (
    <div className="md:hidden pointer-events-none absolute bottom-0 left-0 right-0 z-40 px-3 pb-5 pt-8 bg-gradient-to-t from-[#0c0d0c] via-[#0c0d0c]/82 to-transparent">
      <nav
        aria-label="Primary navigation"
        className="pointer-events-auto flex items-center justify-center gap-2"
      >
        {mobileNavItems.map(({ id, label, icon: Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-12 rounded-full flex items-center justify-center transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366] ${
                isActive
                  ? 'liquid-glass-active text-[#101110] px-4.5 gap-1.5 font-semibold'
                  : 'liquid-glass-btn w-12 text-zinc-100'
              }`}
            >
              <Icon className={`w-[20px] h-[20px] shrink-0 transition-transform duration-200 ${isActive ? 'stroke-[2.2] scale-105' : 'stroke-[1.75]'}`} />
              {isActive && (
                <span className="anim-pop-in text-[13.5px] whitespace-nowrap tracking-[-0.01em]">
                  {label}
                </span>
              )}

              {id === 'calls' && callBadgeCount > 0 && !isActive && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#22c55e] text-[#09120b] font-bold text-[10.5px] tabular-nums flex items-center justify-center border border-[#0c0d0c]">
                  {callBadgeCount > 99 ? '99+' : callBadgeCount}
                </span>
              )}

              {id === 'chats' && unreadChatCount > 0 && !isActive && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#22c55e] text-[#09120b] font-bold text-[10.5px] tabular-nums flex items-center justify-center border border-[#0c0d0c]">
                  {unreadChatCount > 99 ? '99+' : unreadChatCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
