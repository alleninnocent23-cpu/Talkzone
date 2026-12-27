import React, { useEffect, useState } from 'react';
import type { ConversationSummary } from '../types';
import {
  Bookmark,
  Archive,
  BellOff,
  Eraser,
  Folder,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pin,
  Star,
  Trash2,
  Unlock,
  Users,
  Megaphone,
  Check,
  BadgeCheck,
} from 'lucide-react';
import { decryptDirectText, isE2eeMetadata } from '../lib/crypto';
import { loadAllDrafts, onDraftsChange, type DraftMap } from '../lib/drafts';
import { Avatar } from './Avatar';

interface ChatListProps {
  conversations: ConversationSummary[];
  onlineUserIds?: Set<number>;
  statusUserIds?: Set<number>;
  customFilters?: string[];
  lockedChatIds?: Set<number>;
  currentUserId?: number;
  onSelect: (conv: ConversationSummary) => void;
  onAvatarClick?: (conv: ConversationSummary) => void;
  onAction: (
    conv: ConversationSummary,
    action: 'pin' | 'archive' | 'mute' | 'favorite' | 'unread' | 'folder' | 'lock' | 'clear' | 'delete',
    folderName?: string | null
  ) => void;
  emptyTitle?: string;
  emptyHint?: string;
}

