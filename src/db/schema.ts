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
    requireMessageApproval: boolean('require_message_approval').notNull().default(false),
    readReceipts: boolean('read_receipts').notNull().default(true),
    appLockHash: text('app_lock_hash'),
    publicKeyJwk: text('public_key_jwk'),
    theme: text('theme').notNull().default('dark'),
    role: text('role').notNull().default('user'), // user | admin
    subscriptionTier: text('subscription_tier').notNull().default('free'), // free | plus | pro
    subscriptionStatus: text('subscription_status').notNull().default('active'), // active | cancelled | expired
    subscriptionExpiresAt: timestamp('subscription_expires_at'),
    subscriptionCancelAtPeriodEnd: boolean('subscription_cancel_at_period_end').notNull().default(false),
    equippedBadgeId: text('equipped_badge_id'),
    equippedFrameId: text('equipped_frame_id'),
    equippedEffectId: text('equipped_effect_id'),
    equippedThemeId: text('equipped_theme_id'),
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
    requestStatus: text('request_status').notNull().default('accepted'), // accepted | pending | declined
    requestedById: integer('requested_by_id').references(() => users.id, { onDelete: 'set null' }),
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

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    tier: text('tier').notNull().default('free'), // free | plus | pro
    status: text('status').notNull().default('active'), // active | cancelled | expired
    provider: text('provider'), // paystack | flutterwave | system
    amountNgn: integer('amount_ngn').notNull().default(0),
    currentPeriodStart: timestamp('current_period_start'),
    currentPeriodEnd: timestamp('current_period_end'),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    cancelledAt: timestamp('cancelled_at'),
    lastTransactionId: integer('last_transaction_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('subscriptions_tier_status_idx').on(table.tier, table.status)]
);

export const storeItems = pgTable(
  'store_items',
  {
    id: text('id').primaryKey(),
    category: text('category').notNull(), // sticker_pack | animated_reaction | theme | wallpaper | profile_frame | profile_effect | profile_badge
    title: text('title').notNull(),
    description: text('description').notNull(),
    priceNgn: integer('price_ngn').notNull(),
    includedInTier: text('included_in_tier'), // null | plus | pro
    previewConfig: jsonb('preview_config').$type<Record<string, unknown>>().notNull(),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('store_items_category_idx').on(table.category, table.active)]
);

export const userEntitlements = pgTable(
  'user_entitlements',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    itemId: text('item_id')
      .references(() => storeItems.id, { onDelete: 'cascade' })
      .notNull(),
    source: text('source').notNull().default('purchase'), // purchase | admin_grant
    transactionId: integer('transaction_id'),
    grantedAt: timestamp('granted_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_entitlement_unique_idx').on(table.userId, table.itemId),
    index('user_entitlement_user_idx').on(table.userId),
  ]
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: serial('id').primaryKey(),
    reference: text('reference').notNull().unique(),
    provider: text('provider').notNull(), // paystack | flutterwave
    providerTxId: text('provider_tx_id'),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    purpose: text('purpose').notNull(), // subscription | store_item | business_plan
    targetId: text('target_id').notNull(),
    amountNgn: integer('amount_ngn').notNull(),
    currency: text('currency').notNull().default('NGN'),
    channel: text('channel').notNull().default('card'), // card | bank_transfer | ussd
    status: text('status').notNull().default('pending'), // pending | success | failed | refunded
    failureReason: text('failure_reason'),
    providerPayload: jsonb('provider_payload').$type<Record<string, unknown> | null>(),
    fulfilledAt: timestamp('fulfilled_at'),
    refundedAt: timestamp('refunded_at'),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('payment_tx_user_idx').on(table.userId, table.createdAt),
    index('payment_tx_status_idx').on(table.status, table.createdAt),
  ]
);

export const businessProfiles = pgTable(
  'business_profiles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    businessName: text('business_name').notNull(),
    category: text('category').notNull().default('Retail & Commerce'),
    description: text('description').notNull().default(''),
    address: text('address').notNull().default(''),
    website: text('website').notNull().default(''),
    supportEmail: text('support_email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    businessHours: text('business_hours').notNull().default('Mon–Sat · 9:00 AM – 6:00 PM'),
    planTier: text('plan_tier').notNull().default('none'), // none | starter | growth
    planStatus: text('plan_status').notNull().default('inactive'), // inactive | active | cancelled | expired
    planExpiresAt: timestamp('plan_expires_at'),
    verificationStatus: text('verification_status').notNull().default('unverified'), // unverified | pending | verified | rejected
    verificationNote: text('verification_note'),
    greetingMessage: text('greeting_message').notNull().default(''),
    awayMessage: text('away_message').notNull().default(''),
    quickReplies: jsonb('quick_replies')
      .$type<Array<{ id: string; shortcut: string; text: string }>>()
      .notNull()
      .default([]),
    announcementText: text('announcement_text').notNull().default(''),
    announcementUpdatedAt: timestamp('announcement_updated_at'),
    accentColor: text('accent_color').notNull().default('#25d366'),
    profileViews: integer('profile_views').notNull().default(0),
    inquiriesCount: integer('inquiries_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('business_verif_idx').on(table.verificationStatus, table.planStatus)]
);

export const adCampaigns = pgTable(
  'ad_campaigns',
  {
    id: serial('id').primaryKey(),
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    sponsorName: text('sponsor_name').notNull(),
    headline: text('headline').notNull(),
    body: text('body').notNull(),
    bannerUrl: text('banner_url'),
    destinationUrl: text('destination_url').notNull(),
    ctaLabel: text('cta_label').notNull().default('Learn more'),
    placement: text('placement').notNull().default('discover'),
    status: text('status').notNull().default('active'), // active | paused | scheduled | ended
    startAt: timestamp('start_at').defaultNow().notNull(),
    endAt: timestamp('end_at'),
    impressionsCount: integer('impressions_count').notNull().default(0),
    clicksCount: integer('clicks_count').notNull().default(0),
    budgetNgn: integer('budget_ngn').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('ad_campaigns_status_idx').on(table.status, table.startAt)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_created_idx').on(table.createdAt),
    index('audit_logs_actor_idx').on(table.actorUserId),
  ]
);

