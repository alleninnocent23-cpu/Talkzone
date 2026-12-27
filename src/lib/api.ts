import { authFetch } from './firebase';
import { resolveApiUrl } from './endpoints';
import type {
  AccountInsightsData,
  AdCampaignEntry,
  AdminRevenueOverview,
  BusinessProfileEntry,
  BusinessQuickReply,
  CallLogEntry,
  ChatMessage,
  ConversationMemberInfo,
  ConversationSummary,
  DbUser,
  DiscoverChannelEntry,
  PaymentTransactionEntry,
  PublicUser,
  SessionEntry,
  StarredMessageEntry,
  StatusItem,
  StoreItemView,
  SubscriptionSummary,
} from '../types';

async function jsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  async getMe(): Promise<DbUser> {
    const res = await authFetch('/api/me');
    const data = await jsonOrThrow<{ user: DbUser }>(res);
    return data.user;
  },
  async updateMe(patch: Partial<DbUser>): Promise<DbUser> {
    const res = await authFetch('/api/me', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    const data = await jsonOrThrow<{ user: DbUser }>(res);
    return data.user;
  },
  async setPin(pin: string | null): Promise<{ hasAppLock: boolean }> {
    const res = await authFetch('/api/me/pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    return jsonOrThrow(res);
  },
  async verifyPin(pin: string): Promise<boolean> {
    const res = await authFetch('/api/me/pin/verify', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    const data = await jsonOrThrow<{ valid: boolean }>(res);
    return data.valid;
  },
  async deleteAccount(): Promise<void> {
    const res = await authFetch('/api/me', { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async getSessions(): Promise<{
    sessions: Array<SessionEntry & { isCurrent?: boolean }>;
    currentDeviceLabel?: string;
    isNewDeviceAlert?: boolean;
  }> {
    const res = await authFetch('/api/me/sessions');
    return jsonOrThrow(res);
  },
  async removeSession(id: number): Promise<void> {
    const res = await authFetch(`/api/me/sessions/${id}`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async removeOtherSessions(): Promise<void> {
    const res = await authFetch('/api/me/sessions', { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async startDeviceLink(deviceLabel?: string): Promise<{
    sessionId: string;
    pollSecret: string;
    qrPayload: string;
    pairingCode: string;
    expiresAt: string;
  }> {
    const res = await fetch(resolveApiUrl('/api/auth/link/start'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(deviceLabel ? { deviceLabel } : {}),
    });
    return jsonOrThrow(res);
  },
  async pollDeviceLink(
    sessionId: string,
    pollSecret: string
  ): Promise<
    | { status: 'expired' }
    | { status: 'pending'; expiresAt: string }
    | {
        status: 'approved';
        deviceToken: string;
        user: {
          userId: number;
          uid: string;
          email: string;
          displayName: string;
          avatarUrl: string | null;
        };
      }
  > {
    const res = await fetch(
      resolveApiUrl(`/api/auth/link/status?sessionId=${encodeURIComponent(sessionId)}`),
      {
        headers: { 'X-Link-Secret': pollSecret },
      }
    );
    return jsonOrThrow(res);
  },
  async inspectDeviceLink(input: {
    qrPayload?: string;
    pairingCode?: string;
  }): Promise<{ sessionId: string; deviceLabel: string; expiresAt: string }> {
    const res = await authFetch('/api/auth/link/inspect', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return jsonOrThrow(res);
  },
  async approveDeviceLink(input: {
    qrPayload?: string;
    pairingCode?: string;
  }): Promise<{ ok: boolean; deviceLabel: string }> {
    const res = await authFetch('/api/auth/link/approve', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return jsonOrThrow(res);
  },
  async searchUsers(q: string): Promise<PublicUser[]> {
    const res = await authFetch(`/api/users/search?q=${encodeURIComponent(q)}`);
    const data = await jsonOrThrow<{ users: PublicUser[] }>(res);
    return data.users;
  },
  async getBlocks(): Promise<PublicUser[]> {
    const res = await authFetch('/api/blocks');
    const data = await jsonOrThrow<{ blocked: PublicUser[] }>(res);
    return data.blocked;
  },
  async blockUser(userId: number): Promise<void> {
    const res = await authFetch(`/api/users/${userId}/block`, { method: 'POST' });
    await jsonOrThrow(res);
  },
  async unblockUser(userId: number): Promise<void> {
    const res = await authFetch(`/api/users/${userId}/block`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async report(payload: {
    targetUserId?: number | null;
    conversationId?: number | null;
    reason: string;
  }): Promise<void> {
    const res = await authFetch('/api/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await jsonOrThrow(res);
  },
  async uploadDataUrl(
    dataUrl: string,
    fileName?: string
  ): Promise<{ url: string; mime: string; fileName: string; size: number }> {
    const res = await authFetch('/api/upload', {
      method: 'POST',
      body: JSON.stringify({ dataUrl, fileName }),
    });
    return jsonOrThrow(res);
  },
  async uploadFile(
    blob: Blob,
    fileName?: string,
    mime?: string
  ): Promise<{ url: string; mime: string; fileName: string; size: number }> {
    const resolvedMime = (mime || blob.type || 'application/octet-stream').split(';')[0].trim();
    const res = await authFetch('/api/upload/raw', {
      method: 'POST',
      headers: {
        'Content-Type': resolvedMime || 'application/octet-stream',
        ...(fileName ? { 'X-File-Name': encodeURIComponent(fileName.slice(0, 120)) } : {}),
      },
      body: blob,
    });
    return jsonOrThrow(res);
  },
  async uploadProfileMedia(
    blob: Blob,
    fileName?: string,
    mime?: string
  ): Promise<{ url: string; mime: string; fileName: string; size: number; user: DbUser }> {
    const resolvedMime = (mime || blob.type || 'application/octet-stream').split(';')[0].trim();
    const res = await authFetch('/api/me/profile-media', {
      method: 'POST',
      headers: {
        'Content-Type': resolvedMime || 'application/octet-stream',
        ...(fileName ? { 'X-File-Name': encodeURIComponent(fileName.slice(0, 120)) } : {}),
      },
      body: blob,
    });
    return jsonOrThrow(res);
  },
  async uploadRelayMedia(payload: {
    mediaId: string;
    conversationId: number;
    dataUrl: string;
    fileName?: string;
  }): Promise<{ mediaUrl: string; mime: string; fileName: string; size: number }> {
    const res = await authFetch('/api/media/relay', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return jsonOrThrow(res);
  },
  async uploadRelayChunked(payload: {
    mediaId: string;
    conversationId: number;
    file: Blob;
    fileName: string;
    mime?: string;
    onProgress?: (percent: number, uploadedBytes: number, totalBytes: number) => void;
  }): Promise<{ mediaUrl: string; mime: string; fileName: string; size: number }> {
    const totalSize = payload.file.size;
    if (totalSize <= 0) {
      throw new Error('File appears to be empty');
    }
    const resolvedMime = (payload.mime || payload.file.type || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();

    const initRes = await authFetch('/api/media/relay/init', {
      method: 'POST',
      body: JSON.stringify({
        mediaId: payload.mediaId,
        conversationId: payload.conversationId,
        fileName: payload.fileName,
        mime: resolvedMime,
        totalSize,
      }),
    });
    const initData = await jsonOrThrow<{ ok: boolean; mediaId: string; mime: string }>(initRes);

    const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB raw binary slices (safe for proxies & Android WebView)
    let offset = 0;
    while (offset < totalSize) {
      const end = Math.min(totalSize, offset + CHUNK_SIZE);
      const chunk = payload.file.slice(offset, end);
      let attempt = 0;
      let uploaded = false;
      let lastErr: Error | null = null;
      while (attempt < 3 && !uploaded) {
        try {
          const chunkRes = await authFetch(
            `/api/media/relay/${encodeURIComponent(payload.mediaId)}/chunk?offset=${offset}`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: chunk,
            }
          );
          if (!chunkRes.ok) {
            const errJson = (await chunkRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(errJson.error || `Chunk upload failed (${chunkRes.status})`);
          }
          uploaded = true;
        } catch (err) {
          attempt += 1;
          lastErr = err instanceof Error ? err : new Error('Chunk upload failed');
          if (attempt < 3) {
            await new Promise((r) => window.setTimeout(r, 600 * attempt));
          }
        }
      }
      if (!uploaded) {
        throw lastErr || new Error('Video upload interrupted');
      }
      offset = end;
      payload.onProgress?.(Math.min(99, Math.round((offset / totalSize) * 100)), offset, totalSize);
    }

    const doneRes = await authFetch(
      `/api/media/relay/${encodeURIComponent(payload.mediaId)}/complete`,
      { method: 'POST' }
    );
    const doneData = await jsonOrThrow<{
      mediaUrl: string;
      mime: string;
      fileName: string;
      size: number;
    }>(doneRes);
    payload.onProgress?.(100, totalSize, totalSize);
    return {
      ...doneData,
      mime: doneData.mime || initData.mime || resolvedMime,
    };
  },
  async fetchRelayMedia(
    mediaId: string
  ): Promise<{ blob: Blob; mime: string; fileName: string }> {
    const res = await authFetch(`/api/media/relay/${encodeURIComponent(mediaId)}`);
    if (!res.ok) {
      throw new Error('Media no longer cached on relay');
    }
    const blob = await res.blob();
    const mime = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
    const rawName = res.headers.get('X-File-Name');
    const fileName = rawName ? decodeURIComponent(rawName) : 'vibechat-media';
    return { blob, mime, fileName };
  },
  async ackRelayMedia(mediaId: string): Promise<void> {
    await authFetch(`/api/media/relay/${encodeURIComponent(mediaId)}/ack`, {
      method: 'POST',
    });
  },
  async uploadStatusRelay(
    mediaId: string,
    blob: Blob,
    fileName: string,
    mime: string,
    expiresAt: number
  ): Promise<{ mediaUrl: string; mime: string; fileName: string; size: number }> {
    const resolvedMime = (mime || blob.type || 'application/octet-stream').split(';')[0].trim();
    const res = await authFetch('/api/statuses/relay', {
      method: 'POST',
      headers: {
        'Content-Type': resolvedMime || 'application/octet-stream',
        'X-Media-Id': mediaId,
        'X-File-Name': encodeURIComponent((fileName || 'status-media').slice(0, 120)),
        'X-Expires-At': String(Math.floor(expiresAt)),
      },
      body: blob,
    });
    return jsonOrThrow(res);
  },
  async fetchStatusRelayMedia(
    mediaId: string
  ): Promise<{ blob: Blob; mime: string; fileName: string }> {
    const res = await authFetch(`/api/statuses/relay/${encodeURIComponent(mediaId)}`);
    if (!res.ok) {
      throw new Error('Status media expired or unavailable');
    }
    const blob = await res.blob();
    const mime = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
    const rawName = res.headers.get('X-File-Name');
    const fileName = rawName ? decodeURIComponent(rawName) : 'vibechat-status';
    return { blob, mime, fileName };
  },
  async getConversations(): Promise<ConversationSummary[]> {
    const res = await authFetch('/api/conversations');
    const data = await jsonOrThrow<{ conversations: ConversationSummary[] }>(res);
    return data.conversations;
  },
  async getOrCreateSavedChat(): Promise<ConversationSummary> {
    const res = await authFetch('/api/conversations/saved', {
      method: 'POST',
    });
    const data = await jsonOrThrow<{ conversation: ConversationSummary }>(res);
    return data.conversation;
  },
  async startDirectChat(userId: number): Promise<ConversationSummary> {
    const res = await authFetch('/api/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
    const data = await jsonOrThrow<{ conversation: ConversationSummary }>(res);
    return data.conversation;
  },
  async respondMessageRequest(
    convId: number,
    action: 'accept' | 'decline'
  ): Promise<{ ok: boolean; requestStatus: 'accepted' | 'pending' | 'declined' }> {
    const res = await authFetch(`/api/conversations/${convId}/request-respond`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    return jsonOrThrow(res);
  },
  async createGroup(payload: {
    type: 'group' | 'channel' | 'community';
    name: string;
    description?: string;
    avatarUrl?: string | null;
    memberIds?: number[];
    requireApproval?: boolean;
    announcementOnly?: boolean;
    communityId?: number | null;
    category?: string;
  }): Promise<ConversationSummary> {
    const res = await authFetch('/api/conversations/group', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = await jsonOrThrow<{ conversation: ConversationSummary }>(res);
    return data.conversation;
  },
  async getConversationInfo(id: number): Promise<{
    conversation: Record<string, unknown>;
    members: ConversationMemberInfo[];
  }> {
    const res = await authFetch(`/api/conversations/${id}`);
    return jsonOrThrow(res);
  },
  async updateConversation(id: number, patch: Record<string, unknown>): Promise<void> {
    const res = await authFetch(`/api/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await jsonOrThrow(res);
  },
  async updateChatSettings(
    id: number,
    patch: {
      isPinned?: boolean;
      isArchived?: boolean;
      isMuted?: boolean;
      isFavorite?: boolean;
      folder?: string | null;
      markUnread?: boolean;
      clearHistory?: boolean;
    }
  ): Promise<void> {
    const res = await authFetch(`/api/conversations/${id}/settings`, {
      method: 'POST',
      body: JSON.stringify(patch),
    });
    await jsonOrThrow(res);
  },
  async addMember(convId: number, userId: number): Promise<void> {
    const res = await authFetch(`/api/conversations/${convId}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
    await jsonOrThrow(res);
  },
  async updateMember(
    convId: number,
    userId: number,
    patch: { role?: 'admin' | 'member'; status?: 'active' }
  ): Promise<void> {
    const res = await authFetch(`/api/conversations/${convId}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await jsonOrThrow(res);
  },
  async removeMember(convId: number, userId: number): Promise<void> {
    const res = await authFetch(`/api/conversations/${convId}/members/${userId}`, {
      method: 'DELETE',
    });
    await jsonOrThrow(res);
  },
  async deleteConversation(convId: number): Promise<void> {
    const res = await authFetch(`/api/conversations/${convId}`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async joinByInvite(code: string): Promise<{ status: string; conversationId: number; name: string }> {
    const res = await authFetch(`/api/conversations/join/${encodeURIComponent(code)}`, {
      method: 'POST',
    });
    return jsonOrThrow(res);
  },
  async discoverChannels(q?: string): Promise<DiscoverChannelEntry[]> {
    const url = q
      ? `/api/channels/discover?q=${encodeURIComponent(q)}`
      : '/api/channels/discover';
    const res = await authFetch(url);
    const data = await jsonOrThrow<{ channels: DiscoverChannelEntry[] }>(res);
    return data.channels;
  },
  async previewChannel(id: number): Promise<{
    channel: { id: number; name: string; description: string | null; avatarUrl: string | null };
    posts: Array<{ id: number; type: string; body: string; mediaUrl: string | null; createdAt: string }>;
  }> {
    const res = await authFetch(`/api/channels/${id}/preview`);
    return jsonOrThrow(res);
  },
  async followChannel(id: number): Promise<void> {
    const res = await authFetch(`/api/channels/${id}/follow`, { method: 'POST' });
    await jsonOrThrow(res);
  },
  async unfollowChannel(id: number): Promise<void> {
    const res = await authFetch(`/api/channels/${id}/follow`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async getMessages(convId: number, opts?: { search?: string; beforeId?: number }): Promise<ChatMessage[]> {
    const params = new URLSearchParams();
    params.set('limit', '80');
    if (opts?.search) params.set('search', opts.search);
    if (opts?.beforeId) params.set('beforeId', String(opts.beforeId));
    const res = await authFetch(`/api/conversations/${convId}/messages?${params.toString()}`);
    const data = await jsonOrThrow<{ messages: ChatMessage[] }>(res);
    return data.messages;
  },
  async sendMessage(
    convId: number,
    payload: {
      clientMsgId?: string;
      type?: string;
      body: string;
      mediaUrl?: string | null;
      mediaName?: string | null;
      mediaMime?: string | null;
      replyToId?: number | null;
      forwardedFromId?: number | null;
      metadata?: Record<string, unknown> | null;
    }
  ): Promise<ChatMessage> {
    const res = await authFetch(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = await jsonOrThrow<{ message: ChatMessage }>(res);
    return data.message;
  },
  async markRead(convId: number): Promise<void> {
    const res = await authFetch(`/api/conversations/${convId}/read`, { method: 'POST' });
    await jsonOrThrow(res);
  },
  async editMessage(
    id: number,
    body: string,
    metadata?: Record<string, unknown> | null
  ): Promise<void> {
    const res = await authFetch(`/api/messages/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(metadata !== undefined ? { body, metadata } : { body }),
    });
    await jsonOrThrow(res);
  },
  async deleteMessage(id: number, scope: 'me' | 'everyone'): Promise<void> {
    const res = await authFetch(`/api/messages/${id}?scope=${scope}`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async reactMessage(id: number, emoji: string): Promise<void> {
    const res = await authFetch(`/api/messages/${id}/react`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
    await jsonOrThrow(res);
  },
  async starMessage(id: number): Promise<{ isStarred: boolean }> {
    const res = await authFetch(`/api/messages/${id}/star`, { method: 'POST' });
    return jsonOrThrow(res);
  },
  async getStarredMessages(): Promise<StarredMessageEntry[]> {
    const res = await authFetch('/api/messages/starred');
    const data = await jsonOrThrow<{ starred: StarredMessageEntry[] }>(res);
    return data.starred;
  },
  async pinMessage(id: number): Promise<{ isPinned: boolean }> {
    const res = await authFetch(`/api/messages/${id}/pin`, { method: 'POST' });
    return jsonOrThrow(res);
  },
  async votePoll(id: number, optionId: string): Promise<void> {
    const res = await authFetch(`/api/messages/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionId }),
    });
    await jsonOrThrow(res);
  },
  async rsvpEvent(
    id: number,
    status: 'going' | 'maybe' | 'cantGo'
  ): Promise<{ metadata: Record<string, unknown> }> {
    const res = await authFetch(`/api/messages/${id}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    return jsonOrThrow(res);
  },
  async markViewOnceOpened(id: number): Promise<{
    metadata: Record<string, unknown>;
    opened: boolean;
    mediaUrl?: string | null;
  }> {
    const res = await authFetch(`/api/messages/${id}/view-once`, {
      method: 'POST',
    });
    return jsonOrThrow(res);
  },
  async getScheduledMessages(convId: number): Promise<
    Array<{
      id: number;
      conversationId: number;
      type: string;
      body: string;
      metadata: Record<string, unknown> | null;
      sendAt: string;
      status: string;
      createdAt: string;
    }>
  > {
    const res = await authFetch(`/api/conversations/${convId}/scheduled`);
    const data = await jsonOrThrow<{
      scheduled: Array<{
        id: number;
        conversationId: number;
        type: string;
        body: string;
        metadata: Record<string, unknown> | null;
        sendAt: string;
        status: string;
        createdAt: string;
      }>;
    }>(res);
    return data.scheduled;
  },
  async scheduleMessage(
    convId: number,
    payload: { body: string; sendAt: string; metadata?: Record<string, unknown> | null }
  ): Promise<{
    id: number;
    conversationId: number;
    type: string;
    body: string;
    metadata: Record<string, unknown> | null;
    sendAt: string;
    status: string;
    createdAt: string;
  }> {
    const res = await authFetch(`/api/conversations/${convId}/scheduled`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = await jsonOrThrow<{
      scheduled: {
        id: number;
        conversationId: number;
        type: string;
        body: string;
        metadata: Record<string, unknown> | null;
        sendAt: string;
        status: string;
        createdAt: string;
      };
    }>(res);
    return data.scheduled;
  },
  async cancelScheduledMessage(id: number): Promise<void> {
    const res = await authFetch(`/api/scheduled/${id}`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async getLinkPreview(url: string): Promise<{
    url: string;
    domain: string;
    title: string;
    description: string;
    image: string | null;
    favicon?: string | null;
    siteName: string | null;
    isFallback?: boolean;
  } | null> {
    const res = await authFetch(`/api/link-preview?url=${encodeURIComponent(url)}`);
    if (!res.ok) return null;
    const data = await jsonOrThrow<{
      preview: {
        url: string;
        domain: string;
        title: string;
        description: string;
        image: string | null;
        favicon?: string | null;
        siteName: string | null;
        isFallback?: boolean;
      } | null;
    }>(res);
    return data.preview;
  },
  async getVapidPublicKey(): Promise<string> {
    const res = await authFetch('/api/push/vapid-public-key');
    const data = await jsonOrThrow<{ publicKey: string }>(res);
    return data.publicKey;
  },
  async subscribeWebPush(sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }): Promise<void> {
    const res = await authFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub),
    });
    await jsonOrThrow(res);
  },
  async unsubscribeWebPush(endpoint?: string): Promise<void> {
    const res = await authFetch('/api/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    });
    await jsonOrThrow(res);
  },
  async globalSearch(q: string): Promise<{
    messages: Array<{
      id: number;
      conversationId: number;
      type?: string;
      body: string;
      mediaUrl?: string | null;
      mediaName?: string | null;
      mediaMime?: string | null;
      metadata?: Record<string, unknown> | null;
      senderName: string;
      conversationName?: string | null;
      createdAt: string;
    }>;
    media: Array<{
      id: number;
      conversationId: number;
      type: string;
      body: string;
      mediaUrl: string | null;
      mediaName: string | null;
      mediaMime: string | null;
      metadata?: Record<string, unknown> | null;
      senderName: string;
      conversationName?: string | null;
      createdAt: string;
    }>;
    users: PublicUser[];
  }> {
    const res = await authFetch(`/api/search?q=${encodeURIComponent(q)}`);
    return jsonOrThrow(res);
  },
  async getStatuses(): Promise<StatusItem[]> {
    const res = await authFetch('/api/statuses');
    const data = await jsonOrThrow<{ statuses: StatusItem[] }>(res);
    return data.statuses;
  },
  async postStatus(payload: {
    type: 'text' | 'image' | 'video';
    content: string;
    mediaUrl?: string | null;
    backgroundColor?: string;
    caption?: string | null;
  }): Promise<void> {
    const res = await authFetch('/api/statuses', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await jsonOrThrow(res);
  },
  async updateStatusMedia(
    id: number,
    payload: { content: string; mediaUrl?: string | null }
  ): Promise<void> {
    const res = await authFetch(`/api/statuses/${id}/media`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    await jsonOrThrow(res);
  },
  async deleteStatus(id: number): Promise<void> {
    const res = await authFetch(`/api/statuses/${id}`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async viewStatus(id: number, reaction?: string | null): Promise<void> {
    const payload = reaction === undefined ? {} : { reaction };
    const res = await authFetch(`/api/statuses/${id}/view`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await jsonOrThrow(res);
  },
  async getCalls(): Promise<CallLogEntry[]> {
    const res = await authFetch('/api/calls');
    const data = await jsonOrThrow<{ calls: CallLogEntry[] }>(res);
    return data.calls;
  },
  async createCallLog(payload: {
    conversationId?: number | null;
    calleeId?: number | null;
    isVideo: boolean;
    status: string;
  }): Promise<{ call: { id: number } }> {
    const res = await authFetch('/api/calls', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return jsonOrThrow(res);
  },
  async updateCallLog(id: number, patch: { status?: string; durationSeconds?: number }): Promise<void> {
    const res = await authFetch(`/api/calls/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await jsonOrThrow(res);
  },
  async askAI(
    prompt: string,
    history: Array<{ role: 'user' | 'assistant'; text: string }>
  ): Promise<string> {
    const res = await authFetch('/api/ai/assistant', {
      method: 'POST',
      body: JSON.stringify({ prompt, history }),
    });
    const data = await jsonOrThrow<{ reply: string }>(res);
    return data.reply;
  },
  async translateText(text: string, targetLanguage: string): Promise<string> {
    const res = await authFetch('/api/ai/translate', {
      method: 'POST',
      body: JSON.stringify({ text, targetLanguage }),
    });
    const data = await jsonOrThrow<{ translation: string }>(res);
    return data.translation;
  },
  async summarizeText(payload: {
    mode: 'chat' | 'voice';
    text: string;
    title?: string;
  }): Promise<string> {
    const res = await authFetch('/api/ai/summarize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = await jsonOrThrow<{ summary: string }>(res);
    return data.summary;
  },
  async getIceServers(): Promise<{ iceServers: RTCIceServer[]; hasTurn: boolean }> {
    const res = await authFetch('/api/rtc/ice-servers');
    return jsonOrThrow<{ iceServers: RTCIceServer[]; hasTurn: boolean }>(res);
  },
  async getPreferences(): Promise<{
    preferences: {
      theme?: 'dark' | 'light';
      accentColor?: string;
      bubbleColor?: string;
      glassMode?: 'liquid' | 'normal';
      globalTone?: string;
      chatSoundsEnabled?: boolean;
      lockedChatIds?: number[];
      chatThemes?: Record<string, { accentColor?: string; bubbleColor?: string }>;
      biometricEnabled?: boolean;
      preferredLanguage?: string;
      languageSetupDone?: boolean;
      drafts?: Record<string, string>;
    };
    updatedAt: string | null;
  }> {
    const res = await authFetch('/api/me/preferences');
    return jsonOrThrow(res);
  },
  async updatePreferences(patch: {
    theme?: 'dark' | 'light';
    accentColor?: string;
    bubbleColor?: string;
    glassMode?: 'liquid' | 'normal';
    globalTone?: string;
    chatSoundsEnabled?: boolean;
    lockedChatIds?: number[];
    chatThemes?: Record<string, { accentColor?: string; bubbleColor?: string }>;
    biometricEnabled?: boolean;
    preferredLanguage?: string;
    languageSetupDone?: boolean;
    drafts?: Record<string, string>;
  }): Promise<{ preferences: Record<string, unknown>; updatedAt: string }> {
    const res = await authFetch('/api/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return jsonOrThrow(res);
  },
  async getDynamicLock(): Promise<{
    enabled: boolean;
    rotatedAt: string | null;
    verifiedCount: number;
    blockedAttempts: number;
    serverTimeSec: number;
    windowCodes: Record<string, string>;
  }> {
    const res = await authFetch('/api/security/dynamic-lock');
    return jsonOrThrow(res);
  },
  async toggleDynamicLock(enabled: boolean): Promise<{
    enabled: boolean;
    rotatedAt: string | null;
    verifiedCount: number;
    blockedAttempts: number;
    serverTimeSec: number;
    windowCodes: Record<string, string>;
  }> {
    const res = await authFetch('/api/security/dynamic-lock/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    return jsonOrThrow(res);
  },
  async resetDynamicLockSecret(): Promise<{
    enabled: boolean;
    rotatedAt: string | null;
    verifiedCount: number;
    blockedAttempts: number;
    serverTimeSec: number;
    windowCodes: Record<string, string>;
  }> {
    const res = await authFetch('/api/security/dynamic-lock/reset-secret', {
      method: 'POST',
    });
    return jsonOrThrow(res);
  },
  async verifyDynamicLock(code: string): Promise<{
    valid: boolean;
    verifiedCount?: number;
    blockedAttempts?: number;
    error?: string;
  }> {
    const res = await authFetch('/api/security/dynamic-lock/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    return jsonOrThrow(res);
  },
  async getSyncedKeyRing(): Promise<{
    keyring: {
      active: { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; createdAt: string };
      history: Array<{ publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; createdAt: string }>;
    } | null;
    updatedAt: string | null;
  }> {
    const res = await authFetch('/api/me/keyring');
    return jsonOrThrow(res);
  },
  async putSyncedKeyRing(keyring: {
    active: { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; createdAt: string };
    history: Array<{ publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; createdAt: string }>;
  }): Promise<{ ok: boolean; updatedAt: string }> {
    const res = await authFetch('/api/me/keyring', {
      method: 'PUT',
      body: JSON.stringify({ keyring }),
    });
    return jsonOrThrow(res);
  },
  async getCloudBackup(): Promise<{
    exists: boolean;
    updatedAt: string | null;
    messageCount: number;
    conversationCount: number;
    payload: { version: number; salt: string; iv: string; ciphertext: string } | null;
  }> {
    const res = await authFetch('/api/me/cloud-backup');
    return jsonOrThrow(res);
  },
  async saveCloudBackup(payload: {
    version: 1;
    salt: string;
    iv: string;
    ciphertext: string;
    messageCount: number;
    conversationCount: number;
  }): Promise<{ ok: boolean; updatedAt: string; messageCount: number; conversationCount: number }> {
    const res = await authFetch('/api/me/cloud-backup', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return jsonOrThrow(res);
  },
  async deleteCloudBackup(): Promise<void> {
    const res = await authFetch('/api/me/cloud-backup', { method: 'DELETE' });
    await jsonOrThrow(res);
  },

  // ---------------- MONETIZATION, PAYMENTS, STORE & INSIGHTS ----------------
  async getMonetizationConfig(): Promise<{
    currency: string;
    providers: {
      paystack: { configured: boolean; publicKey: string | null; channels: string[] };
      flutterwave: { configured: boolean; publicKey: string | null; channels: string[] };
    };
  }> {
    const res = await authFetch('/api/monetization/config');
    return jsonOrThrow(res);
  },
  async getMySubscription(): Promise<SubscriptionSummary> {
    const res = await authFetch('/api/subscriptions/me');
    const data = await jsonOrThrow<{ subscription: SubscriptionSummary }>(res);
    return data.subscription;
  },
  async cancelSubscription(): Promise<SubscriptionSummary> {
    const res = await authFetch('/api/subscriptions/cancel', { method: 'POST' });
    const data = await jsonOrThrow<{ subscription: SubscriptionSummary }>(res);
    return data.subscription;
  },
  async resumeSubscription(): Promise<SubscriptionSummary> {
    const res = await authFetch('/api/subscriptions/resume', { method: 'POST' });
    const data = await jsonOrThrow<{ subscription: SubscriptionSummary }>(res);
    return data.subscription;
  },
  async downgradeSubscription(tier: 'free' | 'plus'): Promise<SubscriptionSummary> {
    const res = await authFetch('/api/subscriptions/downgrade', {
      method: 'POST',
      body: JSON.stringify({ tier }),
    });
    const data = await jsonOrThrow<{ subscription: SubscriptionSummary }>(res);
    return data.subscription;
  },
  async initializePayment(payload: {
    provider: 'paystack' | 'flutterwave';
    channel: 'card' | 'bank_transfer';
    purpose: 'subscription' | 'store_item' | 'business_plan';
    targetId: string;
    callbackUrl?: string;
  }): Promise<{
    reference: string;
    provider: 'paystack' | 'flutterwave';
    amountNgn: number;
    currency: string;
    title: string;
    authorizationUrl: string;
  }> {
    const res = await authFetch('/api/payments/initialize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return jsonOrThrow(res);
  },
  async verifyPayment(reference: string): Promise<{
    status: 'pending' | 'success' | 'failed' | 'refunded';
    error?: string;
    alreadyVerified?: boolean;
    transaction?: PaymentTransactionEntry;
  }> {
    const res = await authFetch(`/api/payments/verify/${encodeURIComponent(reference)}`);
    return jsonOrThrow(res);
  },
  async getPaymentHistory(): Promise<PaymentTransactionEntry[]> {
    const res = await authFetch('/api/payments/history');
    const data = await jsonOrThrow<{ transactions: PaymentTransactionEntry[] }>(res);
    return data.transactions;
  },
  async getStoreItems(): Promise<StoreItemView[]> {
    const res = await authFetch('/api/store/items');
    const data = await jsonOrThrow<{ items: StoreItemView[] }>(res);
    return data.items;
  },
  async equipCosmetic(
    slot: 'badge' | 'frame' | 'effect' | 'theme',
    itemId: string | null
  ): Promise<DbUser> {
    const res = await authFetch('/api/me/cosmetics', {
      method: 'POST',
      body: JSON.stringify({ slot, itemId }),
    });
    const data = await jsonOrThrow<{ user: DbUser }>(res);
    return data.user;
  },
  async getAccountInsights(): Promise<AccountInsightsData> {
    const res = await authFetch('/api/me/insights');
    const data = await jsonOrThrow<{ insights: AccountInsightsData }>(res);
    return data.insights;
  },
  async getConversationInsights(convId: number): Promise<{
    totalMessages: number;
    weeklyMessages: number;
    topContributors: Array<{ senderId: number; displayName: string; count: number }>;
  }> {
    const res = await authFetch(`/api/conversations/${convId}/insights`);
    const data = await jsonOrThrow<{
      insights: {
        totalMessages: number;
        weeklyMessages: number;
        topContributors: Array<{ senderId: number; displayName: string; count: number }>;
      };
    }>(res);
    return data.insights;
  },

  // ---------------- DISCOVER ADS ----------------
  async getDiscoverAds(): Promise<{ ads: AdCampaignEntry[]; adFree: boolean }> {
    const res = await authFetch('/api/ads/discover');
    return jsonOrThrow(res);
  },
  async recordAdImpression(adId: number): Promise<void> {
    await authFetch(`/api/ads/${adId}/impression`, { method: 'POST' }).catch(() => undefined);
  },
  async recordAdClick(adId: number): Promise<void> {
    await authFetch(`/api/ads/${adId}/click`, { method: 'POST' }).catch(() => undefined);
  },

  // ---------------- VIBECHAT BUSINESS ACCOUNTS ----------------
  async getMyBusiness(): Promise<{ business: BusinessProfileEntry | null }> {
    const res = await authFetch('/api/business/me');
    return jsonOrThrow(res);
  },
  async updateMyBusiness(payload: {
    businessName: string;
    category: string;
    description: string;
    address: string;
    website: string;
    supportEmail: string;
    phone: string;
    businessHours: string;
    greetingMessage: string;
    awayMessage: string;
    quickReplies: BusinessQuickReply[];
    announcementText: string;
    accentColor: string;
  }): Promise<BusinessProfileEntry> {
    const res = await authFetch('/api/business/me', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    const data = await jsonOrThrow<{ business: BusinessProfileEntry }>(res);
    return data.business;
  },
  async requestBusinessVerification(): Promise<BusinessProfileEntry> {
    const res = await authFetch('/api/business/verify-request', { method: 'POST' });
    const data = await jsonOrThrow<{ business: BusinessProfileEntry }>(res);
    return data.business;
  },
  async getUserBusinessProfile(userId: number): Promise<BusinessProfileEntry | null> {
    const res = await authFetch(`/api/business/user/${userId}`);
    const data = await jsonOrThrow<{ business: BusinessProfileEntry | null }>(res);
    return data.business;
  },
  async recordBusinessInquiry(userId: number): Promise<void> {
    await authFetch(`/api/business/user/${userId}/inquiry`, { method: 'POST' }).catch(() => undefined);
  },
  async getBusinessAnnouncements(): Promise<
    Array<{
      userId: number;
      businessName: string;
      category: string;
      verified: boolean;
      announcementText: string;
      accentColor: string;
      ownerAvatar: string | null;
      updatedAt: string;
    }>
  > {
    const res = await authFetch('/api/business/announcements');
    const data = await jsonOrThrow<{
      announcements: Array<{
        userId: number;
        businessName: string;
        category: string;
        verified: boolean;
        announcementText: string;
        accentColor: string;
        ownerAvatar: string | null;
        updatedAt: string;
      }>;
    }>(res);
    return data.announcements;
  },

  // ---------------- ADMIN REVENUE DASHBOARD ----------------
  async getAdminOverview(params?: {
    range?: '7d' | '30d' | '90d' | 'all';
    from?: string;
    to?: string;
  }): Promise<AdminRevenueOverview> {
    const sp = new URLSearchParams();
    if (params?.range) sp.set('range', params.range);
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    const res = await authFetch(`/api/admin/overview?${sp.toString()}`);
    const data = await jsonOrThrow<{ overview: AdminRevenueOverview }>(res);
    return data.overview;
  },
  async getAdminTransactions(params?: {
    range?: '7d' | '30d' | '90d' | 'all';
    from?: string;
    to?: string;
    status?: string;
    provider?: string;
    q?: string;
  }): Promise<PaymentTransactionEntry[]> {
    const sp = new URLSearchParams();
    if (params?.range) sp.set('range', params.range);
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    if (params?.status) sp.set('status', params.status);
    if (params?.provider) sp.set('provider', params.provider);
    if (params?.q) sp.set('q', params.q);
    const res = await authFetch(`/api/admin/transactions?${sp.toString()}`);
    const data = await jsonOrThrow<{ transactions: PaymentTransactionEntry[] }>(res);
    return data.transactions;
  },
  async refundAdminTransaction(id: number, reason?: string): Promise<void> {
    const res = await authFetch(`/api/admin/transactions/${id}/refund`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    await jsonOrThrow(res);
  },
  async getAdminAds(): Promise<AdCampaignEntry[]> {
    const res = await authFetch('/api/admin/ads');
    const data = await jsonOrThrow<{ ads: AdCampaignEntry[] }>(res);
    return data.ads;
  },
  async createAdminAd(payload: {
    title: string;
    sponsorName: string;
    headline: string;
    body: string;
    bannerUrl?: string | null;
    destinationUrl: string;
    ctaLabel: string;
    status: 'active' | 'paused' | 'scheduled' | 'ended';
    startAt?: string;
    endAt?: string | null;
    budgetNgn?: number;
  }): Promise<AdCampaignEntry> {
    const res = await authFetch('/api/admin/ads', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = await jsonOrThrow<{ ad: AdCampaignEntry }>(res);
    return data.ad;
  },
  async updateAdminAd(id: number, patch: Partial<AdCampaignEntry>): Promise<void> {
    const res = await authFetch(`/api/admin/ads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await jsonOrThrow(res);
  },
  async deleteAdminAd(id: number): Promise<void> {
    const res = await authFetch(`/api/admin/ads/${id}`, { method: 'DELETE' });
    await jsonOrThrow(res);
  },
  async getAdminBusinesses(): Promise<
    Array<BusinessProfileEntry & { ownerEmail: string; ownerName: string }>
  > {
    const res = await authFetch('/api/admin/businesses');
    const data = await jsonOrThrow<{
      businesses: Array<BusinessProfileEntry & { ownerEmail: string; ownerName: string }>;
    }>(res);
    return data.businesses;
  },
  async updateBusinessVerification(
    userId: number,
    status: 'verified' | 'rejected' | 'pending' | 'unverified',
    note?: string
  ): Promise<void> {
    const res = await authFetch(`/api/admin/businesses/${userId}/verification`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    });
    await jsonOrThrow(res);
  },
  async getAdminUsers(): Promise<DbUser[]> {
    const res = await authFetch('/api/admin/users');
    const data = await jsonOrThrow<{ users: DbUser[] }>(res);
    return data.users;
  },
  async updateUserRole(userId: number, role: 'user' | 'admin'): Promise<void> {
    const res = await authFetch(`/api/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
    await jsonOrThrow(res);
  },
  async getAdminAuditLogs(): Promise<
    Array<{
      id: number;
      actorUserId: number | null;
      actorEmail: string;
      action: string;
      targetType: string;
      targetId: string;
      metadata: Record<string, unknown> | null;
      ipAddress: string | null;
      createdAt: string;
    }>
  > {
    const res = await authFetch('/api/admin/audit-logs');
    const data = await jsonOrThrow<{
      logs: Array<{
        id: number;
        actorUserId: number | null;
        actorEmail: string;
        action: string;
        targetType: string;
        targetId: string;
        metadata: Record<string, unknown> | null;
        ipAddress: string | null;
        createdAt: string;
      }>;
    }>(res);
    return data.logs;
  },
};

// Client-side image compression before upload (low data usage)
export function compressImageFile(file: File, maxDim = 1280, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(String(reader.result));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const keepPng = file.type === 'image/png' || file.type === 'image/webp';
        resolve(
          canvas.toDataURL(
            keepPng ? (file.type as 'image/png' | 'image/webp') : 'image/jpeg',
            quality
          )
        );
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

// Notification chime via Web Audio API
export const playNotificationSound = () => {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(659.25, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(987.77, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.11, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.34);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Blocked before user gesture
  }
};
