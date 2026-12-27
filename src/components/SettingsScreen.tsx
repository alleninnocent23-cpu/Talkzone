import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  ChevronRight,
  Download,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  Loader2,
  LogOut,
  Moon,
  Palette,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  UserX,
  Lock,
  Info,
  HardDrive,
  Star,
  Volume2,
  VolumeX,
  Cloud,
  Fingerprint,
  UploadCloud,
  RotateCw,
  Users,
  Globe,
  AlarmClock,
  Crown,
  ShoppingBag,
  Briefcase,
  BarChart3,
  BadgeCheck,
  ShieldCheck,
} from 'lucide-react';
import { loadPreferredLanguage } from '../lib/language';
import { DynamicLockCard } from './DynamicLockCard';
import type {
  ConversationSummary,
  DbUser,
  PublicUser,
  SessionEntry,
  PrivacyLevel,
  StarredMessageEntry,
} from '../types';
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
  ACCENT_PRESETS,
  BUBBLE_PRESETS,
  DEFAULT_PERSONALIZATION,
  loadAppBackground,
  loadPersonalization,
  saveAppBackground,
  saveGlobalChatBackground,
  savePersonalization,
  type CustomBackgroundConfig,
  type GlassMode,
  type PersonalizationConfig,
} from '../lib/appearance';
import { logOut } from '../lib/firebase';
import {
  decryptDirectText,
  exportKeyRingSnapshot,
  getOrCreateIdentityKeyPair,
  isE2eeMetadata,
  regenerateIdentityKeyPair,
} from '../lib/crypto';
import {
  NOTIFICATION_TONES,
  isChatSoundsEnabled,
  loadGlobalNotificationTone,
  playChatSound,
  playNotificationTone,
  saveGlobalNotificationTone,
  setChatSoundsEnabled,
  type NotificationToneId,
} from '../lib/chatSounds';
import {
  exportAllChatsBackup,
  exportConversationAsHtml,
  exportConversationAsText,
} from '../lib/chatExport';
import {
  createEncryptedCloudBackup,
  decryptAndRestoreCloudBackup,
} from '../lib/cloudBackup';
import {
  disablePlatformBiometric,
  isBiometricEnabledForUser,
  isPlatformBiometricSupported,
  registerPlatformBiometric,
} from '../lib/biometrics';
import { TALKZONE_LOGO_URL } from '../data';
import { Avatar } from './Avatar';
import { FadeHeaderScrim } from './FadeHeader';
import { QrInviteModal } from './QrInviteModal';
import { LinkDeviceScannerModal } from './LinkDeviceScannerModal';
import { KeyTransferModal } from './KeyTransferModal';
import { StorageManagerModal } from './StorageManagerModal';
import {
  loadReminders,
  onRemindersChange,
  removeMessageReminder,
  type MessageReminder,
} from '../lib/reminders';

