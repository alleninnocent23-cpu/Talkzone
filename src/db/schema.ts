import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    username: text('username').unique(),
    displayName: text('display_name').notNull(),
    phone: text('phone'),
    bio: text('bio').notNull().default('Available on VibeChat'),
    avatarUrl: text('avatar_url'),
    isOnline: boolean('is_online').notNull().default(false),
    lastSeenAt: timestamp('last_seen_at').defaultNow(),
    privacyLastSeen: text('privacy_last_seen').notNull().default('everyone'), // everyone | contacts | nobody
    privacyPhoto: text('privacy_photo').notNull().default('everyone'),
    privacyAbout: text('privacy_about').notNull().default('everyone'),
    readReceipts: boolean('read_receipts').notNull().default(true),
    appLockHash: text('app_lock_hash'),
    publicKeyJwk: text('public_key_jwk'),
    theme: text('theme').notNull().default('dark'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_username_idx').on(table.username),
    index('users_email_idx').on(table.email),
  ]
);

export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    type: text('type').notNull().default('direct'), // direct | group | channel | community
    name: text('name'),
    description: text('description'),
    avatarUrl: text('avatar_url'),
    inviteCode: text('invite_code').unique(),
    requireApproval: boolean('require_approval').notNull().default(false),
    announcementOnly: boolean('announcement_only').notNull().default(false),
    communityId: integer('community_id'),
    disappearingSeconds: integer('disappearing_seconds'),
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_type_idx').on(table.type),
    index('conversations_community_idx').on(table.communityId),
  ]
);

export const conversationMembers = pgTable(
  'conversation_members',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'), // owner | admin | member
    status: text('status').notNull().default('active'), // active | pending
    isPinned: boolean('is_pinned').notNull().default(false),
    isArchived: boolean('is_archived').notNull().default(false),
    isMuted: boolean('is_muted').notNull().default(false),
    isFavorite: boolean('is_favorite').notNull().default(false),
    folder: text('folder'),
    unreadCount: integer('unread_count').notNull().default(0),
    clearedAt: timestamp('cleared_at'),
    lastReadAt: timestamp('last_read_at'),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('conv_member_unique_idx').on(table.conversationId, table.userId),
    index('conv_member_user_idx').on(table.userId),
  ]
);

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    clientMsgId: text('client_msg_id').unique(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: integer('sender_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull().default('text'), // text | image | video | file | audio | location | contact | poll | system
    body: text('body').notNull().default(''),
    mediaUrl: text('media_url'),
    mediaName: text('media_name'),
    mediaMime: text('media_mime'),
    replyToId: integer('reply_to_id'),
    forwardedFromId: integer('forwarded_from_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
    isEdited: boolean('is_edited').notNull().default(false),
    isDeletedEveryone: boolean('is_deleted_everyone').notNull().default(false),
    isPinned: boolean('is_pinned').notNull().default(false),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('messages_conv_created_idx').on(table.conversationId, table.createdAt),
  ]
);

export const messageDeletions = pgTable(
  'message_deletions',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('msg_del_unique_idx').on(table.messageId, table.userId)]
);

export const messageReactions = pgTable(
  'message_reactions',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('msg_react_unique_idx').on(table.messageId, table.userId)]
);

export const starredMessages = pgTable(
  'starred_messages',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('star_msg_unique_idx').on(table.messageId, table.userId)]
);

export const statuses = pgTable(
  'statuses',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull().default('text'), // text | image | video
    content: text('content').notNull().default(''),
    mediaUrl: text('media_url'),
    backgroundColor: text('background_color').default('#14532d'),
    caption: text('caption'),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('statuses_expires_idx').on(table.expiresAt)]
);

export const statusViews = pgTable(
  'status_views',
  {
    id: serial('id').primaryKey(),
    statusId: integer('status_id')
      .references(() => statuses.id, { onDelete: 'cascade' })
      .notNull(),
    viewerId: integer('viewer_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    reaction: text('reaction'),
    viewedAt: timestamp('viewed_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('status_view_unique_idx').on(table.statusId, table.viewerId)]
);

export const callLogs = pgTable(
  'call_logs',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    callerId: integer('caller_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    calleeId: integer('callee_id').references(() => users.id, { onDelete: 'set null' }),
    isVideo: boolean('is_video').notNull().default(false),
    status: text('status').notNull().default('ringing'), // ringing | answered | missed | rejected | ended
    durationSeconds: integer('duration_seconds').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('call_logs_caller_idx').on(table.callerId)]
);

export const blockedUsers = pgTable(
  'blocked_users',
  {
    id: serial('id').primaryKey(),
    blockerId: integer('blocker_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    blockedId: integer('blocked_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('blocked_unique_idx').on(table.blockerId, table.blockedId)]
);

export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  reporterId: integer('reporter_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  targetUserId: integer('target_user_id').references(() => users.id, { onDelete: 'set null' }),
  conversationId: integer('conversation_id').references(() => conversations.id, {
    onDelete: 'set null',
  }),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deviceLabel: text('device_label').notNull(),
    lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('sessions_user_idx').on(table.userId)]
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('push_sub_user_endpoint_idx').on(table.userId, table.endpoint),
    index('push_sub_user_idx').on(table.userId),
  ]
);

export const appConfig = pgTable('app_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const scheduledMessages = pgTable(
  'scheduled_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: integer('sender_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull().default('text'),
    body: text('body').notNull().default(''),
    metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
    sendAt: timestamp('send_at').notNull(),
    status: text('status').notNull().default('pending'), // pending | sent | cancelled | failed
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('scheduled_msgs_due_idx').on(table.status, table.sendAt),
    index('scheduled_msgs_conv_idx').on(table.conversationId, table.senderId),
  ]
);
