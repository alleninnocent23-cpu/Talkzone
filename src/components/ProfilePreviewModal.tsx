import React from 'react';
import { MessageSquare, Phone, Video, CircleDot, X } from 'lucide-react';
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
    (isOnline ? 'Online now' : conversation.type === 'group' ? `${conversation.memberCount} members` : 'ChatHub contact');

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[80] bg-black/55 backdrop-blur-sm flex items-center justify-center p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="anim-modal-pop w-full max-w-[270px] rounded-[28px] bg-[#161816]/95 border border-white/[0.12] backdrop-blur-2xl shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden"
      >
        <div className="relative flex flex-col items-center pt-5 pb-4 px-4 text-center">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="absolute top-3 right-3 w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center text-zinc-300"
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
              className="w-24 h-24"
            />
          </button>

          <h3 className="mt-3 text-[16.5px] font-semibold text-white truncate max-w-full">
            {conversation.name}
          </h3>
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
              className="mt-3 px-3.5 py-1.5 rounded-full bg-[#25d366]/18 hover:bg-[#25d366]/28 border border-[#25d366]/40 text-[#25d366] text-[12px] font-semibold flex items-center gap-1.5 transition-colors"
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
