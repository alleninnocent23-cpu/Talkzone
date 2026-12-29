// Real device-local user storage backed by browser/phone IndexedDB.
// All photos, videos, voice notes, files, custom stickers, custom backgrounds,
// and offline message caches are persisted directly on the user's device storage.

const DB_NAME = 'talkzone_device_media_v1';
const DB_VERSION = 2;
const STORE_NAME = 'media';
const KV_STORE_NAME = 'kv';

export interface StoredDeviceMedia {
  mediaId: string;
  blob: Blob;
  mime: string;
  fileName: string;
  size: number;
  savedAt: number;
  expiresAt?: number;
}

const objectUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;
let persistRequested = false;

function ensurePersistentStorage(): void {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore
  }
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  ensurePersistentStorage();
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'mediaId' });
      }
      if (!db.objectStoreNames.contains(KV_STORE_NAME)) {
        db.createObjectStore(KV_STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Could not open device storage'));
    };
    req.onblocked = () => {
      dbPromise = null;
    };
  });
  return dbPromise;
}

export async function getUserKv<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(KV_STORE_NAME, 'readonly');
      const req = tx.objectStore(KV_STORE_NAME).get(key);
      req.onsuccess = () => {
        const res = req.result as { key: string; value: T } | undefined;
        resolve(res ? res.value : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function setUserKv<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KV_STORE_NAME, 'readwrite');
    tx.objectStore(KV_STORE_NAME).put({ key, value, updatedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to write user storage'));
  });
}

export async function deleteUserKv(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KV_STORE_NAME, 'readwrite');
      tx.objectStore(KV_STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export function isLocalMediaRef(url?: string | null): boolean {
  return Boolean(url && url.startsWith('local:'));
}

export function extractLocalMediaId(url: string): string {
  return url.slice('local:'.length).trim();
}

export function createLocalMediaId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const match = dataUrl.match(/^data:([^;,]*)?(?:;[^,]+)*;base64,(.+)$/i);
  if (!match) {
    throw new Error('Invalid media data');
  }
  const mime = match[1] || 'application/octet-stream';
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function saveDeviceMedia(
  mediaId: string,
  blob: Blob,
  mime: string,
  fileName: string,
  opts?: { expiresAt?: number; skipMaterialize?: boolean }
): Promise<StoredDeviceMedia> {
  const normalizedMime = mime || blob.type || 'application/octet-stream';
  // Materialize small File/content-URI Blobs (<= 32 MB) into an in-memory Blob so
  // Android WebView IndexedDB structured cloning never fails with DataCloneError or
  // NotReadableError, while skipping the extra copy for fresh in-memory Blobs.
  let stableBlob = blob;
  if (!opts?.skipMaterialize && blob instanceof File && blob.size <= 32 * 1024 * 1024) {
    try {
      const buf = await blob.arrayBuffer();
      stableBlob = new Blob([buf], { type: normalizedMime });
    } catch {
      stableBlob = blob;
    }
  }

  const record: StoredDeviceMedia = {
    mediaId,
    blob: stableBlob,
    mime: normalizedMime,
    fileName: fileName || 'vibechat-media',
    size: stableBlob.size,
    savedAt: Date.now(),
    ...(opts?.expiresAt ? { expiresAt: opts.expiresAt } : {}),
  };

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save media on device'));
  });

  // Prime object URL cache
  if (objectUrlCache.has(mediaId)) {
    URL.revokeObjectURL(objectUrlCache.get(mediaId)!);
  }
  objectUrlCache.set(mediaId, URL.createObjectURL(stableBlob));
  return record;
}

