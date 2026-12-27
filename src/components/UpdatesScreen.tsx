import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Briefcase,
  Check,
  ExternalLink,
  Eye,
  Film,
  Loader2,
  Megaphone,
  Plus,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  AdCampaignEntry,
  ConversationSummary,
  DbUser,
  DiscoverChannelEntry,
  StatusItem,
} from '../types';
import { parseStatusSlides, serializeStatusSlides } from '../lib/statusSlides';
import { resolveMediaUrl } from '../lib/endpoints';
import {
  cleanupLocalStatusMedia,
  extractLocalMediaId,
  getDeviceMedia,
  isLocalMediaRef,
  pruneExpiredDeviceMedia,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';
import { StatusEditorModal } from './StatusEditorModal';
import { StatusViewerModal } from './StatusViewerModal';

const HIDDEN_STATUSES_KEY = 'vibechat_hidden_status_ids_v1';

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
  channels: DiscoverChannelEntry[];
  conversations?: ConversationSummary[];
  onRefresh: () => void;
  onOpenChannel: (channelId: number) => void;
  onCreateChannel: () => void;
  onNotify: (title: string, body: string) => void;
}

const CHANNEL_FILTERS = ['All', 'Creator', 'Tech', 'News', 'Music', 'Sports', 'Gaming', 'Lifestyle', 'Education'];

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
  const [channelQuery, setChannelQuery] = useState('');
  const [channelCategory, setChannelCategory] = useState('All');
  const [previewingChannel, setPreviewingChannel] = useState<DiscoverChannelEntry | null>(null);
  const [previewPosts, setPreviewPosts] = useState<
    Array<{ id: number; type: string; body: string; mediaUrl: string | null; createdAt: string }>
  >([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [copiedChannelId, setCopiedChannelId] = useState<number | null>(null);
  const [discoverAds, setDiscoverAds] = useState<AdCampaignEntry[]>([]);
  const [businessAnnouncements, setBusinessAnnouncements] = useState<
    Array<{
      userId: number;
      businessName: string;
      category: string;
      verified: boolean;
      announcementText: string;
      accentColor: string;
      ownerAvatar: string | null;
      updatedAt: string;
    }>
  >([]);
  const syncingIdsRef = useRef<Set<number>>(new Set());
  const impressedAdIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;
    api
      .getDiscoverAds()
      .then((res) => {
        if (cancelled) return;
        const list = res.adFree ? [] : res.ads;
        setDiscoverAds(list);
        for (const ad of list) {
          if (!impressedAdIdsRef.current.has(ad.id)) {
            impressedAdIdsRef.current.add(ad.id);
            void api.recordAdImpression(ad.id);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setDiscoverAds([]);
      });
    api
      .getBusinessAnnouncements()
      .then((list) => {
        if (!cancelled) setBusinessAnnouncements(list);
      })
      .catch(() => {
        if (!cancelled) setBusinessAnnouncements([]);
      });
    return () => {
      cancelled = true;
    };
  }, [me.subscriptionTier, me.isAdFree]);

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

  // Automatically prefetch incoming active status photos/videos to the receiver's phone
  // (never stored permanently online) and keep own local:* statuses available via 24h relay.
  useEffect(() => {
    if (!navigator.onLine) return;
    for (const st of statuses) {
      if (st.id <= 0 || syncingIdsRef.current.has(st.id)) continue;
      const slides = parseStatusSlides(st);
      const hasLocalSlide = slides.some((sl) => Boolean(sl.mediaUrl && isLocalMediaRef(sl.mediaUrl)));
      if (!hasLocalSlide) continue;
      syncingIdsRef.current.add(st.id);

      (async () => {
        try {
          const expiresAtMs = new Date(st.expiresAt).getTime();
          if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
            await cleanupLocalStatusMedia([st.mediaUrl, ...slides.map((sl) => sl.mediaUrl)]);
            return;
          }
          for (const sl of slides) {
            if (!sl.mediaUrl || !isLocalMediaRef(sl.mediaUrl)) continue;
            const mediaId = extractLocalMediaId(sl.mediaUrl);
            const localRec = await getDeviceMedia(mediaId);
            if (st.userId === me.id) {
              // Ensure own status media is pushed to temporary 24h relay if missing after update
              if (localRec) {
                await api
                  .uploadStatusRelay(
                    mediaId,
                    localRec.blob,
                    localRec.fileName || `status-${sl.type}`,
                    localRec.mime || sl.mime || (sl.type === 'video' ? 'video/mp4' : 'image/jpeg'),
                    Number.isFinite(expiresAtMs) ? expiresAtMs : Date.now() + 24 * 60 * 60 * 1000
                  )
                  .catch(() => {});
              }
            } else if (!localRec) {
              // Receiver phone: prefetch & save status media directly to device storage
              try {
                const fetched = await api.fetchStatusRelayMedia(mediaId);
                await saveDeviceMedia(
                  mediaId,
                  fetched.blob,
                  fetched.mime || sl.mime || (sl.type === 'video' ? 'video/mp4' : 'image/jpeg'),
                  fetched.fileName || 'vibechat-status',
                  {
                    expiresAt: Number.isFinite(expiresAtMs)
                      ? expiresAtMs
                      : Date.now() + 24 * 60 * 60 * 1000,
                  }
                );
              } catch {
                // will retry when viewer opens or comes back online
                syncingIdsRef.current.delete(st.id);
              }
            }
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

  const openChannelPreview = async (ch: DiscoverChannelEntry) => {
    setPreviewingChannel(ch);
    setPreviewLoading(true);
    try {
      const res = await api.previewChannel(ch.id);
      setPreviewPosts(res.posts);
    } catch {
      setPreviewPosts([]);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleShareChannel = async (ch: DiscoverChannelEntry) => {
    const shareUrl = ch.inviteCode
      ? `${window.location.origin}/?join=${encodeURIComponent(ch.inviteCode)}`
      : window.location.origin;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedChannelId(ch.id);
      window.setTimeout(() => setCopiedChannelId(null), 1600);
      onNotify('Channel link copied', `Share ${ch.name} with anyone.`);
    } catch {
      onNotify('Invite link', shareUrl);
    }
  };

  const filteredChannels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase();
    return channels.filter((ch) => {
      const matchesCat =
        channelCategory === 'All' ||
        (ch.category || 'Creator').toLowerCase() === channelCategory.toLowerCase();
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        ch.name.toLowerCase().includes(q) ||
        (ch.description || '').toLowerCase().includes(q) ||
        (ch.creatorName || '').toLowerCase().includes(q) ||
        (ch.category || '').toLowerCase().includes(q)
      );
    });
  }, [channels, channelQuery, channelCategory]);

  const followingChannels = useMemo(
    () => filteredChannels.filter((c) => c.isFollowing || c.isOwner),
    [filteredChannels]
  );
  const discoverList = useMemo(
    () => filteredChannels.filter((c) => !c.isFollowing && !c.isOwner),
    [filteredChannels]
  );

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

        {/* Public Creator Channels */}
        <div className="rounded-[28px] bg-[#181918]/95 border border-white/[0.06] overflow-hidden">
          <div className="px-4 py-3.5 flex items-center justify-between border-b border-white/[0.045]">
            <div>
              <h2 className="text-[14.5px] font-semibold text-white">Creator Channels</h2>
              <p className="text-[11px] text-zinc-400">
                Public broadcasts you can follow & react to privately
              </p>
            </div>
            <button
              type="button"
              onClick={onCreateChannel}
              className="h-8 px-3 rounded-full bg-[#25d366]/18 border border-[#25d366]/35 text-[12px] font-semibold text-[#25d366] inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Create
            </button>
          </div>

          {/* Search & Category filters */}
          <div className="px-4 pt-3 pb-2 space-y-2.5 border-b border-white/[0.045]">
            <div className="flex items-center gap-2 rounded-2xl bg-black/30 border border-white/[0.08] px-3 h-9">
              <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <input
                type="text"
                value={channelQuery}
                onChange={(e) => setChannelQuery(e.target.value)}
                placeholder="Search public channels or creators…"
                className="flex-1 bg-transparent text-[13px] text-white placeholder:text-zinc-500 focus:outline-none"
              />
              {channelQuery && (
                <button
                  type="button"
                  onClick={() => setChannelQuery('')}
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {CHANNEL_FILTERS.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setChannelCategory(cat)}
                  className={`px-3 py-1 rounded-full text-[11.5px] font-medium shrink-0 transition-colors ${
                    channelCategory === cat
                      ? 'bg-[#25d366] text-[#09120b] font-semibold'
                      : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.11]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredChannels.length === 0 ? (
            <div className="py-10 px-6 text-center">
              <Megaphone className="w-6 h-6 text-zinc-500 mx-auto mb-2" />
              <p className="text-[13px] text-zinc-400">
                {channelQuery || channelCategory !== 'All'
                  ? 'No matching channels found.'
                  : 'No channels yet. Create one to broadcast updates to followers.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.045]">
              {followingChannels.length > 0 && (
                <div className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Following ({followingChannels.length})
                </div>
              )}
              {followingChannels.map((ch) => (
                <div
                  key={ch.id}
                  className="px-4 py-3 flex items-center justify-between gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onOpenChannel(ch.id)}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    <Avatar src={ch.avatarUrl || undefined} name={ch.name} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-[14px] font-semibold text-white truncate">{ch.name}</p>
                        {ch.verified && (
                          <BadgeCheck className="w-4 h-4 text-[#25d366] shrink-0" />
                        )}
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.08] text-zinc-300 shrink-0">
                          {ch.category || 'Creator'}
                        </span>
                      </div>
                      <p className="text-[12px] text-zinc-300 truncate mt-0.5">
                        {ch.latestPostBody || ch.description || 'Tap to view channel posts'}
                      </p>
                      <p className="text-[11px] text-zinc-500 tabular-nums mt-0.5">
                        {ch.followerCount} follower{ch.followerCount === 1 ? '' : 's'}
                        {ch.creatorName ? ` · by ${ch.creatorName}` : ''}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleShareChannel(ch)}
                      aria-label={`Share ${ch.name}`}
                      className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center"
                    >
                      {copiedChannelId === ch.id ? (
                        <Check className="w-3.5 h-3.5 text-[#25d366]" />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {!ch.isOwner && (
                      <button
                        type="button"
                        onClick={() => toggleFollow(ch.id, true)}
                        className="h-8 px-3 rounded-full bg-[#242524] hover:bg-white/[0.12] text-[11.5px] font-semibold text-zinc-200"
                      >
                        Following
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {discoverList.length > 0 && (
                <div className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Discover public channels ({discoverList.length})
                </div>
              )}
              {discoverList.map((ch) => (
                <div
                  key={ch.id}
                  className="px-4 py-3 flex items-center justify-between gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => void openChannelPreview(ch)}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    <Avatar src={ch.avatarUrl || undefined} name={ch.name} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-[14px] font-semibold text-white truncate">{ch.name}</p>
                        {ch.verified && (
                          <BadgeCheck className="w-4 h-4 text-[#25d366] shrink-0" />
                        )}
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.08] text-zinc-300 shrink-0">
                          {ch.category || 'Creator'}
                        </span>
                      </div>
                      <p className="text-[12px] text-zinc-300 truncate mt-0.5">
                        {ch.latestPostBody || ch.description || 'Tap to preview recent posts'}
                      </p>
                      <p className="text-[11px] text-zinc-500 tabular-nums mt-0.5">
                        {ch.followerCount} follower{ch.followerCount === 1 ? '' : 's'}
                        {ch.creatorName ? ` · by ${ch.creatorName}` : ''}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void openChannelPreview(ch)}
                      aria-label={`Preview ${ch.name}`}
                      className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFollow(ch.id, false)}
                      className="h-8 px-3.5 rounded-full bg-[#22c55e] hover:bg-[#1fb355] text-[#09120b] text-[12px] font-semibold shrink-0"
                    >
                      Follow
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Public Verified Business Announcements */}
        {businessAnnouncements.length > 0 && (
          <div className="rounded-[28px] bg-[#181918]/95 border border-white/[0.06] overflow-hidden">
            <div className="px-4 py-3.5 flex items-center justify-between border-b border-white/[0.045]">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-sky-400" />
                <div>
                  <h2 className="text-[14.5px] font-semibold text-white">Business Spotlights</h2>
                  <p className="text-[11px] text-zinc-400">Announcements from verified VibeChat Businesses</p>
                </div>
              </div>
            </div>
            <div className="divide-y divide-white/[0.045]">
              {businessAnnouncements.map((b) => (
                <div key={`${b.userId}-${b.updatedAt}`} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar src={b.ownerAvatar || undefined} name={b.businessName} size="sm" />
                      <span className="text-[13.5px] font-semibold text-white truncate">
                        {b.businessName}
                      </span>
                      {b.verified && (
                        <BadgeCheck className="w-4 h-4 text-[#25d366] shrink-0" />
                      )}
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.08] text-zinc-300 shrink-0">
                        {b.category}
                      </span>
                    </div>
                  </div>
                  <p className="text-[12.5px] text-zinc-200 leading-relaxed">{b.announcementText}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Public Discover Sponsored Promotions (Shown ONLY to Free-tier users in public Discover) */}
        {!me.isAdFree && discoverAds.length > 0 && (
          <div className="space-y-3">
            {discoverAds.map((ad) => (
              <div
                key={ad.id}
                className="rounded-[24px] bg-[#181918]/95 border border-white/[0.08] overflow-hidden p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/[0.08] text-zinc-300">
                    Sponsored · {ad.sponsorName}
                  </span>
                </div>
                {ad.bannerUrl && (
                  <img
                    src={resolveMediaUrl(ad.bannerUrl)}
                    alt={ad.headline}
                    className="w-full max-h-44 object-cover rounded-2xl border border-white/[0.06]"
                  />
                )}
                <div>
                  <h3 className="text-[14.5px] font-semibold text-white">{ad.headline}</h3>
                  <p className="text-[12.5px] text-zinc-300 mt-1">{ad.body}</p>
                </div>
                <a
                  href={ad.destinationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void api.recordAdClick(ad.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#25d366] text-[#06180b] text-[12.5px] font-semibold"
                >
                  <span>{ad.ctaLabel}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Public Channel Pre-follow Preview Modal */}
      {previewingChannel && (
        <div
          className="anim-backdrop-fade fixed inset-0 z-[130] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4"
          onClick={() => setPreviewingChannel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="anim-modal-pop liquid-glass-menu w-full max-w-md max-h-[82vh] rounded-[28px] border border-white/[0.14] shadow-2xl flex flex-col overflow-hidden text-white"
          >
            <div className="p-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  src={previewingChannel.avatarUrl || undefined}
                  name={previewingChannel.name}
                  size="md"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-[15.5px] font-bold truncate">
                      {previewingChannel.name}
                    </h3>
                    {previewingChannel.verified && (
                      <BadgeCheck className="w-4 h-4 text-[#25d366] shrink-0" />
                    )}
                  </div>
                  <p className="text-[11.5px] text-zinc-400 truncate">
                    {previewingChannel.category || 'Creator'} · {previewingChannel.followerCount} followers
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewingChannel(null)}
                className="w-8 h-8 rounded-full bg-white/[0.08] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {previewingChannel.description && (
              <p className="px-4 py-2.5 text-[12.5px] text-zinc-300 bg-black/25 border-b border-white/[0.06]">
                {previewingChannel.description}
              </p>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2.5 no-scrollbar">
              {previewLoading ? (
                <div className="py-10 flex justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[#25d366]" />
                </div>
              ) : previewPosts.length === 0 ? (
                <p className="text-center text-[12.5px] text-zinc-400 py-8">
                  No broadcasts posted yet. Follow to get notified on the first update.
                </p>
              ) : (
                previewPosts.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-2xl bg-white/[0.05] border border-white/[0.08] p-3 space-y-1"
                  >
                    <p className="text-[13.5px] text-white whitespace-pre-wrap break-words">
                      {p.body || `[${p.type}]`}
                    </p>
                    <p className="text-[10.5px] text-zinc-500">
                      {new Date(p.createdAt).toLocaleString()}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 border-t border-white/[0.08] flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleShareChannel(previewingChannel)}
                className="h-10.5 px-4 rounded-full liquid-glass-btn text-[13px] font-medium text-zinc-200 inline-flex items-center gap-1.5"
              >
                <Share2 className="w-4 h-4" />
                Share
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = previewingChannel.id;
                  await toggleFollow(id, previewingChannel.isFollowing);
                  setPreviewingChannel(null);
                  onOpenChannel(id);
                }}
                className="flex-1 h-10.5 rounded-full liquid-glass-green text-[#07130a] text-[13.5px] font-semibold"
              >
                {previewingChannel.isFollowing ? 'Open channel' : 'Follow & open channel'}
              </button>
            </div>
          </div>
        </div>
      )}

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
