import type { ChatMessage, ConversationSummary, DbUser } from '../types';
import { api } from './api';
import {
  applyPersonalization,
  loadPersonalization,
  saveChatTheme,
  savePersonalization,
  type ChatThemeOverride,
  type PersonalizationConfig,
} from './appearance';
import {
  isChatSoundsEnabled,
  loadGlobalNotificationTone,
  saveGlobalNotificationTone,
  setChatSoundsEnabled,
  type NotificationToneId,
} from './chatSounds';
import { loadLockedChatIds, saveLockedChatIds } from './lockedChats';
import { loadCachedMessages, saveCachedMessages } from './offlineCache';

export interface EncryptedBackupEnvelope {
  version: 1;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface DecryptedCloudBackup {
  version: 1;
  exportedAt: string;
  theme: 'dark' | 'light';
  personalization: PersonalizationConfig;
  chatThemes: Record<string, ChatThemeOverride>;
  customFilters: string[];
  globalTone: NotificationToneId;
  chatSoundsEnabled: boolean;
  lockedChatIds: number[];
  conversations: Array<{
    id: number;
    name: string;
    type: string;
    messages: ChatMessage[];
  }>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  if (!window.crypto?.subtle) {
    throw new Error('Web Crypto encryption is unavailable in this browser.');
  }
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 150_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function collectAllChatThemes(): Record<string, ChatThemeOverride> {
  const themes: Record<string, ChatThemeOverride> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('tz_chat_theme_v1_')) {
        const cid = k.slice('tz_chat_theme_v1_'.length);
        const raw = localStorage.getItem(k);
        if (cid && raw) {
          const parsed = JSON.parse(raw) as ChatThemeOverride;
          if (parsed && (parsed.accentColor || parsed.bubbleColor)) {
            themes[cid] = parsed;
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return themes;
}

export async function createEncryptedCloudBackup(
  passphrase: string,
  uid: string,
  me: DbUser,
  conversations: ConversationSummary[],
  customFilters: string[]
): Promise<{
  envelope: EncryptedBackupEnvelope;
  messageCount: number;
  conversationCount: number;
}> {
  const cleanPass = passphrase.trim();
  if (cleanPass.length < 4) {
    throw new Error('Enter a backup passphrase of at least 4 characters.');
  }

  let messageCount = 0;
  const convBackups: DecryptedCloudBackup['conversations'] = [];

  for (const conv of conversations) {
    let msgs: ChatMessage[] = [];
    try {
      msgs = await api.getMessages(conv.id);
    } catch {
      msgs = loadCachedMessages(uid, conv.id);
    }
    messageCount += msgs.length;
    convBackups.push({
      id: conv.id,
      name: conv.name,
      type: conv.type,
      messages: msgs.slice(-300),
    });
  }

  const payload: DecryptedCloudBackup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    theme: me.theme,
    personalization: loadPersonalization(),
    chatThemes: collectAllChatThemes(),
    customFilters,
    globalTone: loadGlobalNotificationTone(),
    chatSoundsEnabled: isChatSoundsEnabled(),
    lockedChatIds: loadLockedChatIds(me.id),
    conversations: convBackups,
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(cleanPass, salt);
  const cipherBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    jsonBytes
  );

  return {
    envelope: {
      version: 1,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    },
    messageCount,
    conversationCount: convBackups.length,
  };
}

export async function decryptAndRestoreCloudBackup(
  passphrase: string,
  uid: string,
  me: DbUser,
  envelope: { version: number; salt: string; iv: string; ciphertext: string }
): Promise<{
  restoredMessages: number;
  restoredConversations: number;
  customFilters: string[];
  lockedChatIds: number[];
  theme: 'dark' | 'light';
  exportedAt: string;
}> {
  const cleanPass = passphrase.trim();
  if (!cleanPass) {
    throw new Error('Enter your backup passphrase to decrypt.');
  }
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const cipher = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(cleanPass, salt);

  let decryptedBytes: ArrayBuffer;
  try {
    decryptedBytes = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      cipher as unknown as BufferSource
    );
  } catch {
    throw new Error('Wrong passphrase or corrupted backup.');
  }

  const parsed = JSON.parse(new TextDecoder().decode(decryptedBytes)) as DecryptedCloudBackup;
  if (!parsed || parsed.version !== 1) {
    throw new Error('Unsupported backup format.');
  }

  // Restore global theme & personalization
  if (parsed.personalization) {
    savePersonalization(parsed.personalization);
    applyPersonalization(parsed.personalization);
  }

  if (parsed.chatThemes && typeof parsed.chatThemes === 'object') {
    for (const [cid, theme] of Object.entries(parsed.chatThemes)) {
      const idNum = Number(cid);
      if (Number.isInteger(idNum) && idNum > 0) {
        saveChatTheme(idNum, theme);
      }
    }
  }

  const filters = Array.isArray(parsed.customFilters) ? parsed.customFilters : [];
  try {
    localStorage.setItem('talkzone_custom_filters', JSON.stringify(filters));
  } catch {
    // ignore
  }

  if (parsed.globalTone) {
    saveGlobalNotificationTone(parsed.globalTone);
  }
  if (typeof parsed.chatSoundsEnabled === 'boolean') {
    setChatSoundsEnabled(parsed.chatSoundsEnabled);
  }

  const lockedIds = Array.isArray(parsed.lockedChatIds) ? parsed.lockedChatIds : [];
  saveLockedChatIds(me.id, lockedIds);

  let restoredMessages = 0;
  const restoredConvs = Array.isArray(parsed.conversations) ? parsed.conversations : [];
  for (const c of restoredConvs) {
    if (Array.isArray(c.messages) && c.messages.length > 0) {
      saveCachedMessages(uid, c.id, c.messages);
      restoredMessages += c.messages.length;
    }
  }

  // Push restored theme/personalization preferences back to account sync
  await api
    .updatePreferences({
      theme: parsed.theme || me.theme,
      accentColor: parsed.personalization?.accentColor,
      bubbleColor: parsed.personalization?.bubbleColor,
      glassMode: parsed.personalization?.glassMode,
      globalTone: parsed.globalTone,
      chatSoundsEnabled: parsed.chatSoundsEnabled,
      lockedChatIds: lockedIds,
      chatThemes: parsed.chatThemes,
    })
    .catch(() => {});

  return {
    restoredMessages,
    restoredConversations: restoredConvs.length,
    customFilters: filters,
    lockedChatIds: lockedIds,
    theme: parsed.theme || me.theme,
    exportedAt: parsed.exportedAt,
  };
}
