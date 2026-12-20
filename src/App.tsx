import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Archive,
  Bell,
  Loader2,
  Search,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import {
  auth,
  checkRedirectSignInResult,
  getFriendlyAuthError,
  logOut,
  signInWithGoogle,
} from './lib/firebase';
import {
  checkServerHealth,
  getApiBaseUrl,
  setCustomApiBaseUrl,
} from './lib/endpoints';
import { api, playNotificationSound } from './lib/api';
import { getOrCreateIdentityKeyPair } from './lib/crypto';
import { useWebSocket, type WsEvent } from './hooks/useWebSocket';
import type {
  CallLogEntry,
  ChatMessage,
  ConversationSummary,
  DbUser,
  PublicUser,
  StatusItem,
} from './types';
import { HERO_PROFILE_IMAGE, TALKZONE_LOGO_URL } from './data';
import { AuthGate } from './components/AuthGate';
import { MobileGoogleAuthScreen } from './components/MobileGoogleAuthScreen';
import { PinLockOverlay } from './components/PinLockOverlay';
import { HeroBackdrop, HERO_HEIGHT, TopActionBar } from './components/Header';
import { Avatar } from './components/Avatar';
import { BackgroundLayer } from './components/BackgroundLayer';
import {
  loadAppBackground,
  loadAvatarFrame,
  onAppearanceChange,
  type AvatarFrame,
  type CustomBackgroundConfig,
} from './lib/appearance';
import { FilterTabs } from './components/FilterTabs';
import { ChatList } from './components/ChatList';
import { BottomNav, type NavTab } from './components/BottomNav';
import { ChatRoom, type OfflineQueuedMessage } from './components/ChatRoom';
import {
  DEMO_CHAT_ID,
  DEMO_DISMISSED_KEY,
  DEMO_PEER_ID,
  DEMO_STATUS_ID,
  createDemoConversation,
  createDemoMessages,
  createDemoStatus,
  isDemoChatId,
} from './lib/demoChat';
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

const OFFLINE_QUEUE_KEY = 'talkzone_offline_queue';
const CUSTOM_FILTERS_KEY = 'talkzone_custom_filters';
const COLLAPSE_DISTANCE = 92;

interface ToastAlert {
  id: number;
  title: string;
  body: string;
}

