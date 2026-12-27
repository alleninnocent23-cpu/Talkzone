import React, { useState, useEffect } from 'react';
import {
  X,
  Search,
  Users,
  MessageCircle,
  Megaphone,
  Link2,
  Check,
  UserPlus,
  Share2,
  Copy,
  Bookmark,
  Mail,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type { ConversationSummary, PublicUser } from '../types';
import { Avatar } from './Avatar';

const INVITED_CONTACTS_KEY = 'tz_invited_contacts_v1';

interface InvitedContact {
  id: string;
  label: string;
  contact: string;
  invitedAt: number;
}

interface NewChatModalProps {
  initialMode?: 'direct' | 'group' | 'channel' | 'community' | 'join';
  onClose: () => void;
  onCreated: (conv: ConversationSummary) => void;
  onNotify: (title: string, body: string) => void;
}

const CHANNEL_CATEGORIES = [
  'Creator',
  'Tech',
  'News',
  'Music',
  'Sports',
  'Gaming',
  'Lifestyle',
  'Education',
];

function loadInvitedContacts(): InvitedContact[] {
  try {
    const raw = localStorage.getItem(INVITED_CONTACTS_KEY);
    return raw ? (JSON.parse(raw) as InvitedContact[]) : [];
  } catch {
    return [];
  }
}

function saveInvitedContacts(list: InvitedContact[]) {
  try {
    localStorage.setItem(INVITED_CONTACTS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export const NewChatModal: React.FC<NewChatModalProps> = ({
  initialMode = 'direct',
  onClose,
  onCreated,
  onNotify,
}) => {
  const [mode, setMode] = useState<'direct' | 'group' | 'channel' | 'community' | 'join'>(initialMode);
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Creator');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [requireApproval, setRequireApproval] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');

  // Local contacts / invite state
  const [invited, setInvited] = useState<InvitedContact[]>(() => loadInvitedContacts());
  const [showAddContact, setShowAddContact] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactValue, setNewContactValue] = useState('');

  useEffect(() => {
    let active = true;
    const t = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.searchUsers(query);
        if (active) setUsers(res);
      } catch {
        if (active) setUsers([]);
      } finally {
        if (active) setLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query]);

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const buildInviteMessage = (target?: string) =>
    target
      ? `Hey ${target}, join me on VibeChat so we can chat and call in real time: ${appUrl}`
      : `Join me on VibeChat so we can chat and call in real time: ${appUrl}`;

  const addInvitedRecord = (label: string, contact: string) => {
    const cleanContact = contact.trim();
    const cleanLabel = label.trim() || cleanContact;
    if (!cleanLabel) return;
    setInvited((prev) => {
      const exists = prev.some(
        (item) => item.contact.toLowerCase() === cleanContact.toLowerCase()
      );
      const next = exists
        ? prev.map((item) =>
            item.contact.toLowerCase() === cleanContact.toLowerCase()
              ? { ...item, label: cleanLabel, invitedAt: Date.now() }
              : item
          )
        : [
            {
              id: `inv-${Date.now()}`,
              label: cleanLabel,
              contact: cleanContact,
              invitedAt: Date.now(),
            },
            ...prev,
          ];
      saveInvitedContacts(next);
      return next;
    });
  };

  const handleInvitePerson = async (label: string, contact: string) => {
    const msg = buildInviteMessage(label);
    addInvitedRecord(label, contact);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Join me on VibeChat',
          text: msg,
          url: appUrl,
        });
        onNotify('Invite sent', `Invited ${label || contact} to VibeChat.`);
        return;
      } catch {
        // User cancelled or share unsupported — fall through to clipboard copy
      }
    }
    try {
      await navigator.clipboard.writeText(msg);
      onNotify('Invite link copied', `Share it with ${label || contact} to start chatting.`);
    } catch {
      onNotify('Added to invites', `Share ${appUrl} with ${label || contact}.`);
    }
  };

  const handleAddContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const contactVal = newContactValue.trim() || newContactName.trim();
    const labelVal = newContactName.trim() || contactVal;
    if (!contactVal) return;

    setLoading(true);
    try {
      // Check if they are already registered on VibeChat
      const matches = await api.searchUsers(contactVal);
      if (matches.length > 0) {
        const match = matches[0];
        const conv = await api.startDirectChat(match.id);
        onCreated(conv);
        onClose();
        return;
      }
    } catch {
      // Fall back to invite if search fails
    } finally {
      setLoading(false);
    }

    // Person is not on VibeChat yet -> add to invited contacts & offer invite
    await handleInvitePerson(labelVal, contactVal);
    setNewContactName('');
    setNewContactValue('');
    setShowAddContact(false);
  };

  const handleRemoveInvited = (id: string) => {
    setInvited((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveInvitedContacts(next);
      return next;
    });
  };

  const handleStartDirect = async (u: PublicUser) => {
    try {
      const conv = await api.startDirectChat(u.id);
      onCreated(conv);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open chat');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError('');
    try {
      const type = mode === 'channel' ? 'channel' : mode === 'community' ? 'community' : 'group';
      const conv = await api.createGroup({
        type,
        name: name.trim(),
        description: description.trim() || undefined,
        memberIds: selectedIds,
        requireApproval,
        announcementOnly: type === 'channel',
        category: type === 'channel' ? category : undefined,
      });
      onCreated(conv);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create conversation');
    }
  };

  const handleJoinInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inviteCode.trim().replace(/^.*\/join\//, '');
    if (!cleaned) return;
    setError('');
    try {
      const res = await api.joinByInvite(cleaned);
      onNotify(
        res.status === 'pending' ? 'Request sent' : 'Joined',
        res.status === 'pending'
          ? `Waiting for admin approval to join "${res.name}".`
          : `You joined "${res.name}".`
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invite code not found');
    }
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const trimmedQuery = query.trim();
  const isPhone = /^[+\d][\d\s()-]{5,}$/.test(trimmedQuery);
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedQuery);

  return (
    <div className="anim-backdrop-fade fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div className="anim-modal-pop w-full max-w-sm rounded-[28px] bg-[#181918] border border-white/[0.1] p-5 shadow-2xl max-h-[88vh] flex flex-col">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[17px] font-semibold text-white">New conversation</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full liquid-glass-btn text-zinc-200 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={async () => {
            try {
              const saved = await api.getOrCreateSavedChat();
              onCreated(saved);
              onNotify('Saved Messages', 'Private space synced across your devices.');
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not open Saved Messages');
            }
          }}
          className="mb-3 w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-[#25d366]/10 hover:bg-[#25d366]/15 border border-[#25d366]/25 text-left transition-colors"
        >
          <span className="w-9 h-9 rounded-full bg-[#25d366] text-[#09120b] flex items-center justify-center shrink-0">
            <Bookmark className="w-4 h-4 fill-current" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-semibold text-white">Saved Messages</p>
            <p className="text-[11.5px] text-zinc-300 truncate">
              Message yourself — notes, files, voice memos & photos
            </p>
          </div>
        </button>

        <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-2 mb-3">
          {[
            { id: 'direct', label: 'Contacts', icon: MessageCircle },
            { id: 'group', label: 'Group', icon: Users },
            { id: 'channel', label: 'Channel', icon: Megaphone },
            { id: 'community', label: 'Community', icon: Users },
            { id: 'join', label: 'Join', icon: Link2 },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id as typeof mode);
                setError('');
              }}
              className={`h-8 px-3 rounded-full text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all ${
                mode === id ? 'liquid-glass-active text-[#0e0f0e] font-semibold' : 'liquid-glass-subtle text-zinc-200 hover:brightness-110'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {error && (
          <p className="text-[12px] text-rose-400 bg-rose-500/10 rounded-xl px-3 py-2 mb-2">
            {error}
          </p>
        )}

        {mode === 'direct' && (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex items-center gap-2 mb-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Name, @username, email, or phone"
                  className="liquid-glass w-full h-10 rounded-full pl-9 pr-3 text-[13.5px] text-white placeholder-zinc-300/75 focus:outline-none focus:border-[#22c55e]"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowAddContact((v) => !v)}
                aria-label="Add contact"
                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-all ${
                  showAddContact
                    ? 'liquid-glass-green text-[#07130a]'
                    : 'liquid-glass-btn text-[#4ade80]'
                }`}
              >
                <UserPlus className="w-4.5 h-4.5" />
              </button>
            </div>

            {showAddContact && (
              <form
                onSubmit={handleAddContactSubmit}
                className="mb-3 rounded-2xl bg-[#202220] border border-white/[0.08] p-3 space-y-2"
              >
                <p className="text-[12px] font-semibold text-zinc-200">
                  Add contact
                </p>
                <input
                  type="text"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  placeholder="Full name"
                  className="w-full h-9 rounded-xl bg-black/30 border border-white/[0.08] px-3 text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#22c55e]"
                />
                <input
                  type="text"
                  value={newContactValue}
                  onChange={(e) => setNewContactValue(e.target.value)}
                  required
                  placeholder="Phone number, email, or @username"
                  className="w-full h-9 rounded-xl bg-black/30 border border-white/[0.08] px-3 text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#22c55e]"
                />
                <button
                  type="submit"
                  className="w-full h-9 rounded-full bg-[#22c55e] hover:bg-[#1fb355] text-[#08120a] font-semibold text-[12.5px] flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add or invite contact
                </button>
              </form>
            )}

            <div className="flex-1 overflow-y-auto space-y-1.5 no-scrollbar min-h-[180px]">
              {loading && (
                <p className="text-[12.5px] text-zinc-500 text-center py-6">Searching users…</p>
              )}

              {users.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => handleStartDirect(u)}
                  className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-white/[0.06] text-left transition-colors"
                >
                  <Avatar
                    src={u.avatarUrl || undefined}
                    name={u.displayName}
                    size="sm"
                    isOnline={u.isOnline}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-white truncate">{u.displayName}</p>
                    <p className="text-[12px] text-zinc-400 truncate">
                      {u.username ? `@${u.username}` : u.bio}
                    </p>
                  </div>
                  <span className="text-[11.5px] font-medium text-[#25d366] shrink-0">
                    Chat
                  </span>
                </button>
              ))}

              {/* Not found -> show Invite card */}
              {!loading && users.length === 0 && (
                <div className="rounded-2xl bg-[#202220] border border-white/[0.08] p-4 text-center space-y-2.5 my-2">
                  <div className="w-10 h-10 rounded-full bg-[#25d366]/15 text-[#25d366] flex items-center justify-center mx-auto">
                    <UserPlus className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-[13.5px] font-semibold text-white">
                      {trimmedQuery
                        ? `${trimmedQuery} isn't on VibeChat yet`
                        : 'No other accounts found yet'}
                    </p>
                    <p className="text-[12px] text-zinc-400 mt-0.5 leading-snug">
                      Send an invite link so they can join VibeChat and message you in real time.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2 justify-center pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleInvitePerson(trimmedQuery, trimmedQuery || 'Friend')}
                      className="h-9 px-4 rounded-full bg-[#25d366] hover:bg-[#1fb355] text-[#08120a] font-semibold text-[12.5px] flex items-center gap-1.5"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Invite
                    </button>

                    {isPhone && (
                      <a
                        href={`sms:${encodeURIComponent(trimmedQuery)}?body=${encodeURIComponent(
                          buildInviteMessage()
                        )}`}
                        onClick={() => addInvitedRecord(trimmedQuery, trimmedQuery)}
                        className="h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12.5px] font-medium flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5 text-[#25d366]" />
                        SMS
                      </a>
                    )}

                    {isEmail && (
                      <a
                        href={`mailto:${encodeURIComponent(trimmedQuery)}?subject=${encodeURIComponent(
                          'Join me on VibeChat'
                        )}&body=${encodeURIComponent(buildInviteMessage())}`}
                        onClick={() => addInvitedRecord(trimmedQuery, trimmedQuery)}
                        className="h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12.5px] font-medium flex items-center gap-1.5"
                      >
                        <Mail className="w-3.5 h-3.5 text-[#25d366]" />
                        Email
                      </a>
                    )}

                    {!isPhone && !isEmail && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(buildInviteMessage(trimmedQuery));
                            onNotify('Invite link copied', 'Paste it anywhere to invite friends.');
                          } catch {
                            onNotify('Share link', appUrl);
                          }
                        }}
                        className="h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12.5px] font-medium flex items-center gap-1.5"
                      >
                        <Copy className="w-3.5 h-3.5 text-zinc-300" />
                        Copy link
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Saved invited contacts */}
              {invited.length > 0 && (
                <div className="pt-2 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 px-1.5">
                    Invited contacts ({invited.length})
                  </p>
                  {invited.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-2xl bg-white/[0.03] border border-white/[0.05]"
                    >
                      <Avatar name={item.label} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium text-white truncate">
                          {item.label}
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {item.contact} · Not joined yet
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleInvitePerson(item.label, item.contact)}
                        className="px-2.5 py-1 rounded-full bg-[#25d366]/18 text-[#25d366] text-[11px] font-semibold hover:bg-[#25d366]/28 shrink-0"
                      >
                        Invite
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${item.label}`}
                        onClick={() => handleRemoveInvited(item.id)}
                        className="text-zinc-500 hover:text-rose-400 p-1 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {(mode === 'group' || mode === 'channel' || mode === 'community') && (
          <form onSubmit={handleCreateGroup} className="space-y-3 overflow-y-auto no-scrollbar">
            <div>
              <label className="text-[12px] text-zinc-400 block mb-1">
                {mode === 'channel'
                  ? 'Channel name'
                  : mode === 'community'
                  ? 'Community name'
                  : 'Group name'}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g. Weekend Crew"
                className="w-full h-10 bg-[#232423] border border-white/[0.08] rounded-xl px-3.5 text-[14px] text-white placeholder-zinc-500 focus:outline-none focus:border-[#22c55e]"
              />
            </div>

            <div>
              <label className="text-[12px] text-zinc-400 block mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this space about?"
                className="w-full h-10 bg-[#232423] border border-white/[0.08] rounded-xl px-3.5 text-[14px] text-white placeholder-zinc-500 focus:outline-none focus:border-[#22c55e]"
              />
            </div>

            {mode === 'channel' && (
              <div>
                <label className="text-[12px] text-zinc-400 block mb-1.5">Channel category</label>
                <div className="flex flex-wrap gap-1.5">
                  {CHANNEL_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`px-3 py-1.5 rounded-full text-[11.5px] font-medium transition-colors ${
                        category === cat
                          ? 'bg-[#25d366] text-[#09120b] font-semibold'
                          : 'bg-[#232423] text-zinc-300 hover:bg-white/[0.1]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {mode === 'group' && (
              <label className="flex items-center justify-between text-[13px] text-zinc-300 bg-[#232423] px-3.5 py-2.5 rounded-xl">
                <span>Require admin approval</span>
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className="accent-[#22c55e] w-4 h-4"
                />
              </label>
            )}

            {users.length > 0 && mode !== 'channel' && (
              <div>
                <p className="text-[12px] text-zinc-400 mb-1.5">
                  Add participants ({selectedIds.length} selected)
                </p>
                <div className="max-h-36 overflow-y-auto space-y-1 no-scrollbar">
                  {users.map((u) => {
                    const selected = selectedIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => toggleSelect(u.id)}
                        className="w-full flex items-center justify-between gap-2 p-2 rounded-xl hover:bg-white/[0.06]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar src={u.avatarUrl || undefined} name={u.displayName} size="sm" />
                          <span className="text-[13px] text-white truncate">{u.displayName}</span>
                        </div>
                        <span
                          className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                            selected
                              ? 'bg-[#22c55e] border-[#22c55e] text-[#09120b]'
                              : 'border-white/25'
                          }`}
                        >
                          {selected && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="submit"
              className="w-full h-11 rounded-full bg-[#22c55e] hover:bg-[#1fb355] text-[#08120a] font-semibold text-[14px]"
            >
              Create {mode}
            </button>
          </form>
        )}

        {mode === 'join' && (
          <form onSubmit={handleJoinInvite} className="space-y-3">
            <p className="text-[12.5px] text-zinc-400">
              Paste a VibeChat invite code or link to join a group or channel.
            </p>
            <input
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Invite code"
              required
              className="w-full h-11 bg-[#232423] border border-white/[0.08] rounded-xl px-3.5 text-[14px] text-white placeholder-zinc-500 focus:outline-none focus:border-[#22c55e]"
            />
            <button
              type="submit"
              className="w-full h-11 rounded-full bg-[#22c55e] text-[#08120a] font-semibold text-[14px]"
            >
              Join
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
