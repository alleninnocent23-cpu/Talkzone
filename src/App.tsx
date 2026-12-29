import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Archive,
  Loader2,
  Lock,
  Phone,
  Plus,
  Search,
  Sparkles,
  Unlock,
  Video,
  WifiOff,
  X,
} from 'lucide-react';
import {
  checkRedirectSignInResult,
  getActiveAccountSlotId,
  getActiveAuth,
  getFriendlyAuthError,
  getLinkedSession,
  getSavedAccounts,
  logOut,
  onActiveAccountChange,
  signInWithGoogle,
  upsertSavedAccount,
  type LinkedSessionEntry,
} from './lib/firebase';
import {
  checkServerHealth,
  getApiBaseUrl,
  resolveLiveServerBase,
  setCustomApiBaseUrl,
} from './lib/endpoints';
import { api, fileToDataUrl } from './lib/api';
import {
  playNotificationTone,
  saveGlobalNotificationTone,
  setChatSoundsEnabled,
  type NotificationToneId,
} from './lib/chatSounds';
import {
  decryptDirectText,
  exportKeyRingSnapshot,
  getOrCreateIdentityKeyPair,
  hydrateCryptoStore,
  isE2eeMetadata,
  mergeSyncedKeyRing,
  recallPlaintextForMessage,
} from './lib/crypto';
import { GlobalSearchResults, type GlobalSearchHit } from './components/GlobalSearchResults';
import {
  deleteDeviceMediaBatch,
  extractLocalMediaId,
  getDeviceMedia,
  isLocalMediaRef,
  pruneExpiredDeviceMedia,
  saveDeviceMedia,
} from './lib/deviceMedia';
import {
  checkForAppUpdate,
  registerOfflineServiceWorker,
  type UpdateCheckResult,
} from './lib/appUpdate';
import { AppUpdateModal } from './components/AppUpdateModal';
import {
  canPromptNotificationPermission,
  clearConversationNotification,
  initOutsideNotifications,
  listenNotificationActions,
  registerBackgroundPush,
  sendOutsideNotification,
  unregisterBackgroundPush,
} from './lib/notifications';
import { mergeSyncedDrafts } from './lib/drafts';
import { getSmartQuickReplies } from './lib/smartReplies';
import { hydrateReminders, popDueReminders } from './lib/reminders';
import {
  addPendingClearChat,
  appendCachedMessage,
  clearCachedMessages,
  filterActiveStatuses,
  getPendingClearChats,
  loadCachedMessages,
  loadCachedMessagesAsync,
  loadOfflineSnapshot,
  loadOfflineSnapshotAsync,
  removePendingClearChat,
  saveCachedMessages,
  saveOfflineSnapshot,
} from './lib/offlineCache';
import { useWebSocket, type WsEvent } from './hooks/useWebSocket';
import type {
  CallLogEntry,
  ChatMessage,
  ConversationSummary,
  DbUser,
  DiscoverChannelEntry,
  PublicUser,
  StatusItem,
} from './types';
import { HERO_PROFILE_IMAGE, TALKZONE_LOGO_URL } from './data';
import { AuthGate } from './components/AuthGate';
import { WelcomeScreen } from './components/WelcomeScreen';
import { MobileGoogleAuthScreen } from './components/MobileGoogleAuthScreen';
import { PinLockOverlay } from './components/PinLockOverlay';
import { UnlockModal } from './components/UnlockModal';
import { applyHeaderScroll, HeroBackdrop, HERO_HEIGHT, TopActionBar } from './components/Header';
import { Avatar } from './components/Avatar';
import { BackgroundLayer } from './components/BackgroundLayer';
import {
  applyPersonalization,
  loadAppBackground,
  loadAvatarFrame,
  loadPersonalization,
  onAppearanceChange,
  saveChatTheme,
  savePersonalization,
  type AvatarFrame,
  type CustomBackgroundConfig,
} from './lib/appearance';
import { isBiometricEnabledForUser, onBiometricChange } from './lib/biometrics';
import {
  loadLockedChatIds,
  onLockedChatsChange,
  saveLockedChatIds,
} from './lib/lockedChats';
import { FilterTabs } from './components/FilterTabs';
import { ChatList } from './components/ChatList';
import { BottomNav, DesktopNavRail, type NavTab } from './components/BottomNav';
import { ChatRoom, type OfflineQueuedMessage } from './components/ChatRoom';
import { UpdatesScreen } from './components/UpdatesScreen';
import { CommunitiesScreen } from './components/CommunitiesScreen';
import { CallScreen } from './components/CallScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { ProfileScreen } from './components/ProfileScreen';
import { NewChatModal } from './components/NewChatModal';
import { AssistantModal } from './components/AssistantModal';
import { CallOverlay, type ActiveCallSession } from './components/CallOverlay';
import { MediaViewer } from './components/MediaViewer';
import { LogoBrandingModal } from './components/LogoBrandingModal';
import { ProfilePreviewModal } from './components/ProfilePreviewModal';
import { StatusViewerModal } from './components/StatusViewerModal';
import { VoiceMiniPlayer } from './components/VoiceMiniPlayer';
import { LanguageSetupModal } from './components/LanguageSetupModal';
import { AccountSwitcherModal } from './components/AccountSwitcherModal';
import { PaymentCheckoutModal, type CheckoutOrder } from './components/PaymentCheckoutModal';
import { SubscriptionModal } from './components/SubscriptionModal';
import { VibeStoreModal } from './components/VibeStoreModal';
import { ProInsightsModal } from './components/ProInsightsModal';
import { BusinessCenterModal } from './components/BusinessCenterModal';
import { AdminRevenueDashboard } from './components/AdminRevenueDashboard';
import {
  hasCompletedLanguageSetup,
  loadPreferredLanguage,
  onPreferredLanguageChange,
  savePreferredLanguage,
} from './lib/language';
import { parseCallLink } from './lib/callLinks';

const OFFLINE_QUEUE_KEY = 'talkzone_offline_queue';
const CUSTOM_FILTERS_KEY = 'talkzone_custom_filters';
const COLLAPSE_DISTANCE = 92;
const CONTROLS_DOCK_TOP = 62;
const CONTROLS_START_TOP = HERO_HEIGHT - 42; // 262px
const CONTROLS_HEIGHT = 116; // search pill (56px) + FilterTabs (60px)
const CHATS_STATIC_MASK = `linear-gradient(to bottom, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 170px, rgba(0,0,0,0.45) 178px, rgba(0,0,0,1) 186px, rgba(0,0,0,1) 100%)`;

interface ToastAlert {
  id: number;
  title: string;
  body: string;
  avatarUrl?: string | null;
  avatarName?: string;
  conversationId?: number;
  quickReplies?: string[];
}

