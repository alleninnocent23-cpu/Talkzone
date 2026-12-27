import React, { useMemo, useState } from 'react';
import { FileText, Image as ImageIcon, Loader2, MessageSquare, Mic, Users, Video } from 'lucide-react';
import type { ConversationSummary, PublicUser } from '../types';
import { Avatar } from './Avatar';
import { LocalMedia } from './LocalMedia';

export interface GlobalSearchHit {
  id: number;
  conversationId: number;
  type?: string;
  body: string;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaMime?: string | null;
  metadata?: Record<string, unknown> | null;
  senderName: string;
  conversationName?: string | null;
  createdAt: string;
}

type SearchCategory = 'all' | 'chats' | 'messages' | 'photos' | 'media' | 'people';

interface GlobalSearchResultsProps {
  query: string;
  loading: boolean;
  conversations: ConversationSummary[];
  chatCount: number;
  messages: GlobalSearchHit[];
  media: GlobalSearchHit[];
  users: PublicUser[];
  onlineUserIds: Set<number>;
  onOpenMessage: (conversationId: number, messageId: number) => void;
  onStartDirectChat: (user: PublicUser) => void;
  renderChats: () => React.ReactNode;
}

function formatResultTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q || !text) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-[#25d366]/30 text-[#d8ffe6] rounded px-0.5">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export const GlobalSearchResults: React.FC<GlobalSearchResultsProps> = ({
  query,
  loading,
  conversations,
  chatCount,
  messages,
  media,
  users,
  onlineUserIds,
  onOpenMessage,
  onStartDirectChat,
  renderChats,
}) => {
  const [category, setCategory] = useState<SearchCategory>('all');

  const convMap = useMemo(() => {
    const map = new Map<number, ConversationSummary>();
    for (const c of conversations) map.set(c.id, c);
    return map;
  }, [conversations]);

  const visualMedia = useMemo(
    () => media.filter((m) => (m.type === 'image' || m.type === 'video') && Boolean(m.mediaUrl)),
    [media]
  );
  const fileAndAudioMedia = useMemo(
    () => media.filter((m) => (m.type === 'audio' || m.type === 'file') && Boolean(m.mediaUrl)),
    [media]
  );

  const tabs: Array<{ id: SearchCategory; label: string; count: number }> = [
    { id: 'all', label: 'All', count: chatCount + messages.length + media.length + users.length },
    { id: 'chats', label: 'Chats', count: chatCount },
    { id: 'messages', label: 'Messages', count: messages.length },
    { id: 'photos', label: 'Photos', count: visualMedia.length },
    { id: 'media', label: 'Media', count: fileAndAudioMedia.length },
    { id: 'people', label: 'People', count: users.length },
  ];

  const showChats = category === 'all' || category === 'chats';
  const showPhotos = (category === 'all' || category === 'photos') && visualMedia.length > 0;
  const showFiles = (category === 'all' || category === 'media') && fileAndAudioMedia.length > 0;
  const showMessages = (category === 'all' || category === 'messages') && messages.length > 0;
  const showPeople = (category === 'all' || category === 'people') && users.length > 0;

  const nothingFound =
    !loading &&
    chatCount === 0 &&
    messages.length === 0 &&
    media.length === 0 &&
    users.length === 0;

  const getChatLabel = (item: GlobalSearchHit) => {
    const conv = convMap.get(item.conversationId);
    return conv?.name || item.conversationName || item.senderName || 'Chat';
  };

  return (
    <div className="space-y-2.5 pb-4">
      {/* Category filter row directly under the Chats search bar */}
      <div className="flex items-center gap-1.5 px-3 overflow-x-auto no-scrollbar">
        {tabs.map((tab) => {
          const active = category === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`shrink-0 h-8 px-3 rounded-full text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 ${
                active
                  ? 'bg-[#25d366] text-[#09120b]'
                  : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.11]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count > 0 && (
                <span
                  className={`text-[10.5px] tabular-nums ${
                    active ? 'text-[#09120b]/80' : 'text-zinc-400'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
        {loading && <Loader2 className="w-3.5 h-3.5 text-[#25d366] animate-spin shrink-0 ml-1" />}
      </div>

      {/* Matching chats */}
      {showChats && (chatCount > 0 || category === 'chats') && (
        <div>
          {category === 'all' && chatCount > 0 && (
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 px-4 pt-1 pb-1">
              Chats
            </p>
          )}
          {renderChats()}
        </div>
      )}

      {/* Matching Photos & Videos */}
      {showPhotos && (
        <div className="mx-3 rounded-[22px] bg-[#181918]/95 border border-white/[0.06] p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">
            <ImageIcon className="w-3.5 h-3.5 text-[#25d366]" />
            <span>Photos & Videos ({visualMedia.length})</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {visualMedia.slice(0, category === 'photos' ? 40 : 9).map((item) => {
              const caption =
                typeof item.metadata?.['caption'] === 'string' && item.metadata['caption'].trim()
                  ? item.metadata['caption'].trim()
                  : item.mediaName || getChatLabel(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenMessage(item.conversationId, item.id)}
                  className="relative aspect-square rounded-xl overflow-hidden bg-black/40 border border-white/[0.06] group text-left"
                >
                  <LocalMedia
                    mediaUrl={item.mediaUrl || ''}
                    mediaType={item.type === 'video' ? 'video' : 'image'}
                    fileName={item.mediaName}
                    mime={item.mediaMime}
                    bare
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 py-1 flex items-center gap-1">
                    {item.type === 'video' && (
                      <Video className="w-2.5 h-2.5 text-white/90 shrink-0" />
                    )}
                    <span className="text-[10px] text-white/95 truncate">{caption}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Matching Files & Voice Notes */}
      {showFiles && (
        <div className="mx-3 rounded-[22px] bg-[#181918]/95 border border-white/[0.06] p-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-2 py-1">
            <FileText className="w-3.5 h-3.5 text-[#25d366]" />
            <span>Media & Files ({fileAndAudioMedia.length})</span>
          </div>
          <div className="divide-y divide-white/[0.05]">
            {fileAndAudioMedia.slice(0, category === 'media' ? 40 : 8).map((item) => {
              const isAudio = item.type === 'audio';
              const transcript =
                typeof item.metadata?.['transcript'] === 'string' &&
                item.metadata['transcript'].trim()
                  ? item.metadata['transcript'].trim()
                  : '';
              const title = isAudio
                ? transcript || item.body || 'Voice note'
                : item.mediaName || item.body || 'File';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenMessage(item.conversationId, item.id)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-xl hover:bg-white/[0.05] text-left transition-colors"
                >
                  <div className="w-9 h-9 rounded-xl bg-white/[0.07] border border-white/[0.06] flex items-center justify-center shrink-0 text-[#25d366]">
                    {isAudio ? <Mic className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13.5px] text-white truncate">
                      {highlightMatch(title, query)}
                    </p>
                    <p className="text-[11.5px] text-zinc-400 truncate">
                      {getChatLabel(item)} · {item.senderName}
                    </p>
                  </div>
                  <span className="text-[11px] text-zinc-500 shrink-0 tabular-nums">
                    {formatResultTime(item.createdAt)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Matching Messages across all chats */}
      {showMessages && (
        <div className="mx-3 rounded-[22px] bg-[#181918]/95 border border-white/[0.06] p-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-2 py-1">
            <MessageSquare className="w-3.5 h-3.5 text-[#25d366]" />
            <span>Messages ({messages.length})</span>
          </div>
          <div className="divide-y divide-white/[0.05]">
            {messages.slice(0, category === 'messages' ? 40 : 12).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenMessage(item.conversationId, item.id)}
                className="w-full px-2.5 py-2.5 rounded-xl hover:bg-white/[0.05] text-left transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-white truncate">
                    {getChatLabel(item)}
                  </p>
                  <span className="text-[11px] text-zinc-500 shrink-0 tabular-nums">
                    {formatResultTime(item.createdAt)}
                  </span>
                </div>
                <p className="text-[12.5px] text-zinc-300 truncate mt-0.5">
                  <span className="text-zinc-500">{item.senderName}: </span>
                  {highlightMatch(item.body, query)}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Matching People */}
      {showPeople && (
        <div className="mx-3 rounded-[22px] bg-[#181918]/95 border border-white/[0.06] p-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-2 py-1">
            <Users className="w-3.5 h-3.5 text-[#25d366]" />
            <span>People ({users.length})</span>
          </div>
          {users.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => onStartDirectChat(u)}
              className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl hover:bg-white/[0.05] text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  src={u.avatarUrl || undefined}
                  name={u.displayName}
                  size="sm"
                  isOnline={onlineUserIds.has(u.id) || u.isOnline}
                />
                <div className="min-w-0">
                  <p className="text-[13.5px] font-medium text-white truncate">
                    {highlightMatch(u.displayName, query)}
                  </p>
                  <p className="text-[11.5px] text-zinc-400 truncate">
                    {u.username ? `@${u.username}` : u.bio}
                  </p>
                </div>
              </div>
              <span className="text-[11.5px] text-[#25d366] font-medium shrink-0">Message</span>
            </button>
          ))}
        </div>
      )}

      {/* Category empty states */}
      {category === 'photos' && visualMedia.length === 0 && !loading && (
        <p className="text-center text-[13px] text-zinc-400 py-8">
          No matching photos or videos for &ldquo;{query}&rdquo;
        </p>
      )}
      {category === 'media' && fileAndAudioMedia.length === 0 && !loading && (
        <p className="text-center text-[13px] text-zinc-400 py-8">
          No matching files or voice notes for &ldquo;{query}&rdquo;
        </p>
      )}
      {category === 'messages' && messages.length === 0 && !loading && (
        <p className="text-center text-[13px] text-zinc-400 py-8">
          No matching messages for &ldquo;{query}&rdquo;
        </p>
      )}
      {category === 'people' && users.length === 0 && !loading && (
        <p className="text-center text-[13px] text-zinc-400 py-8">
          No matching people for &ldquo;{query}&rdquo;
        </p>
      )}

      {nothingFound && category === 'all' && (
        <div className="px-6 py-10 text-center">
          <p className="text-[14.5px] font-medium text-white">No results for &ldquo;{query}&rdquo;</p>
          <p className="text-[12.5px] text-zinc-400 mt-1">
            Try searching a chat name, message word, filename, &ldquo;photos&rdquo;, &ldquo;videos&rdquo;, or &ldquo;voice&rdquo;.
          </p>
        </div>
      )}
    </div>
  );
};