const formatTime = (iso: string) => {
  const d = new Date(iso);
  const now = new Date();
  const currentYear = now.getFullYear();
  const diffDays = Math.floor((now.setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  if (diffDays <= 0) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  if (d.getFullYear() !== currentYear) {
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export const ChatList: React.FC<ChatListProps> = ({
  conversations,
  onlineUserIds,
  statusUserIds,
  customFilters = [],
  lockedChatIds,
  currentUserId,
  onSelect,
  onAvatarClick,
  onAction,
  emptyTitle = 'No chats yet',
  emptyHint = 'Tap + above to find someone on VibeChat or start a group.',
}) => {
  const [menuId, setMenuId] = useState<number | null>(null);
  const [folderMenuId, setFolderMenuId] = useState<number | null>(null);
  const [decryptedPreviews, setDecryptedPreviews] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<DraftMap>(() => loadAllDrafts());

  useEffect(() => {
    return onDraftsChange(() => setDrafts(loadAllDrafts()));
  }, []);

  const [keyringVersion, setKeyringVersion] = useState(0);
  useEffect(() => {
    const onKeyRing = () => setKeyringVersion((v) => v + 1);
    window.addEventListener('vibechat:keyring-updated', onKeyRing);
    return () => window.removeEventListener('vibechat:keyring-updated', onKeyRing);
  }, []);

  useEffect(() => {
    let alive = true;
    const encryptedConvs = conversations.filter(
      (c) =>
        c.lastMessage &&
        !c.lastMessage.isDeletedEveryone &&
        c.lastMessage.type === 'text' &&
        isE2eeMetadata(c.lastMessage.metadata)
    );
    if (encryptedConvs.length === 0) return;

    Promise.all(
      encryptedConvs.map(async (c) => {
        const msg = c.lastMessage!;
        const key = `${c.id}:${msg.id}`;
        const res = await decryptDirectText({
          metadata: msg.metadata,
          body: msg.body,
          peerPublicKeyJwk: c.otherUser?.publicKeyJwk,
          cacheKey: `msg:${msg.id}`,
          msgId: msg.id,
        });
        return [key, res.text] as const;
      })
    ).then((entries) => {
      if (!alive) return;
      setDecryptedPreviews((prev) => {
        const next = { ...prev };
        for (const [k, v] of entries) {
          next[k] = v;
        }
        return next;
      });
    });

    return () => {
      alive = false;
    };
  }, [conversations, keyringVersion]);

  if (conversations.length === 0) {
    return (
      <div className="mx-3 mt-1 mb-28 rounded-[28px] bg-[#181918]/92 border border-white/[0.06] backdrop-blur-xl flex flex-col items-center justify-center py-14 px-6 text-center">
        <div className="w-12 h-12 rounded-full bg-white/[0.06] flex items-center justify-center text-zinc-400 mb-3">
          <MessageSquare className="w-5 h-5" />
        </div>
        <p className="text-[14.5px] font-medium text-zinc-200">{emptyTitle}</p>
        <p className="text-[12.5px] text-zinc-500 mt-1 max-w-[240px]">{emptyHint}</p>
      </div>
    );
  }

  return (
    <div className="mx-3 mt-1 mb-28 rounded-[28px] bg-[#181918]/95 border border-white/[0.06] overflow-visible shadow-[0_12px_40px_rgba(0,0,0,0.45)]">
      {conversations.map((conv, idx) => {
        const isLastE2ee = Boolean(
          conv.lastMessage &&
            !conv.lastMessage.isDeletedEveryone &&
            isE2eeMetadata(conv.lastMessage.metadata)
        );
        const decryptedText =
          conv.lastMessage && isLastE2ee
            ? decryptedPreviews[`${conv.id}:${conv.lastMessage.id}`] || '🔒 Encrypted message'
            : conv.lastMessage?.body || '';

        const preview = conv.lastMessage
          ? conv.lastMessage.isDeletedEveryone
            ? 'This message was deleted'
            : conv.lastMessage.type === 'image'
            ? 'Photo'
            : conv.lastMessage.type === 'video'
            ? 'Video'
            : conv.lastMessage.type === 'audio'
            ? 'Voice note'
            : conv.lastMessage.type === 'file'
            ? 'Document'
            : conv.lastMessage.type === 'location'
            ? 'Location'
            : conv.lastMessage.type === 'poll'
            ? `Poll: ${conv.lastMessage.body}`
            : decryptedText
          : conv.description || 'No messages yet';

        const timeStr = conv.lastMessage
          ? formatTime(conv.lastMessage.createdAt)
          : formatTime(conv.updatedAt);

        const isPeerOnline = Boolean(
          conv.otherUser &&
            (onlineUserIds?.has(conv.otherUser.id) || conv.otherUser.isOnline)
        );

        const hasStatus = Boolean(conv.otherUser && statusUserIds?.has(conv.otherUser.id));

        return (
          <div
            key={conv.id}
            style={idx < 10 ? { animationDelay: `${idx * 24}ms` } : undefined}
            className={`anim-row-in relative group flex items-center gap-3.5 px-4 py-3.5 hover:bg-white/[0.045] active:bg-white/[0.07] active:scale-[0.99] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              idx !== conversations.length - 1 ? 'border-b border-white/[0.045]' : ''
            } ${idx === 0 ? 'rounded-t-[28px]' : ''} ${
              idx === conversations.length - 1 ? 'rounded-b-[28px]' : ''
            }`}
          >
            <div
              role="button"
              tabIndex={0}
              onClick={() => onSelect(conv)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(conv);
                }
              }}
              className="flex items-center gap-3.5 flex-1 min-w-0 cursor-pointer focus-visible:outline-none"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onAvatarClick) onAvatarClick(conv);
                  else onSelect(conv);
                }}
                aria-label={`Preview ${conv.name}`}
                className={`shrink-0 rounded-full transition-transform active:scale-95 ${
                  hasStatus ? 'p-[2px] border-2 border-[#25d366]' : ''
                }`}
              >
                {conv.type === 'group' && conv.name === 'Saved Messages' ? (
                  <div className="w-12 h-12 rounded-full bg-[#25d366] text-[#09120b] flex items-center justify-center shadow-sm">
                    <Bookmark className="w-5.5 h-5.5 fill-current" />
                  </div>
                ) : (
                  <Avatar
                    src={conv.avatarUrl || undefined}
                    name={conv.name}
                    size="md"
                    isOnline={isPeerOnline}
                    frameId={conv.otherUser?.equippedFrameId}
                    badgeId={conv.otherUser?.equippedBadgeId}
                  />
                )}
              </button>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {conv.type === 'group' && (
                      <Users className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    )}
                    {conv.type === 'channel' && (
                      <Megaphone className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
                    )}
                    <h3 className="text-[15px] font-semibold text-[#f4f5f4] truncate tracking-[-0.01em]">
                      {conv.name}
                    </h3>
                    {(conv.otherUser?.businessVerified ||
                      conv.otherUser?.equippedBadgeId === 'badge-verified-creator') && (
                      <BadgeCheck className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
                    )}
                    {conv.folder && (
                      <span className="text-[10.5px] text-[#25d366]/90 font-medium truncate max-w-[70px]">
                        · {conv.folder}
                      </span>
                    )}
                    {conv.type === 'direct' && conv.requestStatus === 'pending' && (
                      <span
                        className={`text-[11px] font-medium shrink-0 ${
                          currentUserId && conv.requestedById === currentUserId
                            ? 'text-zinc-400'
                            : 'text-amber-300'
                        }`}
                      >
                        · {currentUserId && conv.requestedById === currentUserId ? 'Pending' : 'Request'}
                      </span>
                    )}
                    {conv.type === 'direct' && conv.requestStatus === 'declined' && (
                      <span className="text-[11px] font-medium text-red-400 shrink-0">
                        · Declined
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-[12px] whitespace-nowrap shrink-0 tabular-nums ${
                      conv.unreadCount > 0 ? 'text-[#25d366] font-semibold' : 'text-[#848784]'
                    }`}
                  >
                    {timeStr}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <p
                    className={`text-[13.5px] truncate leading-snug flex items-center gap-1 ${
                      conv.unreadCount > 0 ? 'text-zinc-200 font-medium' : 'text-[#8e908e]'
                    }`}
                  >
                    {drafts[String(conv.id)] ? (
                      <>
                        <span className="text-[#25d366] font-semibold shrink-0">Draft:</span>
                        <span className="truncate text-zinc-300">{drafts[String(conv.id)]}</span>
                      </>
                    ) : (
                      <>
                        {isLastE2ee && <Lock className="w-3 h-3 text-[#25d366] shrink-0 inline" />}
                        <span className="truncate">{preview}</span>
                      </>
                    )}
                  </p>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {lockedChatIds?.has(conv.id) && (
                      <Lock className="w-3.5 h-3.5 text-[#25d366]" />
                    )}
                    {conv.isPinned && <Pin className="w-3.5 h-3.5 text-zinc-400" />}
                    {conv.isMuted && <BellOff className="w-3.5 h-3.5 text-zinc-500" />}
                    {conv.isFavorite && (
                      <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                    )}
                    {conv.unreadCount > 0 && (
                      <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#22c55e] text-[#08120a] font-bold text-[12px] tabular-nums flex items-center justify-center">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="relative shrink-0">
              <button
                type="button"
                aria-label={`Options for ${conv.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setFolderMenuId(null);
                  setMenuId((curr) => (curr === conv.id ? null : conv.id));
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-500 hover:text-white hover:bg-white/[0.08] opacity-60 group-hover:opacity-100 transition"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {menuId === conv.id && (
                <div className="anim-pop-in liquid-glass-menu origin-top-right absolute right-0 top-9 z-40 w-48 rounded-2xl py-1 overflow-hidden">
                  {folderMenuId === conv.id ? (
                    <>
                      <div className="px-3.5 py-1.5 text-[11px] font-semibold text-zinc-400 border-b border-white/[0.06] flex items-center justify-between">
                        <span>Assign folder</span>
                        <button
                          type="button"
                          onClick={() => setFolderMenuId(null)}
                          className="text-[#25d366]"
                        >
                          Back
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'folder', null);
                          setFolderMenuId(null);
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-zinc-200 hover:bg-white/[0.06] flex items-center justify-between text-left"
                      >
                        <span>None</span>
                        {!conv.folder && <Check className="w-3.5 h-3.5 text-[#25d366]" />}
                      </button>
                      {customFilters.map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => {
                            onAction(conv, 'folder', f);
                            setFolderMenuId(null);
                            setMenuId(null);
                          }}
                          className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center justify-between text-left"
                        >
                          <span className="truncate">{f}</span>
                          {conv.folder === f && <Check className="w-3.5 h-3.5 text-[#25d366]" />}
                        </button>
                      ))}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'pin');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center gap-2.5 text-left"
                      >
                        <Pin className="w-3.5 h-3.5 text-zinc-400" />
                        <span>{conv.isPinned ? 'Unpin' : 'Pin chat'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'favorite');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center gap-2.5 text-left"
                      >
                        <Star className="w-3.5 h-3.5 text-amber-400" />
                        <span>{conv.isFavorite ? 'Unfavorite' : 'Favorite'}</span>
                      </button>
                      {customFilters.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setFolderMenuId(conv.id)}
                          className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center gap-2.5 text-left"
                        >
                          <Folder className="w-3.5 h-3.5 text-[#25d366]" />
                          <span className="truncate">
                            {conv.folder ? `Folder: ${conv.folder}` : 'Move to folder'}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'mute');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center gap-2.5 text-left"
                      >
                        <BellOff className="w-3.5 h-3.5 text-zinc-400" />
                        <span>{conv.isMuted ? 'Unmute' : 'Mute'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'archive');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center gap-2.5 text-left"
                      >
                        <Archive className="w-3.5 h-3.5 text-zinc-400" />
                        <span>{conv.isArchived ? 'Unarchive' : 'Archive'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'lock');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center gap-2.5 text-left"
                      >
                        {lockedChatIds?.has(conv.id) ? (
                          <Unlock className="w-3.5 h-3.5 text-[#25d366]" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 text-[#25d366]" />
                        )}
                        <span>{lockedChatIds?.has(conv.id) ? 'Unlock chat' : 'Lock chat'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'unread');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-zinc-100 hover:bg-white/[0.06] flex items-center gap-2.5 text-left"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-zinc-400" />
                        <span>Mark unread</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'clear');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-amber-300 hover:bg-amber-500/10 flex items-center gap-2.5 text-left"
                      >
                        <Eraser className="w-3.5 h-3.5" />
                        <span>Clear chat</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAction(conv, 'delete');
                          setMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-[12.5px] text-rose-400 hover:bg-rose-500/10 flex items-center gap-2.5 text-left"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete chat</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
