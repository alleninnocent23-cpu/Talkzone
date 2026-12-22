export type PrivacyLevel = 'everyone' | 'contacts' | 'nobody';
export type ThemeMode = 'dark' | 'light';
export type ConversationType = 'direct' | 'group' | 'channel' | 'community';
export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'file'
  | 'audio'
  | 'location'
  | 'contact'
  | 'poll'
  | 'event'
  | 'system';

export interface EventRsvps {
  going: number[];
  maybe: number[];
  cantGo: number[];
}

export interface EventDetails {
  title: string;
  date: string;
  time?: string;
  location?: string;
  description?: string;
  organizerName?: string;
  rsvps: EventRsvps;
}

export interface DiscoverChannelEntry {
  id: number;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  inviteCode: string | null;
  category?: string;
  creatorName?: string | null;
  verified?: boolean;
  latestPostBody?: string | null;
  latestPostAt?: string | null;
  followerCount: number;
  isFollowing: boolean;
  isOwner?: boolean;
}

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  username: string | null;
  displayName: string;
  phone: string | null;
  bio: string;
  avatarUrl: string | null;
  isOnline: boolean;
  lastSeenAt: string | null;
  privacyLastSeen: PrivacyLevel;
  privacyPhoto: PrivacyLevel;
  privacyAbout: PrivacyLevel;
  readReceipts: boolean;
  hasAppLock: boolean;
  publicKeyJwk: string | null;
  theme: ThemeMode;
  createdAt?: string;
}

export interface PublicUser {
  id: number;
  username: string | null;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  isOnline: boolean;
  lastSeenAt: string | null;
  publicKeyJwk?: string | null;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  userIds: number[];
}

export interface PollOption {
  id: string;
  label: string;
  votes: number[];
}

export interface ChatMessage {
  id: number;
  clientMsgId: string | null;
  conversationId: number;
  senderId: number;
  senderName: string;
  senderAvatar: string | null;
  type: MessageType;
  body: string;
  mediaUrl: string | null;
  mediaName: string | null;
  mediaMime: string | null;
  replyToId: number | null;
  forwardedFromId: number | null;
  metadata: Record<string, unknown> | null;
  isEdited: boolean;
  isDeletedEveryone: boolean;
  isPinned: boolean;
  isStarred: boolean;
  reactions: ReactionSummary[];
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  status?: 'pending' | 'sent' | 'read';
}

export interface ConversationMemberInfo {
  userId: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  bio: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'pending';
  isOnline: boolean;
  lastSeenAt: string | null;
}

export interface ConversationSummary {
  id: number;
  type: ConversationType;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  inviteCode: string | null;
  requireApproval: boolean;
  announcementOnly: boolean;
  communityId: number | null;
  disappearingSeconds: number | null;
  role: 'owner' | 'admin' | 'member';
  isPinned: boolean;
  isArchived: boolean;
  isMuted: boolean;
  isFavorite: boolean;
  folder: string | null;
  unreadCount: number;
  otherUser: PublicUser | null;
  memberCount: number;
  lastMessage: {
    id: number;
    senderId: number;
    senderName: string;
    type: MessageType;
    body: string;
    metadata?: Record<string, unknown> | null;
    forwardedFromId?: number | null;
    createdAt: string;
    isDeletedEveryone: boolean;
  } | null;
  updatedAt: string;
  createdAt?: string;
}

export interface StarredMessageEntry {
  id: number;
  conversationId: number;
  conversationName: string;
  conversationType: ConversationType;
  otherPublicKeyJwk: string | null;
  senderId: number;
  senderName: string;
  type: MessageType;
  body: string;
  mediaUrl: string | null;
  mediaName: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  starredAt: string;
}

export interface StatusItem {
  id: number;
  userId: number;
  userName: string;
  userUsername: string | null;
  userAvatar: string | null;
  type: 'text' | 'image' | 'video';
  content: string;
  mediaUrl: string | null;
  backgroundColor: string | null;
  caption: string | null;
  expiresAt: string;
  createdAt: string;
  viewCount: number;
  viewedByMe: boolean;
  myReaction: string | null;
  viewers?: Array<{
    viewerId: number;
    displayName: string;
    avatarUrl: string | null;
    reaction: string | null;
    viewedAt: string;
  }>;
}

export interface CallLogEntry {
  id: number;
  conversationId: number | null;
  callerId: number;
  calleeId: number | null;
  direction: 'incoming' | 'outgoing' | 'missed';
  otherName: string;
  otherAvatar: string | null;
  otherUserId: number | null;
  isVideo: boolean;
  status: string;
  durationSeconds: number;
  createdAt: string;
}

export interface SessionEntry {
  id: number;
  deviceLabel: string;
  lastActiveAt: string;
  createdAt: string;
}

// Keep legacy type alias clean for any helper references
export interface UserProfile {
  name: string;
  phone: string;
  about: string;
  avatar: string;
}