export default function App() {
  const mobileAuthSessionId = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('mobileAuth');
    return raw && /^[a-zA-Z0-9_-]{12,80}$/.test(raw) ? raw : null;
  }, []);

  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showFallbackServerBox, setShowFallbackServerBox] = useState(false);
  const [fallbackServerInput, setFallbackServerInput] = useState(() => getApiBaseUrl());
  const [fallbackServerSaving, setFallbackServerSaving] = useState(false);

  const [me, setMe] = useState<DbUser | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [pinUnlocked, setPinUnlocked] = useState(false);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [channels, setChannels] = useState<
    Array<{
      id: number;
      name: string;
      description: string | null;
      avatarUrl: string | null;
      followerCount: number;
      isFollowing: boolean;
    }>
  >([]);
  const [calls, setCalls] = useState<CallLogEntry[]>([]);

  const [activeTab, setActiveTab] = useState<NavTab>('chats');
  const [activeChatId, setActiveChatId] = useState<number | null>(null);
  const [activeMessages, setActiveMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [showProfileView, setShowProfileView] = useState(false);

  const [onlineUserIds, setOnlineUserIds] = useState<Set<number>>(new Set());
  const [typingByConv, setTypingByConv] = useState<Record<number, string[]>>({});
  const [demoDismissed, setDemoDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DEMO_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [demoConv, setDemoConv] = useState<ConversationSummary | null>(null);
  const [demoMessages, setDemoMessages] = useState<ChatMessage[]>([]);
  const [demoTyping, setDemoTyping] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [globalUserHits, setGlobalUserHits] = useState<PublicUser[]>([]);
  const [activeFilter, setActiveFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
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
  const [showAssistant, setShowAssistant] = useState(false);
  const [assistantInitialPrompt, setAssistantInitialPrompt] = useState<string | undefined>(undefined);
  const [showLogoModal, setShowLogoModal] = useState(false);
  const [previewConv, setPreviewConv] = useState<ConversationSummary | null>(null);
  const [viewingStatus, setViewingStatus] = useState<StatusItem | null>(null);
  const [demoStatusState, setDemoStatusState] = useState<StatusItem>(() => createDemoStatus());
  const [mediaPreview, setMediaPreview] = useState<{
    url: string;
    mime?: string;
    name?: string;
  } | null>(null);

  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [incomingSignal, setIncomingSignal] = useState<Record<string, unknown> | null>(null);

  const [pushEnabled, setPushEnabled] = useState(() => {
    try {
      return localStorage.getItem('tz_push_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [toast, setToast] = useState<ToastAlert | null>(null);
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [profileFrame, setProfileFrame] = useState<AvatarFrame>(() => loadAvatarFrame());
  const [appBg, setAppBg] = useState<CustomBackgroundConfig | null>(() => loadAppBackground());

  useEffect(() => {
    return onAppearanceChange(() => {
      setProfileFrame(loadAvatarFrame());
      setAppBg(loadAppBackground());
    });
  }, []);

  // Scroll-to-circle header state
  const [scrollTop, setScrollTop] = useState(0);
  const [containerWidth, setContainerWidth] = useState(412);
  const frameRef = useRef<HTMLDivElement>(null);
  const chatsScrollRef = useRef<HTMLDivElement>(null);
  const activeChatIdRef = useRef<number | null>(null);
  const pushEnabledRef = useRef(pushEnabled);
  const meRef = useRef<DbUser | null>(null);
  const conversationsRef = useRef<ConversationSummary[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const keySyncedRef = useRef(false);

  activeChatIdRef.current = activeChatId;
  pushEnabledRef.current = pushEnabled;
  meRef.current = me;
  conversationsRef.current = conversations;

  const showToast = useCallback((title: string, body = '') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), title, body });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  const notifySimple = useCallback((msg: string) => showToast(msg, ''), [showToast]);

  const firePushNotification = useCallback(
    (title: string, body: string) => {
      showToast(title, body);
      if (!pushEnabledRef.current) return;
      playNotificationSound();
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        document.hidden
      ) {
        try {
          new Notification(title, { body, icon: TALKZONE_LOGO_URL });
        } catch {
          // Notification constructor may be unavailable in some sandboxes
        }
      }
    },
    [showToast]
  );

  // Sync light/dark theme attribute on shell
  useEffect(() => {
    if (!frameRef.current) return;
    frameRef.current.setAttribute('data-theme', me?.theme === 'light' ? 'light' : 'dark');
  }, [me?.theme]);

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

  const refreshAll = useCallback(async () => {
    try {
      const [convs, st, ch, cl] = await Promise.all([
        api.getConversations(),
        api.getStatuses().catch(() => []),
        api.discoverChannels().catch(() => []),
        api.getCalls().catch(() => []),
      ]);
      setConversations(convs);
      setStatuses(st);
      setChannels(ch);
      setCalls(cl);
    } catch {
      // Keep existing state on transient failure
    }
  }, []);

  // Auth listener & initial bootstrap
  useEffect(() => {
    if (mobileAuthSessionId) return;
    checkRedirectSignInResult();
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      setAuthError(null);
      if (!user) {
        setMe(null);
        setConversations([]);
        setStatuses([]);
        setChannels([]);
        setCalls([]);
        setActiveChatId(null);
        setDemoConv(null);
        setDemoMessages([]);
        setDemoTyping(false);
        setPinUnlocked(false);
        keySyncedRef.current = false;
        setAuthLoading(false);
        return;
      }

      setAuthLoading(false);
      setDataLoading(true);
      let loaded = false;
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 900 * attempt));
          }
          const profile = await api.getMe();
          setMe(profile);
          setPinUnlocked(!profile.hasAppLock);
          await refreshAll();

          // Sync local Web Crypto public identity key once per session
          if (!keySyncedRef.current) {
            keySyncedRef.current = true;
            const kp = await getOrCreateIdentityKeyPair();
            if (kp) {
              const jwkStr = JSON.stringify(kp.publicKeyJwk);
              if (profile.publicKeyJwk !== jwkStr) {
                api.updateMe({ publicKeyJwk: jwkStr }).catch(() => {});
              }
            }
          }
          loaded = true;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!loaded) {
        setAuthError(
          lastErr instanceof Error
            ? lastErr.message
            : 'Could not reach ChatHub server. Check your connection and retry.'
        );
      }
      setDataLoading(false);
    });
    return () => unsub();
  }, [refreshAll]);

  // Seed local demo chat whenever signed in and not dismissed
  useEffect(() => {
    if (!me || demoDismissed) {
      if (demoDismissed) setDemoConv(null);
      return;
    }
    setDemoConv((prev) => prev || createDemoConversation(me));
    setDemoMessages((prev) => (prev.length > 0 ? prev : createDemoMessages(me)));
  }, [me, demoDismissed]);

  // Keep demo conversation preview synced with latest demo message
  useEffect(() => {
    if (!demoConv || demoMessages.length === 0) return;
    const last = demoMessages[demoMessages.length - 1];
    setDemoConv((prev) => {
      if (!prev) return prev;
      if (prev.lastMessage?.id === last.id && prev.lastMessage?.body === last.body && prev.lastMessage?.isDeletedEveryone === last.isDeletedEveryone) {
        return prev;
      }
      return {
        ...prev,
        lastMessage: {
          id: last.id,
          senderId: last.senderId,
          senderName: last.senderName,
          type: last.type,
          body: last.body,
          createdAt: last.createdAt,
          isDeletedEveryone: last.isDeletedEveryone,
        },
        updatedAt: last.createdAt,
      };
    });
  }, [demoMessages, demoConv]);

  // Global user search when typing in Chats search bar
  useEffect(() => {
    const q = searchQuery.trim();
    if (!me || q.length < 2) {
      setGlobalUserHits([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.globalSearch(q);
        setGlobalUserHits(res.users);
      } catch {
        setGlobalUserHits([]);
      }
    }, 260);
    return () => clearTimeout(timer);
  }, [searchQuery, me]);

  // Load messages when opening a chat room
  useEffect(() => {
    if (!activeChatId) {
      setActiveMessages([]);
      setHasMoreMessages(false);
      setLoadingOlder(false);
      return;
    }
    if (isDemoChatId(activeChatId)) {
      setHasMoreMessages(false);
      setLoadingOlder(false);
      setDemoConv((prev) => (prev ? { ...prev, unreadCount: 0 } : prev));
      return;
    }
    let alive = true;
    setHasMoreMessages(false);
    setLoadingOlder(false);
    api
      .getMessages(activeChatId)
      .then((msgs) => {
        if (!alive) return;
        setActiveMessages(msgs);
        setHasMoreMessages(msgs.length >= 80);
        api.markRead(activeChatId).catch(() => {});
        setConversations((prev) =>
          prev.map((c) => (c.id === activeChatId ? { ...c, unreadCount: 0 } : c))
        );
      })
      .catch(() => {
        if (alive) notifySimple('Could not load messages');
      });
    return () => {
      alive = false;
    };
  }, [activeChatId, notifySimple]);

  const handleLoadOlderMessages = useCallback(async () => {
    if (!activeChatId || isDemoChatId(activeChatId) || loadingOlder || !hasMoreMessages) return;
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

          if (msg.senderId !== myId && !isCurrent) {
            const conv = conversationsRef.current.find((c) => c.id === msg.conversationId);
            if (!conv?.isMuted) {
              firePushNotification(
                conv?.name || msg.senderName,
                msg.type === 'text' ? msg.body : `Sent a ${msg.type}`
              );
            }
          }
          break;
        }
        case 'message:updated': {
          const msgId = Number(evt.messageId);
          const body = String(evt.body ?? '');
          const convId = Number(evt.conversationId);
          if (activeChatIdRef.current === convId) {
            setActiveMessages((prev) =>
              prev.map((m) => (m.id === msgId ? { ...m, body, isEdited: true } : m))
            );
          }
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
        case 'conversation:updated':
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
            peerName
          );
          setActiveCall({
            peerUserId,
            peerName,
            peerAvatar,
            isVideo,
            direction: 'incoming',
            callLogId: evt.callLogId ? Number(evt.callLogId) : undefined,
          });
          break;
        }
        case 'call:offer':
        case 'call:answer':
        case 'call:ice':
        case 'call:reject':
        case 'call:hangup': {
          setIncomingSignal({ ...evt, _ts: Date.now() });
          break;
        }
        default:
          break;
      }
    },
    [firePushNotification, refreshAll]
  );

  const { connected: wsConnected, send: wsSend } = useWebSocket(Boolean(me), handleWsEvent);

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
    let queue: OfflineQueuedMessage[] = [];
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      queue = raw ? (JSON.parse(raw) as OfflineQueuedMessage[]) : [];
    } catch {
      return;
    }
    if (queue.length === 0) return;

    const remaining: OfflineQueuedMessage[] = [];
    for (const item of queue) {
      try {
        await api.sendMessage(item.conversationId, {
          clientMsgId: item.clientMsgId,
          type: item.type,
          body: item.body,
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
    if (remaining.length < queue.length) {
      notifySimple('Queued messages sent');
      refreshAll();
    }
  }, [notifySimple, refreshAll]);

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
    if (!fbUser) return;
    setAuthError(null);
    setDataLoading(true);
    try {
      const profile = await api.getMe();
      setMe(profile);
      setPinUnlocked(!profile.hasAppLock);
      await refreshAll();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Could not connect to ChatHub server.'
      );
    } finally {
      setDataLoading(false);
    }
  };

  const handleTogglePush = async () => {
    const next = !pushEnabled;
    if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore
      }
    }
    setPushEnabled(next);
    try {
      localStorage.setItem('tz_push_enabled', String(next));
    } catch {
      // ignore
    }
    notifySimple(next ? 'Push notifications enabled' : 'Push notifications muted');
  };

  const handleTestNotification = () => {
    firePushNotification('ChatHub', 'Push notifications & sound chime are active!');
  };

  const dismissDemoChat = useCallback(() => {
    setDemoDismissed(true);
    setDemoConv(null);
    setDemoTyping(false);
    if (activeChatIdRef.current === DEMO_CHAT_ID) setActiveChatId(null);
    try {
      localStorage.setItem(DEMO_DISMISSED_KEY, '1');
    } catch {
      // ignore
    }
  }, []);

  const restoreDemoChat = useCallback(() => {
    if (!meRef.current) return;
    setDemoDismissed(false);
    setDemoConv(createDemoConversation(meRef.current));
    setDemoMessages(createDemoMessages(meRef.current));
    try {
      localStorage.removeItem(DEMO_DISMISSED_KEY);
    } catch {
      // ignore
    }
    setActiveChatId(DEMO_CHAT_ID);
  }, []);

  const handleDemoTyping = useCallback((typing: boolean) => {
    setDemoTyping(typing);
  }, []);

  const handleChatAction = async (
    conv: ConversationSummary,
    action: 'pin' | 'archive' | 'mute' | 'favorite' | 'unread' | 'delete'
  ) => {
    if (isDemoChatId(conv.id)) {
      if (action === 'delete') {
        dismissDemoChat();
        notifySimple('Demo chat removed');
      } else if (action === 'pin') {
        setDemoConv((prev) => (prev ? { ...prev, isPinned: !prev.isPinned } : prev));
      } else if (action === 'archive') {
        setDemoConv((prev) => (prev ? { ...prev, isArchived: !prev.isArchived } : prev));
        notifySimple(conv.isArchived ? 'Unarchived' : 'Archived');
      } else if (action === 'mute') {
        setDemoConv((prev) => (prev ? { ...prev, isMuted: !prev.isMuted } : prev));
      } else if (action === 'favorite') {
        setDemoConv((prev) => (prev ? { ...prev, isFavorite: !prev.isFavorite } : prev));
      } else if (action === 'unread') {
        setDemoConv((prev) => (prev ? { ...prev, unreadCount: 1 } : prev));
      }
      return;
    }
    try {
      if (action === 'delete') {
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
    if (peerUserId === DEMO_PEER_ID) {
      notifySimple('Demo contact — add a real person to place WebRTC calls');
      return;
    }
    let callLogId: number | undefined;
    try {
      const res = await api.createCallLog({
        calleeId: peerUserId,
        isVideo,
        status: 'calling',
      });
      callLogId = res.call.id;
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

  const handleEndCall = async (
    durationSeconds: number,
    finalStatus: 'ended' | 'missed' | 'rejected'
  ) => {
    if (activeCall?.callLogId) {
      api
        .updateCallLog(activeCall.callLogId, { status: finalStatus, durationSeconds })
        .catch(() => {});
    }
    setActiveCall(null);
    setIncomingSignal(null);
    api.getCalls().then(setCalls).catch(() => {});
  };

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newCategoryName.trim();
    if (!label) return;
    if (!customFilters.includes(label)) {
      const next = [...customFilters, label];
      setCustomFilters(next);
      try {
        localStorage.setItem(CUSTOM_FILTERS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      setActiveFilter(`custom:${label}`);
    }
    setNewCategoryName('');
    setShowAddCategory(false);
  };

  // Combine real server conversations with optional local demo chat
  const allConversations = useMemo(() => {
    if (!demoConv) return conversations;
    return [demoConv, ...conversations].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [conversations, demoConv]);

  // Computed metrics for Chats screen
  const totalUnread = useMemo(
    () => allConversations.filter((c) => !c.isArchived).reduce((s, c) => s + c.unreadCount, 0),
    [allConversations]
  );

  const unreadSubtitle = useMemo(() => {
    const unreadConvs = allConversations.filter((c) => !c.isArchived && c.unreadCount > 0);
    if (unreadConvs.length === 0) return 'All caught up on ChatHub';
    if (unreadConvs.length === 1) {
      return `${unreadConvs[0].unreadCount} unread from ${unreadConvs[0].name}`;
    }
    return `${totalUnread} unread across ${unreadConvs.length} chats`;
  }, [allConversations, totalUnread]);

  const archivedCount = useMemo(
    () => allConversations.filter((c) => c.isArchived).length,
    [allConversations]
  );

  const missedCallCount = useMemo(
    () => calls.filter((c) => c.direction === 'missed').length,
    [calls]
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allConversations.filter((c) => {
      if (showArchived ? !c.isArchived : c.isArchived) return false;
      if (activeFilter === 'unread' && c.unreadCount === 0) return false;
      if (activeFilter === 'favorites' && !c.isFavorite) return false;
      if (activeFilter === 'groups' && c.type !== 'group' && c.type !== 'community') {
        return false;
      }
      if (activeFilter.startsWith('custom:')) {
        const tag = activeFilter.slice(7).toLowerCase();
        if ((c.folder || '').toLowerCase() !== tag) return false;
      }
      if (q) {
        const hay = `${c.name} ${c.lastMessage?.body || ''} ${c.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allConversations, activeFilter, showArchived, searchQuery]);

  const activeConversation = useMemo(
    () => allConversations.find((c) => c.id === activeChatId) || null,
    [allConversations, activeChatId]
  );

  const allStatuses = useMemo(
    () => (demoConv ? [demoStatusState, ...statuses] : statuses),
    [demoConv, demoStatusState, statuses]
  );

  const statusByUserId = useMemo(() => {
    const map = new Map<number, StatusItem>();
    for (const s of allStatuses) {
      if (!map.has(s.userId)) map.set(s.userId, s);
    }
    return map;
  }, [allStatuses]);

  const statusUserIds = useMemo(() => new Set(statusByUserId.keys()), [statusByUserId]);

  const handleOpenStatusFromPreview = useCallback(
    (s: StatusItem) => {
      setViewingStatus(s);
      if (s.id === DEMO_STATUS_ID) {
        setDemoStatusState((prev) => ({ ...prev, viewedByMe: true }));
        return;
      }
      api
        .viewStatus(s.id, s.myReaction)
        .then(() => refreshAll())
        .catch(() => {});
    },
    [refreshAll]
  );

  const handleReactStatusGlobal = useCallback(
    (statusId: number, emoji: string) => {
      if (statusId === DEMO_STATUS_ID) {
        setDemoStatusState((prev) => ({ ...prev, myReaction: emoji }));
        setViewingStatus((cur) => (cur && cur.id === statusId ? { ...cur, myReaction: emoji } : cur));
        return;
      }
      api
        .viewStatus(statusId, emoji)
        .then(() => {
          setViewingStatus((cur) =>
            cur && cur.id === statusId ? { ...cur, myReaction: emoji } : cur
          );
          refreshAll();
        })
        .catch(() => {});
    },
    [refreshAll]
  );

  const handleDeleteStatusGlobal = useCallback(
    (statusId: number) => {
      if (statusId === DEMO_STATUS_ID) {
        setViewingStatus(null);
        return;
      }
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

  const scrollProgress = Math.min(1, Math.max(0, scrollTop / COLLAPSE_DISTANCE));
  const heroAvatar = me?.avatarUrl || HERO_PROFILE_IMAGE;

  if (mobileAuthSessionId) {
    return <MobileGoogleAuthScreen sessionId={mobileAuthSessionId} />;
  }

  // Render signed-out screen
  if (authLoading || (fbUser && dataLoading && !me)) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#050505] flex items-center justify-center text-white">
        <div className="flex flex-col items-center gap-3">
          <img
            src={TALKZONE_LOGO_URL}
            alt="ChatHub"
            className="w-16 h-16 rounded-2xl object-cover shadow-lg"
          />
          <Loader2 className="w-5 h-5 animate-spin text-[#25d366]" />
        </div>
      </div>
    );
  }

  if (fbUser && !me) {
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
              : 'Could not reach ChatHub at that URL. Check the link and try again.'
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
            alt="ChatHub"
            className="w-16 h-16 rounded-2xl object-cover mx-auto"
          />
          <h2 className="text-[20px] font-semibold">Connecting your account</h2>
          <p className="text-[13px] text-zinc-400">
            {authError || 'Could not reach the ChatHub server yet. Tap retry to finish signing in.'}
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
                  placeholder="https://your-live-chathub-url.run.app"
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

  if (!fbUser || !me) {
    return (
      <AuthGate
        loading={authLoading}
        error={authError}
        onSignIn={handleSignIn}
        onClearError={() => setAuthError(null)}
      />
    );
  }

  if (me.hasAppLock && !pinUnlocked) {
    return <PinLockOverlay onUnlock={() => setPinUnlocked(true)} />;
  }

  return (
    <div className="min-h-[100dvh] w-full bg-[#050505] flex items-center justify-center p-0 md:py-5">
      <div
        ref={frameRef}
        className="relative w-full md:max-w-[412px] h-[100dvh] md:h-[852px] bg-[#0c0d0c] md:rounded-[48px] overflow-hidden shadow-[0_32px_90px_rgba(0,0,0,0.85)] border-0 md:border-[7px] md:border-[#1c1d1c] flex flex-col"
      >
        {/* Custom UI photo/video background layer (stored on device) */}
        <BackgroundLayer config={appBg} />

        {/* Subtle offline / reconnecting banner */}
        {(!browserOnline || !wsConnected) && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-50 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/30 backdrop-blur-md flex items-center gap-1.5 text-[11px] text-amber-200 pointer-events-none">
            <WifiOff className="w-3 h-3" />
            <span>{browserOnline ? 'Reconnecting…' : 'Offline — messages queued'}</span>
          </div>
        )}

        {/* In-app glass push toast */}
        {toast && (
          <div className="anim-pop-in absolute top-14 left-3 right-3 z-[60] rounded-2xl bg-[#1a1c1a]/95 border border-white/[0.12] backdrop-blur-2xl px-3.5 py-2.5 shadow-2xl flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#25d366]/15 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4 text-[#25d366]" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-semibold text-white truncate">
                {toast.title}
              </p>
              {toast.body && (
                <p className="text-[11.5px] text-zinc-300 truncate">{toast.body}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-zinc-400 hover:text-white transition-colors active:scale-90"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Main view stack */}
        {activeConversation ? (
          <ChatRoom
            me={me}
            conversation={activeConversation}
            messages={isDemoChatId(activeConversation.id) ? demoMessages : activeMessages}
            typingUsers={
              isDemoChatId(activeConversation.id)
                ? demoTyping
                  ? ['Maya Lin']
                  : []
                : typingByConv[activeConversation.id] || []
            }
            isOnline={
              isDemoChatId(activeConversation.id)
                ? true
                : activeConversation.otherUser
                ? onlineUserIds.has(activeConversation.otherUser.id)
                : false
            }
            isDemo={isDemoChatId(activeConversation.id)}
            hasMoreMessages={isDemoChatId(activeConversation.id) ? false : hasMoreMessages}
            loadingOlder={isDemoChatId(activeConversation.id) ? false : loadingOlder}
            onLoadOlder={handleLoadOlderMessages}
            onDemoTyping={handleDemoTyping}
            onDemoMuteToggle={() =>
              setDemoConv((prev) => (prev ? { ...prev, isMuted: !prev.isMuted } : prev))
            }
            wsSend={wsSend}
            onBack={() => setActiveChatId(null)}
            onMessagesChange={
              isDemoChatId(activeConversation.id) ? setDemoMessages : setActiveMessages
            }
            onRefresh={refreshAll}
            onStartCall={handleStartCall}
            onOpenMedia={(url, type, caption) =>
              setMediaPreview({ url, mime: type === 'video' ? 'video/mp4' : 'image/jpeg', name: caption })
            }
            onEnqueueOffline={enqueueOffline}
            onNotify={notifySimple}
            onDeleted={() => {
              if (isDemoChatId(activeConversation.id)) {
                dismissDemoChat();
                notifySimple('Demo chat removed');
                return;
              }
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
          />
        ) : (
          <div className="relative flex-1 overflow-hidden">
            {activeTab === 'chats' && (
              <div key="tab-chats" className="anim-screen-enter relative h-full w-full overflow-hidden">
                {/* Layer z-10: full-bleed collapsing portrait header */}
                <HeroBackdrop
                  scrollProgress={scrollProgress}
                  containerWidth={containerWidth}
                  profileAvatar={heroAvatar}
                  profileName={me.displayName}
                  profileFrame={profileFrame}
                  hasCustomAppBg={Boolean(appBg)}
                />

                {/* Layer z-30: sticky transparent fade top bar with resizing circular portrait */}
                <TopActionBar
                  scrollProgress={scrollProgress}
                  profileAvatar={heroAvatar}
                  profileName={me.displayName}
                  unreadCount={totalUnread}
                  isOnline={wsConnected || browserOnline}
                  profileFrame={profileFrame}
                  onNewChat={() => setShowNewChat(true)}
                  onOpenCamera={() => setActiveTab('updates')}
                  onOpenProfile={() => setShowProfileView(true)}
                  onOpenLogo={() => setShowLogoModal(true)}
                  pushEnabled={pushEnabled}
                  onTogglePush={handleTogglePush}
                  onTestNotification={handleTestNotification}
                  onScrollToTop={() =>
                    chatsScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
                  }
                />

                {/* Layer z-20: scrollable Chats content */}
                <div
                  ref={chatsScrollRef}
                  onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
                  className="relative z-20 h-full overflow-y-auto no-scrollbar bg-transparent"
                >
                  <div style={{ minHeight: `calc(100% + ${COLLAPSE_DISTANCE + 36}px)` }}>
                  {/* Spacer positioned so "Chats" headline sits cleanly across lower portrait; fades smoothly as user swipes up */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Open profile settings"
                    onClick={() => setShowProfileView(true)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setShowProfileView(true);
                      }
                    }}
                    className="px-4 flex flex-col justify-end pb-2 cursor-pointer focus-visible:outline-none will-change-[transform,opacity]"
                    style={{
                      height: `${HERO_HEIGHT - 46}px`,
                      opacity: Math.max(0, 1 - scrollProgress * 1.45),
                      transform: `translate3d(0, ${-scrollProgress * 22}px, 0)`,
                    }}
                  >
                    <h1 className="text-[40px] font-semibold tracking-[-0.03em] leading-[1.02] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.45)]">
                      Chats
                    </h1>
                    <p className="text-[14px] text-white/85 mt-1 drop-shadow-[0_1px_8px_rgba(0,0,0,0.5)]">
                      {unreadSubtitle}
                    </p>
                  </div>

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
                      className="flex items-center gap-2.5 h-12 px-4 rounded-full bg-[#242524]/82 border border-white/[0.1] backdrop-blur-2xl shadow-[0_6px_24px_rgba(0,0,0,0.3)]"
                    >
                      <Search className="w-4.5 h-4.5 text-zinc-300 shrink-0" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Ask AI or search"
                        className="flex-1 bg-transparent text-[14.5px] text-white placeholder:text-zinc-300/80 focus:outline-none min-w-0"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          className="text-zinc-400 hover:text-white"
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
                        aria-label="Open ChatHub AI assistant"
                        className="w-7 h-7 rounded-full bg-[#25d366]/18 hover:bg-[#25d366]/30 text-[#25d366] flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </div>

                  {/* Filter pills */}
                  <FilterTabs
                    activeFilter={activeFilter}
                    setActiveFilter={(f) => {
                      setShowArchived(false);
                      setActiveFilter(f);
                    }}
                    unreadCount={totalUnread}
                    customFilters={customFilters}
                    onAddCategory={() => setShowAddCategory(true)}
                  />

                  {/* Archived toggle banner */}
                  {archivedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowArchived((a) => !a)}
                      className="mx-4 mb-2 w-[calc(100%-2rem)] flex items-center justify-between px-4 py-2 rounded-2xl bg-[#181918]/90 border border-white/[0.06] text-[13px] text-zinc-300 hover:bg-[#202220] transition-colors"
                    >
                      <span className="flex items-center gap-2">
                        <Archive className="w-4 h-4 text-[#25d366]" />
                        {showArchived ? 'Back to inbox' : `Archived (${archivedCount})`}
                      </span>
                    </button>
                  )}

                  {/* People search results from PostgreSQL */}
                  {globalUserHits.length > 0 && (
                    <div className="mx-3 mb-2 rounded-[22px] bg-[#181918]/95 border border-white/[0.06] p-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 px-2 py-1">
                        People on ChatHub
                      </p>
                      {globalUserHits.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={async () => {
                            try {
                              const conv = await api.startDirectChat(u.id);
                              await refreshAll();
                              setSearchQuery('');
                              setActiveChatId(conv.id);
                            } catch (err) {
                              notifySimple(
                                err instanceof Error ? err.message : 'Could not open chat'
                              );
                            }
                          }}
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
                                {u.displayName}
                              </p>
                              <p className="text-[11.5px] text-zinc-400 truncate">
                                {u.username ? `@${u.username}` : u.bio}
                              </p>
                            </div>
                          </div>
                          <span className="text-[11.5px] text-[#25d366] font-medium shrink-0">
                            Message
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <ChatList
                    conversations={filteredConversations}
                    onlineUserIds={onlineUserIds}
                    statusUserIds={statusUserIds}
                    onSelect={(conv) => setActiveChatId(conv.id)}
                    onAvatarClick={(conv) => setPreviewConv(conv)}
                    onAction={handleChatAction}
                    emptyTitle={
                      searchQuery ? 'No matching chats' : showArchived ? 'No archived chats' : 'No chats yet'
                    }
                    emptyHint={
                      searchQuery
                        ? 'Try searching for a person or ask AI above.'
                        : 'Tap + in the top corner to find people or start a group.'
                    }
                  />

                  {demoDismissed &&
                    filteredConversations.length === 0 &&
                    !searchQuery &&
                    !showArchived && (
                      <div className="flex justify-center -mt-24 mb-28 relative z-10">
                        <button
                          type="button"
                          onClick={restoreDemoChat}
                          className="px-4 py-2 rounded-full bg-[#25d366]/20 hover:bg-[#25d366]/30 border border-[#25d366]/40 text-[#25d366] text-[12.5px] font-semibold transition-colors"
                        >
                          Open demo chat
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'updates' && (
              <UpdatesScreen
                me={me}
                statuses={allStatuses}
                channels={channels}
                onRefresh={refreshAll}
                onOpenChannel={(id) => {
                  refreshAll().then(() => setActiveChatId(id));
                }}
                onCreateChannel={() => setShowNewChat(true)}
                onNotify={showToast}
              />
            )}

            {activeTab === 'communities' && (
              <CommunitiesScreen
                conversations={conversations}
                onSelectConversation={(conv) => setActiveChatId(conv.id)}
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
                pushEnabled={pushEnabled}
                onTogglePush={handleTogglePush}
                onTestNotification={handleTestNotification}
                onUpdated={(u) => setMe(u)}
                onOpenProfile={() => setShowProfileView(true)}
                onOpenLogo={() => setShowLogoModal(true)}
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
        )}

        {/* Modals & Overlays */}
        {showNewChat && (
          <NewChatModal
            onClose={() => setShowNewChat(false)}
            onCreated={async (conv) => {
              setShowNewChat(false);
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
              isDemoChatId(previewConv.id)
                ? true
                : previewConv.otherUser
                ? onlineUserIds.has(previewConv.otherUser.id) || previewConv.otherUser.isOnline
                : false
            }
            activeStatus={
              previewConv.otherUser ? statusByUserId.get(previewConv.otherUser.id) || null : null
            }
            onClose={() => setPreviewConv(null)}
            onOpenChat={(conv) => setActiveChatId(conv.id)}
            onViewStatus={handleOpenStatusFromPreview}
            onStartCall={(conv, isVideo) => {
              if (!conv.otherUser) return;
              if (isDemoChatId(conv.id)) {
                notifySimple('Calling is available with live contacts.');
                return;
              }
              handleStartCall(conv.otherUser.id, conv.name, conv.avatarUrl, isVideo);
            }}
          />
        )}

        {viewingStatus && (
          <StatusViewerModal
            me={me}
            status={viewingStatus}
            onClose={() => setViewingStatus(null)}
            onReact={handleReactStatusGlobal}
            onDelete={handleDeleteStatusGlobal}
          />
        )}

        {activeCall && (
          <CallOverlay
            call={activeCall}
            wsSend={wsSend}
            incomingSignal={incomingSignal}
            onEnd={handleEndCall}
          />
        )}
      </div>
    </div>
  );
}