export async function getDeviceMedia(mediaId: string): Promise<StoredDeviceMedia | null> {
  try {
    const db = await openDb();
    return await new Promise<StoredDeviceMedia | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(mediaId);
      req.onsuccess = () => resolve((req.result as StoredDeviceMedia | undefined) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getDeviceMediaUrl(mediaId: string): Promise<string | null> {
  const cached = objectUrlCache.get(mediaId);
  if (cached) return cached;
  const record = await getDeviceMedia(mediaId);
  if (!record) return null;
  const url = URL.createObjectURL(record.blob);
  objectUrlCache.set(mediaId, url);
  return url;
}

export async function deleteDeviceMedia(mediaId: string): Promise<void> {
  if (!mediaId) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(mediaId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  const url = objectUrlCache.get(mediaId);
  if (url) {
    URL.revokeObjectURL(url);
    objectUrlCache.delete(mediaId);
  }
}

export async function deleteDeviceMediaBatch(mediaIds: string[]): Promise<void> {
  const unique = Array.from(new Set(mediaIds.filter(Boolean)));
  for (const id of unique) {
    await deleteDeviceMedia(id);
  }
}

export async function downloadDeviceMedia(
  mediaId: string,
  fallbackName = 'vibechat-media'
): Promise<boolean> {
  const record = await getDeviceMedia(mediaId);
  if (!record) return false;
  const url = URL.createObjectURL(record.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = record.fileName || fallbackName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export async function getDeviceStorageUsage(): Promise<{
  count: number;
  totalBytes: number;
}> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredDeviceMedia[]) || [];
        const totalBytes = items.reduce((sum, item) => sum + (item.size || 0), 0);
        resolve({ count: items.length, totalBytes });
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0 });
    });
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

export async function listAllDeviceMedia(): Promise<
  Array<{
    mediaId: string;
    mime: string;
    fileName: string;
    size: number;
    savedAt: number;
    expiresAt?: number;
  }>
> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredDeviceMedia[]) || [];
        resolve(
          items.map((item) => ({
            mediaId: item.mediaId,
            mime: item.mime || 'application/octet-stream',
            fileName: item.fileName || 'media',
            size: item.size || item.blob?.size || 0,
            savedAt: item.savedAt || 0,
            ...(item.expiresAt ? { expiresAt: item.expiresAt } : {}),
          }))
        );
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function clearDeviceMedia(includeStickers = false): Promise<void> {
  try {
    const db = await openDb();
    if (includeStickers) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } else {
      const keys = await new Promise<string[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAllKeys();
        req.onsuccess = () => resolve((req.result as string[]) || []);
        req.onerror = () => resolve([]);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const k of keys) {
          if (!String(k).startsWith('stk-')) {
            store.delete(k);
          }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } finally {
    objectUrlCache.forEach((url, key) => {
      if (includeStickers || !key.startsWith('stk-')) {
        URL.revokeObjectURL(url);
        objectUrlCache.delete(key);
      }
    });
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const LOCAL_ALIAS_KEY = 'vibechat_local_media_aliases_v1';

const STATUS_MEDIA_TTL_MS = 24 * 60 * 60 * 1000;

interface LocalAliasEntry {
  mediaId: string;
  isVideo: boolean;
  expiresAt?: number;
  pinned?: boolean;
}

const AVATAR_POSTERS_KEY = 'vibechat_avatar_posters_v1';

function readAliasMap(): Record<string, LocalAliasEntry> {
  try {
    const raw = localStorage.getItem(LOCAL_ALIAS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, LocalAliasEntry>) : {};
  } catch {
    return {};
  }
}

function writeAliasMap(map: Record<string, LocalAliasEntry>): void {
  try {
    localStorage.setItem(LOCAL_ALIAS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage limits
  }
}

export function registerRemoteLocalMediaAlias(
  remoteUrl: string,
  mediaId: string,
  isVideo: boolean,
  expiresAt?: number,
  pinned = false
): void {
  if (!remoteUrl || !mediaId) return;
  const map = readAliasMap();
  const keys = Object.keys(map);
  if (keys.length > 120) {
    // Evict oldest non-pinned entry first so profile picture aliases are never lost
    const evictKey = keys.find((k) => !map[k]?.pinned) || keys[0];
    delete map[evictKey];
  }
  const existing = map[remoteUrl];
  map[remoteUrl] = {
    mediaId,
    isVideo,
    ...(expiresAt ? { expiresAt } : {}),
    ...(pinned || existing?.pinned ? { pinned: true } : {}),
  };
  writeAliasMap(map);
}

export function getAvatarPoster(key?: string | null): string {
  if (!key) return '';
  try {
    const raw = localStorage.getItem(AVATAR_POSTERS_KEY);
    if (!raw) return '';
    const map = JSON.parse(raw) as Record<string, string>;
    return map[key] || '';
  } catch {
    return '';
  }
}

export function saveAvatarPoster(key: string, dataUrl: string): void {
  if (!key || !dataUrl || dataUrl.length > 90_000) return;
  try {
    const raw = localStorage.getItem(AVATAR_POSTERS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const keys = Object.keys(map);
    if (keys.length > 24 && !map[key]) {
      delete map[keys[0]];
    }
    map[key] = dataUrl;
    localStorage.setItem(AVATAR_POSTERS_KEY, JSON.stringify(map));
  } catch {
    // ignore quota limits
  }
}

export function getRemoteLocalMediaAlias(remoteUrl?: string | null): LocalAliasEntry | null {
  if (!remoteUrl) return null;
  const map = readAliasMap();
  const entry = map[remoteUrl];
  if (!entry) return null;
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    delete map[remoteUrl];
    writeAliasMap(map);
    return null;
  }
  return entry;
}

export function removeRemoteLocalMediaAlias(remoteUrl?: string | null): string | null {
  if (!remoteUrl) return null;
  const map = readAliasMap();
  const entry = map[remoteUrl];
  if (!entry) return null;
  delete map[remoteUrl];
  writeAliasMap(map);
  return entry.mediaId || null;
}

export async function cleanupLocalStatusMedia(mediaUrls: Array<string | null | undefined>): Promise<void> {
  const mediaIdsToDelete = new Set<string>();
  for (const raw of mediaUrls) {
    if (!raw) continue;
    if (isLocalMediaRef(raw)) {
      const id = extractLocalMediaId(raw);
      if (id) mediaIdsToDelete.add(id);
    } else {
      const aliasedId = removeRemoteLocalMediaAlias(raw);
      if (aliasedId) mediaIdsToDelete.add(aliasedId);
    }
  }
  for (const id of mediaIdsToDelete) {
    await deleteDeviceMedia(id);
  }
}

export async function pruneExpiredDeviceMedia(): Promise<number> {
  const now = Date.now();
  let removed = 0;

  // 1. Prune expired remote->local aliases (and queue their local blobs for deletion)
  const extraIds = new Set<string>();
  const map = readAliasMap();
  let aliasChanged = false;
  for (const [remoteUrl, entry] of Object.entries(map)) {
    if (entry?.expiresAt && entry.expiresAt <= now) {
      if (entry.mediaId) extraIds.add(entry.mediaId);
      delete map[remoteUrl];
      aliasChanged = true;
    }
  }
  if (aliasChanged) {
    writeAliasMap(map);
  }

  // 2. Scan IndexedDB and remove any expired media (explicit expiresAt or sts-* older than 24h)
  try {
    const db = await openDb();
    const records = await new Promise<StoredDeviceMedia[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredDeviceMedia[]) || []);
      req.onerror = () => resolve([]);
    });

    for (const rec of records) {
      const isExplicitlyExpired = Boolean(rec.expiresAt && rec.expiresAt <= now);
      const isLegacyExpiredStatus =
        rec.mediaId.startsWith('sts-') &&
        typeof rec.savedAt === 'number' &&
        now - rec.savedAt >= STATUS_MEDIA_TTL_MS;
      if (isExplicitlyExpired || isLegacyExpiredStatus || extraIds.has(rec.mediaId)) {
        extraIds.add(rec.mediaId);
      }
    }

    for (const id of extraIds) {
      await deleteDeviceMedia(id);
      removed += 1;
    }
  } catch {
    // ignore IndexedDB errors
  }

  return removed;
}
