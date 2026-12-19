import type { ChatMessage, ConversationSummary, DbUser, PollOption, StatusItem } from '../types';
import { serializeStatusSlides } from './statusSlides';

export const DEMO_CHAT_ID = -999001;
export const DEMO_PEER_ID = -999002;
export const DEMO_STATUS_ID = -999003;
export const DEMO_DISMISSED_KEY = 'tz_demo_chat_dismissed';

export function isDemoChatId(id: number | null | undefined): boolean {
  return id === DEMO_CHAT_ID;
}

export function createDemoConversation(me: DbUser): ConversationSummary {
  const now = Date.now();
  return {
    id: DEMO_CHAT_ID,
    type: 'direct',
    name: 'Maya Lin (Demo)',
    description: 'Interactive preview chat — everything stays on this device.',
    avatarUrl: null,
    inviteCode: null,
    requireApproval: false,
    announcementOnly: false,
    communityId: null,
    disappearingSeconds: null,
    role: 'member',
    isPinned: false,
    isArchived: false,
    isMuted: false,
    isFavorite: true,
    folder: null,
    unreadCount: 2,
    otherUser: {
      id: DEMO_PEER_ID,
      username: 'maya_demo',
      displayName: 'Maya Lin (Demo)',
      bio: 'Demo contact so you can preview the TalkZone chat UI.',
      avatarUrl: null,
      isOnline: true,
      lastSeenAt: new Date(now).toISOString(),
    },
    memberCount: 2,
    lastMessage: {
      id: -108,
      senderId: DEMO_PEER_ID,
      senderName: 'Maya Lin (Demo)',
      type: 'text',
      body: 'Try sending a message to see the live typing animation!',
      createdAt: new Date(now - 2 * 60_000).toISOString(),
      isDeletedEveryone: false,
    },
    updatedAt: new Date(now - 2 * 60_000).toISOString(),
    createdAt: new Date(now - 48 * 60_000).toISOString(),
  };
}

export function createDemoMessages(me: DbUser): ChatMessage[] {
  const now = Date.now();
  const at = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

  const pollOptions: PollOption[] = [
    { id: 'opt-1', label: 'Deep Forest gradient', votes: [DEMO_PEER_ID] },
    { id: 'opt-2', label: 'Custom photo / video', votes: [me.id] },
    { id: 'opt-3', label: 'Midnight glass', votes: [] },
  ];

  return [
    {
      id: -101,
      clientMsgId: 'demo-sys-1',
      conversationId: DEMO_CHAT_ID,
      senderId: DEMO_PEER_ID,
      senderName: 'System',
      senderAvatar: null,
      type: 'system',
      body: 'Demo chat preview — messages stay on this device',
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
      createdAt: at(48),
      updatedAt: at(48),
    },
    {
      id: -102,
      clientMsgId: 'demo-2',
      conversationId: DEMO_CHAT_ID,
      senderId: DEMO_PEER_ID,
      senderName: 'Maya Lin (Demo)',
      senderAvatar: null,
      type: 'text',
      body: 'Hey! Welcome to TalkZone 👋 This demo chat lets you explore the message bubbles, reactions, polls, and frosted composer bar.',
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
      createdAt: at(45),
      updatedAt: at(45),
    },
    {
      id: -103,
      clientMsgId: 'demo-3',
      conversationId: DEMO_CHAT_ID,
      senderId: me.id,
      senderName: me.displayName,
      senderAvatar: me.avatarUrl,
      type: 'text',
      body: 'This transparent bottom bar and green bubble contrast look clean.',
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
      reactions: [{ emoji: '❤️', count: 1, userIds: [DEMO_PEER_ID] }],
      expiresAt: null,
      createdAt: at(41),
      updatedAt: at(41),
      status: 'read',
    },
    {
      id: -104,
      clientMsgId: 'demo-4',
      conversationId: DEMO_CHAT_ID,
      senderId: DEMO_PEER_ID,
      senderName: 'Maya Lin (Demo)',
      senderAvatar: null,
      type: 'text',
      body: 'Right? Tap the info icon at the top right to try a custom photo or video background behind these bubbles.',
      mediaUrl: null,
      mediaName: null,
      mediaMime: null,
      replyToId: -103,
      forwardedFromId: null,
      metadata: null,
      isEdited: false,
      isDeletedEveryone: false,
      isPinned: true,
      isStarred: true,
      reactions: [{ emoji: '🔥', count: 1, userIds: [me.id] }],
      expiresAt: null,
      createdAt: at(36),
      updatedAt: at(36),
    },
    {
      id: -105,
      clientMsgId: 'demo-5',
      conversationId: DEMO_CHAT_ID,
      senderId: me.id,
      senderName: me.displayName,
      senderAvatar: me.avatarUrl,
      type: 'poll',
      body: 'Which chat background style should we try?',
      mediaUrl: null,
      mediaName: null,
      mediaMime: null,
      replyToId: null,
      forwardedFromId: null,
      metadata: { options: pollOptions },
      isEdited: false,
      isDeletedEveryone: false,
      isPinned: false,
      isStarred: false,
      reactions: [],
      expiresAt: null,
      createdAt: at(22),
      updatedAt: at(22),
      status: 'read',
    },
    {
      id: -106,
      clientMsgId: 'demo-6',
      conversationId: DEMO_CHAT_ID,
      senderId: DEMO_PEER_ID,
      senderName: 'Maya Lin (Demo)',
      senderAvatar: null,
      type: 'location',
      body: 'Shared location (50.1109, 8.6821)',
      mediaUrl: null,
      mediaName: null,
      mediaMime: null,
      replyToId: null,
      forwardedFromId: null,
      metadata: { lat: 50.1109, lng: 8.6821 },
      isEdited: false,
      isDeletedEveryone: false,
      isPinned: false,
      isStarred: false,
      reactions: [],
      expiresAt: null,
      createdAt: at(14),
      updatedAt: at(14),
    },
    {
      id: -107,
      clientMsgId: 'demo-7',
      conversationId: DEMO_CHAT_ID,
      senderId: me.id,
      senderName: me.displayName,
      senderAvatar: me.avatarUrl,
      type: 'text',
      body: 'Hover or tap any message to reply, react, star, pin, edit, or delete.',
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
      createdAt: at(6),
      updatedAt: at(6),
      status: 'sent',
    },
    {
      id: -1075,
      clientMsgId: 'demo-sticker-1',
      conversationId: DEMO_CHAT_ID,
      senderId: DEMO_PEER_ID,
      senderName: 'Maya Lin (Demo)',
      senderAvatar: null,
      type: 'text',
      body: 'Sticker: Party',
      mediaUrl: null,
      mediaName: null,
      mediaMime: null,
      replyToId: null,
      forwardedFromId: null,
      metadata: {
        isSticker: true,
        kind: 'emoji',
        emoji: '🎉',
        bg: 'linear-gradient(135deg, #eab308, #f97316)',
        label: 'Party',
        soundPreset: 'pop',
        hasSound: true,
      },
      isEdited: false,
      isDeletedEveryone: false,
      isPinned: false,
      isStarred: false,
      reactions: [],
      expiresAt: null,
      createdAt: at(4),
      updatedAt: at(4),
    },
    {
      id: -108,
      clientMsgId: 'demo-8',
      conversationId: DEMO_CHAT_ID,
      senderId: DEMO_PEER_ID,
      senderName: 'Maya Lin (Demo)',
      senderAvatar: null,
      type: 'text',
      body: 'Tap any message for the mini menu, pull sideways to reply, or hold for emojis!',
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
      createdAt: at(2),
      updatedAt: at(2),
    },
  ];
}

