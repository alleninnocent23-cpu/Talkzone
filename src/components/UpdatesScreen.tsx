import React, { useEffect, useRef, useState } from 'react';
import { Plus, Megaphone, Film } from 'lucide-react';
import { api } from '../lib/api';
import type { ConversationSummary, StatusItem, DbUser } from '../types';
import { parseStatusSlides, serializeStatusSlides } from '../lib/statusSlides';
import { resolveMediaUrl } from '../lib/endpoints';
import {
  cleanupLocalStatusMedia,
  extractLocalMediaId,
  getDeviceMedia,
  isLocalMediaRef,
  pruneExpiredDeviceMedia,
  registerRemoteLocalMediaAlias,
} from '../lib/deviceMedia';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';
import { StatusEditorModal } from './StatusEditorModal';
import { StatusViewerModal } from './StatusViewerModal';

const HIDDEN_STATUSES_KEY = 'chathub_hidden_status_ids_v1';

function loadHiddenStatusIds(): number[] {
  try {
    const raw = localStorage.getItem(HIDDEN_STATUSES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
  } catch {
    return [];
  }
}

interface UpdatesScreenProps {
  me: DbUser;
  statuses: StatusItem[];
  channels: Array<{
    id: number;
    name: string;
    description: string | null;
    avatarUrl: string | null;
    followerCount: number;
    isFollowing: boolean;
  }>;
  conversations?: ConversationSummary[];
  onRefresh: () => void;
  onOpenChannel: (channelId: number) => void;
  onCreateChannel: () => void;
  onNotify: (title: string, body: string) => void;
}

export const UpdatesScreen: React.FC<UpdatesScreenProps> = ({
  me,
  statuses,
  channels,
  conversations = [],
  onRefresh,
  onOpenChannel,
  onCreateChannel,
  onNotify,
}) => {
  const [viewer, setViewer] = useState<StatusItem | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<number[]>(() => loadHiddenStatusIds());
  const syncingIdsRef = useRef<Set<number>>(new Set());

  const handleHideStatus = (st: StatusItem) => {
    setHiddenIds((prev) => {
      const next = prev.includes(st.id) ? prev : [...prev, st.id];
      try {
        localStorage.setItem(HIDDEN_STATUSES_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
    setViewer(null);
    onNotify('Hidden', `${st.userName}'s status was hidden.`);
  };

  const handleUnhideAll = () => {
    setHiddenIds([]);
    try {
      localStorage.removeItem(HIDDEN_STATUSES_KEY);
    } catch {
      // ignore
    }
    onNotify('Restored', 'Hidden statuses are visible again.');
  };

  const visibleStatuses = statuses.filter((s) => !hiddenIds.includes(s.id));
  const hiddenCount = statuses.length - visibleStatuses.length;

  // Automatically sync any older status posted by me that still uses local:<id>
  // so anyone else can view it from any phone or browser.
  useEffect(() => {
    if (!navigator.onLine) return;
    const mineLocal = statuses.filter(
      (s) =>
        s.userId === me.id &&
        s.id > 0 &&
        !syncingIdsRef.current.has(s.id) &&
        parseStatusSlides(s).some((sl) => Boolean(sl.mediaUrl && isLocalMediaRef(sl.mediaUrl)))
    );
    if (mineLocal.length === 0) return;

    for (const st of mineLocal) {
      syncingIdsRef.current.add(st.id);
      (async () => {
        try {
          const slides = parseStatusSlides(st);
          const expiresAtMs = new Date(st.expiresAt).getTime();
          if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
            await cleanupLocalStatusMedia([st.mediaUrl, ...slides.map((sl) => sl.mediaUrl)]);
            return;
          }
          let changed = false;
          const updatedSlides = [];
          for (const sl of slides) {
            if (sl.mediaUrl && isLocalMediaRef(sl.mediaUrl)) {
              const mediaId = extractLocalMediaId(sl.mediaUrl);
              const rec = await getDeviceMedia(mediaId);
              if (rec) {
                const uploaded = await api.uploadFile(
                  rec.blob,
                  rec.fileName || `status-${sl.type}`,
                  rec.mime || sl.mime || (sl.type === 'video' ? 'video/mp4' : 'image/jpeg')
                );
                registerRemoteLocalMediaAlias(
                  uploaded.url,
                  mediaId,
                  sl.type === 'video',
                  Number.isFinite(expiresAtMs) ? expiresAtMs : undefined
                );
                updatedSlides.push({
                  ...sl,
                  mediaUrl: uploaded.url,
                  mime: uploaded.mime || rec.mime || sl.mime || null,
                });
                changed = true;
                continue;
              }
            }
            updatedSlides.push(sl);
          }
          if (changed) {
            await api.updateStatusMedia(st.id, {
              content: serializeStatusSlides(updatedSlides),
              mediaUrl: updatedSlides[0]?.mediaUrl ?? null,
            });
            onRefresh();
          }
        } catch {
          syncingIdsRef.current.delete(st.id);
        }
      })();
    }
  }, [statuses, me.id, onRefresh]);

  useEffect(() => {
    void pruneExpiredDeviceMedia();
  }, []);

  const handleOpenStatus = async (s: StatusItem) => {
    setViewer(s);
    if (s.id < 0) return;
    try {
      await api.viewStatus(s.id);
      onRefresh();
    } catch {
      // ignore
    }
  };

  const handleReactStatus = async (statusId: number, emoji: string | null) => {
    setViewer((cur) => (cur && cur.id === statusId ? { ...cur, myReaction: emoji } : cur));
    if (statusId < 0) return;
    try {
      await api.viewStatus(statusId, emoji);
      if (emoji) {
        onNotify('Reacted', `Sent ${emoji} to status`);
      }
      onRefresh();
    } catch {
      onNotify('Error', 'Could not save reaction.');
    }
  };

  const handleDeleteStatus = async (id: number) => {
    const target = statuses.find((s) => s.id === id);
    if (id < 0) {
      if (target) {
        await cleanupLocalStatusMedia([
          target.mediaUrl,
          ...parseStatusSlides(target).map((sl) => sl.mediaUrl),
        ]);
      }
      setViewer(null);
      return;
    }
    try {
      await api.deleteStatus(id);
      if (target) {
        await cleanupLocalStatusMedia([
          target.mediaUrl,
          ...parseStatusSlides(target).map((sl) => sl.mediaUrl),
        ]);
      }
      setViewer(null);
      onRefresh();
    } catch {
      onNotify('Error', 'Could not delete status.');
    }
  };

  const toggleFollow = async (chId: number, isFollowing: boolean) => {
    try {
      if (isFollowing) await api.unfollowChannel(chId);
      else await api.followChannel(chId);
      onRefresh();
    } catch {
      onNotify('Error', 'Could not update channel subscription.');
    }
  };

  return (
    <div className="anim-screen-enter relative z-10 flex flex-col h-full bg-transparent text-[#f4f5f4] overflow-hidden">
      <FadeHeaderScrim height={104} />
      <div className="pointer-events-auto absolute top-0 left-0 right-0 z-20 px-4 pt-5 pb-3 flex items-end justify-between">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight leading-none text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
            Updates
          </h1>
          <p className="text-[13px] text-zinc-300/90 mt-1.5 drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)]">
            24-hour statuses and channels
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowEditor(true)}
          aria-label="Add status"
          className="w-10 h-10 rounded-full liquid-glass-active text-[#0d0e0d] flex items-center justify-center"
        >
          <Plus className="w-5 h-5 stroke-[2.2]" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pt-24 pb-32 space-y-4 no-scrollbar">
        {/* Status row */}
        <div className="rounded-[28px] bg-[#181918]/95 border border-white/[0.06] p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[14px] font-semibold text-white">Status</h2>
            <div className="flex items-center gap-3">
              {hiddenCount > 0 && (
                <button
                  type="button"
                  onClick={handleUnhideAll}
                  className="text-[11.5px] font-medium text-zinc-400 hover:text-zinc-200"
                >
                  Show hidden ({hiddenCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowEditor(true)}
                className="text-[12.5px] font-medium text-[#25d366]"
              >
                Add status
              </button>
            </div>
          </div>
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setShowEditor(true)}
              className="flex flex-col items-center gap-1.5 shrink-0"
            >
              <div className="relative p-[2px] rounded-full border-2 border-transparent">
                <Avatar src={me.avatarUrl || undefined} name={me.displayName} size="md" zoomGeneratedCircle={false} />
                <span className="absolute bottom-0 right-0 w-5 h-5 rounded-full bg-[#22c55e] text-[#09120b] flex items-center justify-center border-2 border-[#181918]">
                  <Plus className="w-3 h-3 stroke-[3]" />
                </span>
              </div>
              <span className="text-[11.5px] text-zinc-400">My status</span>
            </button>

            {visibleStatuses.map((s) => {
              const slides = parseStatusSlides(s);
              const first = slides[0];
              const thumbSrc =
                first?.type === 'image' && first.mediaUrl && !isLocalMediaRef(first.mediaUrl)
                  ? resolveMediaUrl(first.mediaUrl)
                  : s.userAvatar || undefined;
              const hasVideo = slides.some((sl) => sl.type === 'video');

              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleOpenStatus(s)}
                  className="flex flex-col items-center gap-1.5 shrink-0"
                >
                  <div className="relative">
                    <div
                      className={`p-[2px] rounded-full border-2 ${
                        s.viewedByMe ? 'border-zinc-600' : 'border-[#25d366]'
                      }`}
                    >
                      <Avatar
                        src={thumbSrc}
                        name={s.userName}
                        size="md"
                        zoomGeneratedCircle={false}
                      />
                    </div>
                    {slides.length > 1 ? (
                      <span className="absolute -bottom-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#25d366] text-[#08120a] text-[9.5px] font-bold flex items-center justify-center border border-[#181918] tabular-nums">
                        {slides.length}
                      </span>
                    ) : hasVideo ? (
                      <span className="absolute -bottom-0.5 -right-0.5 w-[18px] h-[18px] rounded-full bg-[#1f211f] text-[#25d366] flex items-center justify-center border border-[#181918]">
                        <Film className="w-2.5 h-2.5" />
                      </span>
                    ) : null}
                  </div>
                  <span className="text-[11.5px] text-zinc-300 max-w-[60px] truncate">
                    {s.userId === me.id ? 'You' : s.userName.split(' ')[0]}
                  </span>
                </button>
              );
            })}

            {visibleStatuses.length === 0 && (
              <div className="flex items-center text-[12.5px] text-zinc-500 pl-2">
                Share photos, videos, or text in one status — expires in 24h.
              </div>
            )}
          </div>
        </div>

        {/* Channels */}
        <div className="rounded-[28px] bg-[#181918]/95 border border-white/[0.06] overflow-hidden">
          <div className="px-4 py-3.5 flex items-center justify-between border-b border-white/[0.045]">
            <h2 className="text-[14px] font-semibold text-white">Channels</h2>
            <button
              type="button"
              onClick={onCreateChannel}
              className="text-[12.5px] font-medium text-[#25d366]"
            >
              Create
            </button>
          </div>

          {channels.length === 0 ? (
            <div className="py-10 px-6 text-center">
              <Megaphone className="w-6 h-6 text-zinc-500 mx-auto mb-2" />
              <p className="text-[13px] text-zinc-400">
                No channels yet. Create one to broadcast updates to followers.
              </p>
            </div>
          ) : (
            channels.map((ch, idx) => (
              <div
                key={ch.id}
                className={`px-4 py-3.5 flex items-center justify-between gap-3 ${
                  idx !== channels.length - 1 ? 'border-b border-white/[0.045]' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => (ch.isFollowing ? onOpenChannel(ch.id) : toggleFollow(ch.id, false))}
                  className="flex items-center gap-3 min-w-0 text-left flex-1"
                >
                  <Avatar src={ch.avatarUrl || undefined} name={ch.name} size="md" />
                  <div className="min-w-0">
                    <p className="text-[14.5px] font-semibold text-white truncate">{ch.name}</p>
                    <p className="text-[12px] text-zinc-400 truncate tabular-nums">
                      {ch.followerCount} follower{ch.followerCount === 1 ? '' : 's'}
                      {ch.description ? ` · ${ch.description}` : ''}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => toggleFollow(ch.id, ch.isFollowing)}
                  className={`h-8 px-3.5 rounded-full text-[12px] font-semibold shrink-0 transition-colors ${
                    ch.isFollowing
                      ? 'bg-[#242524] text-zinc-200'
                      : 'bg-[#22c55e] text-[#09120b]'
                  }`}
                >
                  {ch.isFollowing ? 'Following' : 'Follow'}
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Multi-slide Status Editor Modal */}
      {showEditor && (
        <StatusEditorModal
          onClose={() => setShowEditor(false)}
          onPosted={() => {
            setShowEditor(false);
            onRefresh();
          }}
          onNotify={onNotify}
        />
      )}

      {/* Full-screen Status Viewer Modal */}
      {viewer && (
        <StatusViewerModal
          me={me}
          status={viewer}
          conversations={conversations}
          onClose={() => setViewer(null)}
          onReact={handleReactStatus}
          onDelete={handleDeleteStatus}
          onHide={handleHideStatus}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
