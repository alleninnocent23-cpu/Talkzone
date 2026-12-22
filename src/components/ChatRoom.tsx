import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Bell,
  BellOff,
  Calendar,
  CalendarPlus,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Download,
  Edit3,
  Eraser,
  ExternalLink,
  EyeOff,
  FileText,
  Folder,
  Forward,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Mic,
  MoreVertical,
  Palette,
  Paperclip,
  Phone,
  Pin,
  Play,
  Plus,
  QrCode,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Square,
  Star,
  Sticker as StickerIcon,
  Timer,
  Trash2,
  Unlock,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
  XCircle,
  BarChart3,
  Ban,
  AlarmClock,
} from 'lucide-react';
import type {
  ChatMessage,
  ConversationMemberInfo,
  ConversationSummary,
  DbUser,
  EventDetails,
  EventRsvps,
  PollOption,
  PublicUser,
} from '../types';
import { api, compressImageFile, fileToDataUrl } from '../lib/api';
import { resolveMediaUrl } from '../lib/endpoints';
import { isVideoFile } from '../lib/media';
import { buildCallLink, parseCallLink } from '../lib/callLinks';
import {
  decryptDirectText,
  encryptDirectText,
  isE2eeMetadata,
  rememberPlaintextForMessage,
} from '../lib/crypto';
import {
  createLocalMediaId,
  dataUrlToBlob,
  downloadDeviceMedia,
  extractLocalMediaId,
  getDeviceMedia,
  isLocalMediaRef,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import {
  ACCENT_PRESETS,
  BUBBLE_PRESETS,
  getChatThemeStyle,
  loadChatBackground,
  loadChatTheme,
  saveChatBackground,
  saveChatTheme,
  type ChatThemeOverride,
  type CustomBackgroundConfig,
} from '../lib/appearance';
import { collectAllChatThemes } from '../lib/cloudBackup';
import { clearDraft, loadDraft, saveDraft } from '../lib/drafts';
import { addMessageReminder } from '../lib/reminders';
import { stickerHasSound, type StickerItem } from '../lib/stickers';
import {
  NOTIFICATION_TONES,
  loadChatNotificationTone,
  playChatSound,
  playNotificationTone,
  saveChatNotificationTone,
  type NotificationToneId,
} from '../lib/chatSounds';
import {
  loadPreferredLanguage,
  onPreferredLanguageChange,
} from '../lib/language';
import { Avatar } from './Avatar';
import { LocalMedia } from './LocalMedia';
import { BackgroundLayer } from './BackgroundLayer';
import { FadeHeaderScrim } from './FadeHeader';
import { Capacitor } from '@capacitor/core';
import {
  LinkPreviewCard,
  LinkText,
  LinkActionModal,
  InAppLinkViewerModal,
  extractFirstUrl,
  openAnyLink,
  type LinkPreviewData,
} from './LinkPreviewCard';
import { QrInviteModal } from './QrInviteModal';
import {
  MediaPreviewModal,
  type PendingMediaItem,
  type PreparedMediaOutput,
} from './MediaPreviewModal';
import { StickerPicker } from './StickerPicker';
import { StickerCreatorModal } from './StickerCreatorModal';
import { StickerMessage } from './StickerMessage';
import { MessageGestureWrapper } from './MessageGestureWrapper';
import {
  VoiceMessagePlayer,
  buildWordTimings,
  normalizeWaveform,
  type VoiceWordTiming,
} from './VoiceMessagePlayer';

interface BrowserSpeechRecognitionAlternative {
  transcript?: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0?: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface PendingVoiceDraft {
  blob: Blob;
  url: string;
  mime: string;
  durationSec: number;
  waveform: number[];
  transcript: string;
  wordTimings: VoiceWordTiming[];
}

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉'];
const WALLPAPERS: Array<{ id: string; label: string; className: string }> = [
  { id: 'obsidian', label: 'Obsidian', className: 'bg-[#0c0d0c]' },
  { id: 'emerald', label: 'Deep Forest', className: 'bg-gradient-to-b from-[#0b1510] via-[#0c0d0c] to-[#08120c]' },
  { id: 'midnight', label: 'Midnight', className: 'bg-gradient-to-b from-[#0d111b] via-[#0b0d12] to-[#090b10]' },
  { id: 'charcoal', label: 'Slate Glass', className: 'bg-gradient-to-b from-[#161718] via-[#0f1011] to-[#0b0c0c]' },
];

function getDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatChatDateDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(d);
  target.setHours(0, 0, 0, 0);
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString([], {
    weekday: 'short',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatStartedDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

const LocalFileAttachment: React.FC<{
  mediaUrl: string;
  fileName: string;
  onNotify: (msg: string) => void;
}> = ({ mediaUrl, fileName, onNotify }) => {
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (downloading) return;

    if (!isLocalMediaRef(mediaUrl)) {
      const resolved = resolveMediaUrl(mediaUrl);
      const a = document.createElement('a');
      a.href = resolved;
      a.download = fileName || 'vibechat-file';
      a.click();
      return;
    }

    const mediaId = extractLocalMediaId(mediaUrl);
    setDownloading(true);
    try {
      const ok = await downloadDeviceMedia(mediaId, fileName || 'vibechat-file');
      if (ok) return;

      const relayed = await api.fetchRelayMedia(mediaId);
      await saveDeviceMedia(mediaId, relayed.blob, relayed.mime, relayed.fileName || fileName);
      api.ackRelayMedia(mediaId).catch(() => {});
      await downloadDeviceMedia(mediaId, fileName || relayed.fileName || 'vibechat-file');
    } catch {
      onNotify('File is saved only on sender’s device right now');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={downloading}
      className="flex items-center gap-2.5 p-2 rounded-xl bg-black/25 hover:bg-black/35 transition-colors text-left"
    >
      <FileText className="w-5 h-5 text-[#25d366] shrink-0" />
      <span className="text-[13px] truncate max-w-[180px]">{fileName}</span>
      {downloading ? (
        <Loader2 className="w-4 h-4 text-[#25d366] animate-spin shrink-0" />
      ) : (
        <Download className="w-4 h-4 text-zinc-400 shrink-0" />
      )}
    </button>
  );
};

export interface OfflineQueuedMessage {
  clientMsgId: string;
  conversationId: number;
  type: string;
  body: string;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaMime?: string | null;
  metadata?: Record<string, unknown> | null;
  replyToId?: number | null;
  createdAt: string;
}

interface ChatRoomProps {
  me: DbUser;
  conversation: ConversationSummary;
  conversations?: ConversationSummary[];
  messages: ChatMessage[];
  typingUsers: string[];
  isOnline: boolean;
  customFilters?: string[];
  isLocked?: boolean;
  onToggleLock?: () => void;
  hasMoreMessages?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
  wsSend: (payload: Record<string, unknown>) => boolean;
  onBack: () => void;
  onMessagesChange: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onRefresh: () => Promise<void>;
  onStartCall: (peerUserId: number, peerName: string, peerAvatar: string | null, isVideo: boolean) => void;
  onStartGroupCall?: (conv: ConversationSummary, isVideo: boolean) => void;
  onJoinCallLink?: (convId: number, isVideo: boolean, name: string) => void;
  onCreateFolder?: (name: string) => void;
  onOpenMedia: (
    url: string,
    type: 'image' | 'video',
    caption?: string,
    opts?: { viewOnce?: boolean }
  ) => void;
  onEnqueueOffline: (item: OfflineQueuedMessage) => void;
  onNotify: (msg: string) => void;
  onClearChat?: () => Promise<void> | void;
  onDeleted: () => void;
}

const DISAPPEAR_OPTIONS: Array<{ label: string; seconds: number | null }> = [
  { label: 'Off', seconds: null },
  { label: '24h', seconds: 86400 },
  { label: '7d', seconds: 86400 * 7 },
  { label: '90d', seconds: 86400 * 90 },
];

export const ChatRoom: React.FC<ChatRoomProps> = ({
  me,
  conversation,
  conversations = [],
  messages,
  typingUsers,
  isOnline,
  customFilters = [],
  isLocked = false,
  onToggleLock,
  hasMoreMessages = false,
  loadingOlder = false,
  onLoadOlder,
  wsSend,
  onBack,
  onMessagesChange,
  onRefresh,
  onStartCall,
  onStartGroupCall,
  onJoinCallLink,
  onCreateFolder,
  onOpenMedia,
  onEnqueueOffline,
  onNotify,
  onClearChat,
  onDeleted,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<ChatMessage | null>(null);
  const [forwardSearch, setForwardSearch] = useState('');
  const [forwardSelectedIds, setForwardSelectedIds] = useState<number[]>([]);
  const [forwardingBusy, setForwardingBusy] = useState(false);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const [activeMsgMenu, setActiveMsgMenu] = useState<number | null>(null);
  const [activeEmojiMsg, setActiveEmojiMsg] = useState<number | null>(null);
  const [showAttach, setShowAttach] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [showStickerCreator, setShowStickerCreator] = useState(false);
  const [stickerSections, setStickerSections] = useState<string[]>([
    'My Stickers',
    'Sound',
    'Reactions',
    'Vibes',
  ]);
  const [stickerRefresh, setStickerRefresh] = useState(0);
  const [preferredStickerSection, setPreferredStickerSection] = useState<string | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showInfo, setShowInfo] = useState(false);
  const [infoGalleryTab, setInfoGalleryTab] = useState<'media' | 'files' | 'links' | 'starred'>('media');
  const [newFolderInput, setNewFolderInput] = useState('');
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const [members, setMembers] = useState<ConversationMemberInfo[]>([]);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberResults, setMemberResults] = useState<PublicUser[]>([]);
  const [showPollForm, setShowPollForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventTime, setEventTime] = useState('18:00');
  const [eventLocation, setEventLocation] = useState('');
  const [eventDesc, setEventDesc] = useState('');
  const [pendingMedia, setPendingMedia] = useState<PendingMediaItem[] | null>(null);
  const [scheduledMsgs, setScheduledMsgs] = useState<
    Array<{ id: number; body: string; sendAt: string }>
  >([]);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [scheduleInput, setScheduleInput] = useState('');
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [showScheduledList, setShowScheduledList] = useState(false);
  const [showGroupQr, setShowGroupQr] = useState(false);
  const [showLocationSheet, setShowLocationSheet] = useState(false);
  const [remindingMsg, setRemindingMsg] = useState<ChatMessage | null>(null);
  const [remindCustomAt, setRemindCustomAt] = useState('');
  const [liveNowTs, setLiveNowTs] = useState(() => Date.now());
  const liveShareRef = useRef<{
    messageId: number;
    watchId: number;
    expiresAt: number;
    lastSentAt: number;
    stopTimerId: number;
  } | null>(null);
  const [activeLink, setActiveLink] = useState<{
    url: string;
    preview?: LinkPreviewData | null;
  } | null>(null);
  const [inAppLink, setInAppLink] = useState<{
    url: string;
    preview?: LinkPreviewData | null;
  } | null>(null);
  const [chatTheme, setChatTheme] = useState<ChatThemeOverride | null>(() =>
    loadChatTheme(conversation.id)
  );
  const [chatTone, setChatTone] = useState<NotificationToneId | null>(() =>
    loadChatNotificationTone(conversation.id)
  );
  const [preferredLanguage, setPreferredLanguage] = useState(() => loadPreferredLanguage(me.id));
  const [translations, setTranslations] = useState<Record<number, { text: string; language: string }>>({});
  const [translatingId, setTranslatingId] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveVoiceBars, setLiveVoiceBars] = useState<number[]>(() => Array(24).fill(0.18));
  const [liveTranscript, setLiveTranscript] = useState('');
  const [slideCancelDx, setSlideCancelDx] = useState(0);
  const [pendingVoice, setPendingVoice] = useState<PendingVoiceDraft | null>(null);
  const [wallpaper, setWallpaper] = useState(() => {
    try {
      return localStorage.getItem(`tz_wp_${conversation.id}`) || 'obsidian';
    } catch {
      return 'obsidian';
    }
  });
  const [customBg, setCustomBg] = useState<CustomBackgroundConfig | null>(() =>
    loadChatBackground(conversation.id)
  );

  useEffect(() => {
    setCustomBg(loadChatBackground(conversation.id));
  }, [conversation.id]);

  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const prevScrollHeightRef = useRef<number | null>(null);
  const prevFirstMsgIdRef = useRef<number | null>(null);
  const prevLastMsgIdRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const wpFileRef = useRef<HTMLInputElement>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const micHoldTimerRef = useRef<number | null>(null);
  const micHoldingRef = useRef(false);
  const micStartXRef = useRef(0);
  const recordCancelledRef = useRef(false);
  const recordStartMsRef = useRef(0);
  const recAudioCtxRef = useRef<AudioContext | null>(null);
  const recRafRef = useRef<number | null>(null);
  const recordedPeaksRef = useRef<number[]>([]);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const liveTranscriptRef = useRef('');
  const wordTimingsRef = useRef<VoiceWordTiming[]>([]);
  const pendingVoiceUrlRef = useRef<string | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const isTypingRef = useRef(false);
  const seenMsgIdsRef = useRef<Set<number> | null>(null);
  const prevTypingCountRef = useRef(0);

  const setBodyText = (val: string) => {
    setText(val);
    if (!val && textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  // Dismiss any open popup / tray immediately when tapping anything outside it
  useEffect(() => {
    if (
      activeEmojiMsg === null &&
      activeMsgMenu === null &&
      !showAttach &&
      !showEmoji &&
      !showStickers
    ) {
      return;
    }
    const onDocPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-chat-popup="true"]')) return;
      setActiveEmojiMsg(null);
      setActiveMsgMenu(null);
      setShowAttach(false);
      setShowEmoji(false);
      setShowStickers(false);
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    return () => document.removeEventListener('pointerdown', onDocPointerDown, true);
  }, [activeEmojiMsg, activeMsgMenu, showAttach, showEmoji, showStickers]);

  // Reset message-sound tracking when switching chats
  useEffect(() => {
    seenMsgIdsRef.current = null;
    prevTypingCountRef.current = 0;
  }, [conversation.id]);

  // Play incoming bubble sound when a new peer message arrives in the active chat
  useEffect(() => {
    if (seenMsgIdsRef.current === null) {
      seenMsgIdsRef.current = new Set(messages.map((m) => m.id));
      return;
    }
    let receivedNewPeerMsg = false;
    for (const m of messages) {
      if (!seenMsgIdsRef.current.has(m.id)) {
        seenMsgIdsRef.current.add(m.id);
        if (m.senderId !== me.id && m.type !== 'system') {
          receivedNewPeerMsg = true;
        }
      }
    }
    if (receivedNewPeerMsg && !conversation.isMuted) {
      playChatSound('receive');
    }
  }, [messages, me.id, conversation.isMuted]);

  // Play gentle peer typing blip when the contact starts typing
  useEffect(() => {
    const count = typingUsers.length;
    if (prevTypingCountRef.current === 0 && count > 0 && !conversation.isMuted) {
      playChatSound('peerTyping');
    }
    prevTypingCountRef.current = count;
  }, [typingUsers.length, conversation.isMuted]);

  const isGroupLike =
    conversation.type === 'group' ||
    conversation.type === 'community' ||
    conversation.type === 'channel';
  const isAdmin = conversation.role === 'owner' || conversation.role === 'admin';
  const cannotPost = conversation.announcementOnly && !isAdmin;
  const isDirectE2ee =
    conversation.type === 'direct' && Boolean(conversation.otherUser?.publicKeyJwk);

  // Transparently decrypt any E2EE direct messages in this chat
  useEffect(() => {
    let alive = true;
    const encrypted = messages.filter(
      (m) => !m.isDeletedEveryone && isE2eeMetadata(m.metadata)
    );
    if (encrypted.length === 0) return;

    Promise.all(
      encrypted.map(async (m) => {
        const key = m.clientMsgId || `id:${m.id}`;
        const res = await decryptDirectText({
          metadata: m.metadata,
          body: m.body,
          peerPublicKeyJwk: conversation.otherUser?.publicKeyJwk,
          cacheKey: key,
          msgId: m.id,
          clientMsgId: m.clientMsgId,
        });
        return [key, res.text] as const;
      })
    ).then((entries) => {
      if (!alive) return;
      setDecryptedMap((prev) => {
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
  }, [messages, conversation.otherUser?.publicKeyJwk]);

  const getDisplayBody = (msg: ChatMessage): string => {
    if (msg.isDeletedEveryone) return 'This message was deleted';
    if (!isE2eeMetadata(msg.metadata)) return msg.body;
    const key = msg.clientMsgId || `id:${msg.id}`;
    return decryptedMap[key] ?? '🔓 Decrypting…';
  };

  const pinnedMessage = useMemo(
    () => [...messages].reverse().find((m) => m.isPinned && !m.isDeletedEveryone) || null,
    [messages]
  );

  const displayedMessages = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter((m) => {
      const txt = m.isDeletedEveryone
        ? ''
        : decryptedMap[m.clientMsgId || `id:${m.id}`] ?? m.body;
      return txt.toLowerCase().includes(q);
    });
  }, [messages, searchTerm, decryptedMap]);

  const sharedMediaItems = useMemo(
    () =>
      messages
        .filter(
          (m) =>
            !m.isDeletedEveryone &&
            (m.type === 'image' || m.type === 'video') &&
            Boolean(m.mediaUrl) &&
            !(m.metadata as { isSticker?: boolean } | null)?.isSticker
        )
        .reverse(),
    [messages]
  );

  const sharedFileItems = useMemo(
    () =>
      messages
        .filter((m) => !m.isDeletedEveryone && m.type === 'file' && Boolean(m.mediaUrl))
        .reverse(),
    [messages]
  );

  const sharedLinkItems = useMemo(() => {
    const urlRegex = /https?:\/\/[^\s<>"']+/gi;
    const out: Array<{ msgId: number; url: string; senderName: string; createdAt: string }> = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.isDeletedEveryone || m.type !== 'text') continue;
      const bodyText = decryptedMap[m.clientMsgId || `id:${m.id}`] ?? m.body;
      const matches = bodyText.match(urlRegex);
      if (matches) {
        for (const u of matches) {
          out.push({ msgId: m.id, url: u, senderName: m.senderName, createdAt: m.createdAt });
        }
      }
    }
    return out;
  }, [messages, decryptedMap]);

  const starredChatMessages = useMemo(
    () => messages.filter((m) => m.isStarred && !m.isDeletedEveryone).reverse(),
    [messages]
  );

  useEffect(() => {
    setPreferredLanguage(loadPreferredLanguage(me.id));
    return onPreferredLanguageChange(() => {
      setPreferredLanguage(loadPreferredLanguage(me.id));
    });
  }, [me.id]);

  useEffect(() => {
    setChatTheme(loadChatTheme(conversation.id));
    setChatTone(loadChatNotificationTone(conversation.id));
    const saved = loadDraft(conversation.id);
    setText(saved);
    if (navigator.onLine) {
      api
        .getScheduledMessages(conversation.id)
        .then((rows) => setScheduledMsgs(rows.map((r) => ({ id: r.id, body: r.body, sendAt: r.sendAt }))))
        .catch(() => setScheduledMsgs([]));
    } else {
      setScheduledMsgs([]);
    }
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      if (micHoldTimerRef.current) clearTimeout(micHoldTimerRef.current);
      if (recRafRef.current) cancelAnimationFrame(recRafRef.current);
      mediaRecRef.current?.stream.getTracks().forEach((t) => t.stop());
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }
      try {
        recAudioCtxRef.current?.close();
      } catch {
        // ignore
      }
      if (pendingVoiceUrlRef.current) {
        URL.revokeObjectURL(pendingVoiceUrlRef.current);
        pendingVoiceUrlRef.current = null;
      }
    };
  }, [conversation.id]);

  useEffect(() => {
    saveDraft(conversation.id, text);
  }, [text, conversation.id]);

  const chatStartedIso = conversation.createdAt || messages[0]?.createdAt || conversation.updatedAt;

  useEffect(() => {
    const container = scrollRef.current;
    const firstId = messages[0]?.id ?? null;
    const lastId = messages[messages.length - 1]?.id ?? null;

    // Preserve scroll position when prepending earlier history messages
    if (
      container &&
      prevScrollHeightRef.current !== null &&
      prevFirstMsgIdRef.current !== null &&
      firstId !== null &&
      firstId !== prevFirstMsgIdRef.current &&
      lastId === prevLastMsgIdRef.current
    ) {
      const delta = container.scrollHeight - prevScrollHeightRef.current;
      container.scrollTop += delta;
      prevScrollHeightRef.current = null;
      prevFirstMsgIdRef.current = firstId;
      prevLastMsgIdRef.current = lastId;
      return;
    }

    prevScrollHeightRef.current = null;
    prevFirstMsgIdRef.current = firstId;
    prevLastMsgIdRef.current = lastId;
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, typingUsers.length]);

  const triggerLoadOlder = () => {
    if (!onLoadOlder || loadingOlder || !hasMoreMessages) return;
    if (scrollRef.current) {
      prevScrollHeightRef.current = scrollRef.current.scrollHeight;
    }
    onLoadOlder();
  };

  const emitTyping = (nextText: string) => {
    if (!nextText.trim()) {
      if (isTypingRef.current) {
        isTypingRef.current = false;
        wsSend({ type: 'typing:stop', conversationId: conversation.id });
      }
      return;
    }
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      wsSend({ type: 'typing:start', conversationId: conversation.id });
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      isTypingRef.current = false;
      wsSend({ type: 'typing:stop', conversationId: conversation.id });
    }, 2500);
  };

  const loadInfo = async () => {
    setShowInfo(true);
    setLoadingInfo(true);
    try {
      const data = await api.getConversationInfo(conversation.id);
      setMembers(data.members);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load info');
    } finally {
      setLoadingInfo(false);
    }
  };

  useEffect(() => {
    if (!showInfo || memberSearch.trim().length < 2) {
      setMemberResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const users = await api.searchUsers(memberSearch.trim());
        const existing = new Set(members.map((m) => m.userId));
        setMemberResults(users.filter((u) => !existing.has(u.id)));
      } catch {
        setMemberResults([]);
      }
    }, 260);
    return () => clearTimeout(timer);
  }, [memberSearch, showInfo, members]);

  const handleSendText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || cannotPost) return;

    if (editingMsg) {
      setSending(true);
      try {
        let outboundBody = trimmed;
        let outboundMeta = editingMsg.metadata;
        if (isDirectE2ee && conversation.otherUser?.publicKeyJwk) {
          const envelope = await encryptDirectText(
            trimmed,
            conversation.otherUser.publicKeyJwk,
            editingMsg.clientMsgId || `id:${editingMsg.id}`
          );
          if (envelope) {
            outboundBody = 'Encrypted message';
            outboundMeta = { ...(editingMsg.metadata || {}), e2ee: envelope };
          }
        }
        await api.editMessage(editingMsg.id, outboundBody, outboundMeta);
        const key = editingMsg.clientMsgId || `id:${editingMsg.id}`;
        rememberPlaintextForMessage(key, trimmed);
        setDecryptedMap((prev) => ({ ...prev, [key]: trimmed }));
        onMessagesChange((prev) =>
          prev.map((m) =>
            m.id === editingMsg.id
              ? { ...m, body: outboundBody, metadata: outboundMeta, isEdited: true }
              : m
          )
        );
        setEditingMsg(null);
        setBodyText('');
        playChatSound('send');
        onNotify('Message edited');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not edit message');
      } finally {
        setSending(false);
      }
      return;
    }

    const clientMsgId = `cli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nowIso = new Date().toISOString();

    let outboundBody = trimmed;
    let outboundMeta: Record<string, unknown> | null = null;
    if (isDirectE2ee && conversation.otherUser?.publicKeyJwk) {
      const envelope = await encryptDirectText(
        trimmed,
        conversation.otherUser.publicKeyJwk,
        clientMsgId
      );
      if (envelope) {
        outboundBody = 'Encrypted message';
        outboundMeta = { e2ee: envelope };
        rememberPlaintextForMessage(clientMsgId, trimmed);
        setDecryptedMap((prev) => ({ ...prev, [clientMsgId]: trimmed }));
      }
    }

    const optimistic: ChatMessage = {
      id: -Date.now(),
      clientMsgId,
      conversationId: conversation.id,
      senderId: me.id,
      senderName: me.displayName,
      senderAvatar: me.avatarUrl,
      type: 'text',
      body: outboundBody,
      mediaUrl: null,
      mediaName: null,
      mediaMime: null,
      replyToId: replyTo?.id ?? null,
      forwardedFromId: null,
      metadata: outboundMeta,
      isEdited: false,
      isDeletedEveryone: false,
      isPinned: false,
      isStarred: false,
      reactions: [],
      expiresAt: conversation.disappearingSeconds
        ? new Date(Date.now() + conversation.disappearingSeconds * 1000).toISOString()
        : null,
      createdAt: nowIso,
      updatedAt: nowIso,
      status: 'pending',
    };

    setBodyText('');
    setReplyTo(null);
    setShowEmoji(false);
    playChatSound('send');
    isTypingRef.current = false;
    wsSend({ type: 'typing:stop', conversationId: conversation.id });
    onMessagesChange((prev) => [...prev, optimistic]);

    if (!navigator.onLine) {
      onEnqueueOffline({
        clientMsgId,
        conversationId: conversation.id,
        type: 'text',
        body: outboundBody,
        metadata: outboundMeta,
        replyToId: optimistic.replyToId,
        createdAt: nowIso,
      });
      onNotify('Offline — queued to send when back online');
      return;
    }

    try {
      const saved = await api.sendMessage(conversation.id, {
        clientMsgId,
        type: 'text',
        body: outboundBody,
        metadata: outboundMeta,
        replyToId: optimistic.replyToId,
      });
      onMessagesChange((prev) => {
        const exists = prev.some((m) => m.id === saved.id);
        if (exists) {
          return prev.filter((m) => m.clientMsgId !== clientMsgId || m.id === saved.id);
        }
        return prev.map((m) =>
          m.clientMsgId === clientMsgId ? { ...saved, status: 'sent' } : m
        );
      });
    } catch {
      onEnqueueOffline({
        clientMsgId,
        conversationId: conversation.id,
        type: 'text',
        body: outboundBody,
        metadata: outboundMeta,
        replyToId: optimistic.replyToId,
        createdAt: nowIso,
      });
      onNotify('Queued for retry');
    }
  };

  const handleSendSticker = async (sticker: StickerItem) => {
    setShowStickers(false);
    setShowAttach(false);
    const msgType = sticker.kind === 'video' ? 'video' : sticker.kind === 'image' ? 'image' : 'text';
    const bodyText = `Sticker: ${sticker.label}`;
    const metadata: Record<string, unknown> = {
      isSticker: true,
      stickerId: sticker.id,
      section: sticker.section,
      kind: sticker.kind,
      emoji: sticker.emoji,
      bg: sticker.bg,
      label: sticker.label,
      soundMediaId: sticker.soundMediaId,
      soundPreset: sticker.soundPreset,
      hasSound: stickerHasSound(sticker),
    };
    const localMediaUrl = sticker.mediaId ? `local:${sticker.mediaId}` : null;
    const clientMsgId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();

    const enqueueStickerOffline = () => {
      const optimistic: ChatMessage = {
        id: -Date.now(),
        conversationId: conversation.id,
        senderId: me.id,
        senderName: me.displayName,
        senderAvatar: me.avatarUrl,
        clientMsgId,
        type: msgType,
        body: bodyText,
        mediaUrl: localMediaUrl,
        mediaName: sticker.label,
        mediaMime: sticker.mediaMime || null,
        replyToId: replyTo?.id ?? null,
        forwardedFromId: null,
        metadata,
        isEdited: false,
        isDeletedEveryone: false,
        isStarred: false,
        isPinned: false,
        expiresAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        reactions: [],
        status: 'pending',
      };
      onMessagesChange((prev) => [...prev, optimistic]);
      setReplyTo(null);
      onEnqueueOffline({
        clientMsgId,
        conversationId: conversation.id,
        type: msgType,
        body: bodyText,
        mediaUrl: localMediaUrl,
        mediaName: sticker.label,
        mediaMime: sticker.mediaMime || null,
        metadata,
        replyToId: optimistic.replyToId,
        createdAt: nowIso,
      });
      onNotify('Sticker saved on device (queued for delivery)');
    };

    if (!navigator.onLine) {
      enqueueStickerOffline();
      return;
    }

    setSending(true);
    try {
      let outboundMediaUrl = localMediaUrl;
      if (sticker.mediaId && (sticker.kind === 'image' || sticker.kind === 'video')) {
        const rec = await getDeviceMedia(sticker.mediaId);
        if (rec) {
          try {
            const dataUrl = await fileToDataUrl(
              new File([rec.blob], rec.fileName || sticker.label, { type: rec.mime })
            );
            const relayed = await api.uploadRelayMedia({
              mediaId: sticker.mediaId,
              conversationId: conversation.id,
              dataUrl,
              fileName: rec.fileName || sticker.label,
            });
            outboundMediaUrl = relayed.mediaUrl;
          } catch {
            // Keep local:<id> reference so sticker still renders locally
          }
        }
      }

      if (sticker.soundMediaId) {
        const soundRec = await getDeviceMedia(sticker.soundMediaId);
        if (soundRec) {
          try {
            const soundDataUrl = await fileToDataUrl(
              new File([soundRec.blob], soundRec.fileName || 'sticker-sound.webm', {
                type: soundRec.mime || 'audio/webm',
              })
            );
            await api.uploadRelayMedia({
              mediaId: sticker.soundMediaId,
              conversationId: conversation.id,
              dataUrl: soundDataUrl,
              fileName: soundRec.fileName || 'sticker-sound.webm',
            });
          } catch {
            // Best-effort custom sticker sound relay
          }
        }
      }

      const saved = await api.sendMessage(conversation.id, {
        clientMsgId,
        type: msgType,
        body: bodyText,
        mediaUrl: outboundMediaUrl,
        mediaName: sticker.label,
        mediaMime: sticker.mediaMime || null,
        replyToId: replyTo?.id ?? null,
        metadata,
      });
      setReplyTo(null);
      playChatSound('send');
      onMessagesChange((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
    } catch {
      enqueueStickerOffline();
    } finally {
      setSending(false);
    }
  };

  const buildPendingMediaItems = async (fileList: FileList | File[]): Promise<PendingMediaItem[]> => {
    const out: PendingMediaItem[] = [];
    const arr = Array.from(fileList);
    for (const file of arr) {
      const isVid = isVideoFile(file);
      const isImg =
        !isVid &&
        (file.type.startsWith('image/') ||
          /\.(?:jpe?g|png|webp|gif|avif|bmp)$/i.test(file.name));
      if (!isImg && !isVid) continue;

      if (isVid) {
        if (file.size > 11.5 * 1024 * 1024) {
          onNotify(`${file.name} is too large (max 11.5 MB).`);
          continue;
        }
        const objUrl = URL.createObjectURL(file);
        out.push({
          id: `pm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          kind: 'video',
          previewUrl: objUrl,
          caption: '',
          strokes: [],
          textOverlays: [],
        });
      } else {
        try {
          const previewDataUrl = await compressImageFile(file, 1600, 0.92);
          out.push({
            id: `pm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            file,
            kind: 'image',
            previewUrl: previewDataUrl,
            originalDataUrl: previewDataUrl,
            workingDataUrl: previewDataUrl,
            caption: '',
            strokes: [],
            textOverlays: [],
          });
        } catch {
          onNotify(`Could not open ${file.name}`);
        }
      }
    }
    return out;
  };

  const closePendingMedia = () => {
    setPendingMedia((prev) => {
      if (prev) {
        for (const item of prev) {
          if (item.previewUrl.startsWith('blob:')) {
            URL.revokeObjectURL(item.previewUrl);
          }
        }
      }
      return null;
    });
  };

  const handleSendPreparedMedia = async (prepared: PreparedMediaOutput[]) => {
    if (prepared.length === 0) {
      closePendingMedia();
      return;
    }
    setSending(true);
    let activeReplyId: number | null = replyTo?.id ?? null;
    try {
      for (const item of prepared) {
        const clientMsgId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const nowIso = new Date().toISOString();
        const mediaId = createLocalMediaId();

        if (item.kind === 'image') {
          const dataUrl = item.dataUrl || (await compressImageFile(item.file, 1440, 0.85));
          const blob = item.blob || dataUrlToBlob(dataUrl);
          await saveDeviceMedia(mediaId, blob, blob.type || 'image/jpeg', item.fileName);
          const localRef = `local:${mediaId}`;
          const meta: Record<string, unknown> = {
            localMedia: true,
            mediaId,
            size: blob.size,
            ...(item.caption ? { caption: item.caption } : {}),
            ...(item.viewOnce ? { viewOnce: true, viewedBy: [], opened: false } : {}),
          };
          const bodyText = item.caption || item.fileName;

          if (!navigator.onLine) {
            onMessagesChange((prev) => [
              ...prev,
              {
                id: -Date.now(),
                conversationId: conversation.id,
                senderId: me.id,
                senderName: me.displayName,
                senderAvatar: me.avatarUrl,
                clientMsgId,
                type: 'image',
                body: bodyText,
                mediaUrl: localRef,
                mediaName: item.fileName,
                mediaMime: blob.type || 'image/jpeg',
                replyToId: activeReplyId,
                forwardedFromId: null,
                metadata: meta,
                isEdited: false,
                isDeletedEveryone: false,
                isStarred: false,
                isPinned: false,
                expiresAt: null,
                createdAt: nowIso,
                updatedAt: nowIso,
                reactions: [],
                status: 'pending',
              },
            ]);
            onEnqueueOffline({
              clientMsgId,
              conversationId: conversation.id,
              type: 'image',
              body: bodyText,
              mediaUrl: localRef,
              mediaName: item.fileName,
              mediaMime: blob.type || 'image/jpeg',
              replyToId: activeReplyId,
              metadata: meta,
              createdAt: nowIso,
            });
            activeReplyId = null;
            continue;
          }

          const relayed = await api.uploadRelayMedia({
            mediaId,
            conversationId: conversation.id,
            dataUrl,
            fileName: item.fileName,
          });
          const saved = await api.sendMessage(conversation.id, {
            clientMsgId,
            type: 'image',
            body: bodyText,
            mediaUrl: relayed.mediaUrl,
            mediaName: relayed.fileName,
            mediaMime: relayed.mime,
            replyToId: activeReplyId,
            metadata: meta,
          });
          activeReplyId = null;
          onMessagesChange((prev) =>
            prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
          );
        } else {
          const file = item.file;
          const fallbackMime = file.name.toLowerCase().endsWith('.webm')
            ? 'video/webm'
            : file.name.toLowerCase().endsWith('.mov')
            ? 'video/quicktime'
            : 'video/mp4';
          const stored = await saveDeviceMedia(mediaId, file, fallbackMime, item.fileName);
          const localRef = `local:${mediaId}`;
          const meta: Record<string, unknown> = {
            localMedia: true,
            mediaId,
            size: stored.size,
            ...(item.caption ? { caption: item.caption } : {}),
            ...(item.viewOnce ? { viewOnce: true, viewedBy: [], opened: false } : {}),
          };
          const bodyText = item.caption || item.fileName;

          if (!navigator.onLine) {
            onMessagesChange((prev) => [
              ...prev,
              {
                id: -Date.now(),
                conversationId: conversation.id,
                senderId: me.id,
                senderName: me.displayName,
                senderAvatar: me.avatarUrl,
                clientMsgId,
                type: 'video',
                body: bodyText,
                mediaUrl: localRef,
                mediaName: item.fileName,
                mediaMime: stored.mime,
                replyToId: activeReplyId,
                forwardedFromId: null,
                metadata: meta,
                isEdited: false,
                isDeletedEveryone: false,
                isStarred: false,
                isPinned: false,
                expiresAt: null,
                createdAt: nowIso,
                updatedAt: nowIso,
                reactions: [],
                status: 'pending',
              },
            ]);
            onEnqueueOffline({
              clientMsgId,
              conversationId: conversation.id,
              type: 'video',
              body: bodyText,
              mediaUrl: localRef,
              mediaName: item.fileName,
              mediaMime: stored.mime,
              replyToId: activeReplyId,
              metadata: meta,
              createdAt: nowIso,
            });
            activeReplyId = null;
            continue;
          }

          const dataUrl = await fileToDataUrl(file);
          const relayed = await api.uploadRelayMedia({
            mediaId,
            conversationId: conversation.id,
            dataUrl,
            fileName: item.fileName,
          });
          const saved = await api.sendMessage(conversation.id, {
            clientMsgId,
            type: 'video',
            body: bodyText,
            mediaUrl: relayed.mediaUrl,
            mediaName: relayed.fileName,
            mediaMime: relayed.mime,
            replyToId: activeReplyId,
            metadata: meta,
          });
          activeReplyId = null;
          onMessagesChange((prev) =>
            prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
          );
        }
      }
      setReplyTo(null);
      if (!navigator.onLine) {
        onNotify('Saved on device (will send when online)');
      } else {
        playChatSound('send');
      }
      closePendingMedia();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Media send failed');
    } finally {
      setSending(false);
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setShowAttach(false);
    const items = await buildPendingMediaItems(files);
    e.target.value = '';
    if (items.length > 0) {
      setPendingMedia(items);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    const file = files?.[0];
    if (!file || !files) return;
    setShowAttach(false);

    const hasMediaFiles = Array.from(files).some(
      (f) =>
        isVideoFile(f) ||
        f.type.startsWith('image/') ||
        /\.(?:jpe?g|png|webp|gif|avif|bmp)$/i.test(f.name)
    );
    if (hasMediaFiles) {
      const mediaItems = await buildPendingMediaItems(files);
      e.target.value = '';
      if (mediaItems.length > 0) {
        setPendingMedia(mediaItems);
      }
      return;
    }

    if (file.size > 11.5 * 1024 * 1024) {
      onNotify('File too large (max 11.5 MB).');
      e.target.value = '';
      return;
    }
    setSending(true);
    const clientMsgId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();
    try {
      const isAudio = file.type.startsWith('audio/');
      const msgType = isAudio ? 'audio' : 'file';
      const fallbackMime = file.type || 'application/octet-stream';
      const mediaId = createLocalMediaId();
      // Store directly on user's device (IndexedDB) — never stored permanently on server
      const stored = await saveDeviceMedia(mediaId, file, fallbackMime, file.name);
      const localRef = `local:${mediaId}`;
      const meta: Record<string, unknown> = {
        localMedia: true,
        mediaId,
        size: stored.size,
      };

      if (!navigator.onLine) {
        onMessagesChange((prev) => [
          ...prev,
          {
            id: -Date.now(),
            conversationId: conversation.id,
            senderId: me.id,
            senderName: me.displayName,
            senderAvatar: me.avatarUrl,
            clientMsgId,
            type: msgType,
            body: file.name,
            mediaUrl: localRef,
            mediaName: file.name,
            mediaMime: stored.mime,
            replyToId: null,
            forwardedFromId: null,
            metadata: meta,
            isEdited: false,
            isDeletedEveryone: false,
            isStarred: false,
            isPinned: false,
            expiresAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
            reactions: [],
            status: 'pending',
          },
        ]);
        onEnqueueOffline({
          clientMsgId,
          conversationId: conversation.id,
          type: msgType,
          body: file.name,
          mediaUrl: localRef,
          mediaName: file.name,
          mediaMime: stored.mime,
          metadata: meta,
          createdAt: nowIso,
        });
        onNotify('Saved on device (will send when online)');
        return;
      }

      const dataUrl = await fileToDataUrl(file);
      const relayed = await api.uploadRelayMedia({
        mediaId,
        conversationId: conversation.id,
        dataUrl,
        fileName: file.name,
      });
      const saved = await api.sendMessage(conversation.id, {
        clientMsgId,
        type: msgType,
        body: file.name,
        mediaUrl: relayed.mediaUrl,
        mediaName: relayed.fileName,
        mediaMime: relayed.mime,
        metadata: meta,
      });
      playChatSound('send');
      onMessagesChange((prev) =>
        prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setSending(false);
      e.target.value = '';
    }
  };

  const cleanupRecordingTools = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recRafRef.current) {
      cancelAnimationFrame(recRafRef.current);
      recRafRef.current = null;
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    speechRecRef.current = null;
    try {
      recAudioCtxRef.current?.close();
    } catch {
      // ignore
    }
    recAudioCtxRef.current = null;
    setLiveVoiceBars(Array(24).fill(0.18));
  };

  const stopVoiceNote = (cancel = false) => {
    recordCancelledRef.current = cancel;
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    const rec = mediaRecRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupRecordingTools();
      }
    } else {
      cleanupRecordingTools();
    }
    if (!cancel) {
      playChatSound('recordStop');
    }
    setRecording(false);
    setSlideCancelDx(0);
  };

  const startVoiceNote = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!micHoldingRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      // Play signature Ding chime right before recording begins
      playChatSound('recordDing', true);
      await new Promise((r) => setTimeout(r, 190));

      if (!micHoldingRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const preferredMimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const chosenMime = preferredMimes.find(
        (m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)
      );
      const rec = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recordedPeaksRef.current = [];
      liveTranscriptRef.current = '';
      wordTimingsRef.current = [];
      setLiveTranscript('');
      recordCancelledRef.current = false;
      recordStartMsRef.current = Date.now();

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        cleanupRecordingTools();

        const elapsedMs = Math.max(0, Date.now() - recordStartMsRef.current);
        const durationSec = Math.max(1, Math.round(elapsedMs / 1000));
        const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || 'audio/webm' });

        if (recordCancelledRef.current || elapsedMs < 350 || blob.size < 400) {
          if (recordCancelledRef.current) {
            onNotify('Voice recording cancelled');
          }
          setRecordSeconds(0);
          return;
        }

        const waveform = normalizeWaveform(recordedPeaksRef.current, 28);
        const finalTranscript = liveTranscriptRef.current.trim();
        const finalTimings = buildWordTimings(finalTranscript, durationSec, wordTimingsRef.current);

        if (pendingVoiceUrlRef.current) {
          URL.revokeObjectURL(pendingVoiceUrlRef.current);
        }
        const previewUrl = URL.createObjectURL(blob);
        pendingVoiceUrlRef.current = previewUrl;

        setPendingVoice({
          blob,
          url: previewUrl,
          mime: blob.type || 'audio/webm',
          durationSec,
          waveform,
          transcript: finalTranscript,
          wordTimings: finalTimings,
        });
        setRecordSeconds(0);
      };

      // Live Web Audio Analyser for responsive recording animation bars
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          recAudioCtxRef.current = ctx;
          const freq = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          let lastSample = 0;

          const pumpBars = () => {
            analyser.getByteFrequencyData(freq);
            const nextBars: number[] = [];
            let peak = 0;
            for (let i = 0; i < 24; i++) {
              const idx = Math.min(freq.length - 1, Math.floor((i / 24) * (freq.length * 0.75)));
              const amp = Math.min(1, Math.max(0.14, freq[idx] / 190));
              if (amp > peak) peak = amp;
              nextBars.push(amp);
            }
            setLiveVoiceBars(nextBars);
            const now = performance.now();
            if (now - lastSample > 65) {
              recordedPeaksRef.current.push(peak);
              lastSample = now;
            }
            recRafRef.current = requestAnimationFrame(pumpBars);
          };
          recRafRef.current = requestAnimationFrame(pumpBars);
        }
      } catch {
        // Fallback when AudioContext is restricted
      }

      // Live SpeechRecognition for automatic word-timed spoken text animation
      try {
        const win = window as unknown as {
          SpeechRecognition?: new () => BrowserSpeechRecognition;
          webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
        };
        const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
        if (SpeechCtor) {
          const sr = new SpeechCtor();
          sr.continuous = true;
          sr.interimResults = true;
          sr.lang = navigator.language || 'en-US';
          const committedWords: VoiceWordTiming[] = [];
          let committedText = '';
          let lastWordMarkSec = 0;

          sr.onresult = (ev: BrowserSpeechRecognitionEvent) => {
            let interim = '';
            const elapsedSec = Math.max(0.05, (Date.now() - recordStartMsRef.current) / 1000);
            for (let i = ev.resultIndex; i < ev.results.length; i++) {
              const seg = (ev.results[i][0]?.transcript || '').trim();
              if (!seg) continue;
              if (ev.results[i].isFinal) {
                const words = seg.split(/\s+/).filter(Boolean);
                const startBase = Math.max(lastWordMarkSec, Math.max(0, elapsedSec - words.length * 0.28));
                const step = Math.max(0.18, (elapsedSec - startBase) / Math.max(1, words.length));
                words.forEach((word, wIdx) => {
                  const startSec = Number((startBase + wIdx * step).toFixed(2));
                  const endSec = Number((startSec + step).toFixed(2));
                  committedWords.push({ word, startSec, endSec });
                });
                lastWordMarkSec = elapsedSec;
                committedText = committedText ? `${committedText} ${seg}` : seg;
              } else {
                interim = interim ? `${interim} ${seg}` : seg;
              }
            }
            const combined = [committedText, interim].filter(Boolean).join(' ').trim();
            liveTranscriptRef.current = combined;
            setLiveTranscript(combined);

            const interimWords = interim ? interim.split(/\s+/).filter(Boolean) : [];
            const interimTimings: VoiceWordTiming[] = interimWords.map((word, idx) => {
              const startSec = Number((lastWordMarkSec + idx * 0.26).toFixed(2));
              return { word, startSec, endSec: Number((startSec + 0.26).toFixed(2)) };
            });
            wordTimingsRef.current = [...committedWords, ...interimTimings];
          };
          sr.onerror = () => {
            // Ignore speech recognition errors silently so recording keeps working
          };
          sr.start();
          speechRecRef.current = sr;
        }
      } catch {
        // SpeechRecognition unavailable in this webview
      }

      mediaRecRef.current = rec;
      rec.start(250);
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      micHoldingRef.current = false;
      onNotify('Microphone access denied.');
    }
  };

  const beginMicHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (recording || sending || pendingVoice) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    micHoldingRef.current = true;
    recordCancelledRef.current = false;
    micStartXRef.current = e.clientX;
    setSlideCancelDx(0);
    if (micHoldTimerRef.current) clearTimeout(micHoldTimerRef.current);
    micHoldTimerRef.current = window.setTimeout(() => {
      micHoldTimerRef.current = null;
      if (micHoldingRef.current) {
        void startVoiceNote();
      }
    }, 160);
  };

  const moveMicHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!micHoldingRef.current) return;
    const dx = Math.min(0, e.clientX - micStartXRef.current);
    setSlideCancelDx(dx);
    if (dx < -95 && mediaRecRef.current?.state === 'recording' && !recordCancelledRef.current) {
      micHoldingRef.current = false;
      stopVoiceNote(true);
    }
  };

  const endMicHold = (e?: React.PointerEvent<HTMLButtonElement>) => {
    if (!micHoldingRef.current) return;
    micHoldingRef.current = false;
    if (e) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (micHoldTimerRef.current) {
      clearTimeout(micHoldTimerRef.current);
      micHoldTimerRef.current = null;
      setSlideCancelDx(0);
      onNotify('Hold the mic button to record a voice note');
      return;
    }
    if (mediaRecRef.current?.state === 'recording' || recording) {
      stopVoiceNote(slideCancelDx < -70);
    }
    setSlideCancelDx(0);
  };

  const discardPendingVoice = () => {
    if (pendingVoiceUrlRef.current) {
      URL.revokeObjectURL(pendingVoiceUrlRef.current);
      pendingVoiceUrlRef.current = null;
    }
    setPendingVoice(null);
  };

  const sendPendingVoiceNote = async () => {
    if (!pendingVoice || sending) return;
    const draft = pendingVoice;
    const ext = draft.mime.includes('mp4') ? 'm4a' : 'webm';
    const file = new File([draft.blob], `voice-${Date.now()}.${ext}`, {
      type: draft.mime || 'audio/webm',
    });
    const cleanTranscript = draft.transcript.trim();
    const finalTimings = buildWordTimings(cleanTranscript, draft.durationSec, draft.wordTimings);
    const mediaId = createLocalMediaId();
    const localRef = `local:${mediaId}`;
    const metaPayload = {
      durationSec: draft.durationSec,
      waveform: draft.waveform,
      transcript: cleanTranscript,
      wordTimings: finalTimings,
      localMedia: true,
      mediaId,
      size: file.size,
    };
    const bodyText = cleanTranscript || `Voice note (${draft.durationSec}s)`;
    const clientMsgId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();

    setSending(true);
    try {
      // Save voice note directly onto user device storage (IndexedDB)
      await saveDeviceMedia(mediaId, file, file.type || 'audio/webm', file.name);

      if (!navigator.onLine) {
        onMessagesChange((prev) => [
          ...prev,
          {
            id: -Date.now(),
            conversationId: conversation.id,
            senderId: me.id,
            senderName: me.displayName,
            senderAvatar: me.avatarUrl,
            clientMsgId,
            type: 'audio',
            body: bodyText,
            mediaUrl: localRef,
            mediaName: file.name,
            mediaMime: file.type || 'audio/webm',
            replyToId: null,
            forwardedFromId: null,
            metadata: metaPayload,
            isEdited: false,
            isDeletedEveryone: false,
            isStarred: false,
            isPinned: false,
            expiresAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
            reactions: [],
            status: 'pending',
          },
        ]);
        onEnqueueOffline({
          clientMsgId,
          conversationId: conversation.id,
          type: 'audio',
          body: bodyText,
          mediaUrl: localRef,
          mediaName: file.name,
          mediaMime: file.type || 'audio/webm',
          metadata: metaPayload,
          createdAt: nowIso,
        });
        discardPendingVoice();
        onNotify('Voice note saved on device (queued)');
        return;
      }

      const dataUrl = await fileToDataUrl(file);
      const relayed = await api.uploadRelayMedia({
        mediaId,
        conversationId: conversation.id,
        dataUrl,
        fileName: file.name,
      });
      const saved = await api.sendMessage(conversation.id, {
        clientMsgId,
        type: 'audio',
        body: bodyText,
        mediaUrl: relayed.mediaUrl,
        mediaName: relayed.fileName,
        mediaMime: relayed.mime,
        metadata: metaPayload,
      });
      playChatSound('send');
      onMessagesChange((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
      discardPendingVoice();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Voice note upload failed');
    } finally {
      setSending(false);
    }
  };

  const stopLiveLocationWatch = (notifyStop = false) => {
    const active = liveShareRef.current;
    if (!active) return;
    if (navigator.geolocation && active.watchId >= 0) {
      navigator.geolocation.clearWatch(active.watchId);
    }
    window.clearTimeout(active.stopTimerId);
    liveShareRef.current = null;
    if (notifyStop) {
      onNotify('Live location sharing ended');
    }
  };

  useEffect(() => {
    return () => {
      stopLiveLocationWatch(false);
    };
  }, []);

  const hasActiveLiveLocation = useMemo(
    () =>
      messages.some((m) => {
        if (m.type !== 'location' || !m.metadata) return false;
        const meta = m.metadata as { isLive?: boolean; liveActive?: boolean; expiresAt?: number };
        return Boolean(meta.isLive && meta.liveActive && Number(meta.expiresAt) > Date.now());
      }),
    [messages]
  );

  useEffect(() => {
    if (!hasActiveLiveLocation) return;
    const id = window.setInterval(() => setLiveNowTs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [hasActiveLiveLocation]);

  const formatLiveCountdown = (expiresAt: number) => {
    const remMs = Math.max(0, expiresAt - liveNowTs);
    const totalMin = Math.ceil(remMs / 60000);
    if (totalMin >= 60) {
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      return `${h}h ${m}m left`;
    }
    return `${totalMin}m left`;
  };

  const handleStopLiveLocation = async (msg: ChatMessage) => {
    const locMeta = (msg.metadata || {}) as {
      lat?: number;
      lng?: number;
      expiresAt?: number;
    };
    const lat = Number(locMeta.lat) || 0;
    const lng = Number(locMeta.lng) || 0;
    if (liveShareRef.current?.messageId === msg.id) {
      stopLiveLocationWatch(false);
    }
    const nextMeta = {
      lat,
      lng,
      isLive: true,
      liveActive: false,
      expiresAt: locMeta.expiresAt || Date.now(),
      updatedAt: Date.now(),
    };
    const nextBody = `Live location ended (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    try {
      await api.editMessage(msg.id, nextBody, nextMeta);
      onMessagesChange((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, body: nextBody, metadata: nextMeta } : m))
      );
      onNotify('Stopped sharing live location');
    } catch {
      onNotify('Could not stop live location');
    }
  };

  const sendLocationChoice = (liveMinutes: number | null) => {
    setShowLocationSheet(false);
    if (!navigator.geolocation) {
      onNotify('Location is unavailable on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const isLive = Boolean(liveMinutes && liveMinutes > 0);
          const now = Date.now();
          const expiresAt = isLive ? now + (liveMinutes as number) * 60 * 1000 : undefined;
          const meta: Record<string, unknown> = isLive
            ? { lat, lng, isLive: true, liveActive: true, expiresAt, updatedAt: now }
            : { lat, lng };
          const bodyText = isLive
            ? `Live location (${lat.toFixed(4)}, ${lng.toFixed(4)})`
            : `Shared location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
          const saved = await api.sendMessage(conversation.id, {
            type: 'location',
            body: bodyText,
            metadata: meta,
          });
          playChatSound('send');
          onMessagesChange((prev) =>
            prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
          );
          if (isLive && expiresAt) {
            stopLiveLocationWatch(false);
            const stopTimerId = window.setTimeout(() => {
              void handleStopLiveLocation({ ...saved, metadata: meta });
            }, (liveMinutes as number) * 60 * 1000);
            const watchId = navigator.geolocation.watchPosition(
              (nextPos) => {
                const state = liveShareRef.current;
                if (!state || state.messageId !== saved.id) return;
                const ts = Date.now();
                if (ts >= state.expiresAt) {
                  void handleStopLiveLocation({ ...saved, metadata: { ...meta, lat: nextPos.coords.latitude, lng: nextPos.coords.longitude } });
                  return;
                }
                if (ts - state.lastSentAt < 15000) return;
                state.lastSentAt = ts;
                const nLat = nextPos.coords.latitude;
                const nLng = nextPos.coords.longitude;
                const nMeta = {
                  lat: nLat,
                  lng: nLng,
                  isLive: true,
                  liveActive: true,
                  expiresAt: state.expiresAt,
                  updatedAt: ts,
                };
                const nBody = `Live location (${nLat.toFixed(4)}, ${nLng.toFixed(4)})`;
                void api
                  .editMessage(saved.id, nBody, nMeta)
                  .then(() => {
                    onMessagesChange((prev) =>
                      prev.map((m) =>
                        m.id === saved.id ? { ...m, body: nBody, metadata: nMeta } : m
                      )
                    );
                  })
                  .catch(() => {});
              },
              () => {},
              { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
            );
            liveShareRef.current = {
              messageId: saved.id,
              watchId,
              expiresAt,
              lastSentAt: now,
              stopTimerId,
            };
            onNotify(`Sharing live location for ${liveMinutes === 60 ? '1 hour' : liveMinutes === 480 ? '8 hours' : `${liveMinutes} min`}`);
          }
        } catch {
          onNotify('Could not share location.');
        }
      },
      () => onNotify('Location permission denied.')
    );
  };

  const handleShareLocation = () => {
    setShowAttach(false);
    setShowLocationSheet(true);
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = pollQuestion.trim();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!q || cleanOpts.length < 2) {
      onNotify('Add a question and at least 2 options.');
      return;
    }
    setSending(true);
    try {
      const options: PollOption[] = cleanOpts.map((label, i) => ({
        id: `opt-${i + 1}`,
        label,
        votes: [],
      }));
      const saved = await api.sendMessage(conversation.id, {
        type: 'poll',
        body: q,
        metadata: { options },
      });
      playChatSound('send');
      onMessagesChange((prev) =>
        prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
      );
      setShowPollForm(false);
      setPollQuestion('');
      setPollOptions(['', '']);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Poll creation failed');
    } finally {
      setSending(false);
    }
  };

  const handleVote = async (msgId: number, optionId: string) => {
    try {
      await api.votePoll(msgId, optionId);
      const refreshed = await api.getMessages(conversation.id);
      onMessagesChange(() => refreshed);
    } catch {
      onNotify('Could not record vote.');
    }
  };

  const openEventCreator = () => {
    setShowAttach(false);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    setEventDate(
      `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`
    );
    setEventTime('18:00');
    setEventTitle('');
    setEventLocation('');
    setEventDesc('');
    setShowEventForm(true);
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = eventTitle.trim();
    if (!title || !eventDate) {
      onNotify('Add an event name and date.');
      return;
    }
    setSending(true);
    try {
      const metadata: EventDetails & Record<string, unknown> = {
        title,
        date: eventDate,
        time: eventTime.trim() || undefined,
        location: eventLocation.trim() || undefined,
        description: eventDesc.trim() || undefined,
        organizerName: me.displayName,
        rsvps: {
          going: [me.id],
          maybe: [],
          cantGo: [],
        },
      };
      const saved = await api.sendMessage(conversation.id, {
        type: 'event',
        body: title,
        metadata,
      });
      playChatSound('send');
      onMessagesChange((prev) =>
        prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
      );
      setShowEventForm(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create event');
    } finally {
      setSending(false);
    }
  };

  const handleEventRsvp = async (
    msgId: number,
    status: 'going' | 'maybe' | 'cantGo'
  ) => {
    onMessagesChange((prev) =>
      prev.map((m) => {
        if (m.id !== msgId) return m;
        const meta = (m.metadata || {}) as Record<string, unknown>;
        const cur = (meta['rsvps'] as EventRsvps | undefined) || {
          going: [],
          maybe: [],
          cantGo: [],
        };
        const nextRsvps: EventRsvps = {
          going: (cur.going || []).filter((id) => id !== me.id),
          maybe: (cur.maybe || []).filter((id) => id !== me.id),
          cantGo: (cur.cantGo || []).filter((id) => id !== me.id),
        };
        nextRsvps[status] = [...nextRsvps[status], me.id];
        return { ...m, metadata: { ...meta, rsvps: nextRsvps } };
      })
    );
    try {
      const res = await api.rsvpEvent(msgId, status);
      onMessagesChange((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, metadata: res.metadata } : m))
      );
    } catch {
      onNotify('Could not update RSVP.');
    }
  };

  const getTranslatableText = (msg: ChatMessage): string => {
    if (msg.isDeletedEveryone) return '';
    const isSticker = Boolean((msg.metadata as { isSticker?: boolean } | null)?.isSticker);
    if (isSticker) return '';
    if (msg.type === 'text') return getDisplayBody(msg).trim();
    if (msg.type === 'audio') {
      const transcript = (msg.metadata as { transcript?: string } | null)?.transcript;
      if (transcript && transcript.trim()) return transcript.trim();
      if (msg.body && !/^Voice note \(\d+s\)$/i.test(msg.body.trim())) {
        return msg.body.trim();
      }
      return '';
    }
    if (msg.type === 'image' || msg.type === 'video') {
      const caption = (msg.metadata as { caption?: string } | null)?.caption;
      return typeof caption === 'string' ? caption.trim() : '';
    }
    if (msg.type === 'event') {
      const desc = (msg.metadata as { description?: string } | null)?.description;
      return [msg.body, desc].filter((s) => typeof s === 'string' && s.trim()).join(' — ');
    }
    return '';
  };

  const handleTranslate = async (msg: ChatMessage) => {
    setActiveMsgMenu(null);
    if (translations[msg.id]) {
      setTranslations((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      return;
    }
    const sourceText = getTranslatableText(msg);
    if (!sourceText) {
      onNotify('No readable text to translate on this message.');
      return;
    }
    setTranslatingId(msg.id);
    try {
      const targetLang = preferredLanguage || 'English';
      const translation = await api.translateText(sourceText, targetLang);
      setTranslations((prev) => ({
        ...prev,
        [msg.id]: { text: translation, language: targetLang },
      }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Translation unavailable');
    } finally {
      setTranslatingId(null);
    }
  };

  const handleConfirmForward = async () => {
    if (!forwardingMsg || forwardSelectedIds.length === 0 || forwardingBusy) return;
    setForwardingBusy(true);
    const plainText = getDisplayBody(forwardingMsg);
    try {
      for (const targetId of forwardSelectedIds) {
        const targetConv = conversations.find((c) => c.id === targetId);
        let outboundBody = plainText;
        let outboundMeta: Record<string, unknown> | null = forwardingMsg.metadata
          ? { ...forwardingMsg.metadata }
          : null;
        if (outboundMeta && 'e2ee' in outboundMeta) {
          delete outboundMeta['e2ee'];
        }
        if (
          forwardingMsg.type === 'text' &&
          !(forwardingMsg.metadata as { isSticker?: boolean } | null)?.isSticker &&
          targetConv?.type === 'direct' &&
          targetConv.otherUser?.publicKeyJwk
        ) {
          const envelope = await encryptDirectText(
            plainText,
            targetConv.otherUser.publicKeyJwk
          );
          if (envelope) {
            outboundBody = 'Encrypted message';
            outboundMeta = { ...(outboundMeta || {}), e2ee: envelope };
          }
        }
        await api.sendMessage(targetId, {
          type: forwardingMsg.type,
          body: outboundBody,
          mediaUrl: forwardingMsg.mediaUrl,
          mediaName: forwardingMsg.mediaName,
          mediaMime: forwardingMsg.mediaMime,
          forwardedFromId: forwardingMsg.id,
          metadata: outboundMeta,
        });
      }
      await onRefresh();
      onNotify(
        forwardSelectedIds.length === 1
          ? 'Message forwarded'
          : `Forwarded to ${forwardSelectedIds.length} chats`
      );
      setForwardingMsg(null);
      setForwardSelectedIds([]);
      setForwardSearch('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Forwarding failed');
    } finally {
      setForwardingBusy(false);
    }
  };

  const handleDeleteMessage = async (msg: ChatMessage, scope: 'me' | 'everyone') => {
    setActiveMsgMenu(null);
    try {
      await api.deleteMessage(msg.id, scope);
      if (scope === 'me') {
        onMessagesChange((prev) => prev.filter((m) => m.id !== msg.id));
      } else {
        onMessagesChange((prev) =>
          prev.map((m) =>
            m.id === msg.id ? { ...m, isDeletedEveryone: true, body: '' } : m
          )
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleReact = async (msgId: number, emoji: string) => {
    setActiveMsgMenu(null);
    playChatSound('react');
    try {
      await api.reactMessage(msgId, emoji);
      const refreshed = await api.getMessages(conversation.id);
      onMessagesChange(() => refreshed);
    } catch {
      onNotify('Could not add reaction');
    }
  };

  const handleStar = async (msg: ChatMessage) => {
    setActiveMsgMenu(null);
    try {
      const res = await api.starMessage(msg.id);
      onMessagesChange((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, isStarred: res.isStarred } : m))
      );
      onNotify(res.isStarred ? 'Message starred' : 'Removed star');
    } catch {
      onNotify('Failed to update star');
    }
  };

  const handlePin = async (msg: ChatMessage) => {
    setActiveMsgMenu(null);
    try {
      const res = await api.pinMessage(msg.id);
      onMessagesChange((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, isPinned: res.isPinned } : m))
      );
      onNotify(res.isPinned ? 'Message pinned' : 'Message unpinned');
    } catch {
      onNotify('Failed to update pin');
    }
  };

  const handleBlockOther = async () => {
    if (!conversation.otherUser) return;
    try {
      await api.blockUser(conversation.otherUser.id);
      onNotify(`${conversation.otherUser.displayName} blocked`);
      setShowInfo(false);
    } catch {
      onNotify('Could not block user');
    }
  };

  const handleReport = async () => {
    try {
      await api.report({
        targetUserId: conversation.otherUser?.id ?? null,
        conversationId: conversation.id,
        reason: 'Reported from chat info panel',
      });
      onNotify('Report submitted');
    } catch {
      onNotify('Could not submit report');
    }
  };

  const handleLeaveOrDelete = async () => {
    try {
      await api.deleteConversation(conversation.id);
      onNotify(isGroupLike ? 'Left conversation' : 'Conversation deleted');
      onDeleted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const selectWallpaper = (id: string) => {
    setWallpaper(id);
    try {
      localStorage.setItem(`tz_wp_${conversation.id}`, id);
    } catch {
      // ignore
    }
  };

  const wpClass = WALLPAPERS.find((w) => w.id === wallpaper)?.className || WALLPAPERS[0].className;

  const statusSubtitle =
    typingUsers.length > 0
      ? `${typingUsers.join(', ')} typing…`
      : isGroupLike
      ? `${conversation.memberCount} members`
      : isOnline
      ? 'Online'
      : conversation.otherUser?.lastSeenAt
      ? `Last seen ${new Date(conversation.otherUser.lastSeenAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })}`
      : 'Offline';

  const scopedThemeStyle = getChatThemeStyle(chatTheme);

  const openViewOnceMedia = async (msg: ChatMessage) => {
    if (!msg.mediaUrl) return;
    const isVid = msg.type === 'video';
    onOpenMedia(msg.mediaUrl, isVid ? 'video' : 'image', 'View once', { viewOnce: true });
    if (msg.senderId !== me.id) {
      try {
        const res = await api.markViewOnceOpened(msg.id);
        onMessagesChange((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? {
                  ...m,
                  metadata: res.metadata,
                  mediaUrl: res.opened ? null : m.mediaUrl,
                }
              : m
          )
        );
      } catch {
        // ignore network hiccup
      }
    }
  };

  const openSchedulePicker = () => {
    setShowAttach(false);
    const defaultDate = new Date(Date.now() + 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const localStr = `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(
      defaultDate.getDate()
    )}T${pad(defaultDate.getHours())}:${pad(defaultDate.getMinutes())}`;
    setScheduleInput(localStr);
    setShowScheduleModal(true);
  };

  const handleConfirmSchedule = async (sendDate: Date) => {
    const trimmed = text.trim();
    if (!trimmed) {
      onNotify('Type a message first to schedule it');
      return;
    }
    if (sendDate.getTime() < Date.now() + 20_000) {
      onNotify('Pick a time at least 1 minute in the future');
      return;
    }
    setScheduleBusy(true);
    try {
      const created = await api.scheduleMessage(conversation.id, {
        body: trimmed,
        sendAt: sendDate.toISOString(),
      });
      setScheduledMsgs((prev) =>
        [...prev, { id: created.id, body: created.body, sendAt: created.sendAt }].sort(
          (a, b) => new Date(a.sendAt).getTime() - new Date(b.sendAt).getTime()
        )
      );
      setBodyText('');
      clearDraft(conversation.id);
      setShowScheduleModal(false);
      onNotify(`Scheduled for ${sendDate.toLocaleString()}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not schedule message');
    } finally {
      setScheduleBusy(false);
    }
  };

  return (
    <div
      style={scopedThemeStyle}
      data-custom-accent={chatTheme?.accentColor ? '1' : undefined}
      data-custom-bubble={chatTheme?.bubbleColor ? '1' : undefined}
      className={`anim-screen-enter flex flex-col h-full ${wpClass} text-white relative overflow-hidden`}
    >
      <BackgroundLayer config={customBg} />
      {/* Floating transparent fade header (no solid background or hard border) */}
      <FadeHeaderScrim height={92} className="z-20" />
      <header className="absolute top-0 left-0 right-0 flex items-center gap-2.5 px-3 py-3 z-30">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to chats"
          className="w-9 h-9 rounded-full liquid-glass-btn flex items-center justify-center shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={loadInfo}
          className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
        >
          <Avatar
            src={conversation.avatarUrl || undefined}
            name={conversation.name}
            size="sm"
            isOnline={!isGroupLike && isOnline}
          />
          <div className="min-w-0">
            <p className="text-[14.5px] font-semibold truncate leading-tight">
              {conversation.name}
            </p>
            <p
              className={`text-[11.5px] truncate ${
                typingUsers.length > 0 ? 'text-[#25d366]' : 'text-zinc-400'
              }`}
            >
              {statusSubtitle}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {conversation.otherUser ? (
            <>
              <button
                type="button"
                onClick={() =>
                  onStartCall(
                    conversation.otherUser!.id,
                    conversation.otherUser!.displayName,
                    conversation.otherUser!.avatarUrl,
                    false
                  )
                }
                aria-label="Voice call"
                className="w-9 h-9 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-zinc-200 transition-colors"
              >
                <Phone className="w-4.5 h-4.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onStartCall(
                    conversation.otherUser!.id,
                    conversation.otherUser!.displayName,
                    conversation.otherUser!.avatarUrl,
                    true
                  )
                }
                aria-label="Video call"
                className="w-9 h-9 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-zinc-200 transition-colors"
              >
                <Video className="w-4.5 h-4.5" />
              </button>
            </>
          ) : (conversation.type === 'group' || conversation.type === 'community') && onStartGroupCall ? (
            <>
              <button
                type="button"
                onClick={() => onStartGroupCall(conversation, false)}
                aria-label="Group voice call"
                title="Group voice call"
                className="relative w-9 h-9 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-zinc-200 transition-colors"
              >
                <Phone className="w-4.5 h-4.5" />
                <Users className="w-2.5 h-2.5 text-[#25d366] absolute bottom-1 right-1" />
              </button>
              <button
                type="button"
                onClick={() => onStartGroupCall(conversation, true)}
                aria-label="Group video call"
                title="Group video call"
                className="relative w-9 h-9 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-zinc-200 transition-colors"
              >
                <Video className="w-4.5 h-4.5" />
                <Users className="w-2.5 h-2.5 text-sky-400 absolute bottom-1 right-1" />
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => setShowSearch((s) => !s)}
            aria-label="Search messages"
            className="w-9 h-9 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-zinc-200 transition-colors"
          >
            <Search className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={loadInfo}
            aria-label="Conversation info"
            className="w-9 h-9 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-zinc-200 transition-colors"
          >
            <Info className="w-4.5 h-4.5" />
          </button>
        </div>
      </header>

      {/* Floating search, pinned & scheduled banners right beneath transparent header */}
      {(showSearch || pinnedMessage || scheduledMsgs.length > 0) && (
        <div className="absolute top-[60px] left-0 right-0 z-20 px-3 space-y-1.5 pointer-events-auto">
          {showSearch && (
            <div className="liquid-glass flex items-center gap-2 px-3 py-2 rounded-2xl">
              <Search className="w-4 h-4 text-zinc-300 shrink-0" />
              <input
                type="text"
                autoFocus
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search in conversation…"
                className="flex-1 bg-transparent text-[13.5px] text-white placeholder:text-zinc-300/75 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setShowSearch(false);
                }}
                className="text-zinc-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {pinnedMessage && (
            <div className="liquid-glass-subtle flex items-center gap-2.5 px-3.5 py-2 rounded-2xl text-[12px]">
              <Pin className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
              <span className="flex-1 truncate text-zinc-100">
                {getDisplayBody(pinnedMessage) || 'Pinned media'}
              </span>
              <button
                type="button"
                onClick={() => handlePin(pinnedMessage)}
                className="text-zinc-300 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {scheduledMsgs.length > 0 && (
            <button
              type="button"
              onClick={() => setShowScheduledList(true)}
              className="w-full liquid-glass-subtle flex items-center gap-2 px-3.5 py-1.5 rounded-2xl text-[11.5px] text-zinc-100 hover:bg-white/[0.08]"
            >
              <Clock className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
              <span className="flex-1 text-left truncate">
                {scheduledMsgs.length} scheduled message{scheduledMsgs.length === 1 ? '' : 's'}
              </span>
              <span className="text-[#25d366] font-medium">View</span>
            </button>
          )}
        </div>
      )}

      {/* Messages area */}
      <div
        ref={scrollRef}
        className={`relative z-10 flex-1 overflow-y-auto px-3 ${
          showSearch && pinnedMessage
            ? 'pt-[156px]'
            : showSearch || pinnedMessage
            ? 'pt-[112px]'
            : 'pt-[68px]'
        } pb-24 space-y-2.5 no-scrollbar`}
        onClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-chat-popup="true"], [data-message-bubble="true"]')) return;
          setActiveMsgMenu(null);
          setActiveEmojiMsg(null);
          setShowAttach(false);
          setShowStickers(false);
        }}
      >
        <div className="mx-auto max-w-[330px] rounded-2xl bg-white/[0.04] border border-white/[0.06] px-3 py-1.5 flex items-center justify-center gap-1.5 text-[10.5px] text-zinc-400 mb-2 text-center">
          {conversation.type === 'channel' ? (
            <>
              <BadgeCheck className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
              <span>
                Creator Channel · Broadcast updates · Tap any post to react or translate
              </span>
            </>
          ) : (
            <>
              <Lock className="w-3 h-3 text-[#25d366] shrink-0" />
              <span>
                {isDirectE2ee
                  ? 'End-to-end encrypted (ECDH P-256 · AES-256-GCM)'
                  : 'TLS/WSS transit · Messages, stickers & media save on device'}
                {conversation.disappearingSeconds
                  ? ` · Disappearing (${
                      conversation.disappearingSeconds >= 86400 * 90
                        ? '90d'
                        : conversation.disappearingSeconds >= 86400 * 7
                        ? '7d'
                        : '24h'
                    })`
                  : ''}
              </span>
            </>
          )}
        </div>

        {!searchTerm.trim() && (
          <div className="flex justify-center mb-1">
            {hasMoreMessages ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerLoadOlder();
                }}
                disabled={loadingOlder}
                className="liquid-glass-btn px-3.5 py-1.5 rounded-full text-[11.5px] font-medium text-zinc-100 flex items-center gap-1.5 disabled:opacity-60"
              >
                {loadingOlder ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Loading earlier messages…
                  </>
                ) : (
                  'Load earlier messages'
                )}
              </button>
            ) : (
              chatStartedIso && (
                <span className="liquid-glass-subtle px-3 py-1 rounded-full text-[10.5px] text-zinc-200">
                  Started {formatStartedDate(chatStartedIso)}
                </span>
              )
            )}
          </div>
        )}

        {displayedMessages.map((msg, idx) => {
          const prevMsg = idx > 0 ? displayedMessages[idx - 1] : null;
          const showDateDivider =
            !prevMsg || getDayKey(prevMsg.createdAt) !== getDayKey(msg.createdAt);
          const dateLabel = showDateDivider ? formatChatDateDivider(msg.createdAt) : '';

          if (msg.type === 'system') {
            return (
              <React.Fragment key={msg.id}>
                {showDateDivider && dateLabel && (
                  <div className="flex justify-center my-2">
                    <span className="liquid-glass-subtle px-3 py-1 rounded-full text-[10.5px] font-medium text-zinc-200">
                      {dateLabel}
                    </span>
                  </div>
                )}
                <div className="flex justify-center my-1.5">
                  <span className="liquid-glass-subtle px-3 py-1 rounded-full text-[11px] text-zinc-200">
                    {msg.body}
                  </span>
                </div>
              </React.Fragment>
            );
          }

          const mine = msg.senderId === me.id;
          const nextMsg = idx < displayedMessages.length - 1 ? displayedMessages[idx + 1] : null;
          const prevSameSender =
            !showDateDivider &&
            Boolean(prevMsg) &&
            prevMsg!.type !== 'system' &&
            prevMsg!.senderId === msg.senderId &&
            new Date(msg.createdAt).getTime() - new Date(prevMsg!.createdAt).getTime() < 4 * 60 * 1000;
          const nextSameSender =
            Boolean(nextMsg) &&
            nextMsg!.type !== 'system' &&
            getDayKey(nextMsg!.createdAt) === getDayKey(msg.createdAt) &&
            nextMsg!.senderId === msg.senderId &&
            new Date(nextMsg!.createdAt).getTime() - new Date(msg.createdAt).getTime() < 4 * 60 * 1000;
          const replied = msg.replyToId
            ? messages.find((m) => m.id === msg.replyToId)
            : null;
          const pollOptions =
            msg.type === 'poll' && Array.isArray((msg.metadata as { options?: PollOption[] } | null)?.options)
              ? ((msg.metadata as { options: PollOption[] }).options)
              : [];
          const totalVotes = pollOptions.reduce((sum, o) => sum + (o.votes?.length || 0), 0);
          const loc =
            msg.type === 'location' && msg.metadata
              ? (msg.metadata as {
                  lat?: number;
                  lng?: number;
                  isLive?: boolean;
                  liveActive?: boolean;
                  expiresAt?: number;
                  updatedAt?: number;
                })
              : null;

          const isSticker = Boolean(
            (msg.metadata as { isSticker?: boolean } | null)?.isSticker
          );

          const bubbleRadius = mine
            ? `${prevSameSender ? 'rounded-tr-[8px]' : 'rounded-tr-[22px]'} ${
                nextSameSender ? 'rounded-br-[8px]' : 'rounded-br-[6px]'
              } rounded-tl-[22px] rounded-bl-[22px]`
            : `${prevSameSender ? 'rounded-tl-[8px]' : 'rounded-tl-[22px]'} ${
                nextSameSender ? 'rounded-bl-[8px]' : 'rounded-bl-[6px]'
              } rounded-tr-[22px] rounded-br-[22px]`;

          return (
            <React.Fragment key={msg.id}>
              {showDateDivider && dateLabel && (
                <div className="flex justify-center my-2">
                  <span className="liquid-glass-subtle px-3 py-1 rounded-full text-[10.5px] font-medium text-zinc-200">
                    {dateLabel}
                  </span>
                </div>
              )}
              <div
                className={`flex flex-col ${mine ? 'items-end' : 'items-start'} ${
                  prevSameSender ? 'mt-0.5' : 'mt-2'
                } relative ${
                  activeEmojiMsg === msg.id || activeMsgMenu === msg.id ? 'z-[60]' : ''
                }`}
              >
              <MessageGestureWrapper
                mine={mine}
                disabled={msg.isDeletedEveryone}
                suppressTap={
                  activeEmojiMsg !== null ||
                  activeMsgMenu !== null ||
                  showAttach ||
                  showEmoji ||
                  showStickers
                }
                onTapMenu={() => {
                  setActiveEmojiMsg(null);
                  setActiveMsgMenu((cur) => {
                    const next = cur === msg.id ? null : msg.id;
                    if (next !== null) playChatSound('menuOpen');
                    return next;
                  });
                }}
                onLongPressEmoji={() => {
                  setActiveMsgMenu(null);
                  setActiveEmojiMsg((cur) => {
                    if (cur !== msg.id) playChatSound('emojiPopup');
                    return msg.id;
                  });
                }}
                onSwipeReply={() => {
                  playChatSound('swipeReply');
                  setReplyTo(msg);
                  setActiveMsgMenu(null);
                  setActiveEmojiMsg(null);
                }}
              >
                {/* Floating hold emoji reaction popup (positioned absolutely so bubble never shifts) */}
                {activeEmojiMsg === msg.id && (
                  <div
                    data-chat-popup="true"
                    onClick={(e) => e.stopPropagation()}
                    className={`anim-pop-in liquid-glass-menu absolute z-50 flex items-center gap-1.5 px-2.5 py-1.5 rounded-full ${
                      idx === 0 ? 'top-full mt-2 origin-top' : 'bottom-full mb-2 origin-bottom'
                    } ${mine ? 'right-0' : 'left-0'}`}
                  >
                    {QUICK_EMOJIS.slice(0, 7).map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          setActiveEmojiMsg(null);
                          handleReact(msg.id, em);
                        }}
                        className="text-[20px] hover:scale-125 active:scale-95 transition-transform px-0.5"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                <div
                  className={`${
                    mine ? 'anim-bubble-out' : 'anim-bubble-in'
                  } group relative cursor-pointer transition-transform duration-150 active:scale-[0.985] ${
                    isSticker && !msg.isDeletedEveryone
                      ? 'bg-transparent p-0'
                      : `${bubbleRadius} px-3.5 py-2 ${
                          mine
                            ? 'tz-bubble-out text-white'
                            : 'tz-bubble-in text-zinc-100'
                        }`
                  }`}
                >
                  {isGroupLike && !mine && !prevSameSender && (
                    <p className="text-[11px] font-semibold text-[#4ade80] mb-0.5 tracking-tight">
                      {msg.senderName}
                    </p>
                  )}

                  {msg.forwardedFromId && !msg.isDeletedEveryone && (
                    <div className="flex items-center gap-1 text-[10.5px] italic text-zinc-300/80 mb-0.5">
                      <Forward className="w-3 h-3" />
                      <span>Forwarded</span>
                    </div>
                  )}

                  {replied && (
                    <div className="mb-1.5 pl-2 border-l-2 border-[#25d366] bg-black/25 rounded-r-lg py-1 pr-2 text-[11px] text-zinc-300 truncate max-w-[240px]">
                      <span className="font-semibold text-[#25d366] mr-1">
                        {replied.senderName}:
                      </span>
                      {replied.isDeletedEveryone ? 'Deleted message' : getDisplayBody(replied)}
                    </div>
                  )}

                  {!replied && Boolean(msg.metadata?.['statusReply']) && (
                    <div className="mb-1.5 px-2.5 py-1.5 rounded-xl bg-black/25 border border-white/[0.08] text-[11px] text-zinc-300 max-w-[240px]">
                      <div className="font-semibold text-[#4ade80] text-[10.5px]">
                        Replied to {String(msg.metadata?.['statusUserName'] || 'status')}
                      </div>
                      <div className="truncate text-zinc-300/90">
                        {String(msg.metadata?.['statusCaption'] || '').trim() ||
                          (msg.metadata?.['statusType'] === 'video'
                            ? 'Video status'
                            : msg.metadata?.['statusType'] === 'image'
                            ? 'Photo status'
                            : 'Status update')}
                      </div>
                    </div>
                  )}

                  {msg.isDeletedEveryone ? (
                    <p className="text-[13px] italic text-zinc-400">
                      This message was deleted
                    </p>
                  ) : isSticker ? (
                    <StickerMessage
                      mediaUrl={msg.mediaUrl}
                      metadata={(msg.metadata || {}) as Record<string, unknown>}
                    />
                  ) : (msg.type === 'image' || msg.type === 'video') && Boolean(msg.metadata?.['viewOnce']) ? (
                    (() => {
                      const viewedBy = Array.isArray(msg.metadata?.['viewedBy'])
                        ? (msg.metadata!['viewedBy'] as unknown[]).map(Number)
                        : [];
                      const isOpened =
                        Boolean(msg.metadata?.['opened']) ||
                        !msg.mediaUrl ||
                        (!mine && viewedBy.includes(me.id));
                      return isOpened ? (
                        <div className="flex items-center gap-2 py-0.5 pr-1 text-zinc-400">
                          <span className="w-5 h-5 rounded-full border border-dashed border-zinc-500 flex items-center justify-center">
                            <EyeOff className="w-3 h-3" />
                          </span>
                          <span className="text-[13px] italic">Opened</span>
                        </div>
                      ) : mine ? (
                        <div className="flex items-center gap-2 py-0.5 pr-1 text-zinc-200">
                          <span className="w-5 h-5 rounded-full border border-[#25d366] text-[#25d366] text-[10px] font-bold flex items-center justify-center">
                            1
                          </span>
                          <span className="text-[13px]">
                            {msg.type === 'video' ? 'Video (view once)' : 'Photo (view once)'}
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openViewOnceMedia(msg);
                          }}
                          className="flex items-center gap-2 py-0.5 pr-2 text-white hover:opacity-90"
                        >
                          <span className="w-6 h-6 rounded-full bg-[#25d366]/20 border border-[#25d366] text-[#25d366] text-[11px] font-bold flex items-center justify-center">
                            1
                          </span>
                          <span className="text-[13.5px] font-medium">
                            {msg.type === 'video' ? 'Tap to view video' : 'Tap to view photo'}
                          </span>
                        </button>
                      );
                    })()
                  ) : msg.type === 'image' && msg.mediaUrl ? (
                    <>
                      <LocalMedia
                        mediaUrl={msg.mediaUrl}
                        mediaType="image"
                        fileName={msg.mediaName || msg.body}
                        mime={msg.mediaMime}
                        onOpenViewer={onOpenMedia}
                      />
                      {typeof msg.metadata?.['caption'] === 'string' &&
                        msg.metadata['caption'].trim() && (
                          <p className="text-[13.5px] leading-snug text-white whitespace-pre-wrap break-words mt-1 px-0.5">
                            {msg.metadata['caption']}
                          </p>
                        )}
                    </>
                  ) : msg.type === 'video' && msg.mediaUrl ? (
                    <>
                      <LocalMedia
                        mediaUrl={msg.mediaUrl}
                        mediaType="video"
                        fileName={msg.mediaName || msg.body}
                        mime={msg.mediaMime}
                        onOpenViewer={onOpenMedia}
                        onTapMenu={() => {
                          setActiveEmojiMsg(null);
                          setActiveMsgMenu((cur) => {
                            const next = cur === msg.id ? null : msg.id;
                            if (next !== null) playChatSound('menuOpen');
                            return next;
                          });
                        }}
                      />
                      {typeof msg.metadata?.['caption'] === 'string' &&
                        msg.metadata['caption'].trim() && (
                          <p className="text-[13.5px] leading-snug text-white whitespace-pre-wrap break-words mt-1 px-0.5">
                            {msg.metadata['caption']}
                          </p>
                        )}
                    </>
                  ) : msg.type === 'audio' && msg.mediaUrl ? (
                    (() => {
                      const voiceMeta = (msg.metadata || {}) as {
                        durationSec?: number;
                        waveform?: number[];
                        transcript?: string;
                        wordTimings?: VoiceWordTiming[];
                      };
                      const spokenText =
                        voiceMeta.transcript ||
                        (msg.body && !/^Voice note \(\d+s\)$/i.test(msg.body.trim()) ? msg.body : '');
                      return (
                        <VoiceMessagePlayer
                          src={msg.mediaUrl}
                          durationSec={voiceMeta.durationSec}
                          waveform={voiceMeta.waveform}
                          transcript={spokenText}
                          wordTimings={voiceMeta.wordTimings}
                          mine={mine}
                          trackId={`msg-${msg.id}`}
                          conversationId={conversation.id}
                          senderName={mine ? 'You' : msg.senderName || conversation.name}
                          chatName={conversation.name}
                        />
                      );
                    })()
                  ) : msg.type === 'file' && msg.mediaUrl ? (
                    <LocalFileAttachment
                      mediaUrl={msg.mediaUrl}
                      fileName={msg.mediaName || msg.body}
                      onNotify={onNotify}
                    />
                  ) : msg.type === 'location' && loc?.lat != null && loc?.lng != null ? (
                    (() => {
                      const isLiveActive = Boolean(
                        loc.isLive && loc.liveActive && Number(loc.expiresAt) > liveNowTs
                      );
                      const mapsUrl = `https://maps.google.com/?q=${loc.lat},${loc.lng}`;
                      return (
                        <div className="space-y-1.5 min-w-[195px]">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                              <MapPin
                                className={`w-4 h-4 shrink-0 ${
                                  isLiveActive ? 'text-[#25d366] animate-pulse' : 'text-[#25d366]'
                                }`}
                              />
                              <span>
                                {loc.isLive
                                  ? isLiveActive
                                    ? 'Live location'
                                    : 'Live location ended'
                                  : 'Location pinned'}
                              </span>
                            </div>
                            {isLiveActive && loc.expiresAt && (
                              <span className="px-2 py-0.5 rounded-full bg-[#25d366]/20 text-[#6ef7a2] text-[10px] font-semibold tabular-nums shrink-0">
                                {formatLiveCountdown(Number(loc.expiresAt))}
                              </span>
                            )}
                          </div>
                          <p className="text-[11.5px] text-zinc-300 tabular-nums">
                            {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
                          </p>
                          <div className="flex items-center gap-2 pt-0.5">
                            <a
                              href={mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-[11px] font-medium text-white transition-colors"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Open in Maps
                            </a>
                            {mine && isLiveActive && (
                              <button
                                type="button"
                                onClick={() => void handleStopLiveLocation(msg)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold text-rose-300 transition-colors"
                              >
                                <Square className="w-2.5 h-2.5 fill-current" />
                                Stop
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()
                  ) : msg.type === 'poll' ? (
                    <div className="min-w-[210px] space-y-2">
                      <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
                        <BarChart3 className="w-4 h-4 text-[#25d366]" />
                        <span>{msg.body}</span>
                      </div>
                      <div className="space-y-1.5">
                        {pollOptions.map((opt) => {
                          const count = opt.votes?.length || 0;
                          const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                          const voted = opt.votes?.includes(me.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handleVote(msg.id, opt.id)}
                              className={`w-full text-left rounded-xl px-2.5 py-1.5 border transition-colors relative overflow-hidden ${
                                voted
                                  ? 'border-[#25d366] bg-[#25d366]/15'
                                  : 'border-white/[0.1] bg-black/20 hover:bg-black/30'
                              }`}
                            >
                              <div
                                className="absolute inset-y-0 left-0 bg-[#25d366]/20 transition-all"
                                style={{ width: `${pct}%` }}
                              />
                              <div className="relative flex items-center justify-between text-[12.5px] gap-2">
                                <span className="truncate">{opt.label}</span>
                                <span className="text-[11px] text-zinc-300 tabular-nums shrink-0">
                                  {count} ({pct}%)
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : msg.type === 'event' ? (
                    (() => {
                      const evMeta = (msg.metadata || {}) as Partial<EventDetails>;
                      const rsvps: EventRsvps = {
                        going: Array.isArray(evMeta.rsvps?.going) ? evMeta.rsvps!.going : [],
                        maybe: Array.isArray(evMeta.rsvps?.maybe) ? evMeta.rsvps!.maybe : [],
                        cantGo: Array.isArray(evMeta.rsvps?.cantGo) ? evMeta.rsvps!.cantGo : [],
                      };
                      const myChoice = rsvps.going.includes(me.id)
                        ? 'going'
                        : rsvps.maybe.includes(me.id)
                        ? 'maybe'
                        : rsvps.cantGo.includes(me.id)
                        ? 'cantGo'
                        : null;
                      const evDateObj = evMeta.date ? new Date(`${evMeta.date}T12:00:00`) : null;
                      const monthLbl =
                        evDateObj && !Number.isNaN(evDateObj.getTime())
                          ? evDateObj.toLocaleDateString([], { month: 'short' }).toUpperCase()
                          : 'EVENT';
                      const dayLbl =
                        evDateObj && !Number.isNaN(evDateObj.getTime())
                          ? String(evDateObj.getDate())
                          : '';
                      return (
                        <div className="min-w-[235px] max-w-[290px] space-y-2.5">
                          <div className="flex items-start gap-2.5">
                            <div className="w-11 h-11 rounded-xl bg-[#25d366]/18 border border-[#25d366]/40 flex flex-col items-center justify-center shrink-0">
                              <span className="text-[9px] font-bold tracking-wider text-[#25d366] leading-none">
                                {monthLbl}
                              </span>
                              {dayLbl ? (
                                <span className="text-[16px] font-bold text-white leading-tight tabular-nums">
                                  {dayLbl}
                                </span>
                              ) : (
                                <Calendar className="w-4 h-4 text-[#25d366] mt-0.5" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-[14px] font-semibold text-white leading-snug">
                                {evMeta.title || msg.body}
                              </p>
                              <p className="text-[11.5px] text-zinc-300 mt-0.5">
                                {evMeta.date || 'Date TBD'}
                                {evMeta.time ? ` · ${evMeta.time}` : ''}
                              </p>
                              {evMeta.location && (
                                <p className="text-[11.5px] text-zinc-400 flex items-center gap-1 mt-0.5 truncate">
                                  <MapPin className="w-3 h-3 text-[#25d366] shrink-0" />
                                  <span className="truncate">{evMeta.location}</span>
                                </p>
                              )}
                            </div>
                          </div>

                          {evMeta.description && (
                            <p className="text-[12px] text-zinc-200/90 leading-relaxed whitespace-pre-wrap break-words">
                              {evMeta.description}
                            </p>
                          )}

                          <div className="text-[11px] text-zinc-400 tabular-nums">
                            {rsvps.going.length} going · {rsvps.maybe.length} maybe
                          </div>

                          {msg.id > 0 && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="grid grid-cols-3 gap-1.5 pt-0.5"
                            >
                              <button
                                type="button"
                                onClick={() => void handleEventRsvp(msg.id, 'going')}
                                className={`h-8 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1 border transition-colors ${
                                  myChoice === 'going'
                                    ? 'bg-[#25d366] border-[#25d366] text-[#09120b]'
                                    : 'bg-black/25 border-white/[0.1] text-zinc-200 hover:bg-white/[0.1]'
                                }`}
                              >
                                <Check className="w-3 h-3" />
                                Going
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleEventRsvp(msg.id, 'maybe')}
                                className={`h-8 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1 border transition-colors ${
                                  myChoice === 'maybe'
                                    ? 'bg-amber-400 border-amber-400 text-[#120e04]'
                                    : 'bg-black/25 border-white/[0.1] text-zinc-200 hover:bg-white/[0.1]'
                                }`}
                              >
                                <HelpCircle className="w-3 h-3" />
                                Maybe
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleEventRsvp(msg.id, 'cantGo')}
                                className={`h-8 rounded-xl text-[11.5px] font-semibold flex items-center justify-center gap-1 border transition-colors ${
                                  myChoice === 'cantGo'
                                    ? 'bg-rose-500 border-rose-500 text-white'
                                    : 'bg-black/25 border-white/[0.1] text-zinc-200 hover:bg-white/[0.1]'
                                }`}
                              >
                                <XCircle className="w-3 h-3" />
                                Can&apos;t
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    (() => {
                      const displayText = getDisplayBody(msg);
                      const callLink = parseCallLink(displayText);
                      if (callLink && onJoinCallLink) {
                        return (
                          <div className="rounded-2xl bg-black/25 border border-white/[0.12] p-3 min-w-[220px] max-w-[280px] space-y-2.5">
                            <div className="flex items-center gap-2.5">
                              <div
                                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                                  callLink.isVideo
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : 'bg-[#25d366]/20 text-[#25d366]'
                                }`}
                              >
                                {callLink.isVideo ? (
                                  <Video className="w-5 h-5" />
                                ) : (
                                  <Phone className="w-5 h-5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-white truncate">
                                  {callLink.name}
                                </p>
                                <p className="text-[11px] text-zinc-300">
                                  VibeChat {callLink.isVideo ? 'video' : 'voice'} call link
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onJoinCallLink(
                                  callLink.conversationId,
                                  callLink.isVideo,
                                  callLink.name
                                );
                              }}
                              className="w-full h-9 rounded-full liquid-glass-green text-[#07130a] text-[12.5px] font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                            >
                              {callLink.isVideo ? (
                                <Video className="w-3.5 h-3.5" />
                              ) : (
                                <Phone className="w-3.5 h-3.5" />
                              )}
                              <span>Join call</span>
                            </button>
                          </div>
                        );
                      }
                      const firstUrl = extractFirstUrl(displayText);
                      return (
                        <>
                          <LinkText
                            text={displayText}
                            onOpenLink={(url) => setActiveLink({ url })}
                          />
                          {firstUrl ? (
                            <LinkPreviewCard
                              url={firstUrl}
                              onOpenLink={(url, preview) => setActiveLink({ url, preview })}
                            />
                          ) : null}
                        </>
                      );
                    })()
                  )}

                  {translations[msg.id] && (
                    <div className="mt-1.5 pt-1.5 border-t border-white/[0.1] space-y-0.5">
                      <p className="text-[10px] uppercase tracking-wider text-emerald-300/80 font-semibold flex items-center gap-1">
                        <Globe className="w-2.5 h-2.5" />
                        Translated to {translations[msg.id].language}
                      </p>
                      <p className="text-[12.5px] text-emerald-100 leading-snug">
                        {translations[msg.id].text}
                      </p>
                    </div>
                  )}

                  {translatingId === msg.id && (
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Translating to {preferredLanguage}…
                    </p>
                  )}

                  <div
                    className={`flex items-center justify-end gap-1 mt-1 text-[10px] ${
                      isSticker && !msg.isDeletedEveryone
                        ? 'text-zinc-200 drop-shadow px-1'
                        : 'text-zinc-300/75'
                    }`}
                  >
                    {isE2eeMetadata(msg.metadata) && (
                      <Lock className="w-2.5 h-2.5 text-[#25d366]" />
                    )}
                    {msg.expiresAt && <Timer className="w-2.5 h-2.5 text-zinc-400" />}
                    {msg.isPinned && <Pin className="w-2.5 h-2.5 text-[#25d366]" />}
                    {msg.isStarred && <Star className="w-2.5 h-2.5 text-amber-400 fill-amber-400" />}
                    {msg.isEdited && <span>edited</span>}
                    <span>
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {mine &&
                      (msg.status === 'pending' ? (
                        <Clock className="w-3 h-3 animate-pulse" />
                      ) : msg.status === 'read' ? (
                        <CheckCheck className="w-3.5 h-3.5 text-sky-400 anim-tick-pop" />
                      ) : (
                        <Check className="w-3.5 h-3.5 anim-tick-pop" />
                      ))}
                  </div>

                  {/* Subtle hover options button for desktop */}
                  {!msg.isDeletedEveryone && msg.id > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveEmojiMsg(null);
                        setActiveMsgMenu(activeMsgMenu === msg.id ? null : msg.id);
                      }}
                      aria-label="Message options"
                      className={`absolute top-1.5 ${
                        mine ? '-left-8' : '-right-8'
                      } w-6 h-6 rounded-full bg-[#1f201f]/90 hover:bg-[#2a2c2a] flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity`}
                    >
                      <MoreVertical className="w-3.5 h-3.5 text-zinc-300" />
                    </button>
                  )}
                </div>

                {/* Reactions row */}
                {(msg.reactions.length > 0 ||
                  (conversation.type === 'channel' && !msg.isDeletedEveryone && msg.id > 0)) && (
                  <div className="flex flex-wrap items-center gap-1 mt-0.5 px-1">
                    {msg.reactions.map((r) => {
                      const active = r.userIds.includes(me.id);
                      return (
                        <button
                          key={r.emoji}
                          type="button"
                          onClick={() => handleReact(msg.id, r.emoji)}
                          className={`anim-reaction-pop px-2 py-0.5 rounded-full text-[11px] flex items-center gap-1 border transition-transform active:scale-90 hover:scale-110 ${
                            active
                              ? 'tz-reaction-active text-white'
                              : 'bg-[#1a1b1a]/92 border-white/[0.12] text-zinc-200 backdrop-blur-sm'
                          }`}
                        >
                          <span>{r.emoji}</span>
                          <span className="tabular-nums font-medium">{r.count}</span>
                        </button>
                      );
                    })}
                    {conversation.type === 'channel' &&
                      !msg.isDeletedEveryone &&
                      msg.id > 0 &&
                      ['❤️', '🔥', '👏', '👍']
                        .filter((em) => !msg.reactions.some((r) => r.emoji === em))
                        .slice(0, Math.max(0, 4 - msg.reactions.length))
                        .map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => handleReact(msg.id, em)}
                            className="px-1.5 py-0.5 rounded-full text-[11px] bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 transition-transform active:scale-90"
                            aria-label={`React ${em}`}
                          >
                            {em}
                          </button>
                        ))}
                  </div>
                )}

                {/* Floating overlay popup menu (positioned over texts without shifting layout) */}
                {activeMsgMenu === msg.id && (
                  <div
                    data-chat-popup="true"
                    onClick={(e) => e.stopPropagation()}
                    className={`anim-pop-in liquid-glass-menu absolute z-50 w-56 rounded-2xl overflow-hidden py-1 shadow-[0_16px_42px_rgba(0,0,0,0.72)] border border-white/[0.14] ${
                      idx >= displayedMessages.length - 3 && displayedMessages.length > 2
                        ? 'bottom-full mb-2'
                        : 'top-full mt-2'
                    } ${mine ? 'right-0 origin-top-right' : 'left-0 origin-top-left'}`}
                  >
                    {/* Top row: Reply + Forward to side by side */}
                    <div className="grid grid-cols-2 gap-1 px-1.5 py-1.5 border-b border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo(msg);
                          setActiveMsgMenu(null);
                        }}
                        className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[12px] font-semibold text-white transition-colors"
                      >
                        <Reply className="w-3.5 h-3.5 text-zinc-200 shrink-0" />
                        <span className="truncate">Reply</span>
                      </button>
                      {conversations.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setForwardingMsg(msg);
                            setForwardSelectedIds([]);
                            setForwardSearch('');
                            setActiveMsgMenu(null);
                          }}
                          className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl bg-[#25d366]/15 hover:bg-[#25d366]/25 text-[12px] font-semibold text-[#6ef7a2] transition-colors"
                        >
                          <Forward className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Forward to</span>
                        </button>
                      )}
                    </div>

                    {msg.type === 'text' && !isSticker && (
                      <button
                        type="button"
                        onClick={async () => {
                          setActiveMsgMenu(null);
                          try {
                            await navigator.clipboard.writeText(getDisplayBody(msg));
                            onNotify('Copied');
                          } catch {
                            onNotify('Could not copy');
                          }
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] hover:bg-white/[0.06]"
                      >
                        <Copy className="w-3.5 h-3.5 text-zinc-400" /> Copy
                      </button>
                    )}

                    {Boolean(getTranslatableText(msg)) && (
                      <button
                        type="button"
                        onClick={() => handleTranslate(msg)}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] hover:bg-white/[0.06] text-left"
                      >
                        <Globe className="w-3.5 h-3.5 text-[#25d366] shrink-0" />
                        <span className="truncate">
                          {translations[msg.id]
                            ? 'Hide translation'
                            : `Translate to ${preferredLanguage}`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleStar(msg)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] hover:bg-white/[0.06]"
                    >
                      <Star className="w-3.5 h-3.5 text-amber-400" />
                      {msg.isStarred ? 'Unstar' : 'Star message'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRemindingMsg(msg);
                        setRemindCustomAt('');
                        setActiveMsgMenu(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] hover:bg-white/[0.06]"
                    >
                      <AlarmClock className="w-3.5 h-3.5 text-[#25d366]" />
                      Remind me
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePin(msg)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] hover:bg-white/[0.06]"
                    >
                      <Pin className="w-3.5 h-3.5 text-zinc-400" />
                      {msg.isPinned ? 'Unpin' : 'Pin message'}
                    </button>
                    {mine && msg.type === 'text' && !isSticker && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMsg(msg);
                          setText(getDisplayBody(msg));
                          setActiveMsgMenu(null);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] hover:bg-white/[0.06]"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-zinc-400" /> Edit
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteMessage(msg, 'me')}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] text-zinc-300 hover:bg-white/[0.06]"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-zinc-400" /> Delete for me
                    </button>
                    {mine && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(msg, 'everyone')}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[12.5px] text-red-400 hover:bg-white/[0.06]"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete for everyone
                      </button>
                    )}
                  </div>
                )}
              </MessageGestureWrapper>
            </div>
            </React.Fragment>
          );
        })}
        {/* Animated typing indicator chat bubble */}
        {typingUsers.length > 0 && (
          <div className="flex flex-col items-start mt-2">
            <div className="tz-bubble-in anim-typing-glow inline-flex items-center gap-2 rounded-[22px] rounded-bl-[6px] px-4 py-3">
              <div className="flex items-center gap-1.5" aria-label={`${typingUsers.join(', ')} typing`}>
                <span className="w-2 h-2 rounded-full tz-typing-dot-color tz-typing-dot" />
                <span className="w-2 h-2 rounded-full tz-typing-dot-color tz-typing-dot tz-typing-dot-2" />
                <span className="w-2 h-2 rounded-full tz-typing-dot-color tz-typing-dot tz-typing-dot-3" />
              </div>
              {isGroupLike && (
                <span className="text-[11px] text-zinc-300 font-medium">
                  {typingUsers[0]} typing
                </span>
              )}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="pointer-events-auto absolute bottom-0 left-0 right-0 z-30">
        {/* Reply / Edit indicator */}
        {(replyTo || editingMsg) && (
          <div className="anim-sheet-up liquid-glass mx-3 mb-1.5 flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl text-[12px]">
            <div className="min-w-0 flex-1">
              <span className="font-semibold text-[#25d366]">
                {editingMsg ? 'Editing message' : `Replying to ${replyTo?.senderName}`}
              </span>
              <p className="truncate text-zinc-300">
                {editingMsg
                  ? getDisplayBody(editingMsg)
                  : replyTo
                  ? getDisplayBody(replyTo)
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {!editingMsg && replyTo && conversations.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setForwardingMsg(replyTo);
                    setForwardSelectedIds([]);
                    setForwardSearch('');
                    setReplyTo(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#25d366]/18 border border-[#25d366]/35 text-[#6ef7a2] text-[11px] font-semibold hover:bg-[#25d366]/28 transition-colors"
                >
                  <Forward className="w-3 h-3" />
                  Forward to
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setReplyTo(null);
                  setEditingMsg(null);
                  if (editingMsg) setText('');
                }}
                aria-label="Cancel"
                className="text-zinc-400 hover:text-white active:scale-90 transition-all"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Sticker picker organized in sections + create '+' button */}
        {showStickers && (
          <div className="anim-sheet-up">
            <StickerPicker
              onSelect={handleSendSticker}
              onOpenCreator={(sections) => {
                setStickerSections(sections);
                setShowStickerCreator(true);
              }}
              onClose={() => setShowStickers(false)}
              refreshToken={stickerRefresh}
              preferredSection={preferredStickerSection}
            />
          </div>
        )}

        {/* Attach popup */}
        {showAttach && (
          <div data-chat-popup="true" className="anim-sheet-up px-3 pb-2">
            <div className="liquid-glass-menu rounded-2xl p-2.5 grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => imgRef.current?.click()}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl hover:bg-white/[0.08] text-[11.5px] text-zinc-200"
              >
                <ImageIcon className="w-5 h-5 text-emerald-400" />
                Photo
              </button>
              <button
                type="button"
                onClick={() => videoRef.current?.click()}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl hover:bg-white/[0.08] text-[11.5px] text-zinc-200"
              >
                <Video className="w-5 h-5 text-rose-400" />
                Video
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttach(false);
                  setShowEmoji(false);
                  setShowStickers(true);
                  playChatSound('trayOpen');
                }}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl hover:bg-white/[0.08] text-[11.5px] text-zinc-200"
              >
                <StickerIcon className="w-5 h-5 text-[#25d366]" />
                Stickers
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl hover:bg-white/[0.08] text-[11.5px] text-zinc-200"
              >
                <FileText className="w-5 h-5 text-sky-400" />
                File
              </button>
              <button
                type="button"
                onClick={handleShareLocation}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl hover:bg-white/[0.08] text-[11.5px] text-zinc-200"
              >
                <MapPin className="w-5 h-5 text-amber-400" />
                Place
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttach(false);
                  setShowPollForm(true);
                }}
                className="flex flex-col items-center gap-1 py-2.5 rounded-xl hover:bg-white/[0.08] text-[11.5px] text-zinc-200"
              >
                <BarChart3 className="w-5 h-5 text-violet-400" />
                Poll
              </button>
              <button
                type="button"
                onClick={openEventCreator}
                className="flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-[12px] font-medium text-zinc-200"
              >
                <CalendarPlus className="w-4 h-4 text-[#25d366]" />
                Event
              </button>
              <button
                type="button"
                onClick={openSchedulePicker}
                className="col-span-2 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-[12px] font-medium text-zinc-200"
              >
                <Clock className="w-4 h-4 text-[#25d366]" />
                Schedule message
              </button>
            </div>
          </div>
        )}

        {/* Quick Emoji bar */}
        {showEmoji && (
          <div
            data-chat-popup="true"
            className="anim-sheet-up liquid-glass mx-3 mb-1.5 rounded-2xl flex items-center justify-around py-2"
          >
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => {
                  setText((prev) => prev + em);
                  playChatSound('typing');
                }}
                className="text-[20px] hover:scale-125 transition-transform"
              >
                {em}
              </button>
            ))}
          </div>
        )}

        {/* Transparent frosted input bar */}
        <form
          onSubmit={handleSendText}
          className="flex items-end gap-2 px-3 pb-3 pt-1"
        >
          <input
            ref={imgRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleImagePick}
          />
          <input
            ref={videoRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,video/x-m4v,video/*"
            multiple
            className="hidden"
            onChange={handleFilePick}
          />
          <input
            ref={fileRef}
            type="file"
            accept="video/*,audio/*,application/pdf,.doc,.docx,.txt,.zip"
            className="hidden"
            onChange={handleFilePick}
          />

          {cannotPost ? (
            <p className="liquid-glass flex-1 text-center text-[12.5px] text-zinc-200 py-2.5 rounded-full">
              Only admins can post announcements here.
            </p>
          ) : pendingVoice ? (
            <div className="anim-sheet-up liquid-glass flex-1 flex flex-col gap-2 rounded-3xl border-[#25d366]/40 p-3">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={discardPendingVoice}
                  aria-label="Discard voice note"
                  className="w-9 h-9 rounded-full bg-red-500/15 hover:bg-red-500/25 text-red-400 flex items-center justify-center shrink-0 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <div className="flex-1 min-w-0">
                  <VoiceMessagePlayer
                    src={pendingVoice.url}
                    durationSec={pendingVoice.durationSec}
                    waveform={pendingVoice.waveform}
                    transcript={pendingVoice.transcript}
                    wordTimings={pendingVoice.wordTimings}
                    mine
                    compact
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void sendPendingVoiceNote()}
                  disabled={sending}
                  aria-label="Send voice note"
                  className="w-10 h-10 rounded-full liquid-glass-green text-[#07130a] flex items-center justify-center shrink-0 disabled:opacity-60"
                >
                  {sending ? (
                    <Loader2 className="w-4.5 h-4.5 animate-spin" />
                  ) : (
                    <Send className="w-4.5 h-4.5" />
                  )}
                </button>
              </div>
              <input
                type="text"
                value={pendingVoice.transcript}
                onChange={(e) => {
                  const nextText = e.target.value;
                  setPendingVoice((prev) =>
                    prev
                      ? {
                          ...prev,
                          transcript: nextText,
                          wordTimings: buildWordTimings(nextText, prev.durationSec),
                        }
                      : null
                  );
                }}
                placeholder="Speech text synced with your voice (tap play to preview animation)…"
                className="w-full rounded-full bg-black/30 border border-white/[0.1] px-3.5 py-1.5 text-[12.5px] text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#25d366]/60"
              />
            </div>
          ) : (
            <>
              {recording ? (
                <div className="liquid-glass flex-1 flex flex-col gap-1 rounded-3xl border-red-500/40 px-3.5 py-2 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping shrink-0" />
                    <span className="text-[13px] font-semibold text-white tabular-nums shrink-0">
                      {Math.floor(recordSeconds / 60)}:{(recordSeconds % 60).toString().padStart(2, '0')}
                    </span>
                    <div className="flex-1 flex items-center gap-[2.5px] h-6 overflow-hidden">
                      {liveVoiceBars.map((amp, i) => (
                        <span
                          key={i}
                          className="flex-1 max-w-[4px] rounded-full bg-gradient-to-t from-[#25d366] to-[#86efac] transition-[height] duration-75"
                          style={{ height: `${Math.max(18, Math.round(amp * 100))}%` }}
                        />
                      ))}
                    </div>
                    <span
                      className="text-[11px] text-zinc-300 shrink-0 transition-transform"
                      style={{ transform: `translateX(${Math.max(-45, slideCancelDx * 0.4)}px)` }}
                    >
                      {slideCancelDx < -35 ? 'Release to cancel' : '← Slide to cancel'}
                    </span>
                  </div>
                  {liveTranscript && (
                    <p className="text-[11.5px] text-[#bbf7d0] truncate px-1 animate-pulse">
                      “{liveTranscript}”
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    data-chat-popup="true"
                    onClick={() => {
                      setShowAttach((s) => {
                        const next = !s;
                        if (next) playChatSound('trayOpen');
                        return next;
                      });
                      setShowEmoji(false);
                      setShowStickers(false);
                    }}
                    aria-label="Attach"
                    className="w-10 h-10 rounded-full liquid-glass-btn flex items-center justify-center text-white shrink-0 mb-0.5"
                  >
                    <Paperclip className="w-4.5 h-4.5" />
                  </button>

                  <div className="liquid-glass flex-1 flex items-end rounded-3xl px-3.5 py-2.5 min-h-[44px]">
                    <button
                      type="button"
                      data-chat-popup="true"
                      onClick={() => {
                        setShowEmoji((s) => {
                          const next = !s;
                          if (next) playChatSound('trayOpen');
                          return next;
                        });
                        setShowAttach(false);
                        setShowStickers(false);
                      }}
                      aria-label="Emoji"
                      className="text-zinc-200 hover:text-white mr-2.5 mb-0.5 shrink-0"
                    >
                      <Smile className="w-4.5 h-4.5" />
                    </button>
                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={text}
                      onChange={(e) => {
                        setBodyText(e.target.value);
                        emitTyping(e.target.value);
                        if (e.target.value) playChatSound('typing');
                        const target = e.target;
                        target.style.height = 'auto';
                        target.style.height = `${Math.min(130, target.scrollHeight)}px`;
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (text.trim() && !sending) {
                            const fakeEvt = { preventDefault: () => {} } as React.FormEvent;
                            handleSendText(fakeEvt);
                          }
                        }
                      }}
                      placeholder="Message"
                      className="flex-1 bg-transparent text-[14px] text-white placeholder:text-zinc-300/80 focus:outline-none min-w-0 resize-none max-h-[130px] leading-relaxed py-0.5"
                    />
                  </div>
                </>
              )}

              {text.trim() && !recording ? (
                <button
                  type="submit"
                  disabled={sending}
                  aria-label="Send message"
                  className="w-11 h-11 rounded-full liquid-glass-green text-[#07130a] flex items-center justify-center shrink-0 disabled:opacity-60"
                >
                  {sending ? (
                    <Loader2 className="w-4.5 h-4.5 animate-spin" />
                  ) : (
                    <Send className="w-4.5 h-4.5" />
                  )}
                </button>
              ) : (
                <button
                  key="mic-hold-btn"
                  type="button"
                  onPointerDown={beginMicHold}
                  onPointerMove={moveMicHold}
                  onPointerUp={endMicHold}
                  onPointerCancel={endMicHold}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{
                    touchAction: 'none',
                    transform: recording
                      ? `translateX(${Math.max(-50, slideCancelDx * 0.5)}px) scale(1.16)`
                      : undefined,
                  }}
                  aria-label={recording ? 'Release to preview voice note' : 'Hold to record voice note'}
                  className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 select-none transition-all ${
                    recording
                      ? 'liquid-glass-danger text-white ring-4 ring-red-500/30'
                      : 'liquid-glass-green text-[#07130a]'
                  }`}
                >
                  <Mic className={`w-5 h-5 ${recording ? 'animate-pulse' : ''}`} />
                </button>
              )}
            </>
          )}
        </form>
      </div>

      {/* Sticker creator modal */}
      {showStickerCreator && (
        <StickerCreatorModal
          existingSections={stickerSections}
          onClose={() => setShowStickerCreator(false)}
          onCreated={(stk) => {
            setPreferredStickerSection(stk.section || 'My Stickers');
            setStickerRefresh((n) => n + 1);
          }}
          onNotify={onNotify}
        />
      )}

      {/* Poll modal */}
      {showPollForm && (
        <div className="anim-backdrop-fade fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="anim-modal-pop w-full max-w-sm rounded-[28px] bg-[#181918] border border-white/[0.1] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[16px] font-semibold">Create poll</h3>
              <button
                type="button"
                onClick={() => setShowPollForm(false)}
                className="w-8 h-8 rounded-full liquid-glass-btn flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePoll} className="space-y-2.5">
              <input
                type="text"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Ask a question…"
                className="w-full h-10 px-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[13.5px] focus:outline-none focus:border-[#25d366]/60"
              />
              {pollOptions.map((opt, idx) => (
                <input
                  key={idx}
                  type="text"
                  value={opt}
                  onChange={(e) =>
                    setPollOptions((prev) =>
                      prev.map((v, i) => (i === idx ? e.target.value : v))
                    )
                  }
                  placeholder={`Option ${idx + 1}`}
                  className="w-full h-10 px-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[13.5px] focus:outline-none focus:border-[#25d366]/60"
                />
              ))}
              {pollOptions.length < 5 && (
                <button
                  type="button"
                  onClick={() => setPollOptions((p) => [...p, ''])}
                  className="text-[12px] text-[#25d366] flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add option
                </button>
              )}
              <button
                type="submit"
                disabled={sending}
                className="w-full h-10 rounded-full bg-[#25d366] text-[#09120b] font-semibold text-[13.5px] mt-2"
              >
                Send poll
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Event Creator Modal */}
      {showEventForm && (
        <div
          className="anim-backdrop-fade fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowEventForm(false)}
        >
          <div
            className="anim-modal-pop w-full max-w-sm rounded-[28px] bg-[#181918] border border-white/[0.1] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <CalendarPlus className="w-4.5 h-4.5 text-[#25d366]" />
                <h3 className="text-[16px] font-semibold">Create event</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEventForm(false)}
                className="w-8 h-8 rounded-full liquid-glass-btn flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateEvent} className="space-y-2.5">
              <input
                type="text"
                required
                maxLength={120}
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="Event name (e.g. Weekend Hangout)"
                className="w-full h-10 px-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  required
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="h-10 px-3 rounded-xl bg-[#232523] border border-white/[0.08] text-[13px] text-white focus:outline-none focus:border-[#25d366]/60"
                />
                <input
                  type="time"
                  value={eventTime}
                  onChange={(e) => setEventTime(e.target.value)}
                  className="h-10 px-3 rounded-xl bg-[#232523] border border-white/[0.08] text-[13px] text-white focus:outline-none focus:border-[#25d366]/60"
                />
              </div>
              <input
                type="text"
                maxLength={120}
                value={eventLocation}
                onChange={(e) => setEventLocation(e.target.value)}
                placeholder="Location or video call link (optional)"
                className="w-full h-10 px-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60"
              />
              <textarea
                rows={2}
                maxLength={300}
                value={eventDesc}
                onChange={(e) => setEventDesc(e.target.value)}
                placeholder="Details or agenda (optional)…"
                className="w-full p-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60 resize-none"
              />
              <button
                type="submit"
                disabled={sending}
                className="w-full h-10 rounded-full bg-[#25d366] text-[#09120b] font-semibold text-[13.5px] mt-1"
              >
                {sending ? 'Sending…' : 'Send event invite'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Forward message modal */}
      {forwardingMsg && (
        <div className="anim-backdrop-fade fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="anim-modal-pop w-full max-w-sm rounded-[28px] bg-[#181918] border border-white/[0.1] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold">Forward to…</h3>
              <button
                type="button"
                onClick={() => {
                  setForwardingMsg(null);
                  setForwardSelectedIds([]);
                }}
                className="w-8 h-8 rounded-full liquid-glass-btn flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={forwardSearch}
              onChange={(e) => setForwardSearch(e.target.value)}
              placeholder="Search chats…"
              className="w-full h-9 px-3 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
            />
            <div className="max-h-64 overflow-y-auto divide-y divide-white/[0.05] no-scrollbar">
              {conversations
                .filter((c) => c.name.toLowerCase().includes(forwardSearch.trim().toLowerCase()))
                .map((c) => {
                  const selected = forwardSelectedIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setForwardSelectedIds((prev) =>
                          prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                        )
                      }
                      className="w-full flex items-center justify-between gap-2.5 py-2.5 px-1.5 hover:bg-white/[0.05] rounded-xl text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar src={c.avatarUrl || undefined} name={c.name} size="sm" />
                        <span className="text-[13.5px] font-medium truncate">{c.name}</span>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#25d366] border-[#25d366] text-[#09120b]'
                            : 'border-white/25'
                        }`}
                      >
                        {selected && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })}
            </div>
            <button
              type="button"
              disabled={forwardSelectedIds.length === 0 || forwardingBusy}
              onClick={handleConfirmForward}
              className="w-full h-10 rounded-full bg-[#25d366] disabled:opacity-45 text-[#09120b] font-semibold text-[13.5px] flex items-center justify-center gap-1.5"
            >
              {forwardingBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              Send {forwardSelectedIds.length > 0 ? `(${forwardSelectedIds.length})` : ''}
            </button>
          </div>
        </div>
      )}

      {/* Conversation Info Drawer */}
      {showInfo && (
        <div className="anim-screen-enter absolute inset-0 z-40 bg-[#0c0d0c] flex flex-col overflow-hidden">
          <FadeHeaderScrim height={84} className="z-10" />
          <div className="pointer-events-auto absolute top-0 left-0 right-0 z-20 flex items-center gap-3 px-4 py-3.5">
            <button
              type="button"
              onClick={() => setShowInfo(false)}
              className="w-9 h-9 rounded-full liquid-glass-btn flex items-center justify-center"
            >
              <ArrowLeft className="w-4.5 h-4.5" />
            </button>
            <h2 className="text-[17px] font-semibold drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)]">
              {isGroupLike ? 'Group info' : 'Contact info'}
            </h2>
          </div>

          <div className="flex-1 overflow-y-auto px-4 pt-20 pb-8 space-y-5 no-scrollbar">
            <div className="flex flex-col items-center text-center">
              <Avatar
                src={conversation.avatarUrl || undefined}
                name={conversation.name}
                size="lg"
                className="w-24 h-24"
              />
              <h3 className="mt-3 text-[19px] font-semibold">{conversation.name}</h3>
              <p className="text-[12.5px] text-zinc-400 mt-0.5">
                {conversation.description ||
                  conversation.otherUser?.bio ||
                  statusSubtitle}
              </p>
              {chatStartedIso && (
                <p className="text-[11px] text-zinc-500 mt-1">
                  Started {formatStartedDate(chatStartedIso)}
                </p>
              )}
            </div>

            {isGroupLike && onStartGroupCall && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowInfo(false);
                      onStartGroupCall(conversation, false);
                    }}
                    className="rounded-2xl bg-[#25d366]/14 border border-[#25d366]/30 hover:bg-[#25d366]/22 py-3 px-3 flex items-center justify-center gap-2 text-[13px] font-semibold text-[#6ef7a2] transition-all active:scale-95"
                  >
                    <Phone className="w-4 h-4" />
                    <span>Group Voice Call</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowInfo(false);
                      onStartGroupCall(conversation, true);
                    }}
                    className="rounded-2xl bg-sky-500/14 border border-sky-400/30 hover:bg-sky-500/22 py-3 px-3 flex items-center justify-center gap-2 text-[13px] font-semibold text-sky-300 transition-all active:scale-95"
                  >
                    <Video className="w-4 h-4" />
                    <span>Group Video Call</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const link = buildCallLink(conversation.id, true, conversation.name);
                    try {
                      await navigator.clipboard.writeText(link);
                      onNotify('Call link copied — paste it in any chat');
                    } catch {
                      setText(link);
                      setShowInfo(false);
                      onNotify('Call link placed in message box');
                    }
                  }}
                  className="w-full rounded-2xl bg-white/[0.06] border border-white/[0.1] hover:bg-white/[0.1] py-2.5 px-3 flex items-center justify-center gap-2 text-[12.5px] font-medium text-zinc-200 transition-all active:scale-[0.99]"
                >
                  <Link2 className="w-3.5 h-3.5 text-[#25d366]" />
                  <span>Copy shareable call link</span>
                </button>
              </div>
            )}

            {/* Quick actions: Mute | Lock | Clear chat | Report */}
            <div className={`grid gap-2 ${onToggleLock ? 'grid-cols-4' : 'grid-cols-3'}`}>
              <button
                type="button"
                onClick={async () => {
                  await api.updateChatSettings(conversation.id, {
                    isMuted: !conversation.isMuted,
                  });
                  await onRefresh();
                  onNotify(conversation.isMuted ? 'Unmuted' : 'Muted');
                }}
                className="rounded-2xl bg-[#181918] border border-white/[0.06] py-3 flex flex-col items-center justify-center gap-1 text-[11.5px] min-h-[44px]"
              >
                {conversation.isMuted ? (
                  <Bell className="w-4.5 h-4.5 text-[#25d366]" />
                ) : (
                  <BellOff className="w-4.5 h-4.5 text-zinc-300" />
                )}
                <span>{conversation.isMuted ? 'Unmute' : 'Mute'}</span>
              </button>
              {onToggleLock && (
                <button
                  type="button"
                  onClick={() => onToggleLock()}
                  className={`rounded-2xl border py-3 flex flex-col items-center justify-center gap-1 text-[11.5px] min-h-[44px] transition-colors ${
                    isLocked
                      ? 'bg-[#25d366]/15 border-[#25d366]/45 text-[#4ade80]'
                      : 'bg-[#181918] border-white/[0.06] text-zinc-200 hover:bg-white/[0.06]'
                  }`}
                >
                  {isLocked ? (
                    <Unlock className="w-4.5 h-4.5 text-[#4ade80]" />
                  ) : (
                    <Lock className="w-4.5 h-4.5 text-zinc-300" />
                  )}
                  <span>{isLocked ? 'Unlock' : 'Lock'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmClearChat((v) => !v)}
                className="rounded-2xl bg-[#181918] border border-white/[0.06] py-3 flex flex-col items-center justify-center gap-1 text-[11.5px] text-amber-300 hover:bg-amber-500/10 transition-colors min-h-[44px]"
              >
                <Eraser className="w-4.5 h-4.5" />
                <span>Clear</span>
              </button>
              <button
                type="button"
                onClick={handleReport}
                className="rounded-2xl bg-[#181918] border border-white/[0.06] py-3 flex flex-col items-center justify-center gap-1 text-[11.5px] text-amber-300 min-h-[44px]"
              >
                <ShieldAlert className="w-4.5 h-4.5" />
                <span>Report</span>
              </button>
            </div>

            {confirmClearChat && onClearChat && (
              <div className="rounded-2xl bg-[#181918] border border-amber-500/30 p-3 space-y-2">
                <p className="text-[12.5px] text-zinc-200 text-center">
                  Clear all messages in this chat from your account and device?
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmClearChat(false)}
                    className="flex-1 h-9 rounded-full bg-white/[0.08] text-[12.5px] text-zinc-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onClearChat();
                      setConfirmClearChat(false);
                      setShowInfo(false);
                    }}
                    className="flex-1 h-9 rounded-full bg-amber-500 text-[#0c0d0c] font-semibold text-[12.5px]"
                  >
                    Clear chat
                  </button>
                </div>
              </div>
            )}

            {/* Disappearing Messages */}
            <div className="rounded-2xl bg-[#181918] border border-white/[0.06] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-zinc-300">
                  <Timer className="w-4 h-4 text-[#25d366]" />
                  <span>Disappearing messages</span>
                </div>
                <span className="text-[11px] text-zinc-400">
                  {conversation.disappearingSeconds
                    ? DISAPPEAR_OPTIONS.find((o) => o.seconds === conversation.disappearingSeconds)?.label ||
                      'On'
                    : 'Off'}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {DISAPPEAR_OPTIONS.map((opt) => {
                  const active = (conversation.disappearingSeconds ?? null) === opt.seconds;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={isGroupLike && !isAdmin}
                      onClick={async () => {
                        try {
                          await api.updateConversation(conversation.id, {
                            disappearingSeconds: opt.seconds,
                          });
                          await onRefresh();
                          onNotify(
                            opt.seconds
                              ? `Disappearing messages set to ${opt.label}`
                              : 'Disappearing messages turned off'
                          );
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Could not update timer');
                        }
                      }}
                      className={`h-8 rounded-xl text-[12px] font-medium border transition-colors disabled:opacity-50 ${
                        active
                          ? 'bg-[#25d366]/15 border-[#25d366] text-[#25d366]'
                          : 'bg-white/[0.04] border-white/[0.06] text-zinc-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Assign Chat Folder */}
            <div className="rounded-2xl bg-[#181918] border border-white/[0.06] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-zinc-300">
                  <Folder className="w-4 h-4 text-[#25d366]" />
                  <span>Chat folder</span>
                </div>
                <span className="text-[11px] text-zinc-400">
                  {conversation.folder || 'None'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await api.updateChatSettings(conversation.id, { folder: null });
                    await onRefresh();
                    onNotify('Removed from folder');
                  }}
                  className={`px-3 py-1 rounded-full text-[12px] border ${
                    !conversation.folder
                      ? 'bg-[#25d366]/15 border-[#25d366] text-[#25d366]'
                      : 'bg-white/[0.04] border-white/[0.08] text-zinc-300'
                  }`}
                >
                  None
                </button>
                {customFilters.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={async () => {
                      await api.updateChatSettings(conversation.id, { folder: f });
                      await onRefresh();
                      onNotify(`Assigned to ${f}`);
                    }}
                    className={`px-3 py-1 rounded-full text-[12px] border ${
                      conversation.folder === f
                        ? 'bg-[#25d366]/15 border-[#25d366] text-[#25d366]'
                        : 'bg-white/[0.04] border-white/[0.08] text-zinc-300'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const clean = newFolderInput.trim();
                  if (!clean) return;
                  onCreateFolder?.(clean);
                  await api.updateChatSettings(conversation.id, { folder: clean });
                  await onRefresh();
                  setNewFolderInput('');
                  onNotify(`Moved to ${clean}`);
                }}
                className="flex gap-2 pt-1"
              >
                <input
                  type="text"
                  value={newFolderInput}
                  onChange={(e) => setNewFolderInput(e.target.value)}
                  maxLength={24}
                  placeholder="New folder name…"
                  className="flex-1 h-8 px-3 rounded-xl bg-white/[0.05] border border-white/[0.08] text-[12px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
                />
                <button
                  type="submit"
                  className="px-3 h-8 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-[12px] font-medium"
                >
                  Assign
                </button>
              </form>
            </div>

            {/* Shared Media, Files, Links & Starred */}
            <div className="rounded-2xl bg-[#181918] border border-white/[0.06] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-semibold text-zinc-300">
                  Shared media & starred
                </p>
              </div>
              <div className="grid grid-cols-4 gap-1 bg-black/25 p-1 rounded-xl">
                {(
                  [
                    ['media', `Media (${sharedMediaItems.length})`],
                    ['files', `Files (${sharedFileItems.length})`],
                    ['links', `Links (${sharedLinkItems.length})`],
                    ['starred', `Starred (${starredChatMessages.length})`],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setInfoGalleryTab(tab)}
                    className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors truncate px-1 ${
                      infoGalleryTab === tab
                        ? 'bg-[#25d366] text-[#09120b]'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {infoGalleryTab === 'media' && (
                sharedMediaItems.length === 0 ? (
                  <p className="text-[12px] text-zinc-500 text-center py-3">
                    No photos or videos shared yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5 max-h-56 overflow-y-auto no-scrollbar">
                    {sharedMediaItems.slice(0, 24).map((m) => (
                      <div key={m.id} className="aspect-square rounded-xl overflow-hidden bg-black/40">
                        <LocalMedia
                          mediaUrl={m.mediaUrl!}
                          mediaType={m.type === 'video' ? 'video' : 'image'}
                          fileName={m.mediaName || m.body}
                          mime={m.mediaMime}
                          onOpenViewer={onOpenMedia}
                        />
                      </div>
                    ))}
                  </div>
                )
              )}

              {infoGalleryTab === 'files' && (
                sharedFileItems.length === 0 ? (
                  <p className="text-[12px] text-zinc-500 text-center py-3">
                    No documents shared yet.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto no-scrollbar">
                    {sharedFileItems.map((m) => (
                      <LocalFileAttachment
                        key={m.id}
                        mediaUrl={m.mediaUrl!}
                        fileName={m.mediaName || m.body}
                        onNotify={onNotify}
                      />
                    ))}
                  </div>
                )
              )}

              {infoGalleryTab === 'links' && (
                sharedLinkItems.length === 0 ? (
                  <p className="text-[12px] text-zinc-500 text-center py-3">
                    No links shared yet.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto no-scrollbar">
                    {sharedLinkItems.map((lk, idx) => (
                      <a
                        key={`${lk.msgId}-${idx}`}
                        href={lk.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          if (Capacitor.isNativePlatform()) {
                            e.preventDefault();
                            void openAnyLink(lk.url).then((ok) => {
                              if (!ok) onNotify?.('Could not open link');
                            });
                          }
                        }}
                        className="flex items-center justify-between gap-2 p-2 rounded-xl bg-black/25 hover:bg-black/40 text-[12px] text-[#25d366] no-underline"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Link2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{lk.url}</span>
                        </span>
                        <ExternalLink className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      </a>
                    ))}
                  </div>
                )
              )}

              {infoGalleryTab === 'starred' && (
                starredChatMessages.length === 0 ? (
                  <p className="text-[12px] text-zinc-500 text-center py-3">
                    No starred messages in this chat.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto no-scrollbar">
                    {starredChatMessages.map((m) => (
                      <div
                        key={m.id}
                        className="p-2.5 rounded-xl bg-black/25 space-y-0.5 text-[12px]"
                      >
                        <div className="flex items-center justify-between text-zinc-400 text-[10.5px]">
                          <span className="text-[#25d366] font-medium">{m.senderName}</span>
                          <span>{new Date(m.createdAt).toLocaleDateString()}</span>
                        </div>
                        <p className="text-zinc-100 line-clamp-2">
                          {m.type === 'text' ? getDisplayBody(m) : m.mediaName || `[${m.type}]`}
                        </p>
                      </div>
                    ))}
                  </div>
                )
              )}
            </div>

            {/* Wallpaper selector (presets + custom image/video) */}
            <div className="rounded-2xl bg-[#181918] border border-white/[0.06] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[12px] font-semibold text-zinc-400">
                  Chat background
                </p>
                {customBg && (
                  <button
                    type="button"
                    onClick={() => {
                      saveChatBackground(conversation.id, null);
                      setCustomBg(null);
                      onNotify('Custom chat background removed');
                    }}
                    className="text-[11px] text-rose-400 hover:underline"
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="grid grid-cols-4 gap-2">
                {WALLPAPERS.map((wp) => (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() => {
                      selectWallpaper(wp.id);
                      saveChatBackground(conversation.id, null);
                      setCustomBg(null);
                    }}
                    className={`rounded-xl p-2 text-[11px] border transition-colors ${
                      !customBg && wallpaper === wp.id
                        ? 'border-[#25d366] bg-[#25d366]/10 text-white'
                        : 'border-white/[0.08] text-zinc-400'
                    }`}
                  >
                    <div className={`w-full h-6 rounded-lg mb-1 ${wp.className} border border-white/[0.1]`} />
                    {wp.label}
                  </button>
                ))}
              </div>

              <input
                ref={wpFileRef}
                type="file"
                accept="image/*,video/*,.mp4,.webm,.mov,.m4v,.3gp,.mkv,.ogv"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  e.target.value = '';
                  const isVid = isVideoFile(file);
                  if (isVid && file.size > 60 * 1024 * 1024) {
                    onNotify('Background video must be under 60 MB.');
                    return;
                  }
                  try {
                    const mediaId = `chat-wp-${conversation.id}-${createLocalMediaId()}`;
                    if (isVid) {
                      const mime =
                        file.type && file.type.startsWith('video/')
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
                      dim: customBg?.dim ?? 0.4,
                    };
                    saveChatBackground(conversation.id, cfg);
                    setCustomBg(cfg);
                    onNotify(isVid ? 'Video chat background set' : 'Photo chat background set');
                  } catch {
                    onNotify('Could not set chat background');
                  }
                }}
              />

              <button
                type="button"
                onClick={() => wpFileRef.current?.click()}
                className="w-full h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium text-white flex items-center justify-center gap-1.5 transition-colors"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#25d366]" />
                Use custom photo or video
              </button>

              {customBg && (
                <label className="block text-[11.5px] text-zinc-400">
                  <div className="flex justify-between mb-1">
                    <span>Background dim</span>
                    <span className="tabular-nums text-zinc-200">
                      {Math.round(customBg.dim * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.85}
                    step={0.05}
                    value={customBg.dim}
                    onChange={(e) => {
                      const next = { ...customBg, dim: Number(e.target.value) };
                      setCustomBg(next);
                      saveChatBackground(conversation.id, next);
                    }}
                    className="w-full accent-[#25d366]"
                  />
                </label>
              )}
            </div>

            {/* Per-chat Theme & Notification Tone */}
            <div className="rounded-2xl bg-[#181918] border border-white/[0.06] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 text-[#25d366]" />
                  <p className="text-[13px] font-medium">Chat theme</p>
                </div>
                {chatTheme && (
                  <button
                    type="button"
                    onClick={() => {
                      setChatTheme(null);
                      saveChatTheme(conversation.id, null);
                      api.updatePreferences({ chatThemes: collectAllChatThemes() }).catch(() => {});
                      onNotify('Chat theme reset to global');
                    }}
                    className="inline-flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-white"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] text-zinc-400">Accent color</p>
                <div className="flex items-center flex-wrap gap-2">
                  {ACCENT_PRESETS.slice(0, 6).map((p) => {
                    const active = chatTheme?.accentColor === p.color;
                    return (
                      <button
                        key={p.color}
                        type="button"
                        title={p.label}
                        onClick={() => {
                          const next = { ...(chatTheme || {}), accentColor: p.color };
                          setChatTheme(next);
                          saveChatTheme(conversation.id, next);
                          api.updatePreferences({ chatThemes: collectAllChatThemes() }).catch(() => {});
                        }}
                        className={`w-6 h-6 rounded-full ${
                          active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#181918]' : ''
                        }`}
                        style={{ backgroundColor: p.color }}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] text-zinc-400">Bubble color</p>
                <div className="flex items-center flex-wrap gap-2">
                  {BUBBLE_PRESETS.map((p) => {
                    const active = chatTheme?.bubbleColor === p.color;
                    return (
                      <button
                        key={p.color}
                        type="button"
                        title={p.label}
                        onClick={() => {
                          const next = { ...(chatTheme || {}), bubbleColor: p.color };
                          setChatTheme(next);
                          saveChatTheme(conversation.id, next);
                          api.updatePreferences({ chatThemes: collectAllChatThemes() }).catch(() => {});
                        }}
                        className={`w-6 h-6 rounded-full border border-white/15 ${
                          active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#181918]' : ''
                        }`}
                        style={{ backgroundColor: p.color }}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] font-medium text-zinc-200">Alert tone</p>
                  <button
                    type="button"
                    onClick={() => playNotificationTone(chatTone, conversation.id)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#25d366]"
                  >
                    <Play className="w-3 h-3" /> Preview
                  </button>
                </div>
                <select
                  value={chatTone || 'default'}
                  onChange={(e) => {
                    const val = e.target.value;
                    const next = val === 'default' ? null : (val as NotificationToneId);
                    setChatTone(next);
                    saveChatNotificationTone(conversation.id, next);
                    playNotificationTone(next, conversation.id);
                    onNotify(next ? `Chat tone set to ${val}` : 'Using default alert tone');
                  }}
                  className="w-full h-9 px-2.5 rounded-xl bg-[#232523] border border-white/[0.08] text-[12.5px] text-white focus:outline-none focus:border-[#25d366]"
                >
                  <option value="default">Default (from Settings)</option>
                  {NOTIFICATION_TONES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Invite code & QR */}
            {conversation.inviteCode && (
              <div className="rounded-2xl bg-[#181918] border border-white/[0.06] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11.5px] text-zinc-400">Invite code</p>
                    <p className="text-[14px] font-mono text-[#25d366] truncate">
                      {conversation.inviteCode}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowGroupQr(true)}
                      className="px-3 py-1.5 rounded-full bg-[#25d366]/18 border border-[#25d366]/35 text-[#25d366] text-[12px] font-semibold flex items-center gap-1"
                    >
                      <QrCode className="w-3.5 h-3.5" /> QR
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(conversation.inviteCode!);
                          onNotify('Invite code copied');
                        } catch {
                          onNotify('Could not copy');
                        }
                      }}
                      className="px-3 py-1.5 rounded-full bg-white/[0.08] text-[12px] flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Members management for groups */}
            {isGroupLike && (
              <div className="rounded-2xl bg-[#181918] border border-white/[0.06] p-3.5 space-y-3">
                <p className="text-[12px] font-semibold text-zinc-400">
                  Members ({members.length})
                </p>

                {isAdmin && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 bg-white/[0.05] rounded-xl px-3 h-10 border border-white/[0.06]">
                      <UserPlus className="w-4 h-4 text-zinc-400" />
                      <input
                        type="text"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Add member by name or @username"
                        className="flex-1 bg-transparent text-[13px] focus:outline-none"
                      />
                    </div>
                    {memberResults.map((u) => (
                      <div
                        key={u.id}
                        className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-white/[0.04]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar src={u.avatarUrl || undefined} name={u.displayName} size="sm" />
                          <span className="text-[13px] truncate">{u.displayName}</span>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.addMember(conversation.id, u.id);
                            setMemberSearch('');
                            setMemberResults([]);
                            await loadInfo();
                            await onRefresh();
                            onNotify(`Added ${u.displayName}`);
                          }}
                          className="px-2.5 py-1 rounded-full bg-[#25d366] text-[#09120b] text-[11.5px] font-semibold"
                        >
                          Add
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {loadingInfo ? (
                  <Loader2 className="w-5 h-5 animate-spin text-zinc-400 mx-auto my-4" />
                ) : (
                  <div className="divide-y divide-white/[0.05]">
                    {members.map((m) => (
                      <div
                        key={m.userId}
                        className="flex items-center gap-2.5 py-2.5"
                      >
                        <Avatar
                          src={m.avatarUrl || undefined}
                          name={m.displayName}
                          size="sm"
                          isOnline={m.isOnline}
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-[13.5px] font-medium truncate">
                            {m.displayName}{' '}
                            {m.userId === me.id && (
                              <span className="text-zinc-500 text-[11px]">(You)</span>
                            )}
                          </p>
                          <p className="text-[11px] text-zinc-400 capitalize">
                            {m.status === 'pending' ? 'Pending approval' : m.role}
                          </p>
                        </div>
                        {isAdmin && m.userId !== me.id && (
                          <div className="flex items-center gap-1.5">
                            {m.status === 'pending' ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  await api.updateMember(conversation.id, m.userId, {
                                    status: 'active',
                                  });
                                  await loadInfo();
                                  onNotify(`Approved ${m.displayName}`);
                                }}
                                className="px-2 py-1 rounded-full bg-[#25d366] text-[#09120b] text-[11px] font-semibold"
                              >
                                Approve
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  const nextRole = m.role === 'admin' ? 'member' : 'admin';
                                  await api.updateMember(conversation.id, m.userId, {
                                    role: nextRole,
                                  });
                                  await loadInfo();
                                  onNotify(`Updated role to ${nextRole}`);
                                }}
                                className="px-2 py-1 rounded-full bg-white/[0.08] text-[11px] text-zinc-200"
                              >
                                {m.role === 'admin' ? 'Demote' : 'Make admin'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await api.removeMember(conversation.id, m.userId);
                                await loadInfo();
                                await onRefresh();
                              }}
                              aria-label="Remove member"
                              className="w-7 h-7 rounded-full hover:bg-red-500/20 text-red-400 flex items-center justify-center"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Danger actions */}
            <div className="space-y-2 pb-6">
              {!isGroupLike && conversation.otherUser && (
                <button
                  type="button"
                  onClick={handleBlockOther}
                  className="w-full h-11 rounded-2xl bg-[#181918] hover:bg-red-500/10 border border-white/[0.06] text-red-400 text-[13.5px] font-medium flex items-center justify-center gap-2"
                >
                  <Ban className="w-4 h-4" /> Block {conversation.otherUser.displayName}
                </button>
              )}
              <button
                type="button"
                onClick={handleLeaveOrDelete}
                className="w-full h-11 rounded-2xl bg-red-500/12 hover:bg-red-500/20 border border-red-500/20 text-red-400 text-[13.5px] font-medium flex items-center justify-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                {isGroupLike ? 'Leave group' : 'Delete conversation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule Message Modal */}
      {showScheduleModal && (
        <div
          className="anim-backdrop-fade fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowScheduleModal(false)}
        >
          <div
            className="anim-modal-pop liquid-glass-menu w-full max-w-sm rounded-[26px] p-5 space-y-4 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4.5 h-4.5 text-[#25d366]" />
                <h3 className="text-[15.5px] font-bold">Schedule message</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                className="w-8 h-8 rounded-full bg-white/[0.08] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!text.trim() && (
              <textarea
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Type the message to send later…"
                className="w-full p-3 rounded-2xl bg-white/[0.06] border border-white/[0.1] text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
              />
            )}

            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'In 5 min', offsetMs: 5 * 60 * 1000 },
                { label: 'In 1 hour', offsetMs: 60 * 60 * 1000 },
                { label: 'In 3 hours', offsetMs: 3 * 60 * 60 * 1000 },
                {
                  label: 'Tomorrow 9 AM',
                  date: (() => {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    d.setHours(9, 0, 0, 0);
                    return d;
                  })(),
                },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={scheduleBusy}
                  onClick={() =>
                    void handleConfirmSchedule(
                      preset.date || new Date(Date.now() + (preset.offsetMs || 0))
                    )
                  }
                  className="h-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-[12.5px] font-medium"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="text-[11.5px] text-zinc-400 block">Or pick exact date & time</label>
              <input
                type="datetime-local"
                value={scheduleInput}
                onChange={(e) => setScheduleInput(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#232523] border border-white/[0.1] text-[13px] text-white focus:outline-none focus:border-[#25d366]"
              />
            </div>

            <button
              type="button"
              disabled={scheduleBusy || !scheduleInput}
              onClick={() => void handleConfirmSchedule(new Date(scheduleInput))}
              className="w-full h-10 rounded-full bg-[#25d366] text-[#09120b] font-semibold text-[13.5px] disabled:opacity-50"
            >
              {scheduleBusy ? 'Scheduling…' : 'Schedule send'}
            </button>
          </div>
        </div>
      )}

      {/* Pending Scheduled Messages Drawer */}
      {showScheduledList && (
        <div
          className="anim-backdrop-fade fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowScheduledList(false)}
        >
          <div
            className="anim-modal-pop liquid-glass-menu w-full max-w-sm rounded-[26px] p-5 space-y-3 text-white max-h-[70vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15.5px] font-bold">Scheduled messages</h3>
              <button
                type="button"
                onClick={() => setShowScheduledList(false)}
                className="w-8 h-8 rounded-full bg-white/[0.08] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {scheduledMsgs.length === 0 ? (
              <p className="text-[12.5px] text-zinc-400">No pending scheduled messages.</p>
            ) : (
              <div className="space-y-2">
                {scheduledMsgs.map((sm) => (
                  <div
                    key={sm.id}
                    className="rounded-2xl bg-white/[0.05] border border-white/[0.08] p-3 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] text-white break-words">{sm.body}</p>
                      <p className="text-[11px] text-[#25d366] mt-1">
                        Sends {new Date(sm.sendAt).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.cancelScheduledMessage(sm.id);
                          setScheduledMsgs((prev) => prev.filter((x) => x.id !== sm.id));
                          onNotify('Scheduled message cancelled');
                        } catch {
                          onNotify('Could not cancel message');
                        }
                      }}
                      className="text-[11.5px] text-rose-400 shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Group / Community Invite QR Modal */}
      {showGroupQr && conversation.inviteCode && (
        <QrInviteModal
          title={`${conversation.name} QR`}
          subtitle="Scan to join this conversation instantly."
          shareUrl={`${window.location.origin}/?join=${encodeURIComponent(conversation.inviteCode)}`}
          shareCodeLabel={conversation.inviteCode}
          onClose={() => setShowGroupQr(false)}
          onScannedPayload={() => setShowGroupQr(false)}
          onNotify={onNotify}
        />
      )}

      {/* Link Options Sheet: Open here / Open in browser / Copy link */}
      {activeLink && (
        <LinkActionModal
          url={activeLink.url}
          preview={activeLink.preview}
          onClose={() => setActiveLink(null)}
          onOpenHere={(url, preview) => {
            setActiveLink(null);
            setInAppLink({ url, preview });
          }}
          onNotify={onNotify}
        />
      )}

      {/* In-app Sandboxed Link Viewer */}
      {inAppLink && (
        <InAppLinkViewerModal
          url={inAppLink.url}
          preview={inAppLink.preview}
          onClose={() => setInAppLink(null)}
          onNotify={onNotify}
        />
      )}

      {/* Location Sharing Sheet (Current or Live 15m / 1h / 8h) */}
      {showLocationSheet && (
        <div
          className="fixed inset-0 z-[85] bg-black/65 backdrop-blur-md flex items-end sm:items-center justify-center p-3"
          onClick={() => setShowLocationSheet(false)}
        >
          <div
            className="w-full max-w-[380px] rounded-[28px] bg-[#161916] border border-white/[0.1] p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#25d366]" />
                <h3 className="text-[16px] font-semibold text-white">Share location</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLocationSheet(false)}
                className="w-8 h-8 rounded-full bg-white/[0.08] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => sendLocationChoice(null)}
              className="w-full rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] px-4 py-3 text-left transition-colors"
            >
              <p className="text-[13.5px] font-semibold text-white">Send current location</p>
              <p className="text-[11.5px] text-zinc-400">One-time pinned coordinates</p>
            </button>
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-1">
                Share live location
              </p>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: '15 min', mins: 15 },
                  { label: '1 hour', mins: 60 },
                  { label: '8 hours', mins: 480 },
                ].map((opt) => (
                  <button
                    key={opt.mins}
                    type="button"
                    onClick={() => sendLocationChoice(opt.mins)}
                    className="h-10 rounded-full bg-[#25d366]/16 hover:bg-[#25d366]/25 border border-[#25d366]/30 text-[#6ef7a2] text-[12.5px] font-semibold transition-colors"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Message Reminder Picker Modal */}
      {remindingMsg && (
        <div
          className="fixed inset-0 z-[85] bg-black/65 backdrop-blur-md flex items-end sm:items-center justify-center p-3"
          onClick={() => setRemindingMsg(null)}
        >
          <div
            className="w-full max-w-[380px] rounded-[28px] bg-[#161916] border border-white/[0.1] p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlarmClock className="w-4 h-4 text-[#25d366]" />
                <h3 className="text-[16px] font-semibold text-white">Remind me</h3>
              </div>
              <button
                type="button"
                onClick={() => setRemindingMsg(null)}
                className="w-8 h-8 rounded-full bg-white/[0.08] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-zinc-400 line-clamp-2 bg-white/[0.04] rounded-xl px-3 py-2">
              {getDisplayBody(remindingMsg) || remindingMsg.mediaName || `[${remindingMsg.type}]`}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'In 15 min', ts: () => Date.now() + 15 * 60 * 1000 },
                { label: 'In 1 hour', ts: () => Date.now() + 60 * 60 * 1000 },
                { label: 'In 3 hours', ts: () => Date.now() + 3 * 60 * 60 * 1000 },
                {
                  label: 'Tomorrow 9:00 AM',
                  ts: () => {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    d.setHours(9, 0, 0, 0);
                    return d.getTime();
                  },
                },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    const at = preset.ts();
                    addMessageReminder({
                      conversationId: conversation.id,
                      conversationName: conversation.name,
                      messageId: remindingMsg.id,
                      snippet:
                        getDisplayBody(remindingMsg) ||
                        remindingMsg.mediaName ||
                        `[${remindingMsg.type}]`,
                      remindAt: at,
                    });
                    onNotify(`Reminder set for ${new Date(at).toLocaleString()}`);
                    setRemindingMsg(null);
                  }}
                  className="h-10 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-[12.5px] font-medium text-white transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="space-y-2 pt-1 border-t border-white/[0.06]">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Custom date & time
              </label>
              <div className="flex gap-2">
                <input
                  type="datetime-local"
                  value={remindCustomAt}
                  onChange={(e) => setRemindCustomAt(e.target.value)}
                  className="flex-1 h-10 px-3 rounded-xl bg-white/[0.06] border border-white/[0.1] text-[12.5px] text-white focus:outline-none focus:border-[#25d366]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = Date.parse(remindCustomAt);
                    if (!Number.isFinite(parsed) || parsed <= Date.now()) {
                      onNotify('Pick a future date and time');
                      return;
                    }
                    addMessageReminder({
                      conversationId: conversation.id,
                      conversationName: conversation.name,
                      messageId: remindingMsg.id,
                      snippet:
                        getDisplayBody(remindingMsg) ||
                        remindingMsg.mediaName ||
                        `[${remindingMsg.type}]`,
                      remindAt: parsed,
                    });
                    onNotify(`Reminder set for ${new Date(parsed).toLocaleString()}`);
                    setRemindingMsg(null);
                  }}
                  className="px-4 h-10 rounded-full bg-[#25d366] text-[#07130a] text-[12.5px] font-semibold"
                >
                  Set
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pre-Send Media Preview & Editor (Crop, Highlight, Text, Caption, View-once) */}
      {pendingMedia && pendingMedia.length > 0 && (
        <MediaPreviewModal
          initialItems={pendingMedia}
          recipientName={conversation.name}
          onCancel={closePendingMedia}
          onSend={handleSendPreparedMedia}
          onAddMoreFiles={buildPendingMediaItems}
        />
      )}
    </div>
  );
};
