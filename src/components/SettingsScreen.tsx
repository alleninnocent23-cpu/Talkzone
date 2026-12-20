import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  ChevronRight,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  Loader2,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Shield,
  Sun,
  Trash2,
  UserX,
  Lock,
  Info,
  HardDrive,
  Star,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { DbUser, PublicUser, SessionEntry, PrivacyLevel, StarredMessageEntry } from '../types';
import { api, compressImageFile } from '../lib/api';
import { isVideoFile } from '../lib/media';
import {
  clearDeviceMedia,
  createLocalMediaId,
  dataUrlToBlob,
  formatBytes,
  getDeviceStorageUsage,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import {
  loadAppBackground,
  saveAppBackground,
  saveGlobalChatBackground,
  type CustomBackgroundConfig,
} from '../lib/appearance';
import { logOut } from '../lib/firebase';
import {
  decryptDirectText,
  getOrCreateIdentityKeyPair,
  isE2eeMetadata,
  regenerateIdentityKeyPair,
} from '../lib/crypto';
import {
  isChatSoundsEnabled,
  playChatSound,
  setChatSoundsEnabled,
} from '../lib/chatSounds';
import { TALKZONE_LOGO_URL } from '../data';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';

interface SettingsScreenProps {
  me: DbUser;
  pushEnabled: boolean;
  webPushActive?: boolean;
  onTogglePush: () => void;
  onTestNotification: () => void;
  onUpdated: (user: DbUser) => void;
  onOpenProfile: () => void;
  onOpenConversation?: (conversationId: number, messageId?: number) => void;
  onOpenLogo: () => void;
  onNotify: (msg: string) => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  me,
  pushEnabled,
  webPushActive = false,
  onTogglePush,
  onTestNotification,
  onUpdated,
  onOpenProfile,
  onOpenConversation,
  onOpenLogo,
  onNotify,
}) => {
  const [sessions, setSessions] = useState<SessionEntry[]>([]);
  const [blocked, setBlocked] = useState<PublicUser[]>([]);
  const [fingerprint, setFingerprint] = useState<string>('');
  const [pinInput, setPinInput] = useState('');
  const [showPinForm, setShowPinForm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deviceUsage, setDeviceUsage] = useState({ count: 0, totalBytes: 0 });
  const [starredList, setStarredList] = useState<Array<StarredMessageEntry & { decryptedBody: string }>>([]);
  const [showStarred, setShowStarred] = useState(false);
  const [chatSoundsOn, setChatSoundsOn] = useState(() => isChatSoundsEnabled());
  const [appBg, setAppBg] = useState<CustomBackgroundConfig | null>(() => loadAppBackground());
  const appBgFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.getSessions().then(setSessions).catch(() => {});
    api.getBlocks().then(setBlocked).catch(() => {});
    getOrCreateIdentityKeyPair().then((kp) => {
      if (kp) setFingerprint(kp.fingerprint);
    });
    getDeviceStorageUsage().then(setDeviceUsage).catch(() => {});
    api
      .getStarredMessages()
      .then(async (items) => {
        const resolved = await Promise.all(
          items.map(async (item) => {
            if (item.type === 'text' && isE2eeMetadata(item.metadata)) {
              const dec = await decryptDirectText({
                metadata: item.metadata,
                body: item.body,
                peerPublicKeyJwk: item.otherPublicKeyJwk,
                cacheKey: `msg:${item.id}`,
              });
              return { ...item, decryptedBody: dec.text };
            }
            return { ...item, decryptedBody: item.body };
          })
        );
        setStarredList(resolved);
      })
      .catch(() => {});
  }, []);

  const updatePrivacy = async (patch: Partial<DbUser>) => {
    try {
      const updated = await api.updateMe(patch);
      onUpdated(updated);
      onNotify('Privacy setting saved');
    } catch {
      onNotify('Could not update setting');
    }
  };

  const handleSetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pinInput.trim();
    if (!/^\d{4,6}$/.test(clean)) {
      onNotify('PIN must be 4–6 digits.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.setPin(clean);
      onUpdated({ ...me, hasAppLock: res.hasAppLock });
      setPinInput('');
      setShowPinForm(false);
      onNotify('App Lock PIN enabled');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to set PIN');
    } finally {
      setBusy(false);
    }
  };

  const handleRemovePin = async () => {
    setBusy(true);
    try {
      await api.setPin(null);
      onUpdated({ ...me, hasAppLock: false });
      onNotify('App Lock disabled');
    } catch {
      onNotify('Could not disable PIN');
    } finally {
      setBusy(false);
    }
  };

  const handleRegenKey = async () => {
    const kp = await regenerateIdentityKeyPair();
    if (!kp) return;
    setFingerprint(kp.fingerprint);
    try {
      const updated = await api.updateMe({ publicKeyJwk: JSON.stringify(kp.publicKeyJwk) });
      onUpdated(updated);
      onNotify('Identity key rotated');
    } catch {
      onNotify('Key rotated locally');
    }
  };

  const handleToggleTheme = async () => {
    const next = me.theme === 'dark' ? 'light' : 'dark';
    try {
      const updated = await api.updateMe({ theme: next });
      onUpdated(updated);
    } catch {
      onUpdated({ ...me, theme: next });
    }
  };

  const handleDeleteAccount = async () => {
    setBusy(true);
    try {
      await api.deleteAccount();
      await logOut();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Account deletion failed');
      setBusy(false);
    }
  };

  const privacyChoices: PrivacyLevel[] = ['everyone', 'contacts', 'nobody'];

  return (
    <div className="anim-screen-enter relative z-10 flex flex-col h-full bg-transparent text-white overflow-hidden">
      <FadeHeaderScrim height={88} />
      <div className="pointer-events-auto absolute top-0 left-0 right-0 z-20 px-4 pt-5 pb-3">
        <h1 className="text-[28px] font-semibold tracking-tight leading-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
          Settings
        </h1>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 pt-[74px] pb-28 space-y-4 no-scrollbar">
        {/* Profile summary card */}
        <button
          type="button"
          onClick={onOpenProfile}
          className="w-full rounded-[26px] bg-[#181918] hover:bg-[#1f201f] border border-white/[0.06] p-4 flex items-center gap-3.5 text-left transition-colors"
        >
          <Avatar
            src={me.avatarUrl || undefined}
            name={me.displayName}
            size="md"
            isOnline
            className="w-14 h-14"
          />
          <div className="flex-1 min-w-0">
            <p className="text-[16px] font-semibold truncate">{me.displayName}</p>
            <p className="text-[12.5px] text-zinc-400 truncate">
              {me.username ? `@${me.username}` : me.email}
            </p>
            <p className="text-[11.5px] text-zinc-500 truncate mt-0.5">{me.bio}</p>
          </div>
          <ChevronRight className="w-4.5 h-4.5 text-zinc-500 shrink-0" />
        </button>

        {/* Notifications & Theme */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] divide-y divide-white/[0.05] overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3.5">
            <div className="flex items-center gap-3">
              {pushEnabled ? (
                <Bell className="w-4.5 h-4.5 text-[#25d366]" />
              ) : (
                <BellOff className="w-4.5 h-4.5 text-zinc-400" />
              )}
              <div>
                <p className="text-[14px] font-medium">Push notifications</p>
                <p className="text-[11.5px] text-zinc-400">
                  {pushEnabled
                    ? webPushActive
                      ? 'Background Web Push active (works even when app is closed)'
                      : 'Outside-app system notifications & chime enabled'
                    : 'Notifications muted'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onTogglePush}
              className={`w-11 h-6 rounded-full transition-colors relative ${
                pushEnabled ? 'bg-[#25d366]' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                  pushEnabled ? 'left-5.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            onClick={onTestNotification}
            className="w-full flex items-center justify-between px-4 py-3 text-[13.5px] text-[#25d366] hover:bg-white/[0.04] transition-colors"
          >
            <span>Send test notification</span>
            <ChevronRight className="w-4 h-4 text-zinc-500" />
          </button>

          <div className="flex items-center justify-between px-4 py-3.5">
            <div className="flex items-center gap-3">
              {chatSoundsOn ? (
                <Volume2 className="w-4.5 h-4.5 text-[#25d366]" />
              ) : (
                <VolumeX className="w-4.5 h-4.5 text-zinc-400" />
              )}
              <div>
                <p className="text-[14px] font-medium">Chat sounds</p>
                <p className="text-[11.5px] text-zinc-400">
                  Bubble sent, typing & emoji popup sounds
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = !chatSoundsOn;
                setChatSoundsOn(next);
                setChatSoundsEnabled(next);
                if (next) playChatSound('send', true);
                onNotify(next ? 'Chat sounds enabled' : 'Chat sounds muted');
              }}
              className={`w-11 h-6 rounded-full transition-colors relative ${
                chatSoundsOn ? 'bg-[#25d366]' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                  chatSoundsOn ? 'left-5.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            onClick={handleToggleTheme}
            className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-white/[0.04] transition-colors"
          >
            <div className="flex items-center gap-3">
              {me.theme === 'dark' ? (
                <Moon className="w-4.5 h-4.5 text-zinc-300" />
              ) : (
                <Sun className="w-4.5 h-4.5 text-amber-400" />
              )}
              <span className="text-[14px] font-medium">Appearance</span>
            </div>
            <span className="text-[12.5px] text-zinc-400 capitalize flex items-center gap-1">
              <Palette className="w-3.5 h-3.5" />
              {me.theme}
            </span>
          </button>

          <div className="px-4 py-3.5 space-y-2.5">
            <input
              ref={appBgFileRef}
              type="file"
              accept="image/*,video/*,.mp4,.webm,.mov,.m4v,.3gp,.mkv,.ogv"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                e.target.value = '';
                const isVid = isVideoFile(file);
                if (isVid && file.size > 60 * 1024 * 1024) {
                  onNotify('UI background video must be under 60 MB.');
                  return;
                }
                try {
                  const mediaId = `app-bg-${createLocalMediaId()}`;
                  if (isVid) {
                    const mime = file.type && file.type.startsWith('video/')
                      ? file.type
                      : file.name.toLowerCase().endsWith('.webm')
                      ? 'video/webm'
                      : file.name.toLowerCase().endsWith('.mov')
                      ? 'video/quicktime'
                      : 'video/mp4';
                    await saveDeviceMedia(mediaId, file, mime, file.name);
                  } else {
                    const compressed = await compressImageFile(file, 1440, 0.84);
                    const blob = dataUrlToBlob(compressed);
                    await saveDeviceMedia(mediaId, blob, blob.type || 'image/jpeg', file.name);
                  }
                  const cfg: CustomBackgroundConfig = {
                    mediaId,
                    mediaType: isVid ? 'video' : 'image',
                    dim: appBg?.dim ?? 0.4,
                  };
                  saveAppBackground(cfg);
                  saveGlobalChatBackground(cfg);
                  setAppBg(cfg);
                  getDeviceStorageUsage().then(setDeviceUsage).catch(() => {});
                  onNotify(isVid ? 'Video UI background applied' : 'Photo UI background applied');
                } catch {
                  onNotify('Could not set UI background');
                }
              }}
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <ImageIcon className="w-4.5 h-4.5 text-[#25d366] shrink-0" />
                <div className="min-w-0">
                  <p className="text-[14px] font-medium">Custom UI background</p>
                  <p className="text-[11.5px] text-zinc-400 truncate">
                    {appBg ? `Using local ${appBg.mediaType}` : 'Use a photo or video behind the app'}
                  </p>
                </div>
              </div>
              {appBg ? (
                <button
                  type="button"
                  onClick={() => {
                    saveAppBackground(null);
                    saveGlobalChatBackground(null);
                    setAppBg(null);
                    onNotify('Background reset for app and all chats');
                  }}
                  className="text-[12px] text-rose-400 shrink-0"
                >
                  Reset
                </button>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => appBgFileRef.current?.click()}
              className="w-full h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12.5px] font-medium text-white transition-colors"
            >
              Choose photo or video
            </button>
            <p className="text-[11px] text-zinc-500">
              Applies to the app backdrop and as default background for all chats.
            </p>

            {appBg && (
              <label className="block text-[11.5px] text-zinc-400">
                <div className="flex justify-between mb-1">
                  <span>Background dim</span>
                  <span className="tabular-nums text-zinc-200">
                    {Math.round(appBg.dim * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={0.85}
                  step={0.05}
                  value={appBg.dim}
                  onChange={(e) => {
                    const next = { ...appBg, dim: Number(e.target.value) };
                    setAppBg(next);
                    saveAppBackground(next);
                  }}
                  className="w-full accent-[#25d366]"
                />
              </label>
            )}
          </div>
        </div>

        {/* Privacy */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-3">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
            <Shield className="w-3.5 h-3.5 text-[#25d366]" />
            Privacy
          </div>

          {(
            [
              ['privacyLastSeen', 'Last seen & online'],
              ['privacyPhoto', 'Profile photo'],
              ['privacyAbout', 'About / Bio'],
            ] as const
          ).map(([field, label]) => (
            <div key={field} className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] text-zinc-200">{label}</span>
              <select
                value={me[field]}
                onChange={(e) =>
                  updatePrivacy({ [field]: e.target.value as PrivacyLevel })
                }
                className="bg-[#232523] border border-white/[0.08] rounded-xl px-2.5 py-1.5 text-[12.5px] text-white focus:outline-none focus:border-[#25d366]"
              >
                {privacyChoices.map((c) => (
                  <option key={c} value={c} className="bg-[#181918]">
                    {c.charAt(0).toUpperCase() + c.slice(1)}
                  </option>
                ))}
              </select>
            </div>
          ))}

          <div className="flex items-center justify-between pt-1">
            <span className="text-[13.5px] text-zinc-200">Read receipts</span>
            <button
              type="button"
              onClick={() => updatePrivacy({ readReceipts: !me.readReceipts })}
              className={`w-11 h-6 rounded-full transition-colors relative ${
                me.readReceipts ? 'bg-[#25d366]' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                  me.readReceipts ? 'left-5.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Security & Cryptography */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-3">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
            <Lock className="w-3.5 h-3.5 text-[#25d366]" />
            Security
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-zinc-300" />
              <div>
                <p className="text-[13.5px] font-medium">App Lock PIN</p>
                <p className="text-[11.5px] text-zinc-400">
                  {me.hasAppLock ? 'Enabled (scrypt-hashed)' : 'Not set'}
                </p>
              </div>
            </div>
            {me.hasAppLock ? (
              <button
                type="button"
                onClick={handleRemovePin}
                disabled={busy}
                className="text-[12px] text-red-400 hover:text-red-300"
              >
                Disable
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowPinForm((v) => !v)}
                className="text-[12px] text-[#25d366] font-medium"
              >
                Set PIN
              </button>
            )}
          </div>

          {showPinForm && (
            <form onSubmit={handleSetPin} className="flex gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="4–6 digit PIN"
                className="flex-1 h-10 px-3 rounded-xl bg-white/[0.05] border border-white/[0.08] text-[13.5px] focus:outline-none focus:border-[#25d366]"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 rounded-xl bg-[#25d366] text-[#09120b] font-semibold text-[13px]"
              >
                Save
              </button>
            </form>
          )}

          <div className="pt-2 border-t border-white/[0.05] space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-medium text-zinc-200">
                Web Crypto identity key (ECDH P-256)
              </p>
              <button
                type="button"
                onClick={handleRegenKey}
                className="text-[11.5px] text-[#25d366] inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Rotate
              </button>
            </div>
            <p className="text-[11px] font-mono text-zinc-400 break-all">
              {fingerprint || 'Generating keypair…'}
            </p>
            <p className="text-[11px] text-zinc-500">
              Private key stays on this device; direct text chats are end-to-end encrypted with AES-256-GCM over ECDH P-256.
            </p>
          </div>
        </div>

        {/* Starred Messages Browser */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-2.5">
          <button
            type="button"
            onClick={() => setShowStarred((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
              Starred messages ({starredList.length})
            </div>
            <ChevronRight
              className={`w-4 h-4 text-zinc-500 transition-transform ${
                showStarred ? 'rotate-90' : ''
              }`}
            />
          </button>

          {showStarred && (
            starredList.length === 0 ? (
              <p className="text-[12px] text-zinc-500 pt-1">
                Tap any message in a chat and choose Star message to save it here.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.05] max-h-72 overflow-y-auto no-scrollbar">
                {starredList.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenConversation?.(item.conversationId, item.id)}
                    className="w-full py-2.5 text-left hover:bg-white/[0.04] rounded-xl px-1.5 transition-colors space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[#25d366] truncate">
                        {item.senderName} · {item.conversationName}
                      </span>
                      <span className="text-[10.5px] text-zinc-500 shrink-0 tabular-nums">
                        {new Date(item.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="text-[13px] text-zinc-200 line-clamp-2">
                      {item.type === 'text'
                        ? item.decryptedBody
                        : item.mediaName || `[${item.type}]`}
                    </p>
                  </button>
                ))}
              </div>
            )
          )}
        </div>

        {/* Device Media Storage (this phone only) */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <HardDrive className="w-3.5 h-3.5 text-[#25d366]" />
              Device storage
            </div>
            <span className="text-[12px] text-zinc-300 tabular-nums">
              {deviceUsage.count} items · {formatBytes(deviceUsage.totalBytes)}
            </span>
          </div>
          <p className="text-[11.5px] text-zinc-400 leading-relaxed">
            Photos, videos, voice notes, files, custom stickers, custom backgrounds, and offline messages are stored directly on this device. Clearing cached chat media keeps your custom stickers safe.
          </p>
          <button
            type="button"
            disabled={deviceUsage.count === 0}
            onClick={async () => {
              await clearDeviceMedia(false);
              const nextUsage = await getDeviceStorageUsage();
              setDeviceUsage(nextUsage);
              onNotify('Cleared cached chat media (custom stickers kept)');
            }}
            className="w-full h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 text-[12.5px] font-medium text-zinc-200 transition-colors"
          >
            Clear cached chat media
          </button>
        </div>

        {/* Linked devices / Active sessions */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
            <Laptop className="w-3.5 h-3.5 text-[#25d366]" />
            Linked devices ({sessions.length})
          </div>
          {sessions.length === 0 ? (
            <p className="text-[12px] text-zinc-500">This browser session is active.</p>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between py-2 gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px] truncate">{s.deviceLabel}</p>
                    <p className="text-[11px] text-zinc-500">
                      Active {new Date(s.lastActiveAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.removeSession(s.id);
                      setSessions((prev) => prev.filter((x) => x.id !== s.id));
                      onNotify('Session removed');
                    }}
                    className="text-[11.5px] text-red-400 shrink-0"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Blocked users */}
        {blocked.length > 0 && (
          <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <UserX className="w-3.5 h-3.5 text-red-400" />
              Blocked contacts ({blocked.length})
            </div>
            {blocked.map((u) => (
              <div key={u.id} className="flex items-center justify-between py-1">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar src={u.avatarUrl || undefined} name={u.displayName} size="sm" />
                  <span className="text-[13.5px] truncate">{u.displayName}</span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.unblockUser(u.id);
                    setBlocked((prev) => prev.filter((b) => b.id !== u.id));
                    onNotify(`Unblocked ${u.displayName}`);
                  }}
                  className="text-[12px] text-[#25d366]"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Branding & Sign-in note */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] overflow-hidden divide-y divide-white/[0.05]">
          <button
            type="button"
            onClick={onOpenLogo}
            className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
          >
            <img
              src={TALKZONE_LOGO_URL}
              alt="ChatHub"
              className="w-9 h-9 rounded-xl object-cover bg-black shrink-0"
            />
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-medium">ChatHub logo & design</p>
              <p className="text-[11.5px] text-zinc-400">View app identity & brand assets</p>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-500" />
          </button>
          <div className="flex items-start gap-2.5 px-4 py-3 text-[11.5px] text-zinc-400">
            <Info className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
            <span>
              Signed in with Google. Email/Password and Phone OTP verification can be enabled anytime in Firebase Authentication settings.
            </span>
          </div>
        </div>

        {/* Account actions */}
        <div className="space-y-2 pb-4">
          <button
            type="button"
            onClick={() => logOut()}
            className="w-full h-11 rounded-full bg-[#181918] hover:bg-white/[0.07] border border-white/[0.08] text-white text-[13.5px] font-medium flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-4 h-4" /> Sign out
          </button>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="w-full h-10 rounded-full text-red-400 hover:bg-red-500/10 text-[13px] flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete account
            </button>
          ) : (
            <div className="rounded-2xl bg-red-500/10 border border-red-500/25 p-3.5 text-center space-y-2.5">
              <p className="text-[12.5px] text-red-200">
                Permanently delete your ChatHub account and messages?
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="flex-1 h-9 rounded-full bg-white/[0.08] text-[12.5px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDeleteAccount}
                  className="flex-1 h-9 rounded-full bg-red-500 hover:bg-red-600 text-white font-semibold text-[12.5px] flex items-center justify-center gap-1"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
