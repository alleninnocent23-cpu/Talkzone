import React from 'react';
import { Phone, Radio, MessageCircle, Users, Settings } from 'lucide-react';

export type NavTab = 'calls' | 'updates' | 'chats' | 'communities' | 'settings';

interface BottomNavProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  callBadgeCount?: number;
  unreadChatCount?: number;
}

const navItems: Array<{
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

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  setActiveTab,
  callBadgeCount = 0,
  unreadChatCount = 0,
}) => {
  return (
    <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-40 px-3 pb-5 pt-8 bg-gradient-to-t from-[#0c0d0c] via-[#0c0d0c]/82 to-transparent">
      <nav
        aria-label="Primary navigation"
        className="pointer-events-auto flex items-center justify-center gap-2"
      >
        {navItems.map(({ id, label, icon: Icon }) => {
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
