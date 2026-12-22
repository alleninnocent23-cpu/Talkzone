import { authFetch } from './firebase';
import type {
  CallLogEntry,
  ChatMessage,
  ConversationMemberInfo,
  ConversationSummary,
  DbUser,
  DiscoverChannelEntry,
  PublicUser,
  SessionEntry,
  StarredMessageEntry,
  StatusItem,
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
  async getSessions(): Promise<SessionEntry[]> {
    const res = await authFetch('/api/me/sessions');
    const data = await jsonOrThrow<{ sessions: SessionEntry[] }>(res);
    return data.sessions;
  },
  async removeSession(id: number): Promise<void> {
    const res = await authFetch(`/api/me/sessions/${id}`, { method: 'DELETE' });
    await jsonOrThrow(res);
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
  async startDirectChat(userId: number): Promise<ConversationSummary> {
    const res = await authFetch('/api/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
    const data = await jsonOrThrow<{ conversation: ConversationSummary }>(res);
    return data.conversation;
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
    messages: Array<{ id: number; conversationId: number; body: string; senderName: string; createdAt: string }>;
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
  }): Promise<{ preferences: Record<string, unknown>; updatedAt: string }> {
    const res = await authFetch('/api/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch),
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
