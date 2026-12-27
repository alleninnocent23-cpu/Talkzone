import { and, desc, eq, gt, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db } from './index.ts';
import {
  blockedUsers,
  businessProfiles,
  callLogs,
  conversationMembers,
  conversations,
  messageDeletions,
  messageReactions,
  messages,
  starredMessages,
  statuses,
  statusViews,
  userSessions,
  users,
} from './schema.ts';

export const hashPin = (pin: string): string => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${hash}`;
};

export const verifyPin = (pin: string, stored: string): boolean => {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actual = crypto.scryptSync(pin, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
};

function isConfiguredAdminEmail(email: string | null | undefined): boolean {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) return false;
  const rawList = process.env['ADMIN_EMAILS'] || 'alleninnocent23@gmail.com';
  const allowed = rawList
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(normalized);
}

export const serializeSelf = (
  u: typeof users.$inferSelect,
  extras?: { businessVerified?: boolean; businessName?: string | null }
) => {
  const effectiveTier =
    u.subscriptionTier !== 'free' &&
    u.subscriptionExpiresAt &&
    u.subscriptionExpiresAt.getTime() <= Date.now()
      ? 'free'
      : (u.subscriptionTier as 'free' | 'plus' | 'pro');
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    username: u.username,
    displayName: u.displayName,
    phone: u.phone,
    bio: u.bio,
    avatarUrl: u.avatarUrl,
    isOnline: u.isOnline,
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
    privacyLastSeen: u.privacyLastSeen as 'everyone' | 'contacts' | 'nobody',
    privacyPhoto: u.privacyPhoto as 'everyone' | 'contacts' | 'nobody',
    privacyAbout: u.privacyAbout as 'everyone' | 'contacts' | 'nobody',
    requireMessageApproval: Boolean(u.requireMessageApproval),
    readReceipts: u.readReceipts,
    hasAppLock: Boolean(u.appLockHash),
    publicKeyJwk: u.publicKeyJwk,
    theme: (u.theme === 'light' ? 'light' : 'dark') as 'dark' | 'light',
    role: (u.role === 'admin' ? 'admin' : 'user') as 'user' | 'admin',
    subscriptionTier: effectiveTier,
    subscriptionStatus: (u.subscriptionStatus as 'active' | 'cancelled' | 'expired') || 'active',
    subscriptionExpiresAt: u.subscriptionExpiresAt ? u.subscriptionExpiresAt.toISOString() : null,
    subscriptionCancelAtPeriodEnd: Boolean(u.subscriptionCancelAtPeriodEnd),
    equippedBadgeId: u.equippedBadgeId ?? null,
    equippedFrameId: u.equippedFrameId ?? null,
    equippedEffectId: u.equippedEffectId ?? null,
    equippedThemeId: u.equippedThemeId ?? null,
    isAdFree: effectiveTier === 'plus' || effectiveTier === 'pro',
    businessVerified: extras?.businessVerified ?? false,
    businessName: extras?.businessName ?? null,
    createdAt: u.createdAt.toISOString(),
  };
};

export const serializePublicUser = (
  u: typeof users.$inferSelect,
  viewerIsSelf = false,
  biz?: { businessVerified?: boolean; businessName?: string | null }
) => {
  const effectiveTier =
    u.subscriptionTier !== 'free' &&
    u.subscriptionExpiresAt &&
    u.subscriptionExpiresAt.getTime() <= Date.now()
      ? 'free'
      : (u.subscriptionTier as 'free' | 'plus' | 'pro');
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    bio: viewerIsSelf || u.privacyAbout !== 'nobody' ? u.bio : '',
    avatarUrl: viewerIsSelf || u.privacyPhoto !== 'nobody' ? u.avatarUrl : null,
    isOnline: viewerIsSelf || u.privacyLastSeen !== 'nobody' ? u.isOnline : false,
    lastSeenAt:
      viewerIsSelf || u.privacyLastSeen !== 'nobody'
        ? u.lastSeenAt?.toISOString() ?? null
        : null,
    publicKeyJwk: u.publicKeyJwk ?? null,
    subscriptionTier: effectiveTier,
    equippedBadgeId: u.equippedBadgeId ?? null,
    equippedFrameId: u.equippedFrameId ?? null,
    equippedEffectId: u.equippedEffectId ?? null,
    businessVerified: biz?.businessVerified ?? false,
    businessName: biz?.businessName ?? null,
    requireMessageApproval: Boolean(u.requireMessageApproval),
  };
};

export async function getOrCreateUser(params: {
  uid: string;
  email: string;
  phone?: string;
  displayName?: string;
  avatarUrl?: string;
}) {
  try {
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, params.uid))
      .limit(1);

    if (existing[0]) {
      if (isConfiguredAdminEmail(existing[0].email || params.email) && existing[0].role !== 'admin') {
        const [promoted] = await db
          .update(users)
          .set({ role: 'admin', updatedAt: new Date() })
          .where(eq(users.id, existing[0].id))
          .returning();
        return promoted;
      }
      return existing[0];
    }

    const safeEmail =
      params.email.trim() || `${params.uid}@phone.talkzone.local`;
    const initialRole = isConfiguredAdminEmail(safeEmail) ? 'admin' : 'user';

    const baseName =
      params.displayName?.trim() ||
      (params.phone ? params.phone : '') ||
      safeEmail.split('@')[0]?.replace(/[._-]+/g, ' ') ||
      'VibeChat User';

    const rawSlug = params.phone
      ? `tz${params.phone.replace(/\D/g, '').slice(-6)}`
      : safeEmail.split('@')[0] || 'user';
    const slug = rawSlug
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 14);
    const uniqueUsername = `${slug || 'user'}_${crypto.randomBytes(2).toString('hex')}`;

    const [created] = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: safeEmail,
        phone: params.phone || null,
        username: uniqueUsername,
        displayName: baseName.slice(0, 60),
        avatarUrl: params.avatarUrl || null,
        bio: 'Available on VibeChat',
        role: initialRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: safeEmail, updatedAt: new Date() },
      })
      .returning();

    return created;
  } catch (error) {
    console.error('Database getOrCreateUser failed:', error);
    throw new Error('Could not initialize user account.', { cause: error });
  }
}

export async function recordSession(userId: number, userAgent: string) {
  const label = summarizeUserAgent(userAgent);
  try {
    const existing = await db
      .select()
      .from(userSessions)
      .where(and(eq(userSessions.userId, userId), eq(userSessions.deviceLabel, label)))
      .limit(1);

    if (existing[0]) {
      await db
        .update(userSessions)
        .set({ lastActiveAt: new Date() })
        .where(eq(userSessions.id, existing[0].id));
      return existing[0];
    }

    const [created] = await db
      .insert(userSessions)
      .values({ userId, deviceLabel: label })
      .returning();
    return created;
  } catch (error) {
    console.error('recordSession failed:', error);
    return null;
  }
}

function summarizeUserAgent(ua: string): string {
  const lower = ua.toLowerCase();
  const os = lower.includes('iphone')
    ? 'iPhone'
    : lower.includes('android')
    ? 'Android'
    : lower.includes('mac os')
    ? 'macOS'
    : lower.includes('windows')
    ? 'Windows'
    : lower.includes('linux')
    ? 'Linux'
    : 'Device';
  const browser = lower.includes('edg/')
    ? 'Edge'
    : lower.includes('chrome/')
    ? 'Chrome'
    : lower.includes('safari/') && !lower.includes('chrome/')
    ? 'Safari'
    : lower.includes('firefox/')
    ? 'Firefox'
    : 'Web Browser';
  return `${browser} on ${os}`;
}

export async function isBlockedBetween(userA: number, userB: number): Promise<boolean> {
  const rows = await db
    .select({ id: blockedUsers.id })
    .from(blockedUsers)
    .where(
      or(
        and(eq(blockedUsers.blockerId, userA), eq(blockedUsers.blockedId, userB)),
        and(eq(blockedUsers.blockerId, userB), eq(blockedUsers.blockedId, userA))
      )
    )
    .limit(1);
  return rows.length > 0;
}

export async function getMemberRecord(conversationId: number, userId: number) {
  const rows = await db
    .select()
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId)
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function getConversationMemberIds(conversationId: number): Promise<number[]> {
  const rows = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.status, 'active')
      )
    );
  return rows.map((r) => r.userId);
}

export async function listConversationsForUser(userId: number) {
  try {
    const memberships = await db
      .select({
        member: conversationMembers,
        conv: conversations,
      })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(
        and(
          eq(conversationMembers.userId, userId),
          eq(conversationMembers.status, 'active')
        )
      )
      .orderBy(desc(conversationMembers.isPinned), desc(conversations.updatedAt))
      .limit(120);

    if (memberships.length === 0) return [];

    const convIds = memberships.map((m) => m.conv.id);

    const allMembers = await db
      .select({
        conversationId: conversationMembers.conversationId,
        user: users,
      })
      .from(conversationMembers)
      .innerJoin(users, eq(conversationMembers.userId, users.id))
      .where(
        and(
          inArray(conversationMembers.conversationId, convIds),
          eq(conversationMembers.status, 'active')
        )
      );

    const memberCountMap = new Map<number, number>();
    const otherUserMap = new Map<number, typeof users.$inferSelect>();

    for (const row of allMembers) {
      memberCountMap.set(
        row.conversationId,
        (memberCountMap.get(row.conversationId) ?? 0) + 1
      );
      if (row.user.id !== userId && !otherUserMap.has(row.conversationId)) {
        otherUserMap.set(row.conversationId, row.user);
      }
    }

    const otherUserIds = Array.from(otherUserMap.values()).map((u) => u.id);
    const bizMap = new Map<number, { businessVerified: boolean; businessName: string | null }>();
    if (otherUserIds.length > 0) {
      const bizRows = await db
        .select({
          userId: businessProfiles.userId,
          businessName: businessProfiles.businessName,
          verificationStatus: businessProfiles.verificationStatus,
          planStatus: businessProfiles.planStatus,
          planExpiresAt: businessProfiles.planExpiresAt,
        })
        .from(businessProfiles)
        .where(
          and(
            inArray(businessProfiles.userId, otherUserIds),
            eq(businessProfiles.planStatus, 'active')
          )
        );
      const nowMs = Date.now();
      for (const b of bizRows) {
        if (!b.planExpiresAt || b.planExpiresAt.getTime() > nowMs) {
          bizMap.set(b.userId, {
            businessVerified: b.verificationStatus === 'verified',
            businessName: b.businessName,
          });
        }
      }
    }

    // Fetch latest visible message per conversation
    const recentMsgs = await db
      .select({
        msg: messages,
        senderName: users.displayName,
      })
      .from(messages)
      .innerJoin(users, eq(messages.senderId, users.id))
      .where(inArray(messages.conversationId, convIds))
      .orderBy(desc(messages.createdAt))
      .limit(400);

    const lastMsgMap = new Map<number, (typeof recentMsgs)[number]>();
    for (const r of recentMsgs) {
      if (!lastMsgMap.has(r.msg.conversationId)) {
        lastMsgMap.set(r.msg.conversationId, r);
      }
    }

    return memberships.map(({ member, conv }) => {
      const other = conv.type === 'direct' ? otherUserMap.get(conv.id) ?? null : null;
      const last = lastMsgMap.get(conv.id);
      const clearedAt = member.clearedAt;
      const showLast =
        last && (!clearedAt || last.msg.createdAt.getTime() > clearedAt.getTime());

      return {
        id: conv.id,
        type: conv.type as 'direct' | 'group' | 'channel' | 'community',
        name: conv.type === 'direct' && other ? other.displayName : conv.name || 'Conversation',
        description: conv.description,
        avatarUrl: conv.type === 'direct' && other ? other.avatarUrl : conv.avatarUrl,
        inviteCode: conv.inviteCode,
        requireApproval: conv.requireApproval,
        requestStatus: (conv.requestStatus || 'accepted') as 'accepted' | 'pending' | 'declined',
        requestedById: conv.requestedById ?? null,
        announcementOnly: conv.announcementOnly,
        communityId: conv.communityId,
        disappearingSeconds: conv.disappearingSeconds,
        role: member.role as 'owner' | 'admin' | 'member',
        isPinned: member.isPinned,
        isArchived: member.isArchived,
        isMuted: member.isMuted,
        isFavorite: member.isFavorite,
        folder: member.folder,
        unreadCount: member.unreadCount,
        otherUser: other ? serializePublicUser(other, false, bizMap.get(other.id)) : null,
        memberCount: memberCountMap.get(conv.id) ?? 1,
        lastMessage: showLast
          ? {
              id: last.msg.id,
              senderId: last.msg.senderId,
              senderName: last.senderName,
              type: last.msg.type,
              body: last.msg.isDeletedEveryone ? 'This message was deleted' : last.msg.body,
              metadata: last.msg.isDeletedEveryone ? null : last.msg.metadata,
              forwardedFromId: last.msg.forwardedFromId,
              createdAt: last.msg.createdAt.toISOString(),
              isDeletedEveryone: last.msg.isDeletedEveryone,
            }
          : null,
        updatedAt: conv.updatedAt.toISOString(),
        createdAt: conv.createdAt.toISOString(),
      };
    });
  } catch (error) {
    console.error('listConversationsForUser failed:', error);
    throw new Error('Failed to load conversations.', { cause: error });
  }
}

export async function listMessagesForConversation(params: {
  conversationId: number;
  userId: number;
  limit?: number;
  beforeId?: number;
  search?: string;
}) {
  const member = await getMemberRecord(params.conversationId, params.userId);
  if (!member || member.status !== 'active') return null;

  const limit = Math.min(100, Math.max(1, params.limit ?? 50));
  const now = new Date();

  const deletedRows = await db
    .select({ messageId: messageDeletions.messageId })
    .from(messageDeletions)
    .where(eq(messageDeletions.userId, params.userId));
  const hiddenIds = new Set(deletedRows.map((d) => d.messageId));

  const conditions = [eq(messages.conversationId, params.conversationId)];
  if (member.clearedAt) {
    conditions.push(gt(messages.createdAt, member.clearedAt));
  }
  if (params.beforeId) {
    conditions.push(sql`${messages.id} < ${params.beforeId}`);
  }
  if (params.search && params.search.trim()) {
    conditions.push(ilike(messages.body, `%${params.search.trim()}%`));
  }
  conditions.push(or(isNull(messages.expiresAt), gt(messages.expiresAt, now))!);

  const rows = await db
    .select({
      msg: messages,
      senderName: users.displayName,
      senderAvatar: users.avatarUrl,
    })
    .from(messages)
    .innerJoin(users, eq(messages.senderId, users.id))
    .where(and(...conditions))
    .orderBy(desc(messages.id))
    .limit(limit);

  const visible = rows.filter((r) => !hiddenIds.has(r.msg.id)).reverse();
  if (visible.length === 0) return [];

  const msgIds = visible.map((r) => r.msg.id);

  const reactionRows = await db
    .select()
    .from(messageReactions)
    .where(inArray(messageReactions.messageId, msgIds));

  const starredRows = await db
    .select({ messageId: starredMessages.messageId })
    .from(starredMessages)
    .where(
      and(
        eq(starredMessages.userId, params.userId),
        inArray(starredMessages.messageId, msgIds)
      )
    );

  const starredSet = new Set(starredRows.map((s) => s.messageId));
  const reactionsByMsg = new Map<number, Map<string, number[]>>();

  for (const rx of reactionRows) {
    if (!reactionsByMsg.has(rx.messageId)) {
      reactionsByMsg.set(rx.messageId, new Map());
    }
    const emojiMap = reactionsByMsg.get(rx.messageId)!;
    const list = emojiMap.get(rx.emoji) ?? [];
    list.push(rx.userId);
    emojiMap.set(rx.emoji, list);
  }

  return visible.map(({ msg, senderName, senderAvatar }) => {
    const rxMap = reactionsByMsg.get(msg.id);
    const reactions = rxMap
      ? Array.from(rxMap.entries()).map(([emoji, userIds]) => ({
          emoji,
          count: userIds.length,
          userIds,
        }))
      : [];

    return {
      id: msg.id,
      clientMsgId: msg.clientMsgId,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      senderName,
      senderAvatar,
      type: msg.type,
      body: msg.isDeletedEveryone ? 'This message was deleted' : msg.body,
      mediaUrl: msg.isDeletedEveryone ? null : msg.mediaUrl,
      mediaName: msg.isDeletedEveryone ? null : msg.mediaName,
      mediaMime: msg.isDeletedEveryone ? null : msg.mediaMime,
      replyToId: msg.replyToId,
      forwardedFromId: msg.forwardedFromId,
      metadata: msg.isDeletedEveryone ? null : msg.metadata,
      isEdited: msg.isEdited,
      isDeletedEveryone: msg.isDeletedEveryone,
      isPinned: msg.isPinned,
      isStarred: starredSet.has(msg.id),
      reactions,
      expiresAt: msg.expiresAt ? msg.expiresAt.toISOString() : null,
      createdAt: msg.createdAt.toISOString(),
      updatedAt: msg.updatedAt.toISOString(),
    };
  });
}

export async function listActiveStatuses(viewerId: number) {
  const now = new Date();
  const rows = await db
    .select({
      status: statuses,
      user: users,
    })
    .from(statuses)
    .innerJoin(users, eq(statuses.userId, users.id))
    .where(gt(statuses.expiresAt, now))
    .orderBy(desc(statuses.createdAt))
    .limit(100);

  if (rows.length === 0) return [];
  const statusIds = rows.map((r) => r.status.id);

  const views = await db
    .select({
      view: statusViews,
      viewerName: users.displayName,
      viewerAvatar: users.avatarUrl,
    })
    .from(statusViews)
    .innerJoin(users, eq(statusViews.viewerId, users.id))
    .where(inArray(statusViews.statusId, statusIds));

  const viewsByStatus = new Map<number, typeof views>();
  for (const v of views) {
    const arr = viewsByStatus.get(v.view.statusId) ?? [];
    arr.push(v);
    viewsByStatus.set(v.view.statusId, arr);
  }

  return rows.map(({ status, user }) => {
    const sViews = viewsByStatus.get(status.id) ?? [];
    const myView = sViews.find((v) => v.view.viewerId === viewerId);
    const isOwner = status.userId === viewerId;
    return {
      id: status.id,
      userId: status.userId,
      userName: user.displayName,
      userUsername: user.username,
      userAvatar: user.avatarUrl,
      type: status.type as 'text' | 'image' | 'video',
      content: status.content,
      mediaUrl: status.mediaUrl,
      backgroundColor: status.backgroundColor,
      caption: status.caption,
      expiresAt: status.expiresAt.toISOString(),
      createdAt: status.createdAt.toISOString(),
      viewCount: sViews.length,
      viewedByMe: Boolean(myView),
      myReaction: myView?.view.reaction ?? null,
      viewers: isOwner
        ? sViews.map((v) => ({
            viewerId: v.view.viewerId,
            displayName: v.viewerName,
            avatarUrl: v.viewerAvatar,
            reaction: v.view.reaction,
            viewedAt: v.view.viewedAt.toISOString(),
          }))
        : undefined,
    };
  });
}

export async function listCallsForUser(userId: number) {
  const rows = await db
    .select()
    .from(callLogs)
    .where(or(eq(callLogs.callerId, userId), eq(callLogs.calleeId, userId)))
    .orderBy(desc(callLogs.createdAt))
    .limit(60);

  if (rows.length === 0) return [];
  const relatedIds = new Set<number>();
  const convIds = new Set<number>();
  for (const r of rows) {
    relatedIds.add(r.callerId);
    if (r.calleeId) relatedIds.add(r.calleeId);
    if (r.conversationId) convIds.add(r.conversationId);
  }
  const userRows = await db
    .select()
    .from(users)
    .where(inArray(users.id, Array.from(relatedIds)));
  const userMap = new Map(userRows.map((u) => [u.id, u]));

  const convMap = new Map<number, { name: string | null; avatarUrl: string | null }>();
  if (convIds.size > 0) {
    const convRows = await db
      .select({ id: conversations.id, name: conversations.name, avatarUrl: conversations.avatarUrl })
      .from(conversations)
      .where(inArray(conversations.id, Array.from(convIds)));
    for (const c of convRows) {
      convMap.set(c.id, { name: c.name, avatarUrl: c.avatarUrl });
    }
  }

  return rows.map((r) => {
    const isOutgoing = r.callerId === userId;
    const otherId = isOutgoing ? r.calleeId : r.callerId;
    const other = otherId ? userMap.get(otherId) : undefined;
    const conv = r.conversationId ? convMap.get(r.conversationId) : undefined;
    const direction =
      (r.status === 'missed' || r.status === 'rejected') && !isOutgoing
        ? 'missed'
        : isOutgoing
        ? 'outgoing'
        : 'incoming';
    const fallbackName = conv?.name || (r.isVideo ? 'Video Call' : 'Voice Call');
    return {
      id: r.id,
      conversationId: r.conversationId,
      callerId: r.callerId,
      calleeId: r.calleeId,
      direction,
      otherName: other?.displayName ?? fallbackName,
      otherAvatar: other?.avatarUrl ?? conv?.avatarUrl ?? null,
      otherUserId: other?.id ?? null,
      isVideo: r.isVideo,
      status: r.status,
      durationSeconds: r.durationSeconds,
      createdAt: r.createdAt.toISOString(),
    };
  });
}

export async function searchUsersQuery(q: string, currentUserId: number) {
  const term = q.trim();
  const baseCond = ne(users.id, currentUserId);
  const rows = term
    ? await db
        .select()
        .from(users)
        .where(
          and(
            baseCond,
            or(
              ilike(users.displayName, `%${term}%`),
              ilike(users.username, `%${term}%`),
              ilike(users.email, `%${term}%`)
            )
          )
        )
        .limit(30)
    : await db
        .select()
        .from(users)
        .where(baseCond)
        .orderBy(desc(users.lastSeenAt))
        .limit(30);

  return rows.map((u) => serializePublicUser(u));
}

export async function listStarredMessagesForUser(userId: number) {
  const now = new Date();
  const rows = await db
    .select({
      starredAt: starredMessages.createdAt,
      msg: messages,
      senderName: users.displayName,
      conv: conversations,
      clearedAt: conversationMembers.clearedAt,
    })
    .from(starredMessages)
    .innerJoin(messages, eq(starredMessages.messageId, messages.id))
    .innerJoin(users, eq(messages.senderId, users.id))
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, userId),
        eq(conversationMembers.status, 'active')
      )
    )
    .where(
      and(
        eq(starredMessages.userId, userId),
        eq(messages.isDeletedEveryone, false),
        or(isNull(messages.expiresAt), gt(messages.expiresAt, now))!
      )
    )
    .orderBy(desc(starredMessages.createdAt))
    .limit(100);

  if (rows.length === 0) return [];

  const deletedRows = await db
    .select({ messageId: messageDeletions.messageId })
    .from(messageDeletions)
    .where(eq(messageDeletions.userId, userId));
  const hiddenIds = new Set(deletedRows.map((d) => d.messageId));

  const directConvIds = rows.filter((r) => r.conv.type === 'direct').map((r) => r.conv.id);
  const directPeerMap = new Map<number, { displayName: string; publicKeyJwk: string | null }>();
  if (directConvIds.length > 0) {
    const peers = await db
      .select({
        conversationId: conversationMembers.conversationId,
        userId: users.id,
        displayName: users.displayName,
        publicKeyJwk: users.publicKeyJwk,
      })
      .from(conversationMembers)
      .innerJoin(users, eq(conversationMembers.userId, users.id))
      .where(
        and(
          inArray(conversationMembers.conversationId, directConvIds),
          ne(conversationMembers.userId, userId)
        )
      );
    for (const p of peers) {
      directPeerMap.set(p.conversationId, {
        displayName: p.displayName,
        publicKeyJwk: p.publicKeyJwk,
      });
    }
  }

  return rows
    .filter((r) => !hiddenIds.has(r.msg.id))
    .filter((r) => !r.clearedAt || r.msg.createdAt.getTime() > r.clearedAt.getTime())
    .map((r) => {
      const peer = r.conv.type === 'direct' ? directPeerMap.get(r.conv.id) : undefined;
      return {
        id: r.msg.id,
        conversationId: r.msg.conversationId,
        conversationName:
          r.conv.type === 'direct' && peer ? peer.displayName : r.conv.name || 'Conversation',
        conversationType: r.conv.type,
        otherPublicKeyJwk: peer?.publicKeyJwk ?? null,
        senderId: r.msg.senderId,
        senderName: r.senderName,
        type: r.msg.type,
        body: r.msg.body,
        mediaUrl: r.msg.mediaUrl,
        mediaName: r.msg.mediaName,
        metadata: r.msg.metadata,
        createdAt: r.msg.createdAt.toISOString(),
        starredAt: r.starredAt.toISOString(),
      };
    });
}

export const generateInviteCode = () => crypto.randomBytes(6).toString('base64url');