export default function App() {
  const mobileAuthSessionId = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('mobileAuth');
    return raw && /^[a-zA-Z0-9_-]{12,80}$/.test(raw) ? raw : null;
  }, []);

  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [linkedSession, setLinkedSession] = useState<LinkedSessionEntry | null>(() =>
    getLinkedSession()
  );
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showWelcome, setShowWelcome] = useState<boolean>(true);
  const [showFallbackServerBox, setShowFallbackServerBox] = useState(false);
  const [fallbackServerInput, setFallbackServerInput] = useState(() => getApiBaseUrl());
  const [fallbackServerSaving, setFallbackServerSaving] = useState(false);

  const [me, setMe] = useState<DbUser | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [pinUnlocked, setPinUnlocked] = useState(false);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [channels, setChannels] = useState<DiscoverChannelEntry[]>([]);
  const [calls, setCalls] = useState<CallLogEntry[]>([]);

  const [activeTab, setActiveTab] = useState<NavTab>('chats');
  const [activeChatId, setActiveChatId] = useState<number | null>(null);
  const [activeMessages, setActiveMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [showProfileView, setShowProfileView] = useState(false);

  const [onlineUserIds, setOnlineUserIds] = useState<Set<number>>(new Set());
  const [typingByConv, setTypingByConv] = useState<Record<number, string[]>>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [globalUserHits, setGlobalUserHits] = useState<PublicUser[]>([]);
  const [globalMessageHits, setGlobalMessageHits] = useState<GlobalSearchHit[]>([]);
  const [globalMediaHits, setGlobalMediaHits] = useState<GlobalSearchHit[]>([]);
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [focusMessageId, setFocusMessageId] = useState<number | null>(null);
  const [activeFilter, setActiveFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [showLockedFolder, setShowLockedFolder] = useState(false);
  const [lockedFolderUnlocked, setLockedFolderUnlocked] = useState(false);
  const [lockedChatIds, setLockedChatIds] = useState<number[]>([]);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [pendingUnlockPrompt, setPendingUnlockPrompt] = useState<{
    title: string;
    subtitle: string;
    onVerified: () => void;
  } | null>(null);
  const [customFilters, setCustomFilters] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_FILTERS_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');

  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatInitialMode, setNewChatInitialMode] = useState<
    'direct' | 'group' | 'channel' | 'community' | 'join'
  >('direct');
  const [accountEpoch, setAccountEpoch] = useState(0);
  const [savedAccountsCount, setSavedAccountsCount] = useState(() => getSavedAccounts().length);
  const [preferredLanguage, setPreferredLanguage] = useState('English');
  const [showLanguageSetup, setShowLanguageSetup] = useState<{ firstSetup: boolean } | null>(null);
  const [showAccountSwitcher, setShowAccountSwitcher] = useState(false);
  const [showAssistant, setShowAssistant] = useState(false);
  const [assistantInitialPrompt, setAssistantInitialPrompt] = useState<string | undefined>(undefined);
  const [showLogoModal, setShowLogoModal] = useState(false);
  const [showSubscriptions, setShowSubscriptions] = useState(false);
  const [showStore, setShowStore] = useState(false);
  const [showBusiness, setShowBusiness] = useState(false);
  const [showInsights, setShowInsights] = useState(false);
  const [showAdminDashboard, setShowAdminDashboard] = useState(false);
  const [checkoutOrder, setCheckoutOrder] = useState<CheckoutOrder | null>(null);
  const [monetizationRefreshToken, setMonetizationRefreshToken] = useState(0);
  const [previewConv, setPreviewConv] = useState<ConversationSummary | null>(null);
  const [viewingStatus, setViewingStatus] = useState<StatusItem | null>(null);
  const [mediaPreview, setMediaPreview] = useState<{
    url: string;
    mime?: string;
    name?: string;
    viewOnce?: boolean;
  } | null>(null);

  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const callSignalQueueRef = useRef<Array<Record<string, unknown>>>([]);
  const callSignalHandlerRef = useRef<((sig: Record<string, unknown>) => void) | null>(null);
  const subscribeCallSignals = useCallback((handler: (sig: Record<string, unknown>) => void) => {
    callSignalHandlerRef.current = handler;
    const queued = callSignalQueueRef.current.splice(0);
    for (const item of queued) {
      handler(item);
    }
    return () => {
      if (callSignalHandlerRef.current === handler) {
        callSignalHandlerRef.current = null;
      }
    };
  }, []);
  const [groupCallBanner, setGroupCallBanner] = useState<{
    conversationId: number;
    convName: string;
    convAvatar: string | null;
    fromUserId: number;
    fromName: string;
    isVideo: boolean;
  } | null>(null);
  const groupBannerTimerRef = useRef<number | null>(null);

  const [pushEnabled, setPushEnabled] = useState(() => {
    try {
      // Turn outside-app push notifications ON by default for all users once.
      if (!localStorage.getItem('tz_push_default_v2')) {
        localStorage.setItem('tz_push_default_v2', '1');
        localStorage.setItem('tz_push_enabled', 'true');
        return true;
      }
      return localStorage.getItem('tz_push_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [webPushActive, setWebPushActive] = useState(false);
  const [toast, setToast] = useState<ToastAlert | null>(null);
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [profileFrame, setProfileFrame] = useState<AvatarFrame>(() => loadAvatarFrame());
  const [appBg, setAppBg] = useState<CustomBackgroundConfig | null>(() => loadAppBackground());
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);
  const dismissedUpdateBuildRef = useRef<string | null>(null);
  const prefetchedMediaIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    applyPersonalization(loadPersonalization(), frameRef.current);
    return onAppearanceChange(() => {
      setProfileFrame(loadAvatarFrame());
      setAppBg(loadAppBackground());
      applyPersonalization(loadPersonalization(), frameRef.current);
    });
  }, []);

  // Scroll-to-circle header refs (pure GPU updates, zero React re-renders while scrolling)
  const [, setContainerWidth] = useState(412);
  const frameRef = useRef<HTMLDivElement>(null);
  const chatsScrollRef = useRef<HTMLDivElement>(null);
  const floatingControlsRef = useRef<HTMLDivElement>(null);
  const chatsHeadlineRef = useRef<HTMLDivElement>(null);
  const heroOuterRef = useRef<HTMLDivElement>(null);
  const topAvatarRef = useRef<HTMLButtonElement>(null);
  const topTitleRef = useRef<HTMLButtonElement>(null);
  const activeChatIdRef = useRef<number | null>(null);
  const pushEnabledRef = useRef(pushEnabled);
  const meRef = useRef<DbUser | null>(null);
  const conversationsRef = useRef<ConversationSummary[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const keySyncedRef = useRef(false);
  const lockedChatIdsRef = useRef<number[]>(lockedChatIds);
  const lockedFolderUnlockedRef = useRef(lockedFolderUnlocked);

  activeChatIdRef.current = activeChatId;
  pushEnabledRef.current = pushEnabled;
  meRef.current = me;
  conversationsRef.current = conversations;
  lockedChatIdsRef.current = lockedChatIds;
  lockedFolderUnlockedRef.current = lockedFolderUnlocked;

  const activeUid = fbUser?.uid || linkedSession?.uid || null;
  const hasSession = Boolean(fbUser || linkedSession);

  const fbUserRef = useRef<{ uid: string } | null>(null);
  fbUserRef.current = fbUser || (linkedSession ? { uid: linkedSession.uid } : null);
  const refreshAllRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    return onActiveAccountChange(() => {
      setLinkedSession(getLinkedSession());
      setSavedAccountsCount(getSavedAccounts().length);
      setActiveChatId(null);
      setShowProfileView(false);
      setShowAccountSwitcher(false);
      setShowLanguageSetup(null);
      setPinUnlocked(false);
      setAuthLoading(true);
      setAccountEpoch((n) => n + 1);
    });
  }, []);

  useEffect(() => {
    if (!me?.id || me.id <= 0) {
      setLockedChatIds([]);
      setBiometricEnabled(false);
      return;
    }
    setLockedChatIds(loadLockedChatIds(me.id));
    setBiometricEnabled(isBiometricEnabledForUser(me.id));
    setPreferredLanguage(loadPreferredLanguage(me.id));
    const unsubLock = onLockedChatsChange(() => setLockedChatIds(loadLockedChatIds(me.id)));
    const unsubBio = onBiometricChange(() => setBiometricEnabled(isBiometricEnabledForUser(me.id)));
    const unsubLang = onPreferredLanguageChange(() =>
      setPreferredLanguage(loadPreferredLanguage(me.id))
    );
    return () => {
      unsubLock();
      unsubBio();
      unsubLang();
    };
  }, [me?.id]);

  const hydrateCloudPreferences = useCallback(async (profile: DbUser) => {
    try {
      const res = await api.getPreferences();
      const p = res?.preferences;
      if (!p) return;

      if (p.accentColor || p.bubbleColor || p.glassMode) {
        const cur = loadPersonalization();
        savePersonalization({
          accentColor: p.accentColor || cur.accentColor,
          bubbleColor: p.bubbleColor || cur.bubbleColor,
          glassMode: p.glassMode || cur.glassMode,
        });
      }
      if (p.globalTone) {
        saveGlobalNotificationTone(p.globalTone as NotificationToneId);
      }
      if (typeof p.chatSoundsEnabled === 'boolean') {
        setChatSoundsEnabled(p.chatSoundsEnabled);
      }
      if (p.chatThemes && typeof p.chatThemes === 'object') {
        for (const [cid, theme] of Object.entries(p.chatThemes)) {
          const cidNum = Number(cid);
          if (Number.isInteger(cidNum) && cidNum > 0) {
            saveChatTheme(cidNum, theme);
          }
        }
      }
      if (Array.isArray(p.lockedChatIds)) {
        const saved = saveLockedChatIds(profile.id, p.lockedChatIds);
        setLockedChatIds(saved);
      }
      if (p.preferredLanguage) {
        savePreferredLanguage(p.preferredLanguage, profile.id, p.languageSetupDone !== false);
        setPreferredLanguage(p.preferredLanguage);
      }
      if (p.drafts && typeof p.drafts === 'object') {
        mergeSyncedDrafts(p.drafts);
      }
      if (p.theme && p.theme !== profile.theme) {
        setMe((curr) => (curr ? { ...curr, theme: p.theme! } : curr));
      }
    } catch {
      // keep local appearance preferences if offline
    }
  }, []);

  const showToast = useCallback(
    (
      title: string,
      body = '',
      opts?: {
        avatarUrl?: string | null;
        avatarName?: string;
        conversationId?: number;
        quickReplies?: string[];
        durationMs?: number;
      }
    ) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({
        id: Date.now(),
        title,
        body,
        avatarUrl: opts?.avatarUrl,
        avatarName: opts?.avatarName,
        conversationId: opts?.conversationId,
        quickReplies: opts?.quickReplies,
      });
      const timeout = opts?.durationMs ?? (opts?.quickReplies?.length ? 6500 : 3600);
      toastTimerRef.current = window.setTimeout(() => setToast(null), timeout);
    },
    []
  );

  const notifySimple = useCallback((msg: string) => showToast(msg, ''), [showToast]);

  // Verify gateway callback redirect (?paymentRef=, ?reference=, ?trxref=, ?tx_ref=) on mount
  useEffect(() => {
    if (!me?.id || me.id <= 0 || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const ref =
      params.get('paymentRef') ||
      params.get('tx_ref') ||
      params.get('trxref') ||
      params.get('reference');
    if (!ref || !/^[a-zA-Z0-9_-]{6,80}$/.test(ref)) return;

    // Clean query params immediately so reloads don't re-verify unnecessarily
    for (const k of ['paymentRef', 'tx_ref', 'trxref', 'reference', 'status', 'transaction_id']) {
      params.delete(k);
    }
    const cleanSearch = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);

    api
      .verifyPayment(ref)
      .then(async (res) => {
        if (res.status === 'success') {
          const updatedMe = await api.getMe().catch(() => null);
          if (updatedMe) setMe(updatedMe);
          setMonetizationRefreshToken((n) => n + 1);
          showToast('Payment verified & activated', ref);
        } else if (res.status === 'failed') {
          setMonetizationRefreshToken((n) => n + 1);
          showToast('Payment was not completed', res.error || ref);
        } else {
          showToast('Payment verification pending', 'Check Subscriptions > History shortly');
        }
      })
      .catch(() => {
        showToast('Could not verify payment status yet', 'Open Subscriptions to re-check');
      });
  }, [me?.id, showToast]);

  // Message reminders background scheduler (works offline & across chats)
  useEffect(() => {
    if (!me?.id || me.id <= 0) return;
    let cancelled = false;
    const checkDue = () => {
      if (cancelled) return;
      const due = popDueReminders();
      for (const rem of due) {
        const remConv = conversationsRef.current.find((c) => c.id === rem.conversationId);
        const remAvatar = remConv?.otherUser?.avatarUrl || remConv?.avatarUrl || null;
        showToast(`Reminder · ${rem.conversationName}`, rem.snippet, {
          avatarUrl: remAvatar,
          avatarName: rem.conversationName,
          conversationId: rem.conversationId,
          durationMs: 7000,
        });
        if (pushEnabledRef.current) {
          void sendOutsideNotification({
            conversationId: rem.conversationId,
            title: `Reminder · ${rem.conversationName}`,
            body: rem.snippet,
            senderAvatar: remAvatar,
          });
        }
      }
    };
    void hydrateReminders().then(() => checkDue());
    const id = window.setInterval(checkDue, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [me?.id, showToast]);

  const openChatGuarded = useCallback(
    (convId: number) => {
      if (lockedChatIdsRef.current.includes(convId) && !lockedFolderUnlockedRef.current) {
        setPendingUnlockPrompt({
          title: 'Locked chat',
          subtitle: 'Verify Fingerprint, Face ID, or PIN to open this chat',
          onVerified: () => {
            setLockedFolderUnlocked(true);
            setShowProfileView(false);
            setActiveChatId(convId);
          },
        });
        return;
      }
      setShowProfileView(false);
      setActiveChatId(convId);
    },
    []
  );

  const sendQuickReplyForConv = useCallback((convId: number, text: string) => {
    const currentMe = meRef.current;
    if (!currentMe) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    const clientMsgId = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nowIso = new Date().toISOString();
    const optimisticMsg: ChatMessage = {
      id: -Date.now(),
      clientMsgId,
      conversationId: convId,
      senderId: currentMe.id,
      senderName: currentMe.displayName,
      senderAvatar: currentMe.avatarUrl,
      type: 'text',
      body: trimmed,
      mediaUrl: null,
      mediaName: null,
      mediaMime: null,
      replyToId: null,
      forwardedFromId: null,
      metadata: null,
      isEdited: false,
      isDeletedEveryone: false,
      isPinned: false,
      isStarred: false,
      reactions: [],
      expiresAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      status: 'pending',
    };

    const uid = fbUserRef.current?.uid;
    if (uid) appendCachedMessage(uid, convId, optimisticMsg);
    if (activeChatIdRef.current === convId) {
      setActiveMessages((prev) => [...prev, optimisticMsg]);
    }
    setConversations((prev) =>
      prev
        .map((c) =>
          c.id === convId
            ? {
                ...c,
                unreadCount: 0,
                updatedAt: nowIso,
                lastMessage: {
                  id: optimisticMsg.id,
                  type: 'text' as const,
                  body: trimmed,
                  senderId: currentMe.id,
                  senderName: currentMe.displayName,
                  createdAt: nowIso,
                  isDeletedEveryone: false,
                },
              }
            : c
        )
        .sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        })
    );

    const queueForRetry = () => {
      try {
        const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
        const list = raw ? (JSON.parse(raw) as OfflineQueuedMessage[]) : [];
        list.push({
          clientMsgId,
          conversationId: convId,
          type: 'text',
          body: trimmed,
          createdAt: nowIso,
        });
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(list));
      } catch {
        // ignore
      }
    };

    if (!navigator.onLine) {
      queueForRetry();
      return;
    }

    api
      .sendMessage(convId, {
        clientMsgId,
        type: 'text',
        body: trimmed,
      })
      .then((saved) => {
        if (uid) appendCachedMessage(uid, convId, saved);
        if (activeChatIdRef.current === convId) {
          setActiveMessages((prev) =>
            prev.map((m) => (m.clientMsgId === clientMsgId ? { ...saved, status: 'sent' } : m))
          );
        }
        api.markRead(convId).catch(() => {});
      })
      .catch(() => {
        queueForRetry();
      });
  }, []);

  const firePushNotification = useCallback(
    async (
      title: string,
      body: string,
      conversationId?: number,
      opts?: {
        senderName?: string;
        senderAvatar?: string | null;
        conversationName?: string;
        isGroup?: boolean;
        quickReplies?: string[];
        tag?: string;
      }
    ) => {
      if (!pushEnabledRef.current) return;
      playNotificationTone(null, conversationId);
      await sendOutsideNotification({
        title,
        body,
        conversationId,
        senderName: opts?.senderName,
        senderAvatar: opts?.senderAvatar,
        conversationName: opts?.conversationName,
        isGroup: opts?.isGroup,
        quickReplies: opts?.quickReplies,
        tag: opts?.tag,
      });
    },
    []
  );

  // Prepare outside OS notifications, background Web Push subscription & notification click/reply routing
  useEffect(() => {
    if (!me) return;
    let gestureCleanup: (() => void) | undefined;

    if (pushEnabled) {
      let stopped = false;
      let gestureUnbind: (() => void) | undefined;
      const attemptRegister = () => {
        if (stopped || !navigator.onLine) return;
        initOutsideNotifications()
          .then((granted) => {
            if (stopped) return;
            if (granted) {
              gestureUnbind?.();
              gestureUnbind = undefined;
              return registerBackgroundPush(api.getVapidPublicKey, api.subscribeWebPush)
                .then((ok) => {
                  if (!stopped) setWebPushActive(ok);
                })
                .catch(() => {
                  if (!stopped) setWebPushActive(false);
                });
            }
            if (canPromptNotificationPermission() && !gestureUnbind) {
              const onFirstGesture = () => {
                gestureUnbind?.();
                gestureUnbind = undefined;
                registerBackgroundPush(api.getVapidPublicKey, api.subscribeWebPush)
                  .then((ok) => {
                    if (!stopped) setWebPushActive(ok);
                  })
                  .catch(() => {
                    if (!stopped) setWebPushActive(false);
                  });
              };
              window.addEventListener('pointerdown', onFirstGesture, { once: true, passive: true });
              gestureUnbind = () => window.removeEventListener('pointerdown', onFirstGesture);
            }
            return undefined;
          })
          .catch(() => {});
      };

      attemptRegister();
      const onOnlineRetry = () => {
        attemptRegister();
        void refreshAllRef.current();
      };
      const onVisibleRetry = () => {
        if (!document.hidden) {
          attemptRegister();
          void refreshAllRef.current();
        }
      };
      window.addEventListener('online', onOnlineRetry);
      document.addEventListener('visibilitychange', onVisibleRetry);

      gestureCleanup = () => {
        stopped = true;
        gestureUnbind?.();
        gestureUnbind = undefined;
        window.removeEventListener('online', onOnlineRetry);
        document.removeEventListener('visibilitychange', onVisibleRetry);
      };
    } else {
      setWebPushActive(false);
    }

    // Handle deep link from background push notification click (/?openChat=123)
    try {
      const params = new URLSearchParams(window.location.search);
      const openChatParam = Number(params.get('openChat'));
      if (Number.isInteger(openChatParam) && openChatParam > 0) {
        openChatGuarded(openChatParam);
        void clearConversationNotification(openChatParam);
        params.delete('openChat');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // ignore
    }

    const unsubNotif = listenNotificationActions({
      onOpenConversation: (convId) => {
        openChatGuarded(convId);
      },
      onQuickReply: (convId, text) => {
        sendQuickReplyForConv(convId, text);
      },
      onQuickReplySent: (convId) => {
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
        );
        void refreshAllRef.current();
      },
      onMarkRead: (convId) => {
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
        );
        if (navigator.onLine) {
          api.markRead(convId).catch(() => {});
        }
      },
    });
    return () => {
      gestureCleanup?.();
      unsubNotif();
    };
  }, [me, pushEnabled, openChatGuarded, sendQuickReplyForConv]);

  // Sync light/dark theme and personalization attributes on shell
  useEffect(() => {
    if (!frameRef.current) return;
    frameRef.current.setAttribute('data-theme', me?.theme === 'light' ? 'light' : 'dark');
    applyPersonalization(loadPersonalization(), frameRef.current);
  }, [me?.theme, me]);

  // Measure phone frame width for smooth portrait clip-path math
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => setContainerWidth(el.clientWidth || 412);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [me]);

  // Monitor browser online/offline
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Register offline-first Service Worker unconditionally and check for in-app updates
  const runUpdateCheck = useCallback(async (manual = false) => {
    const result = await checkForAppUpdate();
    if (result.updateAvailable) {
      if (manual || dismissedUpdateBuildRef.current !== result.latestBuildId) {
        setAvailableUpdate(result);
      }
      return true;
    }
    if (manual) {
      notifySimple(`VibeChat is up to date (v${result.currentVersion})`);
    }
    return false;
  }, [notifySimple]);

  useEffect(() => {
    void registerOfflineServiceWorker();
    const initialTimer = window.setTimeout(() => {
      void runUpdateCheck(false);
    }, 1800);
    const onOnline = () => void runUpdateCheck(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void runUpdateCheck(false);
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const interval = window.setInterval(() => {
      if (navigator.onLine) void runUpdateCheck(false);
    }, 5 * 60 * 1000);
    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(interval);
    };
  }, [runUpdateCheck]);

  // Helper: auto-download & permanently save incoming chat images/videos/voice notes to receiver's phone
  const prefetchIncomingLocalMedia = useCallback((msgs: ChatMessage[]) => {
    if (!navigator.onLine || msgs.length === 0) return;
    for (const msg of msgs) {
      if (msg.isDeletedEveryone) continue;
      const url = msg.mediaUrl;
      if (!url || !isLocalMediaRef(url)) continue;
      const mediaId = extractLocalMediaId(url);
      if (!mediaId || prefetchedMediaIdsRef.current.has(mediaId)) continue;
      prefetchedMediaIdsRef.current.add(mediaId);
      (async () => {
        try {
          const existing = await getDeviceMedia(mediaId);
          if (existing) return;
          const fetched = await api.fetchRelayMedia(mediaId);
          await saveDeviceMedia(
            mediaId,
            fetched.blob,
            fetched.mime || msg.mediaMime || 'application/octet-stream',
            fetched.fileName || msg.mediaName || 'vibechat-media'
          );
          const verified = await getDeviceMedia(mediaId);
          if (verified) {
            api.ackRelayMedia(mediaId).catch(() => {});
          }
        } catch {
          prefetchedMediaIdsRef.current.delete(mediaId);
        }
      })();
    }
  }, []);

  // Auto-prune expired 24-hour statuses from phone memory & offline snapshot
  useEffect(() => {
    const sweep = () => {
      void pruneExpiredDeviceMedia();
      setStatuses((prev) => {
        const active = filterActiveStatuses(prev);
        if (active.length !== prev.length) {
          const uid = fbUserRef.current?.uid;
          if (uid) saveOfflineSnapshot(uid, { statuses: active });
          return active;
        }
        return prev;
      });
    };
    sweep();
    const timer = window.setInterval(sweep, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const sortConversationsLatest = (list: ConversationSummary[]): ConversationSummary[] =>
    [...list].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      const aTime = new Date(a.lastMessage?.createdAt || a.updatedAt).getTime() || 0;
      const bTime = new Date(b.lastMessage?.createdAt || b.updatedAt).getTime() || 0;
      return bTime - aTime;
    });

  const refreshAll = useCallback(async () => {
    const uid = fbUserRef.current?.uid;
    try {
      // Check and display new incoming messages & unread counts FIRST before
      // waiting on slower statuses, channels, or call history fetches.
      const convPromise = api.getConversations().then((convs) => {
        const sorted = sortConversationsLatest(convs);
        setConversations(sorted);
        if (uid) {
          saveOfflineSnapshot(uid, { conversations: sorted });
        }
        return sorted;
      });
      const [, st, ch, cl] = await Promise.all([
        convPromise,
        api.getStatuses().catch(() => null),
        api.discoverChannels().catch(() => []),
        api.getCalls().catch(() => []),
      ]);
      setChannels(ch);
      setCalls(cl);
      const nextStatuses = st !== null ? filterActiveStatuses(st) : undefined;
      if (nextStatuses !== undefined) {
        setStatuses(nextStatuses);
        void pruneExpiredDeviceMedia();
      }
      if (uid) {
        saveOfflineSnapshot(uid, {
          ...(nextStatuses !== undefined ? { statuses: nextStatuses } : {}),
          channels: ch,
          calls: cl,
        });
      }
    } catch {
      // Keep existing cached state when offline
    }
  }, []);
  refreshAllRef.current = refreshAll;

  // Auth listener & offline-first bootstrap (supports Firebase Auth and QR-linked desktop sessions)
  useEffect(() => {
    if (mobileAuthSessionId) return;
    let cancelled = false;

    const bootstrapAccount = async (user: {
      uid: string;
      email: string;
      phoneNumber: string | null;
      displayName: string | null;
      photoURL: string | null;
      isLinked?: boolean;
    }) => {
      setAuthError(null);
      await hydrateCryptoStore(user.uid);
      if (cancelled) return;

      let cached = loadOfflineSnapshot(user.uid);
      if (!cached?.me) {
        const kvCached = await loadOfflineSnapshotAsync(user.uid);
        if (kvCached) cached = kvCached;
      }
      if (cancelled) return;

      const hasCachedProfile = Boolean(cached?.me);
      if (cached?.me) {
        setMe(cached.me);
        setPinUnlocked(
          !(cached.me.hasAppLock || isBiometricEnabledForUser(cached.me.id))
        );
        if (cached.conversations) setConversations(sortConversationsLatest(cached.conversations));
        if (cached.statuses) setStatuses(cached.statuses);
        if (cached.channels) setChannels(cached.channels as DiscoverChannelEntry[]);
        if (cached.calls) setCalls(cached.calls);
        setAuthLoading(false);
        setDataLoading(false);
      } else if (!navigator.onLine) {
        const offlineProfile: DbUser = {
          id: -1,
          uid: user.uid,
          email: user.email || '',
          username: null,
          phone: user.phoneNumber || null,
          displayName:
            user.displayName || user.email?.split('@')[0] || user.phoneNumber || 'VibeChat User',
          avatarUrl: user.photoURL || null,
          bio: 'Hey there! I am using VibeChat.',
          privacyLastSeen: 'everyone',
          privacyPhoto: 'everyone',
          privacyAbout: 'everyone',
          readReceipts: true,
          theme: 'dark',
          isOnline: false,
          lastSeenAt: new Date().toISOString(),
          hasAppLock: false,
          publicKeyJwk: null,
        };
        setMe(offlineProfile);
        setPinUnlocked(true);
        setAuthLoading(false);
        setDataLoading(false);
      } else {
        setAuthLoading(false);
        setDataLoading(true);
      }

      if (!navigator.onLine && hasCachedProfile) {
        return;
      }

      let loaded = false;
      let lastErr: unknown = null;
      const attempts = hasCachedProfile ? 1 : 3;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (cancelled) return;
        try {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 900 * attempt));
          }
          const profile = await api.getMe();
          if (cancelled) return;
          setMe(profile);
          setPinUnlocked((prev) =>
            hasCachedProfile
              ? prev
              : !(profile.hasAppLock || isBiometricEnabledForUser(profile.id))
          );
          if (!user.isLinked) {
            upsertSavedAccount({
              slotId: getActiveAccountSlotId(),
              uid: user.uid,
              email: profile.email || user.email || '',
              displayName: profile.displayName,
              avatarUrl: profile.avatarUrl || user.photoURL || null,
            });
            setSavedAccountsCount(getSavedAccounts().length);
          }
          saveOfflineSnapshot(user.uid, { me: profile });
          await refreshAll();
          await hydrateCloudPreferences(profile);
          if (!hasCompletedLanguageSetup(profile.id)) {
            setShowLanguageSetup({ firstSetup: true });
          }

          if (!keySyncedRef.current) {
            keySyncedRef.current = true;
            try {
              const remote = await api.getSyncedKeyRing();
              if (remote.keyring) {
                const merged = await mergeSyncedKeyRing(user.uid, remote.keyring);
                if (merged.changed && merged.ring) {
                  api.putSyncedKeyRing(merged.ring).catch(() => {});
                }
              }
            } catch {
              // Offline or unavailable: fall back to local keyring
            }
            const kp = await getOrCreateIdentityKeyPair(user.uid);
            if (kp) {
              const jwkStr = JSON.stringify(kp.publicKeyJwk);
              if (profile.publicKeyJwk !== jwkStr) {
                api.updateMe({ publicKeyJwk: jwkStr }).catch(() => {});
              }
              const snapshot = await exportKeyRingSnapshot(user.uid);
              if (snapshot) {
                api.putSyncedKeyRing(snapshot).catch(() => {});
              }
            }
            api.getDynamicLock().catch(() => {});
            api
              .getSessions()
              .then((res) => {
                if (res.isNewDeviceAlert) {
                  notifySimple('New sign-in detected — check Settings → Linked devices');
                }
              })
              .catch(() => {});
          }
          loaded = true;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt === 0) {
            await resolveLiveServerBase().catch(() => null);
          }
        }
      }
      if (!cancelled && !loaded && !hasCachedProfile && navigator.onLine) {
        setAuthError(
          lastErr instanceof Error
            ? lastErr.message
            : 'Could not reach VibeChat server. Check your connection and retry.'
        );
      }
      if (!cancelled) setDataLoading(false);
    };

    const activeLinked = getLinkedSession();
    if (activeLinked) {
      setFbUser(null);
      setLinkedSession(activeLinked);
      void bootstrapAccount({
        uid: activeLinked.uid,
        email: activeLinked.email,
        phoneNumber: null,
        displayName: activeLinked.displayName,
        photoURL: activeLinked.avatarUrl,
        isLinked: true,
      });
      return () => {
        cancelled = true;
      };
    }

    setLinkedSession(null);
    checkRedirectSignInResult();
    const activeAuth = getActiveAuth();
    const unsub = onAuthStateChanged(activeAuth, async (user) => {
      setFbUser(user);
      setAuthError(null);
      if (!user) {
        if (getLinkedSession()) return;
        setMe(null);
        setConversations([]);
        setStatuses([]);
        setChannels([]);
        setCalls([]);
        setActiveChatId(null);
        setPinUnlocked(false);
        setShowLockedFolder(false);
        setLockedFolderUnlocked(false);
        setLockedChatIds([]);
        setShowWelcome(true);
        keySyncedRef.current = false;
        setAuthLoading(false);
        return;
      }
      await bootstrapAccount({
        uid: user.uid,
        email: user.email || '',
        phoneNumber: user.phoneNumber || null,
        displayName: user.displayName || null,
        photoURL: user.photoURL || null,
      });
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [mobileAuthSessionId, accountEpoch, refreshAll, hydrateCloudPreferences]);

  // Global search (chats, messages, photos/videos, files/voice notes, people) when typing in Chats search bar
  useEffect(() => {
    const q = searchQuery.trim();
    if (!me || q.length < 1) {
      setGlobalUserHits([]);
      setGlobalMessageHits([]);
      setGlobalMediaHits([]);
      setGlobalSearchLoading(false);
      return;
    }

    const ql = q.toLowerCase();
    const uid = fbUserRef.current?.uid || '';
    const lockedIds = new Set(lockedChatIds);

    // Immediate local search over cached messages (including decrypted E2EE text) and media
    const localMsgHits: GlobalSearchHit[] = [];
    const localMediaHits: GlobalSearchHit[] = [];
    const seenMsgIds = new Set<number>();
    const seenMediaIds = new Set<number>();

    if (uid) {
      for (const conv of conversations) {
        if (lockedIds.has(conv.id)) continue;
        const cached = loadCachedMessages(uid, conv.id);
        for (const m of cached) {
          if (m.isDeletedEveryone) continue;
          const isEnc = isE2eeMetadata(m.metadata);
          const plainText = isEnc
            ? recallPlaintextForMessage(m.clientMsgId || `id:${m.id}`) ||
              recallPlaintextForMessage(`msg:${m.id}`) ||
              recallPlaintextForMessage(`id:${m.id}`) ||
              ''
            : m.body || '';
          const caption =
            typeof m.metadata?.['caption'] === 'string' ? m.metadata['caption'] : '';
          const transcript =
            typeof m.metadata?.['transcript'] === 'string' ? m.metadata['transcript'] : '';
          const mediaName = m.mediaName || '';
          const hay = `${plainText} ${caption} ${transcript} ${mediaName} ${conv.name || ''} ${m.senderName || ''}`.toLowerCase();

          const isVisualOrFile =
            (m.type === 'image' || m.type === 'video' || m.type === 'audio' || m.type === 'file') &&
            Boolean(m.mediaUrl);
          const typeKeywordMatch =
            (m.type === 'image' && /^(photo|photos|image|images|pic|pics|picture|pictures)$/.test(ql)) ||
            (m.type === 'video' && /^(video|videos|vid|vids|clip|clips)$/.test(ql)) ||
            (m.type === 'audio' && /^(voice|voices|audio|sound|note|notes|mic|recording)$/.test(ql)) ||
            (m.type === 'file' && /^(file|files|doc|docs|document|documents|pdf|txt|text|zip)$/.test(ql)) ||
            (isVisualOrFile && /^(media|all media)$/.test(ql));

          if (isVisualOrFile && (hay.includes(ql) || typeKeywordMatch)) {
            if (!seenMediaIds.has(m.id)) {
              seenMediaIds.add(m.id);
              localMediaHits.push({
                id: m.id,
                conversationId: conv.id,
                type: m.type,
                body: m.body,
                mediaUrl: m.mediaUrl,
                mediaName: m.mediaName,
                mediaMime: m.mediaMime,
                metadata: m.metadata,
                senderName: m.senderName,
                conversationName: conv.name,
                createdAt: m.createdAt,
              });
            }
          } else if (m.type === 'text' && plainText && plainText.toLowerCase().includes(ql)) {
            if (!seenMsgIds.has(m.id)) {
              seenMsgIds.add(m.id);
              localMsgHits.push({
                id: m.id,
                conversationId: conv.id,
                type: m.type,
                body: plainText,
                senderName: m.senderName,
                conversationName: conv.name,
                createdAt: m.createdAt,
              });
            }
          }
        }
      }
    }

    localMsgHits.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    localMediaHits.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    setGlobalMessageHits(localMsgHits.slice(0, 30));
    setGlobalMediaHits(localMediaHits.slice(0, 40));

    let alive = true;
    setGlobalSearchLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.globalSearch(q);
        if (!alive) return;

        const mergedMsgs = [...localMsgHits];
        const msgIdSet = new Set(localMsgHits.map((m) => m.id));
        for (const m of res.messages || []) {
          if (lockedIds.has(m.conversationId) || msgIdSet.has(m.id)) continue;
          msgIdSet.add(m.id);
          mergedMsgs.push(m);
        }
        mergedMsgs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

        const mergedMedia = [...localMediaHits];
        const mediaIdSet = new Set(localMediaHits.map((m) => m.id));
        for (const m of res.media || []) {
          if (lockedIds.has(m.conversationId) || mediaIdSet.has(m.id)) continue;
          mediaIdSet.add(m.id);
          mergedMedia.push(m);
        }
        mergedMedia.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

        setGlobalMessageHits(mergedMsgs.slice(0, 40));
        setGlobalMediaHits(mergedMedia.slice(0, 50));
        setGlobalUserHits(res.users || []);
      } catch {
        // Keep local hits if offline or request fails
      } finally {
        if (alive) setGlobalSearchLoading(false);
      }
    }, 220);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [searchQuery, me, conversations, lockedChatIds]);

  // Load messages when opening a chat room (offline cache first, then live sync)
  useEffect(() => {
    if (!activeChatId) {
      setActiveMessages([]);
      setHasMoreMessages(false);
      setLoadingOlder(false);
      return;
    }
    let alive = true;
    void clearConversationNotification(activeChatId);
    const uid = fbUserRef.current?.uid || '';
    const cachedMsgs = uid ? loadCachedMessages(uid, activeChatId) : [];
    setActiveMessages(cachedMsgs);
    setHasMoreMessages(false);
    setLoadingOlder(false);

    if (uid) {
      loadCachedMessagesAsync(uid, activeChatId).then((fullCached) => {
        if (!alive) return;
        if (fullCached.length > cachedMsgs.length) {
          setActiveMessages(fullCached);
        }
      });
    }

    if (!navigator.onLine) {
      return () => {
        alive = false;
      };
    }

    api
      .getMessages(activeChatId)
      .then((msgs) => {
        if (!alive) return;
        setActiveMessages(msgs);
        if (uid) saveCachedMessages(uid, activeChatId, msgs);
        prefetchIncomingLocalMedia(msgs);
        setHasMoreMessages(msgs.length >= 80);
        api.markRead(activeChatId).catch(() => {});
        setConversations((prev) =>
          prev.map((c) => (c.id === activeChatId ? { ...c, unreadCount: 0 } : c))
        );
      })
      .catch(() => {
        if (alive && cachedMsgs.length === 0) {
          notifySimple('Offline — showing saved messages');
        }
      });
    return () => {
      alive = false;
    };
  }, [activeChatId, notifySimple, prefetchIncomingLocalMedia]);

  // Persist active chat messages to device offline cache whenever they update
  useEffect(() => {
    if (!activeUid || !activeChatId || activeMessages.length === 0) {
      return;
    }
    saveCachedMessages(activeUid, activeChatId, activeMessages);
  }, [activeUid, activeChatId, activeMessages]);

  // Persist profile updates to offline snapshot whenever me changes
  useEffect(() => {
    if (activeUid && me) {
      saveOfflineSnapshot(activeUid, { me });
    }
  }, [activeUid, me]);

  const handleLoadOlderMessages = useCallback(async () => {
    if (!activeChatId || loadingOlder || !hasMoreMessages) return;
    const oldest = activeMessages[0];
    if (!oldest || oldest.id <= 0) {
      setHasMoreMessages(false);
      return;
    }
    setLoadingOlder(true);
    try {
      const older = await api.getMessages(activeChatId, { beforeId: oldest.id });
      if (activeChatIdRef.current !== activeChatId) return;
      if (older.length === 0) {
        setHasMoreMessages(false);
        return;
      }
      setActiveMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !seen.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setHasMoreMessages(older.length >= 80);
    } catch {
      notifySimple('Could not load earlier messages');
    } finally {
      setLoadingOlder(false);
    }
  }, [activeChatId, activeMessages, hasMoreMessages, loadingOlder, notifySimple]);

  // Real-time WebSocket event handler
  const handleWsEvent = useCallback(
    (evt: WsEvent) => {
      const myId = meRef.current?.id;
      switch (evt.type) {
        case 'ws:ready': {
          const ids = Array.isArray(evt.onlineUserIds)
            ? (evt.onlineUserIds as number[])
            : [];
          setOnlineUserIds(new Set(ids));
          break;
        }
        case 'presence:update': {
          const uid = Number(evt.userId);
          const isOnline = Boolean(evt.isOnline);
          setOnlineUserIds((prev) => {
            const next = new Set(prev);
            if (isOnline) next.add(uid);
            else next.delete(uid);
            return next;
          });
          break;
        }
        case 'message:new': {
          const msg = evt.message as ChatMessage | undefined;
          if (!msg) break;
          const uid = fbUserRef.current?.uid;
          if (uid) appendCachedMessage(uid, msg.conversationId, msg);
          prefetchIncomingLocalMedia([msg]);
          const isCurrent = activeChatIdRef.current === msg.conversationId;
          if (isCurrent) {
            setActiveMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              if (msg.clientMsgId && prev.some((m) => m.clientMsgId === msg.clientMsgId)) {
                return prev.map((m) =>
                  m.clientMsgId === msg.clientMsgId ? { ...msg, status: 'sent' } : m
                );
              }
              return [...prev, msg];
            });
            if (msg.senderId !== myId) {
              api.markRead(msg.conversationId).catch(() => {});
            }
          }

          setConversations((prev) => {
            const exists = prev.some((c) => c.id === msg.conversationId);
            if (!exists) {
              refreshAll();
              return prev;
            }
            return prev
              .map((c) => {
                if (c.id !== msg.conversationId) return c;
                return {
                  ...c,
                  lastMessage: {
                    id: msg.id,
                    senderId: msg.senderId,
                    senderName: msg.senderName,
                    type: msg.type,
                    body: msg.body,
                    metadata: msg.metadata,
                    forwardedFromId: msg.forwardedFromId,
                    createdAt: msg.createdAt,
                    isDeletedEveryone: msg.isDeletedEveryone,
                  },
                  updatedAt: msg.createdAt,
                  unreadCount:
                    msg.senderId === myId || isCurrent ? c.unreadCount : c.unreadCount + 1,
                };
              })
              .sort((a, b) => {
                if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
                return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
              });
          });

          if (msg.senderId !== myId && (!isCurrent || document.hidden)) {
            const conv = conversationsRef.current.find((c) => c.id === msg.conversationId);
            if (!conv?.isMuted) {
              const isLockedConv = lockedChatIdsRef.current.includes(msg.conversationId);
              if (isLockedConv) {
                firePushNotification(
                  'VibeChat',
                  'Locked chat: 1 new message',
                  msg.conversationId,
                  { tag: `vibechat-locked-${msg.conversationId}` }
                );
                if (!document.hidden && !isCurrent) {
                  showToast('Locked chat', '1 new private message', {
                    conversationId: msg.conversationId,
                    durationMs: 5000,
                  });
                }
              } else {
                const title = conv?.name || msg.senderName;
                const isGroup = conv ? conv.type !== 'direct' : false;
                const senderAvatar =
                  msg.senderAvatar || conv?.otherUser?.avatarUrl || conv?.avatarUrl || null;
                const deliverIncomingAlert = (previewText: string, encryptedFallback: boolean) => {
                  const quickReplies = getSmartQuickReplies({
                    text: previewText,
                    type: msg.type,
                    isE2ee: encryptedFallback,
                  });
                  firePushNotification(title, previewText, msg.conversationId, {
                    senderName: msg.senderName,
                    senderAvatar,
                    conversationName: title,
                    isGroup,
                    quickReplies,
                  });
                  if (!document.hidden && !isCurrent) {
                    showToast(
                      isGroup ? `${msg.senderName} · ${title}` : title,
                      previewText,
                      {
                        avatarUrl: senderAvatar,
                        avatarName: msg.senderName || title,
                        conversationId: msg.conversationId,
                        quickReplies,
                      }
                    );
                  }
                };
                if (msg.type === 'text' && isE2eeMetadata(msg.metadata)) {
                  decryptDirectText({
                    metadata: msg.metadata,
                    body: msg.body,
                    peerPublicKeyJwk: conv?.otherUser?.publicKeyJwk,
                    cacheKey: msg.clientMsgId || `id:${msg.id}`,
                    msgId: msg.id,
                    clientMsgId: msg.clientMsgId,
                  }).then((dec) => {
                    deliverIncomingAlert(
                      dec.decrypted ? dec.text : 'Encrypted message',
                      !dec.decrypted
                    );
                  });
                } else {
                  const isStickerAlert = Boolean(
                    msg.metadata &&
                      typeof msg.metadata === 'object' &&
                      (msg.metadata as Record<string, unknown>)['isSticker']
                  );
                  deliverIncomingAlert(
                    isStickerAlert
                      ? 'Sent a sticker'
                      : msg.type === 'text'
                      ? msg.body
                      : `Sent a ${msg.type}`,
                    false
                  );
                }
              }
            }
          } else if (isCurrent && !document.hidden) {
            void clearConversationNotification(msg.conversationId);
          }
          break;
        }
        case 'message:updated': {
          const msgId = Number(evt.messageId);
          const hasBody = evt.body !== undefined;
          const body = hasBody ? String(evt.body ?? '') : undefined;
          const hasMeta = evt.metadata !== undefined;
          const metadata = hasMeta
            ? (evt.metadata as Record<string, unknown> | null)
            : undefined;
          const hasMediaUrl = evt.mediaUrl !== undefined;
          const mediaUrl = hasMediaUrl ? (evt.mediaUrl as string | null) : undefined;
          const hasPinned = evt.isPinned !== undefined;
          const isPinned = hasPinned ? Boolean(evt.isPinned) : undefined;
          const convId = Number(evt.conversationId);
          if (activeChatIdRef.current === convId) {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === msgId
                  ? {
                      ...m,
                      body: hasBody ? body! : m.body,
                      metadata: hasMeta ? metadata! : m.metadata,
                      mediaUrl: hasMediaUrl ? mediaUrl! : m.mediaUrl,
                      isPinned: hasPinned ? isPinned! : m.isPinned,
                      isEdited: hasBody ? true : m.isEdited,
                    }
                  : m
              )
            );
          }
          if (hasPinned && isPinned === true) {
            const actorId = Number(evt.actorId);
            if (!actorId || actorId !== myId) {
              const conv = conversationsRef.current.find((c) => c.id === convId);
              const actorName = String(evt.actorName || conv?.name || 'Someone');
              const actorAvatar =
                (evt.actorAvatar as string | null) || conv?.otherUser?.avatarUrl || conv?.avatarUrl || null;
              if (!conv?.isMuted && !lockedChatIdsRef.current.includes(convId)) {
                showToast(
                  conv?.name ? `Pinned in ${conv.name}` : 'Message pinned',
                  `${actorName} pinned a message`,
                  { avatarUrl: actorAvatar, avatarName: actorName, conversationId: convId }
                );
                firePushNotification(
                  conv?.name ? `Pinned in ${conv.name}` : 'Message pinned',
                  `${actorName} pinned a message`,
                  convId,
                  { senderName: actorName, senderAvatar: actorAvatar, tag: `vibechat-pin-${convId}` }
                );
              }
            }
          }
          break;
        }
        case 'scheduled:sent': {
          const convId = Number(evt.conversationId);
          const conv = conversationsRef.current.find((c) => c.id === convId);
          showToast(
            'Scheduled message sent',
            conv?.name ? `Delivered to ${conv.name}` : 'Your scheduled message was delivered',
            {
              avatarUrl: conv?.otherUser?.avatarUrl || conv?.avatarUrl || null,
              avatarName: conv?.name || 'Chat',
              conversationId: convId || undefined,
            }
          );
          void refreshAll();
          break;
        }
        case 'message:deleted': {
          const msgId = Number(evt.messageId);
          const convId = Number(evt.conversationId);
          if (activeChatIdRef.current === convId) {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.id === msgId ? { ...m, isDeletedEveryone: true, body: '' } : m
              )
            );
          }
          break;
        }
        case 'message:reaction': {
          const convId = Number(evt.conversationId);
          if (activeChatIdRef.current === convId) {
            api.getMessages(convId).then(setActiveMessages).catch(() => {});
          }
          const reactorId = Number(evt.reactorId);
          const targetSenderId = Number(evt.targetSenderId);
          const emoji = String(evt.emoji || '');
          if (emoji && reactorId && reactorId !== myId && (!targetSenderId || targetSenderId === myId)) {
            const conv = conversationsRef.current.find((c) => c.id === convId);
            if (!conv?.isMuted && !lockedChatIdsRef.current.includes(convId)) {
              const reactorName = String(evt.reactorName || conv?.name || 'Someone');
              const reactorAvatar =
                (evt.reactorAvatar as string | null) || conv?.otherUser?.avatarUrl || conv?.avatarUrl || null;
              const isCurrent = activeChatIdRef.current === convId && !document.hidden;
              if (!isCurrent || targetSenderId === myId) {
                showToast(reactorName, `Reacted ${emoji} to your message`, {
                  avatarUrl: reactorAvatar,
                  avatarName: reactorName,
                  conversationId: convId,
                });
              }
              if (!isCurrent) {
                firePushNotification(
                  reactorName,
                  `Reacted ${emoji} to your message`,
                  convId,
                  { senderName: reactorName, senderAvatar: reactorAvatar, tag: `vibechat-react-${convId}` }
                );
              }
            }
          }
          break;
        }
        case 'typing:start': {
          const convId = Number(evt.conversationId);
          const userName = String(evt.displayName || evt.userName || 'Someone');
          const uid = Number(evt.userId);
          if (uid === myId) break;
          setTypingByConv((prev) => {
            const cur = prev[convId] || [];
            if (cur.includes(userName)) return prev;
            return { ...prev, [convId]: [...cur, userName] };
          });
          break;
        }
        case 'typing:stop': {
          const convId = Number(evt.conversationId);
          const userName = String(evt.displayName || evt.userName || 'Someone');
          setTypingByConv((prev) => ({
            ...prev,
            [convId]: (prev[convId] || []).filter((n) => n !== userName),
          }));
          break;
        }
        case 'receipt:read': {
          const convId = Number(evt.conversationId);
          if (activeChatIdRef.current === convId) {
            setActiveMessages((prev) =>
              prev.map((m) =>
                m.senderId === myId ? { ...m, status: 'read' } : m
              )
            );
          }
          break;
        }
        case 'conversation:updated': {
          const reason = String(evt.reason || '');
          const actorId = Number(evt.actorId);
          const convId = Number(evt.conversationId);
          const addedUserId = Number(evt.addedUserId);
          if (
            (reason === 'group_created' && actorId && actorId !== myId) ||
            (reason === 'member_added' && addedUserId === myId && actorId !== myId)
          ) {
            const actorName = String(evt.actorName || 'Someone');
            const actorAvatar = (evt.actorAvatar as string | null) || null;
            const convName = String(evt.conversationName || 'New group');
            const body =
              reason === 'group_created'
                ? `${actorName} created "${convName}"`
                : `${actorName} added you to "${convName}"`;
            showToast(convName, body, {
              avatarUrl: actorAvatar,
              avatarName: actorName,
              conversationId: convId || undefined,
            });
            firePushNotification(convName, body, convId || undefined, {
              senderName: actorName,
              senderAvatar: actorAvatar,
              conversationName: convName,
              isGroup: true,
            });
          }
          refreshAll();
          break;
        }
        case 'conversation:deleted': {
          refreshAll();
          break;
        }
        case 'call:ring': {
          const peerUserId = Number(evt.fromUserId);
          const peerName = String(evt.fromName || 'Incoming call');
          const peerAvatar = (evt.fromAvatar as string | null) || null;
          const isVideo = Boolean(evt.isVideo);
          firePushNotification(
            isVideo ? 'Incoming video call' : 'Incoming voice call',
            peerName,
            undefined,
            {
              senderName: peerName,
              senderAvatar: peerAvatar,
              tag: `vibechat-call-${peerUserId}`,
            }
          );
          setActiveCall((prev) => {
            if (prev && !prev.isGroup && prev.peerUserId === peerUserId) return prev;
            return {
              peerUserId,
              peerName,
              peerAvatar,
              isVideo,
              direction: 'incoming',
              callLogId: evt.callLogId ? Number(evt.callLogId) : undefined,
            };
          });
          break;
        }
        case 'call:offer':
        case 'call:answer':
        case 'call:ice':
        case 'call:reject':
        case 'call:hangup':
        case 'call:relay:audio':
        case 'call:relay:video':
        case 'call:relay:ready':
        case 'call:group:join':
        case 'call:group:leave':
        case 'call:group:offer':
        case 'call:group:answer':
        case 'call:group:ice': {
          const handler = callSignalHandlerRef.current;
          if (handler) {
            handler(evt);
          } else {
            if (callSignalQueueRef.current.length >= 160) {
              callSignalQueueRef.current.shift();
            }
            callSignalQueueRef.current.push(evt);
          }
          break;
        }
        case 'call:group:ring': {
          const convId = Number(evt.conversationId);
          const convName = String(evt.conversationName || 'Group');
          const fromName = String(evt.fromName || 'Someone');
          const isVideo = Boolean(evt.isVideo);
          const conv = conversationsRef.current.find((c) => c.id === convId);
          const resolvedName = conv?.name || convName;
          const callLabel = isVideo ? 'Video call' : 'Voice call';
          firePushNotification(
            `${resolvedName} is in a ${callLabel}`,
            `${fromName} started a call — Join Now`,
            convId,
            {
              senderName: fromName,
              senderAvatar: (evt.fromAvatar as string | null) || conv?.avatarUrl || null,
              tag: `vibechat-group-call-${convId}`,
            }
          );
          setGroupCallBanner({
            conversationId: convId,
            convName: resolvedName,
            convAvatar: conv?.avatarUrl ?? null,
            fromUserId: Number(evt.fromUserId) || 0,
            fromName,
            isVideo,
          });
          if (groupBannerTimerRef.current) {
            window.clearTimeout(groupBannerTimerRef.current);
          }
          groupBannerTimerRef.current = window.setTimeout(() => {
            setGroupCallBanner((cur) => (cur?.conversationId === convId ? null : cur));
          }, 45_000);
          break;
        }
        default:
          break;
      }
    },
    [firePushNotification, refreshAll]
  );

  const { connected: wsConnected, send: wsSend, getBufferedAmount: wsBufferedAmount } = useWebSocket(Boolean(me), handleWsEvent);

  // Offline queue helpers
  const enqueueOffline = useCallback((item: OfflineQueuedMessage) => {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      const list = raw ? (JSON.parse(raw) as OfflineQueuedMessage[]) : [];
      list.push(item);
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(list));
    } catch {
      // ignore storage errors
    }
  }, []);

  const flushOfflineQueue = useCallback(async () => {
    if (!meRef.current || !navigator.onLine) return;

    const pendingClears = getPendingClearChats();
    let clearedAny = false;
    for (const convId of pendingClears) {
      try {
        await api.updateChatSettings(convId, { clearHistory: true });
        removePendingClearChat(convId);
        clearedAny = true;
      } catch {
        // retry next sync
      }
    }

    let queue: OfflineQueuedMessage[] = [];
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      queue = raw ? (JSON.parse(raw) as OfflineQueuedMessage[]) : [];
    } catch {
      if (clearedAny) refreshAll();
      return;
    }
    if (queue.length === 0) {
      if (clearedAny) refreshAll();
      return;
    }

    const remaining: OfflineQueuedMessage[] = [];
    for (const item of queue) {
      try {
        let outboundUrl = item.mediaUrl ?? null;
        if (outboundUrl && isLocalMediaRef(outboundUrl)) {
          const mediaId = extractLocalMediaId(outboundUrl);
          const rec = await getDeviceMedia(mediaId);
          if (rec) {
            try {
              const relayed = await api.uploadRelayChunked({
                mediaId,
                conversationId: item.conversationId,
                file: rec.blob,
                fileName: rec.fileName || item.mediaName || 'vibechat-media',
                mime: rec.mime,
              });
              outboundUrl = relayed.mediaUrl;
            } catch {
              // Keep local:<id> ref
            }
          }
        }
        const soundId =
          item.metadata && typeof item.metadata.soundMediaId === 'string'
            ? item.metadata.soundMediaId
            : null;
        if (soundId) {
          const soundRec = await getDeviceMedia(soundId);
          if (soundRec) {
            try {
              const soundDataUrl = await fileToDataUrl(
                new File([soundRec.blob], soundRec.fileName || 'sticker-sound.webm', {
                  type: soundRec.mime || 'audio/webm',
                })
              );
              await api.uploadRelayMedia({
                mediaId: soundId,
                conversationId: item.conversationId,
                dataUrl: soundDataUrl,
                fileName: soundRec.fileName || 'sticker-sound.webm',
              });
            } catch {
              // Best effort
            }
          }
        }

        await api.sendMessage(item.conversationId, {
          clientMsgId: item.clientMsgId,
          type: item.type,
          body: item.body,
          mediaUrl: outboundUrl,
          mediaName: item.mediaName ?? null,
          mediaMime: item.mediaMime ?? null,
          metadata: item.metadata ?? null,
          replyToId: item.replyToId ?? null,
        });
      } catch {
        remaining.push(item);
      }
    }
    try {
      if (remaining.length > 0) {
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
      } else {
        localStorage.removeItem(OFFLINE_QUEUE_KEY);
      }
    } catch {
      // ignore
    }
    if (remaining.length < queue.length || clearedAny) {
      if (remaining.length < queue.length) {
        notifySimple('Queued messages sent');
      }
      refreshAll();
    }
  }, [notifySimple, refreshAll]);

  useEffect(() => {
    if (browserOnline && activeUid && meRef.current) {
      api
        .getMe()
        .then((profile) => {
          setMe(profile);
          saveOfflineSnapshot(activeUid, { me: profile });
        })
        .catch(() => {});
      refreshAll();
    }
  }, [browserOnline, activeUid, refreshAll]);

  useEffect(() => {
    if (wsConnected && browserOnline && me) {
      flushOfflineQueue();
    }
  }, [wsConnected, browserOnline, me, flushOfflineQueue]);

  // Actions
  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(getFriendlyAuthError(err));
    }
  };

  const retryProfileLoad = async () => {
    if (!activeUid) return;
    setAuthError(null);
    setDataLoading(true);
    try {
      await resolveLiveServerBase().catch(() => null);
      const profile = await api.getMe();
      setMe(profile);
      setPinUnlocked(!profile.hasAppLock);
      saveOfflineSnapshot(activeUid, { me: profile });
      await refreshAll();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Could not connect to VibeChat server.'
      );
    } finally {
      setDataLoading(false);
    }
  };

  const handleTogglePush = async () => {
    const next = !pushEnabled;
    if (next) {
      const ok = await registerBackgroundPush(
        api.getVapidPublicKey,
        api.subscribeWebPush
      ).catch(() => false);
      setWebPushActive(ok);
    } else {
      await unregisterBackgroundPush(api.unsubscribeWebPush).catch(() => {});
      setWebPushActive(false);
    }
    setPushEnabled(next);
    try {
      localStorage.setItem('tz_push_enabled', String(next));
    } catch {
      // ignore
    }
    notifySimple(next ? 'Outside notifications enabled' : 'Notifications muted');
  };

  const handleTestNotification = async () => {
    playNotificationTone();
    const sent = await sendOutsideNotification({
      title: 'VibeChat',
      body: 'System notifications are active outside the app!',
    });
    if (!sent) {
      notifySimple('Enable notification permission in device settings to show alerts outside the app');
    }
  };

  const handleScannedInvite = useCallback(
    async (payload: { type: 'user' | 'group'; value: string }) => {
      try {
        if (payload.type === 'group') {
          const joined = await api.joinByInvite(payload.value);
          await refreshAll();
          setShowProfileView(false);
          setActiveTab('chats');
          setActiveChatId(joined.conversationId);
          notifySimple(`Joined ${joined.name}`);
        } else {
          const raw = payload.value.trim();
          let targetId = Number(raw);
          if (!Number.isInteger(targetId) || targetId <= 0) {
            const hits = await api.searchUsers(raw.replace(/^@/, ''));
            const match =
              hits.find((u) => u.username?.toLowerCase() === raw.replace(/^@/, '').toLowerCase()) ||
              hits[0];
            if (!match) {
              notifySimple(`User "${raw}" not found`);
              return;
            }
            targetId = match.id;
          }
          const conv = await api.startDirectChat(targetId);
          await refreshAll();
          setShowProfileView(false);
          setActiveTab('chats');
          setActiveChatId(conv.id);
        }
      } catch (err) {
        notifySimple(err instanceof Error ? err.message : 'Could not open invite');
      }
    },
    [notifySimple, refreshAll]
  );

  // Auto-handle ?join= and ?addUser= invite links once signed in
  const handledInviteLinkRef = useRef(false);
  useEffect(() => {
    if (!me || handledInviteLinkRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const joinCode = params.get('join');
    const addUser = params.get('addUser');
    if (!joinCode && !addUser) return;
    handledInviteLinkRef.current = true;
    params.delete('join');
    params.delete('addUser');
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', nextUrl);
    if (joinCode) {
      void handleScannedInvite({ type: 'group', value: joinCode });
    } else if (addUser) {
      void handleScannedInvite({ type: 'user', value: addUser });
    }
  }, [me, handleScannedInvite]);

  const handleClearChat = useCallback(
    async (convId: number) => {
      const uid = fbUserRef.current?.uid || '';
      if (activeChatIdRef.current === convId) {
        setActiveMessages([]);
        setHasMoreMessages(false);
      }
      if (uid) {
        // Also remove local device media blobs referenced by this cleared chat
        const cachedToClear = await loadCachedMessagesAsync(uid, convId);
        const mediaIdsToRemove = cachedToClear
          .map((m) => (m.mediaUrl && isLocalMediaRef(m.mediaUrl) ? extractLocalMediaId(m.mediaUrl) : ''))
          .filter(Boolean);
        if (mediaIdsToRemove.length > 0) {
          void deleteDeviceMediaBatch(mediaIdsToRemove);
        }
        clearCachedMessages(uid, convId);
      }
      try {
        const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
        if (raw) {
          const list = (JSON.parse(raw) as OfflineQueuedMessage[]).filter(
            (item) => item.conversationId !== convId
          );
          if (list.length > 0) localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(list));
          else localStorage.removeItem(OFFLINE_QUEUE_KEY);
        }
      } catch {
        // ignore
      }

      setConversations((prev) => {
        const updated = prev.map((c) =>
          c.id === convId ? { ...c, lastMessage: null, unreadCount: 0 } : c
        );
        if (uid) saveOfflineSnapshot(uid, { conversations: updated });
        return updated;
      });

      if (!navigator.onLine) {
        addPendingClearChat(convId);
        notifySimple('Chat cleared on device (will sync when online)');
        return;
      }

      try {
        await api.updateChatSettings(convId, { clearHistory: true });
        removePendingClearChat(convId);
        notifySimple('Chat cleared');
        await refreshAll();
      } catch {
        addPendingClearChat(convId);
        notifySimple('Chat cleared on device (will sync when online)');
      }
    },
    [notifySimple, refreshAll]
  );

  const lockedChatSet = useMemo(() => new Set(lockedChatIds), [lockedChatIds]);

  const requestToggleLockChat = useCallback(
    (conv: ConversationSummary) => {
      if (!me) return;
      const currentlyLocked = lockedChatSet.has(conv.id);
      const execute = () => {
        const next = currentlyLocked
          ? lockedChatIds.filter((id) => id !== conv.id)
          : [...lockedChatIds, conv.id];
        const saved = saveLockedChatIds(me.id, next);
        setLockedChatIds(saved);
        api.updatePreferences({ lockedChatIds: saved }).catch(() => {});
        if (!currentlyLocked) {
          if (activeChatIdRef.current === conv.id) {
            setActiveChatId(null);
          }
          notifySimple(`${conv.name} moved to Locked chats`);
        } else {
          notifySimple(`${conv.name} removed from Locked chats`);
        }
      };

      const hasProtection = me.hasAppLock || isBiometricEnabledForUser(me.id);
      if (hasProtection && lockedFolderUnlocked) {
        execute();
        return;
      }
      setPendingUnlockPrompt({
        title: currentlyLocked ? 'Unlock chat' : 'Lock chat',
        subtitle: currentlyLocked
          ? `Verify to move ${conv.name} back to your inbox`
          : `Protect ${conv.name} inside your Locked chats folder`,
        onVerified: () => {
          setLockedFolderUnlocked(true);
          execute();
        },
      });
    },
    [lockedChatIds, lockedChatSet, lockedFolderUnlocked, me, notifySimple]
  );

  const handleChatAction = async (
    conv: ConversationSummary,
    action: 'pin' | 'archive' | 'mute' | 'favorite' | 'unread' | 'folder' | 'lock' | 'clear' | 'delete',
    folderName?: string | null
  ) => {
    try {
      if (action === 'lock') {
        requestToggleLockChat(conv);
        return;
      } else if (action === 'clear') {
        await handleClearChat(conv.id);
        return;
      } else if (action === 'delete') {
        await api.deleteConversation(conv.id);
        notifySimple('Conversation removed');
      } else if (action === 'pin') {
        await api.updateChatSettings(conv.id, { isPinned: !conv.isPinned });
      } else if (action === 'archive') {
        await api.updateChatSettings(conv.id, { isArchived: !conv.isArchived });
        notifySimple(conv.isArchived ? 'Unarchived' : 'Archived');
      } else if (action === 'mute') {
        await api.updateChatSettings(conv.id, { isMuted: !conv.isMuted });
      } else if (action === 'favorite') {
        await api.updateChatSettings(conv.id, { isFavorite: !conv.isFavorite });
      } else if (action === 'unread') {
        await api.updateChatSettings(conv.id, { markUnread: true });
      } else if (action === 'folder') {
        await api.updateChatSettings(conv.id, { folder: folderName ?? null });
        notifySimple(folderName ? `Moved to ${folderName}` : 'Removed from folder');
      }
      await refreshAll();
    } catch (err) {
      notifySimple(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleStartCall = async (
    peerUserId: number,
    peerName: string,
    peerAvatar: string | null,
    isVideo: boolean
  ) => {
    let callLogId: number | undefined;
    try {
      const res = await api.createCallLog({
        calleeId: peerUserId,
        isVideo,
        status: 'ringing',
      });
      callLogId = res.call.id;
      api.getCalls().then(setCalls).catch(() => {});
    } catch {
      // continue call even if log creation fails
    }

    setActiveCall({
      callLogId,
      peerUserId,
      peerName,
      peerAvatar,
      isVideo,
      direction: 'outgoing',
    });

    wsSend({
      type: 'call:ring',
      toUserId: peerUserId,
      isVideo,
      callLogId,
    });
  };

  const handleStartGroupCall = async (conv: ConversationSummary, isVideo: boolean) => {
    let callLogId: number | undefined;
    try {
      const res = await api.createCallLog({
        conversationId: conv.id,
        isVideo,
        status: 'ringing',
      });
      callLogId = res.call.id;
      api.getCalls().then(setCalls).catch(() => {});
    } catch {
      // continue even if log fails
    }

    setActiveCall({
      callLogId,
      peerUserId: 0,
      peerName: conv.name,
      peerAvatar: conv.avatarUrl,
      isVideo,
      direction: 'outgoing',
      isGroup: true,
      conversationId: conv.id,
    });
  };

  const handleJoinCallLink = useCallback(
    (convId: number, isVideo: boolean, name: string) => {
      setGroupCallBanner((cur) => (cur?.conversationId === convId ? null : cur));
      const conv = conversationsRef.current.find((c) => c.id === convId);
      setActiveCall({
        peerUserId: 0,
        peerName: conv?.name || name || 'Group call',
        peerAvatar: conv?.avatarUrl ?? null,
        isVideo,
        direction: 'outgoing',
        isGroup: true,
        conversationId: convId,
      });
    },
    []
  );

  // Auto-open shared call link (?joinCall=<convId>&mode=video|voice&name=...) once signed in
  useEffect(() => {
    if (!me || typeof window === 'undefined') return;
    const parsed = parseCallLink(window.location.search);
    if (!parsed) return;
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // ignore
    }
    const conv = conversationsRef.current.find((c) => c.id === parsed.conversationId);
    setActiveCall({
      peerUserId: 0,
      peerName: conv?.name || parsed.name || 'Group call',
      peerAvatar: conv?.avatarUrl ?? null,
      isVideo: parsed.isVideo,
      direction: 'outgoing',
      isGroup: true,
      conversationId: parsed.conversationId,
    });
  }, [me]);

  const handleEndCall = async (
    durationSeconds: number,
    finalStatus: 'ended' | 'missed' | 'rejected'
  ) => {
    const callLogId = activeCall?.callLogId;
    setActiveCall(null);
    callSignalQueueRef.current = [];
    callSignalHandlerRef.current = null;
    if (callLogId) {
      try {
        await api.updateCallLog(callLogId, { status: finalStatus, durationSeconds });
      } catch {
        // ignore update failure
      }
    }
    api.getCalls().then(setCalls).catch(() => {});
  };

  const addFolderLabel = (label: string) => {
    const clean = label.trim();
    if (!clean || customFilters.includes(clean)) return;
    const next = [...customFilters, clean];
    setCustomFilters(next);
    try {
      localStorage.setItem(CUSTOM_FILTERS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newCategoryName.trim();
    if (!label) return;
    if (!customFilters.includes(label)) {
      addFolderLabel(label);
      setActiveFilter(`custom:${label}`);
    }
    setNewCategoryName('');
    setShowAddCategory(false);
  };

  // Computed metrics for Chats screen
  const totalUnread = useMemo(
    () =>
      conversations
        .filter((c) => !c.isArchived && !lockedChatSet.has(c.id) && c.type !== 'channel')
        .reduce((s, c) => s + c.unreadCount, 0),
    [conversations, lockedChatSet]
  );

  const unreadSubtitle = useMemo(() => {
    const unreadConvs = conversations.filter(
      (c) => !c.isArchived && !lockedChatSet.has(c.id) && c.type !== 'channel' && c.unreadCount > 0
    );
    if (unreadConvs.length === 0) return 'All caught up on VibeChat';
    if (unreadConvs.length === 1) {
      return `${unreadConvs[0].unreadCount} unread from ${unreadConvs[0].name}`;
    }
    return `${totalUnread} unread across ${unreadConvs.length} chats`;
  }, [conversations, totalUnread, lockedChatSet]);

  const archivedCount = useMemo(
    () => conversations.filter((c) => c.isArchived && !lockedChatSet.has(c.id) && c.type !== 'channel').length,
    [conversations, lockedChatSet]
  );

  const lockedCount = useMemo(
    () => conversations.filter((c) => lockedChatSet.has(c.id) && c.type !== 'channel').length,
    [conversations, lockedChatSet]
  );

  const pendingRequestCount = useMemo(
    () =>
      conversations.filter(
        (c) =>
          c.type === 'direct' &&
          c.requestStatus === 'pending' &&
          c.requestedById !== me?.id
      ).length,
    [conversations, me?.id]
  );

  const missedCallCount = useMemo(
    () => calls.filter((c) => c.direction === 'missed').length,
    [calls]
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (c.type === 'channel') return false;
      const isLocked = lockedChatSet.has(c.id);
      if (showLockedFolder && lockedFolderUnlocked) {
        if (!isLocked) return false;
      } else {
        if (isLocked) return false;
        if (showArchived ? !c.isArchived : c.isArchived) return false;
        if (activeFilter === 'unread' && c.unreadCount === 0) return false;
        if (
          activeFilter === 'requests' &&
          !(c.type === 'direct' && c.requestStatus === 'pending' && c.requestedById !== me?.id)
        ) {
          return false;
        }
        if (activeFilter === 'favorites' && !c.isFavorite) return false;
        if (activeFilter === 'groups' && c.type !== 'group' && c.type !== 'community') {
          return false;
        }
        if (activeFilter.startsWith('custom:')) {
          const tag = activeFilter.slice(7).toLowerCase();
          if ((c.folder || '').toLowerCase() !== tag) return false;
        }
      }
      if (q) {
        const hay = `${c.name} ${c.lastMessage?.body || ''} ${c.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    conversations,
    activeFilter,
    showArchived,
    showLockedFolder,
    lockedFolderUnlocked,
    lockedChatSet,
    searchQuery,
    me?.id,
  ]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeChatId) || null,
    [conversations, activeChatId]
  );

  const statusByUserId = useMemo(() => {
    const map = new Map<number, StatusItem>();
    for (const s of statuses) {
      if (!map.has(s.userId)) map.set(s.userId, s);
    }
    return map;
  }, [statuses]);

  const statusUserIds = useMemo(() => new Set(statusByUserId.keys()), [statusByUserId]);

  const handleOpenStatusFromPreview = useCallback(
    (s: StatusItem) => {
      setViewingStatus(s);
      api
        .viewStatus(s.id)
        .then(() => refreshAll())
        .catch(() => {});
    },
    [refreshAll]
  );

  const handleReactStatusGlobal = useCallback(
    (statusId: number, emoji: string | null) => {
      setViewingStatus((cur) =>
        cur && cur.id === statusId ? { ...cur, myReaction: emoji } : cur
      );
      setStatuses((prev) =>
        prev.map((st) => (st.id === statusId ? { ...st, myReaction: emoji } : st))
      );
      api
        .viewStatus(statusId, emoji)
        .then(() => {
          if (emoji) notifySimple(`Reacted ${emoji}`);
          refreshAll();
        })
        .catch(() => notifySimple('Could not save reaction'));
    },
    [refreshAll, notifySimple]
  );

  const handleDeleteStatusGlobal = useCallback(
    (statusId: number) => {
      api
        .deleteStatus(statusId)
        .then(() => {
          setViewingStatus(null);
          refreshAll();
        })
        .catch(() => notifySimple('Could not delete status'));
    },
    [refreshAll, notifySimple]
  );

  useEffect(() => {
    if (activeTab !== 'chats') return;
    const scroller = chatsScrollRef.current;
    if (!scroller) return;

    const hasScrollTimeline =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('animation-timeline', 'scroll()') &&
      CSS.supports('timeline-scope', '--tz-chats-scroll');

    const syncScroll = () => {
      const y = scroller.scrollTop;
      const progress = Math.min(1, Math.max(0, y / COLLAPSE_DISTANCE));
      // When native compositor scroll-timeline is available, CSS moves the bar, headline & hero with 0ms lag
      if (!hasScrollTimeline) {
        const controlsTop = Math.max(CONTROLS_DOCK_TOP, CONTROLS_START_TOP - y);
        if (floatingControlsRef.current) {
          floatingControlsRef.current.style.transform = `translate3d(0, ${controlsTop}px, 0)`;
        }
        if (chatsHeadlineRef.current) {
          chatsHeadlineRef.current.style.opacity = String(Math.max(0, 1 - progress * 1.45));
          chatsHeadlineRef.current.style.transform = `translate3d(0, ${-progress * 22}px, 0)`;
        }
      }
      applyHeaderScroll(
        progress,
        {
          heroOuterRef,
          topAvatarRef,
          topTitleRef,
        },
        hasScrollTimeline
      );
    };

    syncScroll();
    scroller.addEventListener('scroll', syncScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', syncScroll);
    };
  }, [activeTab, me, authLoading, activeUid, activeChatId]);

  const currentChatScrollY = chatsScrollRef.current?.scrollTop ?? 0;
  const scrollProgress = Math.min(1, Math.max(0, currentChatScrollY / COLLAPSE_DISTANCE));
  const heroAvatar = me?.avatarUrl || HERO_PROFILE_IMAGE;

  if (mobileAuthSessionId) {
    return <MobileGoogleAuthScreen sessionId={mobileAuthSessionId} />;
  }

  // Render signed-out screen
  if (authLoading || (hasSession && dataLoading && !me)) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#050505] flex items-center justify-center text-white">
        <div className="flex flex-col items-center gap-5">
          <img
            src={TALKZONE_LOGO_URL}
            alt="VibeChat"
            className="w-32 h-32 sm:w-36 sm:h-36 rounded-[32px] object-cover shadow-[0_22px_56px_rgba(34,197,94,0.22)] border border-white/[0.08] anim-splash-fade-in"
          />
          <Loader2 className="w-5 h-5 animate-spin text-[#25d366] anim-splash-spinner-in" />
        </div>
      </div>
    );
  }

  if (hasSession && !me) {
    const handleFallbackServerSave = async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = fallbackServerInput.trim();
      if (!/^https?:\/\//i.test(trimmed)) {
        setAuthError('Enter a valid https:// server URL.');
        return;
      }
      setFallbackServerSaving(true);
      try {
        const health = await checkServerHealth(trimmed);
        if (!health.ok) {
          setAuthError(
            health.status === 404
              ? 'That URL returned HTTP 404. Make sure the app is published and live first.'
              : 'Could not reach VibeChat at that URL. Check the link and try again.'
          );
          return;
        }
        const saved = setCustomApiBaseUrl(trimmed);
        setFallbackServerInput(saved);
        setShowFallbackServerBox(false);
        await retryProfileLoad();
      } finally {
        setFallbackServerSaving(false);
      }
    };

    return (
      <div className="min-h-[100dvh] w-full bg-[#050505] flex items-center justify-center p-6 text-white">
        <div className="w-full max-w-sm rounded-[32px] bg-[#141514] border border-white/[0.08] p-7 text-center space-y-4 shadow-2xl">
          <img
            src={TALKZONE_LOGO_URL}
            alt="VibeChat"
            className="w-16 h-16 rounded-2xl object-cover mx-auto"
          />
          <h2 className="text-[20px] font-semibold">Connecting your account</h2>
          <p className="text-[13px] text-zinc-400">
            {authError || 'Could not reach the VibeChat server yet. Tap retry to finish signing in.'}
          </p>
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={retryProfileLoad}
              className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px]"
            >
              Retry sign-in
            </button>
            <button
              type="button"
              onClick={() => setShowFallbackServerBox((s) => !s)}
              className="w-full h-10 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-[13px]"
            >
              {showFallbackServerBox ? 'Hide server URL' : 'Change server URL'}
            </button>
            {showFallbackServerBox && (
              <form onSubmit={handleFallbackServerSave} className="space-y-2 pt-1 text-left">
                <input
                  type="url"
                  value={fallbackServerInput}
                  onChange={(e) => setFallbackServerInput(e.target.value)}
                  placeholder="https://your-live-vibechat-url.run.app"
                  className="w-full h-10 px-3.5 rounded-2xl bg-white/[0.06] border border-white/[0.12] text-[12.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
                />
                <button
                  type="submit"
                  disabled={fallbackServerSaving}
                  className="w-full h-9 rounded-full bg-white text-[#0c0d0c] font-semibold text-[12.5px] disabled:opacity-60"
                >
                  {fallbackServerSaving ? 'Checking server…' : 'Verify, save & connect'}
                </button>
              </form>
            )}
            <button
              type="button"
              onClick={() => logOut()}
              className="w-full h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[13.5px]"
            >
              Use a different account
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!hasSession || !me) {
    if (showWelcome) {
      return (
        <WelcomeScreen
          onComplete={() => {
            setShowWelcome(false);
          }}
        />
      );
    }
    return (
      <AuthGate
        loading={authLoading}
        error={authError}
        onSignIn={handleSignIn}
        onClearError={() => setAuthError(null)}
        onShowWelcome={() => setShowWelcome(true)}
      />
    );
  }

  if ((me.hasAppLock || biometricEnabled) && !pinUnlocked) {
    return (
      <PinLockOverlay
        userId={me.id}
        hasAppLock={me.hasAppLock}
        onUnlock={() => setPinUnlocked(true)}
      />
    );
  }

  const hasRightPane = Boolean(activeConversation || showProfileView);

  return (
    <div className="h-[100dvh] w-full bg-[#060706] overflow-hidden flex flex-col">
      <div
        ref={frameRef}
        className="relative w-full h-full bg-[#0c0d0c] overflow-hidden flex flex-row"
      >
        {/* Custom UI photo/video background layer (stored on device) */}
        <BackgroundLayer config={appBg} />

        {/* Subtle offline / reconnecting banner */}
        {(!browserOnline || !wsConnected) && (
          <div className="liquid-glass-subtle fixed md:absolute top-2 left-1/2 -translate-x-1/2 z-[100] px-3 py-1 rounded-full border-amber-400/35 flex items-center gap-1.5 text-[11px] text-amber-200 pointer-events-none whitespace-nowrap">
            <WifiOff className="w-3 h-3" />
            <span>{browserOnline ? 'Reconnecting…' : 'Offline — messages queued'}</span>
          </div>
        )}

        {/* Floating Group Call "Join Now" popup notification */}
        {groupCallBanner &&
          !(activeCall?.isGroup && activeCall.conversationId === groupCallBanner.conversationId) && (
            <div className="anim-pop-in bg-[#131814]/95 backdrop-blur-xl fixed top-14 left-3 right-3 md:top-4 md:left-auto md:right-5 md:w-[390px] z-[210] rounded-[22px] p-3 flex items-center gap-3 border border-[#25d366]/45 shadow-[0_20px_50px_rgba(0,0,0,0.72),0_0_26px_rgba(37,211,102,0.2)]">
              <div
                className={`w-12 h-12 rounded-[16px] flex items-center justify-center shrink-0 ${
                  groupCallBanner.isVideo
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-400/30'
                    : 'bg-[#25d366]/20 text-[#4ade80] border border-[#25d366]/35'
                }`}
              >
                {groupCallBanner.isVideo ? (
                  <Video className="w-6 h-6" />
                ) : (
                  <Phone className="w-6 h-6" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-white truncate">
                  {groupCallBanner.convName} is in a{' '}
                  {groupCallBanner.isVideo ? 'Video' : 'Voice'} call
                </p>
                <p className="text-[11.5px] text-zinc-300 truncate">
                  {groupCallBanner.fromName} started a call
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const b = groupCallBanner;
                  setGroupCallBanner(null);
                  if (groupBannerTimerRef.current) {
                    window.clearTimeout(groupBannerTimerRef.current);
                    groupBannerTimerRef.current = null;
                  }
                  setActiveCall({
                    peerUserId: b.fromUserId,
                    peerName: b.convName,
                    peerAvatar: b.convAvatar,
                    isVideo: b.isVideo,
                    direction: 'incoming',
                    isGroup: true,
                    conversationId: b.conversationId,
                    autoJoin: true,
                  });
                }}
                className="h-9 px-3.5 rounded-full bg-[#25d366] hover:bg-[#22c55e] text-[#07130a] text-[12px] font-bold shrink-0 active:scale-95 transition-transform"
              >
                Join Now
              </button>
              <button
                type="button"
                onClick={() => setGroupCallBanner(null)}
                aria-label="Dismiss group call notification"
                className="w-7 h-7 rounded-full hover:bg-white/[0.1] flex items-center justify-center text-zinc-400 hover:text-white transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

        {/* Floating top-layer notification popup with sender profile picture & smart quick replies */}
        {toast && (
          <div
            className={`anim-pop-in bg-[#141815]/96 backdrop-blur-xl fixed left-3 right-3 mx-auto max-w-[440px] md:left-auto md:right-5 md:mx-0 md:w-[390px] z-[220] rounded-[22px] p-3 border border-white/[0.18] shadow-[0_20px_52px_rgba(0,0,0,0.72),0_0_24px_rgba(37,211,102,0.18)] space-y-2.5 ${
              groupCallBanner ? 'top-24 md:top-[96px]' : 'top-3 md:top-4'
            }`}
          >
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const cid = toast.conversationId;
                  setToast(null);
                  if (cid) {
                    openChatGuarded(cid);
                    void clearConversationNotification(cid);
                  }
                }}
                className={`flex items-center gap-3 min-w-0 flex-1 text-left ${
                  toast.conversationId ? 'cursor-pointer' : 'cursor-default'
                }`}
              >
                {toast.avatarUrl || toast.avatarName ? (
                  <Avatar
                    src={toast.avatarUrl || undefined}
                    name={toast.avatarName || toast.title}
                    size="sm"
                    className="w-11 h-11 rounded-full shrink-0 ring-1 ring-[#25d366]/40"
                  />
                ) : (
                  <div className="relative w-11 h-11 rounded-[14px] overflow-hidden border border-[#25d366]/35 bg-black shrink-0 shadow-[0_6px_18px_rgba(37,211,102,0.25)]">
                    <img
                      src={TALKZONE_LOGO_URL}
                      alt="VibeChat"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-white truncate">
                    {toast.title}
                  </p>
                  {toast.body && (
                    <p className="text-[12px] text-zinc-300 truncate">{toast.body}</p>
                  )}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="w-7 h-7 rounded-full hover:bg-white/[0.1] flex items-center justify-center text-zinc-400 hover:text-white transition-colors active:scale-90 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {toast.conversationId && toast.quickReplies && toast.quickReplies.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pl-0.5">
                {toast.quickReplies.map((reply) => (
                  <button
                    key={reply}
                    type="button"
                    onClick={() => {
                      const cid = toast.conversationId!;
                      sendQuickReplyForConv(cid, reply);
                      void clearConversationNotification(cid);
                      setToast(null);
                    }}
                    className="shrink-0 h-7 px-3 rounded-full bg-white/[0.08] hover:bg-[#25d366]/20 border border-white/[0.12] hover:border-[#25d366]/45 text-[11.5px] font-medium text-zinc-100 hover:text-[#4ade80] transition-colors active:scale-95"
                  >
                    {reply}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Desktop vertical navigation rail (md+) */}
        <DesktopNavRail
          activeTab={activeTab}
          setActiveTab={(tab) => {
            setActiveTab(tab);
            setShowProfileView(false);
          }}
          callBadgeCount={missedCallCount}
          unreadChatCount={totalUnread}
          profileAvatar={heroAvatar}
          profileName={me.displayName}
          onOpenProfile={() => {
            setActiveChatId(null);
            setShowProfileView(true);
          }}
          onLogoClick={() => {
            setActiveTab('chats');
            setShowProfileView(false);
            setActiveChatId(null);
          }}
        />

        {/* Responsive sidebar column: full-screen on phone, fixed left pane on tablet/desktop */}
        <div
          className={`relative z-10 h-full w-full md:w-[340px] lg:w-[380px] xl:w-[410px] shrink-0 md:border-r md:border-white/[0.08] bg-[#0c0d0c]/75 backdrop-blur-sm flex-col overflow-hidden ${
            hasRightPane ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="relative flex-1 overflow-hidden">
            {activeTab === 'chats' && (
              <div key="tab-chats" className="anim-screen-enter tz-chats-stage relative h-full w-full overflow-hidden">
                {/* Layer z-10: full-bleed collapsing portrait header (pure GPU) */}
                <HeroBackdrop
                  outerRef={heroOuterRef}
                  scrollProgress={scrollProgress}
                  profileAvatar={heroAvatar}
                  profileName={me.displayName}
                  profileFrame={profileFrame}
                  hasCustomAppBg={Boolean(appBg)}
                />

                {/* Layer z-50: sticky transparent fade top bar with resizing circular portrait & settings menu */}
                <TopActionBar
                  avatarRef={topAvatarRef}
                  titleRef={topTitleRef}
                  scrollProgress={scrollProgress}
                  profileAvatar={heroAvatar}
                  profileName={me.displayName}
                  unreadCount={totalUnread}
                  isOnline={wsConnected || browserOnline}
                  profileFrame={profileFrame}
                  onNewChat={() => {
                    setNewChatInitialMode('direct');
                    setShowNewChat(true);
                  }}
                  onOpenStore={() => setShowStore(true)}
                  onOpenProfile={() => {
                    setActiveChatId(null);
                    setShowProfileView(true);
                  }}
                  onOpenLogo={() => setShowLogoModal(true)}
                  savedAccountsCount={savedAccountsCount}
                  onOpenAccountSwitcher={() => setShowAccountSwitcher(true)}
                  pushEnabled={pushEnabled}
                  onTogglePush={handleTogglePush}
                  onTestNotification={handleTestNotification}
                  onScrollToTop={() =>
                    chatsScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
                  }
                />

                {/* Layer z-30: unified floating Search + FilterTabs section bound directly to compositor scroll */}
                <div
                  ref={floatingControlsRef}
                  className="tz-floating-controls absolute top-0 left-0 right-0 z-30 pointer-events-none"
                >
                  <div className="pointer-events-auto">
                    {/* Translucent Ask AI or search pill */}
                    <div className="px-4 pt-1 pb-1">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const q = searchQuery.trim();
                          if (q) {
                            setAssistantInitialPrompt(q);
                            setShowAssistant(true);
                          }
                        }}
                        className="liquid-glass flex items-center gap-2.5 h-12 px-4 rounded-full"
                      >
                        <Search className="w-4.5 h-4.5 text-zinc-200 shrink-0" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search chats, messages, photos..."
                          className="flex-1 bg-transparent text-[14.5px] text-white placeholder:text-zinc-200/75 focus:outline-none min-w-0"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            className="text-zinc-300 hover:text-white"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAssistantInitialPrompt(searchQuery.trim() || undefined);
                            setShowAssistant(true);
                          }}
                          aria-label="Open VibeChat AI assistant"
                          className="w-7.5 h-7.5 rounded-full liquid-glass-green-soft text-[#4ade80] flex items-center justify-center shrink-0 transition-transform active:scale-95"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    </div>

                    {/* Filter tabs (All, Unread, Favorites, Groups, +) */}
                    <FilterTabs
                      activeFilter={activeFilter}
                      setActiveFilter={(f) => {
                        setShowArchived(false);
                        setShowLockedFolder(false);
                        setLockedFolderUnlocked(false);
                        setActiveFilter(f);
                      }}
                      unreadCount={totalUnread}
                      requestCount={pendingRequestCount}
                      customFilters={customFilters}
                      onAddCategory={() => setShowAddCategory(true)}
                    />
                  </div>
                </div>

                {/* Layer z-20: static GPU mask wrapper around unmasked hardware-accelerated scroll container */}
                <div
                  className="tz-chats-mask-host relative z-20 h-full overflow-hidden"
                  style={{
                    maskImage: CHATS_STATIC_MASK,
                    WebkitMaskImage: CHATS_STATIC_MASK,
                  }}
                >
                <div
                  ref={chatsScrollRef}
                  className="tz-chats-scroller h-full overflow-y-auto no-scrollbar bg-transparent"
                >
                  <div
                    style={{
                      minHeight: `calc(100% + ${CONTROLS_START_TOP - CONTROLS_DOCK_TOP + 120}px)`,
                    }}
                  >
                  {/* Spacer positioned so "Chats" headline sits cleanly across lower portrait; fades smoothly as user swipes up */}
                  <div
                    ref={chatsHeadlineRef}
                    role="button"
                    tabIndex={0}
                    aria-label="Open profile settings"
                    onClick={() => {
                      setActiveChatId(null);
                      setShowProfileView(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveChatId(null);
                        setShowProfileView(true);
                      }
                    }}
                    className="tz-chats-headline px-4 flex flex-col justify-end pb-2 cursor-pointer focus-visible:outline-none will-change-[transform,opacity]"
                    style={{
                      height: `${CONTROLS_START_TOP}px`,
                    }}
                  >
                    <h1 className="text-[40px] font-semibold tracking-[-0.03em] leading-[1.02] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.45)]">
                      Chats
                    </h1>
                    <p className="text-[14px] text-white/85 mt-1 drop-shadow-[0_1px_8px_rgba(0,0,0,0.5)]">
                      {unreadSubtitle}
                    </p>
                  </div>

                  {/* Spacer reserving height for the unified floating Search + FilterTabs section */}
                  <div className="h-[116px]" aria-hidden="true" />

                  {/* Locked chats secret folder banner */}
                  {lockedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (showLockedFolder) {
                          setShowLockedFolder(false);
                          setLockedFolderUnlocked(false);
                        } else if (lockedFolderUnlocked) {
                          setShowArchived(false);
                          setShowLockedFolder(true);
                        } else {
                          setPendingUnlockPrompt({
                            title: 'Locked chats',
                            subtitle: 'Verify Fingerprint, Face ID, or PIN to open',
                            onVerified: () => {
                              setLockedFolderUnlocked(true);
                              setShowArchived(false);
                              setShowLockedFolder(true);
                            },
                          });
                        }
                      }}
                      className={`mx-4 mb-2 w-[calc(100%-2rem)] min-h-[44px] flex items-center justify-between px-4 py-2 rounded-2xl text-[13px] transition-all ${
                        showLockedFolder
                          ? 'bg-[#25d366]/18 border border-[#25d366]/45 text-white'
                          : 'liquid-glass-subtle hover:brightness-110 text-zinc-200'
                      }`}
                    >
                      <span className="flex items-center gap-2 whitespace-nowrap">
                        {showLockedFolder ? (
                          <Unlock className="w-4 h-4 text-[#25d366]" />
                        ) : (
                          <Lock className="w-4 h-4 text-[#25d366]" />
                        )}
                        <span>
                          {showLockedFolder ? 'Lock & close secret folder' : `Locked chats (${lockedCount})`}
                        </span>
                      </span>
                    </button>
                  )}

                  {/* Archived toggle banner */}
                  {archivedCount > 0 && !showLockedFolder && (
                    <button
                      type="button"
                      onClick={() => setShowArchived((a) => !a)}
                      className="mx-4 mb-2 w-[calc(100%-2rem)] min-h-[44px] flex items-center justify-between px-4 py-2 rounded-2xl liquid-glass-subtle hover:brightness-110 text-[13px] text-zinc-200 transition-all"
                    >
                      <span className="flex items-center gap-2 whitespace-nowrap">
                        <Archive className="w-4 h-4 text-[#25d366]" />
                        {showArchived ? 'Back to inbox' : `Archived (${archivedCount})`}
                      </span>
                    </button>
                  )}

                  {searchQuery.trim().length > 0 ? (
                    <GlobalSearchResults
                      query={searchQuery.trim()}
                      loading={globalSearchLoading}
                      conversations={conversations}
                      chatCount={filteredConversations.length}
                      messages={globalMessageHits}
                      media={globalMediaHits}
                      users={globalUserHits}
                      onlineUserIds={onlineUserIds}
                      onOpenMessage={(convId, msgId) => {
                        setFocusMessageId(msgId);
                        openChatGuarded(convId);
                      }}
                      onStartDirectChat={async (u) => {
                        try {
                          const conv = await api.startDirectChat(u.id);
                          await refreshAll();
                          setSearchQuery('');
                          openChatGuarded(conv.id);
                        } catch (err) {
                          notifySimple(
                            err instanceof Error ? err.message : 'Could not open chat'
                          );
                        }
                      }}
                      renderChats={() => (
                        <ChatList
                          conversations={filteredConversations}
                          onlineUserIds={onlineUserIds}
                          statusUserIds={statusUserIds}
                          customFilters={customFilters}
                          lockedChatIds={lockedChatSet}
                          currentUserId={me.id}
                          onSelect={(conv) => openChatGuarded(conv.id)}
                          onAvatarClick={(conv) => setPreviewConv(conv)}
                          onAction={handleChatAction}
                          emptyTitle="No matching chats"
                          emptyHint="Try searching a different chat name or keyword."
                        />
                      )}
                    />
                  ) : (
                    <ChatList
                      conversations={filteredConversations}
                      onlineUserIds={onlineUserIds}
                      statusUserIds={statusUserIds}
                      customFilters={customFilters}
                      lockedChatIds={lockedChatSet}
                      currentUserId={me.id}
                      onSelect={(conv) => openChatGuarded(conv.id)}
                      onAvatarClick={(conv) => setPreviewConv(conv)}
                      onAction={handleChatAction}
                      emptyTitle={
                        showLockedFolder
                          ? 'No locked chats'
                          : showArchived
                          ? 'No archived chats'
                          : 'No chats yet'
                      }
                      emptyHint={
                        showLockedFolder
                          ? 'Lock any chat from its options menu or info screen.'
                          : 'Tap + in the top corner to find people or start a group.'
                      }
                    />
                  )}
                  </div>
                </div>
                </div>
              </div>
            )}

            {activeTab === 'updates' && (
              <UpdatesScreen
                me={me}
                statuses={statuses}
                channels={channels}
                conversations={conversations}
                onRefresh={refreshAll}
                onOpenChannel={(id) => {
                  refreshAll().then(() => openChatGuarded(id));
                }}
                onCreateChannel={() => {
                  setNewChatInitialMode('channel');
                  setShowNewChat(true);
                }}
                onNotify={showToast}
              />
            )}

            {activeTab === 'communities' && (
              <CommunitiesScreen
                conversations={conversations}
                onSelectConversation={(conv) => openChatGuarded(conv.id)}
                onRefresh={refreshAll}
                onNotify={notifySimple}
              />
            )}

            {activeTab === 'calls' && (
              <CallScreen
                callLogs={calls}
                onStartNewCall={() => setShowNewChat(true)}
                onCallBack={(c) => {
                  if (c.otherUserId) {
                    handleStartCall(c.otherUserId, c.otherName, c.otherAvatar, c.isVideo);
                  } else {
                    notifySimple('Cannot call this contact right now.');
                  }
                }}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsScreen
                me={me}
                uid={activeUid || ''}
                customFilters={customFilters}
                conversations={conversations}
                pushEnabled={pushEnabled}
                webPushActive={webPushActive}
                onTogglePush={handleTogglePush}
                onTestNotification={handleTestNotification}
                onUpdated={(u) => setMe(u)}
                onRestoredBackup={(restored) => {
                  setCustomFilters(restored.customFilters);
                  setLockedChatIds(restored.lockedChatIds);
                  setMe((prev) => (prev ? { ...prev, theme: restored.theme } : prev));
                }}
                onOpenProfile={() => {
                  setActiveChatId(null);
                  setShowProfileView(true);
                }}
                onOpenConversation={(convId) => {
                  setActiveTab('chats');
                  openChatGuarded(convId);
                }}
                onScannedInvite={handleScannedInvite}
                onOpenLogo={() => setShowLogoModal(true)}
                preferredLanguage={preferredLanguage}
                savedAccountsCount={savedAccountsCount}
                onOpenLanguagePicker={() => setShowLanguageSetup({ firstSetup: false })}
                onOpenAccountSwitcher={() => setShowAccountSwitcher(true)}
                onCheckUpdates={() => void runUpdateCheck(true)}
                onOpenSubscriptions={() => setShowSubscriptions(true)}
                onOpenStore={() => setShowStore(true)}
                onOpenBusiness={() => setShowBusiness(true)}
                onOpenInsights={() => setShowInsights(true)}
                onOpenAdmin={me.role === 'admin' ? () => setShowAdminDashboard(true) : undefined}
                onNotify={notifySimple}
              />
            )}

            <BottomNav
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              callBadgeCount={missedCallCount}
              unreadChatCount={totalUnread}
            />
          </div>
        </div>

        {/* Responsive main workspace stage: full-screen overlay on phone, persistent right pane on tablet/desktop */}
        <main
          className={`relative z-10 flex-1 min-w-0 h-full overflow-hidden bg-[#0a0b0a]/55 ${
            hasRightPane ? 'flex flex-col' : 'hidden md:flex md:flex-col'
          }`}
        >
          {activeConversation ? (
            <ChatRoom
              me={me}
              conversation={activeConversation}
              conversations={conversations}
              messages={activeMessages}
              typingUsers={typingByConv[activeConversation.id] || []}
              isOnline={
                activeConversation.otherUser
                  ? onlineUserIds.has(activeConversation.otherUser.id)
                  : false
              }
              customFilters={customFilters}
              isLocked={lockedChatSet.has(activeConversation.id)}
              onToggleLock={() => requestToggleLockChat(activeConversation)}
              hasMoreMessages={hasMoreMessages}
              loadingOlder={loadingOlder}
              onLoadOlder={handleLoadOlderMessages}
              wsSend={wsSend}
              onBack={() => setActiveChatId(null)}
              onMessagesChange={setActiveMessages}
              onRefresh={refreshAll}
              onStartCall={handleStartCall}
              onStartGroupCall={handleStartGroupCall}
              onJoinCallLink={handleJoinCallLink}
              onCreateFolder={addFolderLabel}
              onOpenMedia={(url, type, caption, opts) =>
                setMediaPreview({
                  url,
                  mime: type === 'video' ? 'video/mp4' : 'image/jpeg',
                  name: caption,
                  viewOnce: Boolean(opts?.viewOnce),
                })
              }
              onEnqueueOffline={enqueueOffline}
              onNotify={notifySimple}
              focusMessageId={focusMessageId}
              onFocusedMessageHandled={() => setFocusMessageId(null)}
              onClearChat={() => handleClearChat(activeConversation.id)}
              onDeleted={() => {
                setActiveChatId(null);
                refreshAll();
              }}
            />
          ) : showProfileView ? (
            <ProfileScreen
              me={me}
              onUpdated={(u) => setMe(u)}
              onBack={() => setShowProfileView(false)}
              onNotify={notifySimple}
              onScannedInvite={handleScannedInvite}
              onOpenSubscriptions={() => setShowSubscriptions(true)}
              onOpenStore={() => setShowStore(true)}
              onOpenBusiness={() => setShowBusiness(true)}
              onOpenInsights={() => setShowInsights(true)}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center px-8 text-center select-none relative overflow-hidden">
              <div
                className="pointer-events-none absolute w-[460px] h-[460px] rounded-full opacity-[0.12] blur-3xl"
                style={{ background: 'radial-gradient(circle, #25d366 0%, transparent 70%)' }}
              />
              <div className="relative z-10 max-w-md flex flex-col items-center space-y-5">
                <img
                  src={TALKZONE_LOGO_URL}
                  alt="VibeChat"
                  className="w-20 h-20 rounded-[24px] object-cover bg-black border border-white/[0.12] shadow-[0_18px_48px_rgba(37,211,102,0.22)]"
                />
                <div className="space-y-2">
                  <h2 className="text-[28px] font-semibold tracking-[-0.03em] text-white">
                    VibeChat for Web & Desktop
                  </h2>
                  <p className="text-[14.5px] text-zinc-400 leading-relaxed">
                    Select any conversation on the left to start messaging, share media, or jump into a smooth voice and video call.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setNewChatInitialMode('direct');
                      setShowNewChat(true);
                    }}
                    className="h-10 px-5 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[13.5px] inline-flex items-center gap-2 transition-transform active:scale-95 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    New chat
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAssistantInitialPrompt(undefined);
                      setShowAssistant(true);
                    }}
                    className="h-10 px-5 rounded-full liquid-glass-btn text-zinc-100 font-medium text-[13.5px] inline-flex items-center gap-2 transition-transform active:scale-95 whitespace-nowrap"
                  >
                    <Sparkles className="w-4 h-4 text-[#4ade80]" />
                    Ask VibeChat AI
                  </button>
                </div>
                <p className="pt-4 text-[12px] text-zinc-500 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#25d366]/80" />
                  <span>End-to-end encrypted direct messages</span>
                </p>
              </div>
            </div>
          )}
        </main>

        {/* Modals & Overlays */}
        {showNewChat && (
          <NewChatModal
            initialMode={newChatInitialMode}
            onClose={() => {
              setShowNewChat(false);
              setNewChatInitialMode('direct');
            }}
            onCreated={async (conv) => {
              setShowNewChat(false);
              setNewChatInitialMode('direct');
              await refreshAll();
              setActiveChatId(conv.id);
            }}
            onNotify={showToast}
          />
        )}

        {showAssistant && (
          <AssistantModal
            initialPrompt={assistantInitialPrompt}
            onClose={() => {
              setShowAssistant(false);
              setAssistantInitialPrompt(undefined);
            }}
          />
        )}

        {showLogoModal && (
          <LogoBrandingModal onClose={() => setShowLogoModal(false)} />
        )}

        {mediaPreview && (
          <MediaViewer
            url={mediaPreview.url}
            mime={mediaPreview.mime}
            name={mediaPreview.name}
            viewOnce={mediaPreview.viewOnce}
            onClose={() => setMediaPreview(null)}
          />
        )}

        {showAddCategory && (
          <div className="anim-backdrop-fade fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="anim-modal-pop w-full max-w-xs rounded-[26px] bg-[#181918] border border-white/[0.1] p-5">
              <h3 className="text-[16px] font-semibold mb-3">New chat folder</h3>
              <form onSubmit={handleAddCategory} className="space-y-3">
                <input
                  type="text"
                  autoFocus
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  maxLength={24}
                  placeholder="e.g. Work, Family"
                  className="w-full h-10 px-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[13.5px] text-white focus:outline-none focus:border-[#25d366] transition-colors"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddCategory(false)}
                    className="flex-1 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] active:scale-95 text-[13px] transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 h-9 rounded-full bg-[#25d366] hover:bg-[#1fc35c] active:scale-95 text-[#09120b] font-semibold text-[13px] transition-all"
                  >
                    Add
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {previewConv && (
          <ProfilePreviewModal
            conversation={previewConv}
            isOnline={
              previewConv.otherUser
                ? onlineUserIds.has(previewConv.otherUser.id) || previewConv.otherUser.isOnline
                : false
            }
            activeStatus={
              previewConv.otherUser ? statusByUserId.get(previewConv.otherUser.id) || null : null
            }
            onClose={() => setPreviewConv(null)}
            onOpenChat={(conv) => openChatGuarded(conv.id)}
            onViewStatus={handleOpenStatusFromPreview}
            onStartCall={(conv, isVideo) => {
              if (!conv.otherUser) return;
              handleStartCall(conv.otherUser.id, conv.name, conv.avatarUrl, isVideo);
            }}
          />
        )}

        {viewingStatus && (
          <StatusViewerModal
            me={me}
            status={viewingStatus}
            conversations={conversations}
            onClose={() => setViewingStatus(null)}
            onReact={handleReactStatusGlobal}
            onDelete={handleDeleteStatusGlobal}
            onNotify={notifySimple}
          />
        )}

        <VoiceMiniPlayer
          activeChatId={activeChatId}
          bottomOffsetClass={activeChatId ? 'bottom-24' : 'bottom-20'}
          onOpenChat={(convId) => {
            setActiveTab('chats');
            openChatGuarded(convId);
          }}
        />

        {activeCall && (
          <CallOverlay
            call={activeCall}
            wsSend={wsSend}
            wsBufferedAmount={wsBufferedAmount}
            subscribeSignals={subscribeCallSignals}
            onEnd={handleEndCall}
          />
        )}

        {pendingUnlockPrompt && (
          <UnlockModal
            title={pendingUnlockPrompt.title}
            subtitle={pendingUnlockPrompt.subtitle}
            userId={me.id}
            userEmail={me.email}
            userDisplayName={me.displayName}
            hasPin={me.hasAppLock}
            onPinCreated={() => {
              setMe((prev) => (prev ? { ...prev, hasAppLock: true } : prev));
            }}
            onVerified={() => {
              const fn = pendingUnlockPrompt.onVerified;
              setPendingUnlockPrompt(null);
              fn();
            }}
            onCancel={() => setPendingUnlockPrompt(null)}
          />
        )}

        {showLanguageSetup && (
          <LanguageSetupModal
            userId={me.id}
            isFirstSetup={showLanguageSetup.firstSetup}
            onComplete={(lang) => {
              setPreferredLanguage(lang);
              setShowLanguageSetup(null);
              notifySimple(`Translation language set to ${lang}`);
            }}
            onClose={
              showLanguageSetup.firstSetup ? undefined : () => setShowLanguageSetup(null)
            }
          />
        )}

        {showAccountSwitcher && (
          <AccountSwitcherModal
            currentUid={activeUid || ''}
            onClose={() => setShowAccountSwitcher(false)}
            onNotify={notifySimple}
          />
        )}

        {availableUpdate && (
          <AppUpdateModal
            update={availableUpdate}
            onDismiss={() => {
              dismissedUpdateBuildRef.current = availableUpdate.latestBuildId;
              setAvailableUpdate(null);
            }}
          />
        )}

        <SubscriptionModal
          open={showSubscriptions}
          me={me}
          refreshToken={monetizationRefreshToken}
          onClose={() => setShowSubscriptions(false)}
          onUserUpdated={(u) => setMe(u)}
          onStartCheckout={(order) => setCheckoutOrder(order)}
        />

        <VibeStoreModal
          open={showStore}
          me={me}
          refreshToken={monetizationRefreshToken}
          onClose={() => setShowStore(false)}
          onUserUpdated={(u) => setMe(u)}
          onStartCheckout={(order) => setCheckoutOrder(order)}
          onOpenSubscriptions={() => {
            setShowStore(false);
            setShowSubscriptions(true);
          }}
        />

        <ProInsightsModal
          open={showInsights}
          me={me}
          refreshToken={monetizationRefreshToken}
          onClose={() => setShowInsights(false)}
          onOpenSubscriptions={() => {
            setShowInsights(false);
            setShowSubscriptions(true);
          }}
        />

        <BusinessCenterModal
          open={showBusiness}
          me={me}
          refreshToken={monetizationRefreshToken}
          onClose={() => setShowBusiness(false)}
          onStartCheckout={(order) => setCheckoutOrder(order)}
        />

        {me.role === 'admin' && (
          <AdminRevenueDashboard
            open={showAdminDashboard}
            me={me}
            onClose={() => setShowAdminDashboard(false)}
          />
        )}

        <PaymentCheckoutModal
          order={checkoutOrder}
          onClose={() => setCheckoutOrder(null)}
          onSuccess={async () => {
            const updatedMe = await api.getMe().catch(() => null);
            if (updatedMe) setMe(updatedMe);
            setMonetizationRefreshToken((n) => n + 1);
            notifySimple('Payment verified and activated');
          }}
        />
      </div>
    </div>
  );
}
