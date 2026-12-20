import React, { useMemo, useState } from 'react';
import {
  Users,
  Plus,
  Megaphone,
  MessageSquarePlus,
  ChevronRight,
  Loader2,
  X,
} from 'lucide-react';
import type { ConversationSummary } from '../types';
import { api } from '../lib/api';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';

interface CommunitiesScreenProps {
  conversations: ConversationSummary[];
  onSelectConversation: (conv: ConversationSummary) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const CommunitiesScreen: React.FC<CommunitiesScreenProps> = ({
  conversations,
  onSelectConversation,
  onRefresh,
  onNotify,
}) => {
  const [creatingType, setCreatingType] = useState<'community' | 'group' | null>(null);
  const [parentCommunityId, setParentCommunityId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [requireApproval, setRequireApproval] = useState(false);
  const [announcementOnly, setAnnouncementOnly] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const communities = useMemo(
    () => conversations.filter((c) => c.type === 'community'),
    [conversations]
  );

  const standaloneGroups = useMemo(
    () => conversations.filter((c) => c.type === 'group' && !c.communityId),
    [conversations]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingType) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Please enter a name.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await api.createGroup({
        type: creatingType,
        name: trimmed,
        description: description.trim() || undefined,
        requireApproval,
        announcementOnly,
        communityId: creatingType === 'group' ? parentCommunityId : null,
      });
      await onRefresh();
      setCreatingType(null);
      setParentCommunityId(null);
      setName('');
      setDescription('');
      setRequireApproval(false);
      setAnnouncementOnly(false);
      onNotify(
        creatingType === 'community' ? 'Community created' : 'Group created'
      );
      onSelectConversation(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creation failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="anim-screen-enter relative z-10 flex flex-col h-full bg-transparent text-white overflow-hidden">
      <FadeHeaderScrim height={100} />
      <div className="pointer-events-auto absolute top-0 left-0 right-0 z-20 flex items-center justify-between px-4 pt-5 pb-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight leading-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
            Groups
          </h1>
          <p className="text-[12.5px] text-zinc-300/90 mt-1 drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)]">
            Communities & group conversations
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreatingType('community');
            setParentCommunityId(null);
            setError(null);
          }}
          className="h-9 px-3.5 rounded-full bg-white text-[#0e0f0e] font-semibold text-[12.5px] flex items-center gap-1.5 shadow-lg hover:bg-zinc-100 transition-colors"
        >
          <Plus className="w-4 h-4 stroke-[2.4]" />
          Community
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 pt-[88px] pb-28 space-y-4 no-scrollbar">
        {/* Quick action row */}
        <button
          type="button"
          onClick={() => {
            setCreatingType('group');
            setParentCommunityId(null);
            setError(null);
          }}
          className="w-full rounded-[24px] bg-[#181918] hover:bg-[#1f211f] border border-white/[0.06] p-4 flex items-center gap-3.5 text-left transition-colors"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#25d366]/15 text-[#25d366] flex items-center justify-center shrink-0">
            <MessageSquarePlus className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[14.5px] font-semibold text-white">
              Start a new group
            </p>
            <p className="text-[12px] text-zinc-400 truncate">
              Invite links, admins, polls & group calls
            </p>
          </div>
          <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
        </button>

        {/* Communities section */}
        <div className="space-y-3">
          <p className="text-[11.5px] uppercase tracking-wider font-semibold text-zinc-500 px-1">
            Communities ({communities.length})
          </p>

          {communities.length === 0 ? (
            <div className="rounded-[24px] bg-[#181918]/80 border border-white/[0.05] px-5 py-8 text-center">
              <Users className="w-7 h-7 text-zinc-500 mx-auto mb-2" />
              <p className="text-[14px] font-medium text-zinc-200">
                No communities yet
              </p>
              <p className="text-[12px] text-zinc-500 mt-1">
                Organize multiple topic groups under one community.
              </p>
            </div>
          ) : (
            communities.map((comm) => {
              const linked = conversations.filter(
                (g) => g.type === 'group' && g.communityId === comm.id
              );
              return (
                <div
                  key={comm.id}
                  className="rounded-[24px] bg-[#181918] border border-white/[0.06] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => onSelectConversation(comm)}
                    className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left border-b border-white/[0.05]"
                  >
                    <Avatar
                      src={comm.avatarUrl || undefined}
                      name={comm.name}
                      size="md"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-[15px] font-semibold truncate">
                          {comm.name}
                        </p>
                        <Megaphone className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
                      </div>
                      <p className="text-[12px] text-zinc-400 truncate">
                        {comm.memberCount} members · {linked.length} linked{' '}
                        {linked.length === 1 ? 'group' : 'groups'}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                  </button>

                  <div className="divide-y divide-white/[0.04]">
                    {linked.map((grp) => (
                      <button
                        key={grp.id}
                        type="button"
                        onClick={() => onSelectConversation(grp)}
                        className="w-full flex items-center gap-3 px-4 py-2.5 pl-6 hover:bg-white/[0.04] transition-colors text-left"
                      >
                        <Avatar
                          src={grp.avatarUrl || undefined}
                          name={grp.name}
                          size="sm"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-[13.5px] font-medium text-zinc-100 truncate">
                            {grp.name}
                          </p>
                          <p className="text-[11.5px] text-zinc-500 truncate">
                            {grp.lastMessage?.body || `${grp.memberCount} members`}
                          </p>
                        </div>
                        {grp.unreadCount > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#22c55e] text-[#09120b] font-bold text-[11px] flex items-center justify-center">
                            {grp.unreadCount}
                          </span>
                        )}
                      </button>
                    ))}

                    <button
                      type="button"
                      onClick={() => {
                        setCreatingType('group');
                        setParentCommunityId(comm.id);
                        setError(null);
                      }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 pl-6 text-[12.5px] font-medium text-[#25d366] hover:bg-white/[0.04] transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      Add group to {comm.name}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Standalone groups */}
        <div className="space-y-2">
          <p className="text-[11.5px] uppercase tracking-wider font-semibold text-zinc-500 px-1">
            Your groups ({standaloneGroups.length})
          </p>
          {standaloneGroups.length > 0 ? (
            <div className="rounded-[24px] bg-[#181918] border border-white/[0.06] divide-y divide-white/[0.04] overflow-hidden">
              {standaloneGroups.map((grp) => (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => onSelectConversation(grp)}
                  className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
                >
                  <Avatar
                    src={grp.avatarUrl || undefined}
                    name={grp.name}
                    size="md"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[14.5px] font-semibold truncate">
                      {grp.name}
                    </p>
                    <p className="text-[12px] text-zinc-400 truncate">
                      {grp.lastMessage
                        ? grp.lastMessage.isDeletedEveryone
                          ? 'This message was deleted'
                          : grp.lastMessage.body
                        : `${grp.memberCount} members`}
                    </p>
                  </div>
                  {grp.unreadCount > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#22c55e] text-[#09120b] font-bold text-[11px] flex items-center justify-center">
                      {grp.unreadCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-zinc-500 px-1">
              No standalone groups yet.
            </p>
          )}
        </div>
      </div>

      {/* Create Community / Group sheet */}
      {creatingType && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md rounded-[28px] bg-[#181918] border border-white/[0.1] p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[17px] font-semibold">
                {creatingType === 'community'
                  ? 'New community'
                  : parentCommunityId
                  ? 'Add group to community'
                  : 'New group'}
              </h2>
              <button
                type="button"
                onClick={() => setCreatingType(null)}
                className="w-8 h-8 rounded-full bg-white/[0.08] flex items-center justify-center hover:bg-white/[0.14]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder={
                  creatingType === 'community' ? 'Community name' : 'Group name'
                }
                className="w-full h-11 px-3.5 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60"
              />
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={240}
                rows={2}
                placeholder="Description (optional)"
                className="w-full p-3.5 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60 resize-none"
              />

              <label className="flex items-center justify-between text-[13px] text-zinc-200 px-1 cursor-pointer">
                <span>Require admin approval to join</span>
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className="accent-[#25d366] w-4 h-4"
                />
              </label>

              <label className="flex items-center justify-between text-[13px] text-zinc-200 px-1 cursor-pointer">
                <span>Announcements only (admins send)</span>
                <input
                  type="checkbox"
                  checked={announcementOnly}
                  onChange={(e) => setAnnouncementOnly(e.target.checked)}
                  className="accent-[#25d366] w-4 h-4"
                />
              </label>

              {error && <p className="text-[12px] text-red-400">{error}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px] flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                Create
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
