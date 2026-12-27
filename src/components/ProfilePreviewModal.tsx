import React from 'react';
import { MessageSquare, Phone, Video, CircleDot, X, BadgeCheck } from 'lucide-react';
import type { ConversationSummary, StatusItem } from '../types';
import { Avatar } from './Avatar';

interface ProfilePreviewModalProps {
  conversation: ConversationSummary;
  isOnline: boolean;
  activeStatus?: StatusItem | null;
  onClose: () => void;
  onOpenChat: (conv: ConversationSummary) => void;
  onViewStatus?: (status: StatusItem) => void;
  onStartCall?: (conv: ConversationSummary, isVideo: boolean) => void;
}

export const ProfilePreviewModal: React.FC<ProfilePreviewModalProps> = ({
  conversation,
  isOnline,
  activeStatus,
  onClose,
  onOpenChat,
  onViewStatus,
  onStartCall,
}) => {
  const canCall = Boolean(conversation.type === 'direct' && conversation.otherUser && onStartCall);
  const subtitle =
    conversation.otherUser?.bio ||
    conversation.description ||
    (isOnline ? 'Online now' : conversation.type === 'group' ? `${conversation.memberCount} members` : 'VibeChat contact');

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[80] bg-black/55 backdrop-blur-sm flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="anim-modal-pop liquid-glass-menu w-full max-w-[270px] rounded-[28px] overflow-hidden"
      >
        <div className="relative flex flex-col items-center pt-5 pb-4 px-4 text-center">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="liquid-glass-btn absolute top-3 right-3 w-7.5 h-7.5 rounded-full flex items-center justify-center text-zinc-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeStatus && onViewStatus) {
                onClose();
                onViewStatus(activeStatus);
              }
            }}
            className={`relative rounded-full p-[3px] transition-transform active:scale-95 ${
              activeStatus
                ? activeStatus.viewedByMe
                  ? 'border-2 border-zinc-500 cursor-pointer'
                  : 'border-2 border-[#25d366] cursor-pointer shadow-[0_0_20px_rgba(37,211,102,0.35)]'
                : 'border border-white/[0.1] cursor-default'
            }`}
            aria-label={activeStatus ? `View ${conversation.name}'s status` : conversation.name}
          >
            <Avatar
              src={conversation.avatarUrl || undefined}
              name={conversation.name}
              size="lg"
              isOnline={isOnline}
              frameId={conversation.otherUser?.equippedFrameId}
              effectId={conversation.otherUser?.equippedEffectId}
              badgeId={conversation.otherUser?.equippedBadgeId}
              className="w-24 h-24"
            />
          </button>

          <div className="mt-3 flex items-center justify-center gap-1 max-w-full">
            <h3 className="text-[16.5px] font-semibold text-white truncate">
              {conversation.name}
            </h3>
            {(conversation.otherUser?.businessVerified ||
              conversation.otherUser?.equippedBadgeId === 'badge-verified-creator') && (
              <BadgeCheck className="w-4 h-4 text-[#25d366] shrink-0" />
            )}
          </div>
          {conversation.otherUser?.businessName && (
            <p className="text-[11px] font-medium text-emerald-300 mt-0.5 truncate max-w-full">
              {conversation.otherUser.businessName}
            </p>
          )}
          <p className="text-[12px] text-zinc-400 mt-0.5 line-clamp-2 leading-snug">
            {subtitle}
          </p>

          {activeStatus && onViewStatus && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onViewStatus(activeStatus);
              }}
              className="liquid-glass-green-soft mt-3 px-3.5 py-1.5 rounded-full text-[#4ade80] text-[12px] font-semibold flex items-center gap-1.5 transition-transform active:scale-95"
            >
              <CircleDot className="w-3.5 h-3.5" />
              View status
            </button>
          )}
        </div>

        <div className="flex items-center border-t border-white/[0.08] bg-white/[0.03]">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenChat(conversation);
            }}
            className="flex-1 py-3 flex flex-col items-center gap-1 text-[#25d366] hover:bg-white/[0.06] transition-colors"
          >
            <MessageSquare className="w-4.5 h-4.5" />
            <span className="text-[10.5px] font-medium">Message</span>
          </button>

          {canCall && (
            <>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartCall?.(conversation, false);
                }}
                className="flex-1 py-3 flex flex-col items-center gap-1 text-zinc-200 hover:bg-white/[0.06] border-l border-white/[0.06] transition-colors"
              >
                <Phone className="w-4.5 h-4.5" />
                <span className="text-[10.5px] font-medium">Call</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartCall?.(conversation, true);
                }}
                className="flex-1 py-3 flex flex-col items-center gap-1 text-zinc-200 hover:bg-white/[0.06] border-l border-white/[0.06] transition-colors"
              >
                <Video className="w-4.5 h-4.5" />
                <span className="text-[10.5px] font-medium">Video</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