const DEMO_REPLIES = [
  'Got it! Notice how smooth the frosted composer bar stays over scrolling messages.',
  'Looks great! You can also attach a photo or video from this device to preview media bubbles.',
  'Nice! Tap the ℹ️ icon above anytime to swap the chat background or dim level.',
  'You can vote in the poll above, react with emojis, or pin/star messages right here.',
];

let replyCounter = 0;

export function getDemoAutoReply(userText: string): string {
  const lower = userText.toLowerCase();
  if (lower.includes('background') || lower.includes('wallpaper')) {
    return 'Tap the info icon in the top-right corner, then choose "Use custom photo or video" to test a live background.';
  }
  if (lower.includes('hi') || lower.includes('hello') || lower.includes('hey')) {
    return 'Hey there! Welcome to the TalkZone chat preview. Feel free to test replies, reactions, polls, and custom backgrounds.';
  }
  if (lower.includes('poll')) {
    return 'You can tap any option on the poll card above to toggle your vote, or open the paperclip menu to create a new poll!';
  }
  const reply = DEMO_REPLIES[replyCounter % DEMO_REPLIES.length];
  replyCounter += 1;
  return reply;
}

export function createDemoStatus(): StatusItem {
  const now = Date.now();
  const slides = serializeStatusSlides([
    {
      id: 'demo-st-1',
      type: 'text',
      caption: 'Tap and hold anywhere to pause this status until you release ✨',
      backgroundColor: '#14532d',
      durationMs: 5000,
    },
    {
      id: 'demo-st-2',
      type: 'text',
      caption: 'Add both photos & videos in one post — the line above tracks each slide duration!',
      backgroundColor: '#1e3a8a',
      durationMs: 5000,
    },
    {
      id: 'demo-st-3',
      type: 'text',
      caption: 'Quick tap left or right to jump between slides. Try transparent captions over media too.',
      backgroundColor: '#581c87',
      durationMs: 4500,
    },
  ]);

  return {
    id: DEMO_STATUS_ID,
    userId: DEMO_PEER_ID,
    userName: 'Maya Lin (Demo)',
    userUsername: 'maya_demo',
    userAvatar: null,
    type: 'text',
    content: slides,
    mediaUrl: null,
    backgroundColor: '#14532d',
    caption: null,
    expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
    createdAt: new Date(now - 15 * 60 * 1000).toISOString(),
    viewCount: 12,
    viewedByMe: false,
    myReaction: null,
  };
}