interface SettingsScreenProps {
  me: DbUser;
  uid: string;
  customFilters?: string[];
  conversations?: ConversationSummary[];
  pushEnabled: boolean;
  webPushActive?: boolean;
  onTogglePush: () => void;
  onTestNotification: () => void;
  onUpdated: (user: DbUser) => void;
  onRestoredBackup?: (data: {
    customFilters: string[];
    lockedChatIds: number[];
    theme: 'dark' | 'light';
  }) => void;
  onOpenProfile: () => void;
  onOpenConversation?: (conversationId: number, messageId?: number) => void;
  onScannedInvite?: (payload: { type: 'user' | 'group'; value: string }) => void;
  onOpenLogo: () => void;
  preferredLanguage?: string;
  savedAccountsCount?: number;
  onOpenLanguagePicker?: () => void;
  onOpenAccountSwitcher?: () => void;
  onCheckUpdates?: () => void;
  onOpenSubscriptions?: () => void;
  onOpenStore?: () => void;
  onOpenBusiness?: () => void;
  onOpenInsights?: () => void;
  onOpenAdmin?: () => void;
  onNotify: (msg: string) => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  me,
  uid,
  customFilters = [],
  conversations = [],
  pushEnabled,
  webPushActive = false,
  onTogglePush,
  onTestNotification,
  onUpdated,
  onRestoredBackup,
  onOpenProfile,
  onOpenConversation,
  onScannedInvite,
  onOpenLogo,
  preferredLanguage,
  savedAccountsCount = 1,
  onOpenLanguagePicker,
  onOpenAccountSwitcher,
  onCheckUpdates,
  onOpenSubscriptions,
  onOpenStore,
  onOpenBusiness,
  onOpenInsights,
  onOpenAdmin,
  onNotify,
}) => {
  const [sessions, setSessions] = useState<Array<SessionEntry & { isCurrent?: boolean }>>([]);
  const [newDeviceAlert, setNewDeviceAlert] = useState(false);
  const [revokingOthers, setRevokingOthers] = useState(false);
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
  const [globalTone, setGlobalTone] = useState<NotificationToneId>(() => loadGlobalNotificationTone());
  const [exportConvId, setExportConvId] = useState<string>('all');
  const [exporting, setExporting] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [showLinkScanner, setShowLinkScanner] = useState(false);
  const [showKeyTransfer, setShowKeyTransfer] = useState(false);
  const [showStorageManager, setShowStorageManager] = useState(false);
  const [reminders, setReminders] = useState<MessageReminder[]>(() => loadReminders());
  const [appBg, setAppBg] = useState<CustomBackgroundConfig | null>(() => loadAppBackground());
  const [personalization, setPersonalization] = useState<PersonalizationConfig>(() => loadPersonalization());
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(() => isBiometricEnabledForUser(me.id));
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [cloudBackupMeta, setCloudBackupMeta] = useState<{
    exists: boolean;
    updatedAt: string | null;
    messageCount: number;
    conversationCount: number;
  }>({ exists: false, updatedAt: null, messageCount: 0, conversationCount: 0 });
  const [cloudBackupBusy, setCloudBackupBusy] = useState<'backup' | 'restore' | 'delete' | null>(null);
  const [themeSyncAt, setThemeSyncAt] = useState<string | null>(null);
  const appBgFileRef = useRef<HTMLInputElement>(null);
  const prefSyncTimerRef = useRef<number | null>(null);

  const schedulePrefSync = (patch: Parameters<typeof api.updatePreferences>[0]) => {
    if (prefSyncTimerRef.current) clearTimeout(prefSyncTimerRef.current);
    prefSyncTimerRef.current = window.setTimeout(() => {
      api
        .updatePreferences(patch)
        .then((res) => setThemeSyncAt(res.updatedAt))
        .catch(() => {});
    }, 350);
  };

  const updatePersonalization = (patch: Partial<PersonalizationConfig>) => {
    const next: PersonalizationConfig = { ...personalization, ...patch };
    setPersonalization(next);
    savePersonalization(next);
    schedulePrefSync({
      accentColor: next.accentColor,
      bubbleColor: next.bubbleColor,
      glassMode: next.glassMode,
    });
  };

  useEffect(() => {
    setReminders(loadReminders());
    return onRemindersChange(() => setReminders(loadReminders()));
  }, []);

  useEffect(() => {
    api
      .getSessions()
      .then((res) => {
        setSessions(res.sessions);
        setNewDeviceAlert(Boolean(res.isNewDeviceAlert));
      })
      .catch(() => {});
    api.getBlocks().then(setBlocked).catch(() => {});
    api
      .getCloudBackup()
      .then((res) => {
        setCloudBackupMeta({
          exists: res.exists,
          updatedAt: res.updatedAt,
          messageCount: res.messageCount,
          conversationCount: res.conversationCount,
        });
      })
      .catch(() => {});
    api
      .getPreferences()
      .then((res) => {
        if (res.updatedAt) setThemeSyncAt(res.updatedAt);
      })
      .catch(() => {});
    isPlatformBiometricSupported().then(setBiometricSupported).catch(() => setBiometricSupported(false));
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
    return () => {
      if (prefSyncTimerRef.current) clearTimeout(prefSyncTimerRef.current);
    };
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
      const snapshot = await exportKeyRingSnapshot(uid);
      if (snapshot) {
        api.putSyncedKeyRing(snapshot).catch(() => {});
      }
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
      schedulePrefSync({ theme: next });
    } catch {
      onUpdated({ ...me, theme: next });
    }
  };

  const handleToggleBiometric = async () => {
    if (biometricBusy) return;
    setBiometricBusy(true);
    try {
      if (biometricEnabled) {
        disablePlatformBiometric();
        setBiometricEnabled(false);
        await api.updatePreferences({ biometricEnabled: false }).catch(() => {});
        onNotify('Biometric unlock disabled on this device');
      } else {
        await registerPlatformBiometric({
          userId: me.id,
          email: me.email,
          displayName: me.displayName,
        });
        setBiometricEnabled(true);
        await api.updatePreferences({ biometricEnabled: true }).catch(() => {});
        onNotify('Fingerprint / Face ID unlock enabled');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update biometric unlock');
    } finally {
      setBiometricBusy(false);
    }
  };

  const handleCloudBackupNow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cloudBackupBusy) return;
    setCloudBackupBusy('backup');
    try {
      const created = await createEncryptedCloudBackup(
        backupPassphrase,
        uid,
        me,
        conversations,
        customFilters
      );
      const saved = await api.saveCloudBackup({
        ...created.envelope,
        messageCount: created.messageCount,
        conversationCount: created.conversationCount,
      });
      setCloudBackupMeta({
        exists: true,
        updatedAt: saved.updatedAt,
        messageCount: saved.messageCount,
        conversationCount: saved.conversationCount,
      });
      onNotify(`Encrypted cloud backup saved (${saved.messageCount} messages)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create cloud backup');
    } finally {
      setCloudBackupBusy(null);
    }
  };

  const handleRestoreCloudBackup = async () => {
    if (cloudBackupBusy) return;
    setCloudBackupBusy('restore');
    try {
      const fetched = await api.getCloudBackup();
      if (!fetched.exists || !fetched.payload) {
        onNotify('No encrypted cloud backup found on your account.');
        return;
      }
      const restored = await decryptAndRestoreCloudBackup(
        backupPassphrase,
        uid,
        me,
        fetched.payload
      );
      setPersonalization(loadPersonalization());
      setGlobalTone(loadGlobalNotificationTone());
      setChatSoundsOn(isChatSoundsEnabled());
      onUpdated({ ...me, theme: restored.theme });
      onRestoredBackup?.({
        customFilters: restored.customFilters,
        lockedChatIds: restored.lockedChatIds,
        theme: restored.theme,
      });
      onNotify(
        `Restored ${restored.restoredMessages} messages & chat themes from cloud`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not restore backup');
    } finally {
      setCloudBackupBusy(null);
    }
  };

  const handleDeleteCloudBackup = async () => {
    if (cloudBackupBusy) return;
    setCloudBackupBusy('delete');
    try {
      await api.deleteCloudBackup();
      setCloudBackupMeta({
        exists: false,
        updatedAt: null,
        messageCount: 0,
        conversationCount: 0,
      });
      onNotify('Cloud backup deleted');
    } catch {
      onNotify('Could not delete cloud backup');
    } finally {
      setCloudBackupBusy(null);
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
            frameId={me.equippedFrameId}
            effectId={me.equippedEffectId}
            badgeId={me.equippedBadgeId}
            className="w-14 h-14"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="text-[16px] font-semibold truncate">{me.displayName}</p>
              {(me.businessVerified || me.equippedBadgeId === 'badge-verified-creator') && (
                <BadgeCheck className="w-4 h-4 text-[#25d366] shrink-0" />
              )}
              {(me.subscriptionTier || 'free') !== 'free' && (
                <span
                  className={`text-[10.5px] font-semibold uppercase ${
                    me.subscriptionTier === 'pro' ? 'text-amber-300' : 'text-[#4ade80]'
                  }`}
                >
                  {me.subscriptionTier}
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-zinc-400 truncate">
              {me.username ? `@${me.username}` : me.email}
            </p>
            <p className="text-[11.5px] text-zinc-500 truncate mt-0.5">{me.bio}</p>
          </div>
          <ChevronRight className="w-4.5 h-4.5 text-zinc-500 shrink-0" />
        </button>

        {/* VibeChat Premium, Store, Business & Admin Controls */}
        {(onOpenSubscriptions || onOpenStore || onOpenBusiness || onOpenInsights || (me.role === 'admin' && onOpenAdmin)) && (
          <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] divide-y divide-white/[0.05] overflow-hidden">
            {onOpenSubscriptions && (
              <button
                type="button"
                onClick={onOpenSubscriptions}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center shrink-0">
                    <Crown className="w-4.5 h-4.5 text-amber-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-white">VibeChat Plus & Pro</p>
                    <p className="text-[11.5px] text-zinc-400 truncate">
                      {(me.subscriptionTier || 'free') === 'free'
                        ? 'Upgrade from ₦500/mo · Ad-free, themes & insights'
                        : `Active ${(me.subscriptionTier || 'free').toUpperCase()} plan${
                            me.subscriptionExpiresAt
                              ? ` · Expires ${new Date(me.subscriptionExpiresAt).toLocaleDateString()}`
                              : ''
                          }`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11.5px] font-semibold text-amber-300">
                    {me.subscriptionTier === 'free' ? 'Upgrade' : 'Manage'}
                  </span>
                  <ChevronRight className="w-4 h-4 text-zinc-500" />
                </div>
              </button>
            )}

            {onOpenStore && (
              <button
                type="button"
                onClick={onOpenStore}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#25d366]/15 border border-[#25d366]/30 flex items-center justify-center shrink-0">
                    <ShoppingBag className="w-4.5 h-4.5 text-[#25d366]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-white">VibeChat Digital Store</p>
                    <p className="text-[11.5px] text-zinc-400 truncate">
                      Stickers, animated reactions, themes, frames & badges
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
              </button>
            )}

            {onOpenBusiness && (
              <button
                type="button"
                onClick={onOpenBusiness}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
                    <Briefcase className="w-4.5 h-4.5 text-sky-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-white">VibeChat Business</p>
                    <p className="text-[11.5px] text-zinc-400 truncate">
                      {me.businessVerified
                        ? 'Verified business storefront · Analytics & quick replies'
                        : 'Storefront profile, verification & customer messaging tools'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
              </button>
            )}

            {onOpenInsights && (
              <button
                type="button"
                onClick={onOpenInsights}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-400/30 flex items-center justify-center shrink-0">
                    <BarChart3 className="w-4.5 h-4.5 text-purple-300" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-white">Account Insights</p>
                    <p className="text-[11.5px] text-zinc-400 truncate">
                      {me.subscriptionTier === 'pro'
                        ? 'Messaging velocity, media volume & top active threads'
                        : 'Pro tool · Unlock activity trends and chat analytics'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
              </button>
            )}

            {me.role === 'admin' && onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 bg-emerald-500/[0.06] hover:bg-emerald-500/[0.12] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4.5 h-4.5 text-[#25d366]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-white">Admin Revenue Dashboard</p>
                    <p className="text-[11.5px] text-emerald-300/90 truncate">
                      Revenue analytics, ads manager, verification & audit logs
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#25d366] shrink-0" />
              </button>
            )}
          </div>
        )}

        {/* Multi-Account Switcher & Language Preferences */}
        {(onOpenAccountSwitcher || onOpenLanguagePicker) && (
          <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] divide-y divide-white/[0.05] overflow-hidden">
            {onOpenAccountSwitcher && (
              <button
                type="button"
                onClick={onOpenAccountSwitcher}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#25d366]/15 border border-[#25d366]/30 flex items-center justify-center shrink-0">
                    <Users className="w-4.5 h-4.5 text-[#25d366]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-white">Accounts</p>
                    <p className="text-[11.5px] text-zinc-400 truncate">
                      {savedAccountsCount > 1
                        ? `${savedAccountsCount} accounts signed in · Switch instantly`
                        : 'Add another VibeChat account (up to 4)'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[12px] font-semibold text-[#25d366]">Switch</span>
                  <ChevronRight className="w-4 h-4 text-zinc-500" />
                </div>
              </button>
            )}

            {onOpenLanguagePicker && (
              <button
                type="button"
                onClick={onOpenLanguagePicker}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
                    <Globe className="w-4.5 h-4.5 text-sky-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-white">Language & translation</p>
                    <p className="text-[11.5px] text-zinc-400 truncate">
                      Messages translate into{' '}
                      <span className="text-zinc-200 font-medium">
                        {preferredLanguage || loadPreferredLanguage(me.id)}
                      </span>
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
              </button>
            )}
          </div>
        )}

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
                schedulePrefSync({ chatSoundsEnabled: next });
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

          <div className="px-4 py-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[13.5px] font-medium">Notification tone</p>
              <button
                type="button"
                onClick={() => playNotificationTone(globalTone)}
                className="inline-flex items-center gap-1 text-[11.5px] text-[#25d366] hover:underline"
              >
                <Play className="w-3 h-3" /> Preview
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {NOTIFICATION_TONES.map((t) => {
                const active = globalTone === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setGlobalTone(t.id);
                      saveGlobalNotificationTone(t.id);
                      schedulePrefSync({ globalTone: t.id });
                      playNotificationTone(t.id);
                      onNotify(`Notification tone set to ${t.label}`);
                    }}
                    className={`h-8 rounded-xl text-[12px] font-medium transition-all ${
                      active
                        ? 'bg-[#25d366] text-[#09120b] font-semibold'
                        : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.11]'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

        </div>

        {/* Personalization */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <Palette className="w-3.5 h-3.5 text-[#25d366]" />
              Personalization
            </div>
            <button
              type="button"
              onClick={() => {
                setPersonalization(DEFAULT_PERSONALIZATION);
                savePersonalization(DEFAULT_PERSONALIZATION);
                saveAppBackground(null);
                saveGlobalChatBackground(null);
                setAppBg(null);
                schedulePrefSync({
                  accentColor: DEFAULT_PERSONALIZATION.accentColor,
                  bubbleColor: DEFAULT_PERSONALIZATION.bubbleColor,
                  glassMode: DEFAULT_PERSONALIZATION.glassMode,
                });
                onNotify('Personalization reset to defaults');
              }}
              className="flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-white transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Reset all
            </button>
          </div>
          <p className="text-[11.5px] text-zinc-400">
            Themes and accent colors auto-sync across your signed-in devices{themeSyncAt ? ` · Synced ${new Date(themeSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.
          </p>

          {/* Light / Dark Theme */}
          <button
            type="button"
            onClick={handleToggleTheme}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] transition-colors"
          >
            <div className="flex items-center gap-2.5">
              {me.theme === 'dark' ? (
                <Moon className="w-4 h-4 text-zinc-300" />
              ) : (
                <Sun className="w-4 h-4 text-amber-400" />
              )}
              <span className="text-[13.5px] font-medium">Theme mode</span>
            </div>
            <span className="text-[12px] text-zinc-400 capitalize">{me.theme}</span>
          </button>



          {/* Accent Color */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-medium text-zinc-200">Accent color</p>
              <span className="text-[11px] font-mono text-zinc-400 uppercase">
                {personalization.accentColor}
              </span>
            </div>
            <div className="flex items-center flex-wrap gap-2">
              {ACCENT_PRESETS.map((preset) => {
                const active = personalization.accentColor === preset.color;
                return (
                  <button
                    key={preset.color}
                    type="button"
                    aria-label={preset.label}
                    title={preset.label}
                    onClick={() => updatePersonalization({ accentColor: preset.color })}
                    className={`w-7 h-7 rounded-full transition-transform ${
                      active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#181918] scale-105' : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.color }}
                  />
                );
              })}
              <label
                title="Custom accent color"
                className="relative w-7 h-7 rounded-full border border-dashed border-white/35 flex items-center justify-center text-[12px] text-zinc-300 cursor-pointer hover:border-white/70 overflow-hidden"
              >
                +
                <input
                  type="color"
                  aria-label="Pick custom accent color"
                  value={personalization.accentColor}
                  onChange={(e) => updatePersonalization({ accentColor: e.target.value })}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Outgoing Chat Bubble Color */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-medium text-zinc-200">Chat bubble color</p>
              <span className="text-[11px] font-mono text-zinc-400 uppercase">
                {personalization.bubbleColor}
              </span>
            </div>
            <div className="flex items-center flex-wrap gap-2">
              {BUBBLE_PRESETS.map((preset) => {
                const active = personalization.bubbleColor === preset.color;
                return (
                  <button
                    key={preset.color}
                    type="button"
                    aria-label={preset.label}
                    title={preset.label}
                    onClick={() => updatePersonalization({ bubbleColor: preset.color })}
                    className={`w-7 h-7 rounded-full border border-white/15 transition-transform ${
                      active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#181918] scale-105' : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.color }}
                  />
                );
              })}
              <label
                title="Custom bubble color"
                className="relative w-7 h-7 rounded-full border border-dashed border-white/35 flex items-center justify-center text-[12px] text-zinc-300 cursor-pointer hover:border-white/70 overflow-hidden"
              >
                +
                <input
                  type="color"
                  aria-label="Pick custom chat bubble color"
                  value={personalization.bubbleColor}
                  onChange={(e) => updatePersonalization({ bubbleColor: e.target.value })}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>
            </div>
            {/* Live preview bubble */}
            <div className="flex justify-end pt-1">
              <span
                className="px-3 py-1.5 rounded-2xl rounded-br-[5px] text-[12px] text-white border border-white/10"
                style={{ backgroundColor: personalization.bubbleColor }}
              >
                Outgoing message preview
              </span>
            </div>
          </div>

          {/* Video & Image Wallpaper */}
          <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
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
                  onNotify('Wallpaper video must be under 60 MB.');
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
                  onNotify(isVid ? 'Video wallpaper applied' : 'Image wallpaper applied');
                } catch {
                  onNotify('Could not set wallpaper');
                }
              }}
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <ImageIcon className="w-4 h-4 text-[#25d366] shrink-0" />
                <div className="min-w-0">
                  <p className="text-[13.5px] font-medium">Wallpaper</p>
                  <p className="text-[11.5px] text-zinc-400 truncate">
                    {appBg ? `Active ${appBg.mediaType} wallpaper` : 'Set an image or looping video wallpaper'}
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
                    onNotify('Wallpaper removed');
                  }}
                  className="text-[12px] text-rose-400 shrink-0"
                >
                  Remove
                </button>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => appBgFileRef.current?.click()}
              className="w-full h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12.5px] font-medium text-white transition-colors"
            >
              Choose image or video wallpaper
            </button>
            <p className="text-[11px] text-zinc-500">
              Supports photos and MP4/WebM/MOV videos (up to 60 MB). Applies to the app and all chats.
            </p>

            {appBg && (
              <label className="block text-[11.5px] text-zinc-400">
                <div className="flex justify-between mb-1">
                  <span>Wallpaper dim</span>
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
                    saveGlobalChatBackground(next);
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

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.05]">
            <div className="min-w-0">
              <p className="text-[13.5px] text-zinc-200">Approve message requests</p>
              <p className="text-[11.5px] text-zinc-400 leading-snug">
                People messaging you online must be agreed and accepted by you first.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(me.requireMessageApproval)}
              aria-label="Approve message requests"
              onClick={() =>
                updatePrivacy({ requireMessageApproval: !me.requireMessageApproval })
              }
              className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                me.requireMessageApproval ? 'bg-[#25d366]' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                  me.requireMessageApproval ? 'left-5.5' : 'left-0.5'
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

          {/* Biometric Unlock (Fingerprint / Face ID) */}
          <div className="pt-2 border-t border-white/[0.05] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Fingerprint className="w-4 h-4 text-[#25d366] shrink-0" />
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium">Biometric unlock</p>
                <p className="text-[11.5px] text-zinc-400">
                  {biometricEnabled
                    ? 'Fingerprint / Face ID active for app & locked chats'
                    : biometricSupported
                    ? 'Use device fingerprint or Face ID to unlock VibeChat & secret chats'
                    : 'Not available in this browser — uses App Lock PIN fallback'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={biometricBusy || (!biometricSupported && !biometricEnabled)}
              onClick={handleToggleBiometric}
              className={`shrink-0 px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors disabled:opacity-45 ${
                biometricEnabled
                  ? 'bg-red-500/15 text-red-400 hover:bg-red-500/25'
                  : 'bg-[#25d366]/18 text-[#25d366] hover:bg-[#25d366]/28'
              }`}
            >
              {biometricBusy ? 'Working…' : biometricEnabled ? 'Disable' : 'Enable'}
            </button>
          </div>

          <DynamicLockCard onNotify={onNotify} hidden />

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
            <button
              type="button"
              onClick={() => setShowKeyTransfer(true)}
              className="mt-1.5 w-full h-9 rounded-full bg-[#25d366]/14 hover:bg-[#25d366]/22 border border-[#25d366]/25 text-[#25d366] text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <QrCode className="w-3.5 h-3.5" />
              Transfer keys / Link device
            </button>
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

        {/* Upcoming Message Reminders */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <AlarmClock className="w-3.5 h-3.5 text-[#25d366]" />
              Upcoming reminders ({reminders.length})
            </div>
          </div>
          {reminders.length === 0 ? (
            <p className="text-[12px] text-zinc-500">
              Tap any message in a chat and choose Remind me to get notified later.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.05] max-h-60 overflow-y-auto no-scrollbar">
              {reminders.map((rem) => (
                <div key={rem.id} className="flex items-start justify-between gap-2 py-2.5">
                  <button
                    type="button"
                    onClick={() => onOpenConversation?.(rem.conversationId, rem.messageId)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="text-[12px] font-semibold text-[#25d366] truncate">
                      {rem.conversationName} · {new Date(rem.remindAt).toLocaleString()}
                    </p>
                    <p className="text-[12.5px] text-zinc-200 line-clamp-2 mt-0.5">
                      {rem.snippet}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      removeMessageReminder(rem.id);
                      onNotify('Reminder removed');
                    }}
                    aria-label="Remove reminder"
                    className="p-1.5 rounded-full text-zinc-400 hover:text-red-400 hover:bg-red-500/10 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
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
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowStorageManager(true)}
              className="flex-1 h-9 rounded-full bg-[#25d366]/14 hover:bg-[#25d366]/22 border border-[#25d366]/25 text-[12.5px] font-semibold text-[#25d366] transition-colors"
            >
              Manage storage
            </button>
            <button
              type="button"
              disabled={deviceUsage.count === 0}
              onClick={async () => {
                await clearDeviceMedia(false);
                const nextUsage = await getDeviceStorageUsage();
                setDeviceUsage(nextUsage);
                onNotify('Cleared cached chat media (custom stickers kept)');
              }}
              className="flex-1 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 text-[12.5px] font-medium text-zinc-200 transition-colors"
            >
              Clear cached
            </button>
          </div>
        </div>

        {/* Linked devices / Active sessions */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <Laptop className="w-3.5 h-3.5 text-[#25d366]" />
              Linked devices ({sessions.length})
            </div>
            {sessions.length > 1 && (
              <button
                type="button"
                disabled={revokingOthers}
                onClick={async () => {
                  setRevokingOthers(true);
                  try {
                    await api.removeOtherSessions();
                    setSessions((prev) => prev.filter((s) => s.isCurrent));
                    setNewDeviceAlert(false);
                    onNotify('Logged out all other devices');
                  } catch {
                    onNotify('Could not log out other devices');
                  } finally {
                    setRevokingOthers(false);
                  }
                }}
                className="text-[11px] font-medium text-red-400 hover:text-red-300 disabled:opacity-50"
              >
                {revokingOthers ? 'Removing…' : 'Log out others'}
              </button>
            )}
          </div>
          {newDeviceAlert && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-[11.5px] text-amber-200">
              New device sign-in detected. Review your linked devices below and revoke any you don&apos;t recognize.
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowLinkScanner(true)}
            className="w-full h-10 rounded-full bg-[#22c55e]/15 hover:bg-[#22c55e]/25 border border-[#25d366]/35 text-[#4ade80] font-semibold text-[13px] flex items-center justify-center gap-2 transition-colors"
          >
            <QrCode className="w-4 h-4" />
            Link desktop (scan QR code)
          </button>
          {sessions.length === 0 ? (
            <p className="text-[12px] text-zinc-500">This browser session is active.</p>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between py-2 gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-[13px] truncate">{s.deviceLabel}</p>
                      {s.isCurrent && (
                        <span className="text-[10px] font-medium text-[#4ade80] shrink-0">
                          This device
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-500">
                      Active {new Date(s.lastActiveAt).toLocaleString()}
                    </p>
                  </div>
                  {!s.isCurrent && (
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
                  )}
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

        {/* Encrypted Multi-Device Cloud Backup */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <Cloud className="w-3.5 h-3.5 text-[#25d366]" />
              Encrypted cloud backup
            </div>
            {cloudBackupMeta.exists && cloudBackupMeta.updatedAt && (
              <span className="text-[11px] text-[#25d366] tabular-nums">
                Saved {new Date(cloudBackupMeta.updatedAt).toLocaleDateString()}
              </span>
            )}
          </div>

          <p className="text-[11.5px] text-zinc-400 leading-relaxed">
            Your chats, folders, locked chat settings, and themes are encrypted on your device with AES-256-GCM before upload. Only your passphrase can unlock them.
          </p>

          {cloudBackupMeta.exists && (
            <div className="px-3 py-2 rounded-2xl bg-white/[0.04] flex items-center justify-between text-[12px] text-zinc-300">
              <span className="tabular-nums">
                {cloudBackupMeta.conversationCount} chats · {cloudBackupMeta.messageCount} messages
              </span>
              <button
                type="button"
                disabled={cloudBackupBusy !== null}
                onClick={handleDeleteCloudBackup}
                className="text-red-400 hover:text-red-300 text-[11.5px] font-medium"
              >
                Delete backup
              </button>
            </div>
          )}

          <form onSubmit={handleCloudBackupNow} className="space-y-2.5">
            <input
              type="password"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              placeholder="Backup encryption passphrase (min 4 chars)"
              className="w-full h-10 px-3 rounded-xl bg-white/[0.05] border border-white/[0.08] text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="submit"
                disabled={cloudBackupBusy !== null || backupPassphrase.trim().length < 4}
                className="h-9.5 rounded-full bg-[#25d366] hover:bg-[#22c55e] disabled:opacity-45 text-[#09120b] text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                {cloudBackupBusy === 'backup' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="w-3.5 h-3.5" />
                )}
                Back up now
              </button>
              <button
                type="button"
                disabled={
                  cloudBackupBusy !== null ||
                  !cloudBackupMeta.exists ||
                  backupPassphrase.trim().length < 4
                }
                onClick={handleRestoreCloudBackup}
                className="h-9.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-45 text-[12.5px] font-medium text-white flex items-center justify-center gap-1.5 transition-colors"
              >
                {cloudBackupBusy === 'restore' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCw className="w-3.5 h-3.5 text-[#25d366]" />
                )}
                Restore cloud
              </button>
            </div>
          </form>
        </div>

        {/* QR Code & Invites + Chat Export & Backup */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] p-4 space-y-4">
          <button
            type="button"
            onClick={() => setShowQr(true)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <QrCode className="w-4 h-4 text-[#25d366]" />
              <div className="text-left">
                <p className="text-[13.5px] font-medium">QR Code & Invites</p>
                <p className="text-[11px] text-zinc-400">Share your profile or scan to join</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-500" />
          </button>

          <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <Download className="w-3.5 h-3.5 text-[#25d366]" />
              Local chat export
            </div>
            <select
              value={exportConvId}
              onChange={(e) => setExportConvId(e.target.value)}
              className="w-full h-9.5 px-3 rounded-xl bg-[#232523] border border-white/[0.08] text-[13px] text-white focus:outline-none focus:border-[#25d366]"
            >
              <option value="all">All chats ({conversations.length})</option>
              {conversations.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={exporting || conversations.length === 0}
                onClick={async () => {
                  setExporting(true);
                  try {
                    if (exportConvId === 'all') {
                      const total = await exportAllChatsBackup(conversations, (id) =>
                        api.getMessages(id)
                      );
                      onNotify(`Backed up ${total} messages`);
                    } else {
                      const cid = Number(exportConvId);
                      const conv = conversations.find((c) => c.id === cid);
                      const msgs = await api.getMessages(cid);
                      exportConversationAsText(conv?.name || `Chat ${cid}`, msgs);
                      onNotify(`Exported ${msgs.length} messages (.txt)`);
                    }
                  } catch {
                    onNotify('Could not export chat');
                  } finally {
                    setExporting(false);
                  }
                }}
                className="h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12.5px] font-medium text-white flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                {exportConvId === 'all' ? 'Full backup' : 'Export .TXT'}
              </button>
              <button
                type="button"
                disabled={exporting || conversations.length === 0}
                onClick={async () => {
                  setExporting(true);
                  try {
                    if (exportConvId === 'all') {
                      const total = await exportAllChatsBackup(conversations, (id) =>
                        api.getMessages(id)
                      );
                      onNotify(`Backed up ${total} messages (.html)`);
                    } else {
                      const cid = Number(exportConvId);
                      const conv = conversations.find((c) => c.id === cid);
                      const msgs = await api.getMessages(cid);
                      exportConversationAsHtml(conv?.name || `Chat ${cid}`, msgs);
                      onNotify(`Exported ${msgs.length} messages (.html)`);
                    }
                  } catch {
                    onNotify('Could not export archive');
                  } finally {
                    setExporting(false);
                  }
                }}
                className="h-9 rounded-full bg-[#25d366]/18 hover:bg-[#25d366]/28 border border-[#25d366]/35 text-[#25d366] text-[12.5px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                HTML archive
              </button>
            </div>
          </div>
        </div>

        {/* Branding & Sign-in note */}
        <div className="rounded-[26px] bg-[#181918] border border-white/[0.06] overflow-hidden divide-y divide-white/[0.05]">
          <button
            type="button"
            onClick={onOpenLogo}
            className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-white/[0.04] transition-colors text-left"
          >
            <img
              src={TALKZONE_LOGO_URL}
              alt="VibeChat"
              className="w-9 h-9 rounded-xl object-cover bg-black shrink-0"
            />
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-medium">VibeChat logo & design</p>
              <p className="text-[11.5px] text-zinc-400">View app identity & brand assets</p>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-500" />
          </button>
          {onCheckUpdates && (
            <button
              type="button"
              onClick={onCheckUpdates}
              className="w-full flex items-center gap-3 px-4 py-3 text-left border-b border-white/[0.06] hover:bg-white/[0.03] transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-[#25d366]/15 text-[#25d366] flex items-center justify-center shrink-0">
                <RefreshCw className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-medium">Check for updates</p>
                <p className="text-[11.5px] text-zinc-400">
                  Update VibeChat safely without losing chats or media
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-zinc-500" />
            </button>
          )}
          <div className="flex items-start gap-2.5 px-4 py-3 text-[11.5px] text-zinc-400">
            <Info className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
            <span>
              Signed in with Google, Email, or a linked QR session. Manage active computers anytime from Linked devices above.
            </span>
          </div>
        </div>

        {showLinkScanner && (
          <LinkDeviceScannerModal
            onClose={() => setShowLinkScanner(false)}
            onLinked={() => {
              api
                .getSessions()
                .then((res) => setSessions(res.sessions))
                .catch(() => {});
            }}
            onNotify={onNotify}
          />
        )}

        {showQr && (
          <QrInviteModal
            title="QR Code & Invites"
            subtitle="Share your profile QR or scan a friend or group code."
            shareUrl={`${window.location.origin}/?addUser=${encodeURIComponent(
              me.username || String(me.id)
            )}`}
            shareCodeLabel={me.username ? `@${me.username}` : `ID #${me.id}`}
            onClose={() => setShowQr(false)}
            onScannedPayload={(payload) => {
              setShowQr(false);
              onScannedInvite?.(payload);
            }}
            onNotify={onNotify}
          />
        )}

        {showKeyTransfer && (
          <KeyTransferModal
            uid={uid}
            onImported={(pubJwk) => {
              onUpdated({ ...me, publicKeyJwk: JSON.stringify(pubJwk) });
              setShowKeyTransfer(false);
              getOrCreateIdentityKeyPair(uid)
                .then((kp) => {
                  if (kp) setFingerprint(kp.fingerprint);
                })
                .catch(() => {});
              exportKeyRingSnapshot(uid)
                .then((snapshot) => {
                  if (snapshot) api.putSyncedKeyRing(snapshot).catch(() => {});
                })
                .catch(() => {});
            }}
            onClose={() => setShowKeyTransfer(false)}
            onNotify={onNotify}
          />
        )}

        {showStorageManager && (
          <StorageManagerModal
            uid={uid}
            conversations={conversations}
            onChanged={() => {
              getDeviceStorageUsage().then(setDeviceUsage).catch(() => {});
            }}
            onClose={() => setShowStorageManager(false)}
            onNotify={onNotify}
          />
        )}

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
                Permanently delete your VibeChat account and messages?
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
