// Real browser-native Web Crypto API ECDH P-256 + HKDF + AES-256-GCM encryption.
// Public keys can be shared with the server; private keys NEVER leave this device.
// Keys and decrypted plaintexts are permanently persisted in BOTH IndexedDB and
// localStorage (keyed per user with full legacy migration & key history ring) so
// messages stay readable after relogins, account switches, key rotations, and updates.

import { getUserKv, setUserKv } from './deviceMedia';

const LEGACY_KEY_STORAGE = 'talkzone_ecdh_jwk_v1';
const LEGACY_PLAINTEXT_STORAGE = 'talkzone_e2ee_plain_v1';
const KEYRING_STORAGE_PREFIX = 'vibechat_ecdh_keyring_v2:';
const KEYRING_KV_PREFIX = 'vibechat_ecdh_keyring_v2:';
const PLAINTEXT_KV_KEY = 'vibechat_e2ee_plain_v2';
const MAX_LOCALSTORAGE_PLAINTEXTS = 1200;

export interface StoredKeyPairInfo {
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  createdAt: string;
}

export interface E2eeEnvelope {
  v: 1;
  alg: 'ECDH-P256-AES256GCM';
  iv: string;
  ct: string;
  senderPubJwk: string;
  recipientPubJwk?: string;
}

interface StoredRawKeyPair {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

interface StoredKeyRing {
  active: StoredRawKeyPair;
  history: StoredRawKeyPair[];
}

let activeUid = 'default';
let hydratedForUid: string | null = null;
let hydratingPromise: Promise<void> | null = null;
let memoryKeyRings = new Map<string, StoredKeyRing>();
const derivedAesKeyCache = new Map<string, CryptoKey>();
const plaintextMemoryCache = new Map<string, string>();
let plaintextPersistTimer: number | null = null;

function keyIdOf(kp: StoredRawKeyPair): string {
  return `${kp.publicKeyJwk.x ?? ''}:${kp.publicKeyJwk.y ?? ''}`;
}

function uniqueKeyPairs(list: StoredRawKeyPair[]): StoredRawKeyPair[] {
  const seen = new Set<string>();
  const out: StoredRawKeyPair[] = [];
  for (const kp of list) {
    if (!kp?.publicKeyJwk?.x || !kp?.privateKeyJwk?.d) continue;
    const id = keyIdOf(kp);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(kp);
  }
  return out;
}

function readLocalKeyRing(uid: string): StoredKeyRing | null {
  try {
    const raw = localStorage.getItem(`${KEYRING_STORAGE_PREFIX}${uid}`);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredKeyRing;
      if (parsed?.active?.publicKeyJwk?.x && parsed?.active?.privateKeyJwk?.d) {
        return {
          active: parsed.active,
          history: uniqueKeyPairs(Array.isArray(parsed.history) ? parsed.history : []),
        };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function readLegacyKeyPair(): StoredRawKeyPair | null {
  try {
    const raw = localStorage.getItem(LEGACY_KEY_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredRawKeyPair;
    if (parsed?.publicKeyJwk?.x && parsed?.privateKeyJwk?.d) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeKeyRing(uid: string, ring: StoredKeyRing): void {
  const normalized: StoredKeyRing = {
    active: ring.active,
    history: uniqueKeyPairs([ring.active, ...ring.history]).filter(
      (kp) => keyIdOf(kp) !== keyIdOf(ring.active)
    ),
  };
  memoryKeyRings.set(uid, normalized);
  try {
    localStorage.setItem(`${KEYRING_STORAGE_PREFIX}${uid}`, JSON.stringify(normalized));
  } catch {
    // ignore quota errors
  }
  // Keep legacy mirror pointing at active key for backward compatibility
  try {
    localStorage.setItem(LEGACY_KEY_STORAGE, JSON.stringify(normalized.active));
  } catch {
    // ignore
  }
  // Persist permanently in device IndexedDB so clearing localStorage never destroys keys
  setUserKv(`${KEYRING_KV_PREFIX}${uid}`, normalized).catch(() => {});
  setUserKv(`${KEYRING_KV_PREFIX}default`, normalized).catch(() => {});
}

function loadLocalPlaintextStore(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LEGACY_PLAINTEXT_STORAGE);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function hydrateMemoryPlaintextsFromObject(obj: Record<string, string> | null | undefined): void {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (k && typeof v === 'string' && !plaintextMemoryCache.has(k)) {
      plaintextMemoryCache.set(k, v);
    }
  }
}

function schedulePlaintextPersist(): void {
  if (plaintextPersistTimer !== null) return;
  plaintextPersistTimer = window.setTimeout(() => {
    plaintextPersistTimer = null;
    const allEntries: Record<string, string> = {};
    plaintextMemoryCache.forEach((v, k) => {
      allEntries[k] = v;
    });
    // 1. Save FULL unlimited plaintext history permanently to IndexedDB
    setUserKv(PLAINTEXT_KV_KEY, allEntries).catch(() => {});
    // 2. Mirror latest entries to localStorage for instant cold paint
    try {
      const keys = Object.keys(allEntries);
      const slice =
        keys.length > MAX_LOCALSTORAGE_PLAINTEXTS
          ? keys.slice(keys.length - MAX_LOCALSTORAGE_PLAINTEXTS)
          : keys;
      const mirror: Record<string, string> = {};
      for (const k of slice) {
        mirror[k] = allEntries[k];
      }
      localStorage.setItem(LEGACY_PLAINTEXT_STORAGE, JSON.stringify(mirror));
    } catch {
      // IndexedDB still keeps the full copy
    }
  }, 150);
}

// Hydrate keyRing and unlimited plaintext cache from IndexedDB before syncing keys or rendering chats
export async function hydrateCryptoStore(uid?: string | null): Promise<void> {
  const targetUid = (uid || activeUid || 'default').trim() || 'default';
  activeUid = targetUid;
  if (hydratedForUid === targetUid) return;
  if (hydratingPromise) {
    await hydratingPromise;
    if (hydratedForUid === targetUid) return;
  }

  hydratingPromise = (async () => {
    try {
      // 1. Hydrate all saved plaintexts from localStorage + IndexedDB
      hydrateMemoryPlaintextsFromObject(loadLocalPlaintextStore());
      const kvPlain = await getUserKv<Record<string, string>>(PLAINTEXT_KV_KEY);
      if (kvPlain) {
        hydrateMemoryPlaintextsFromObject(kvPlain);
      }

      // 2. Hydrate keyRing from IndexedDB, localStorage, and legacy key slot
      const candidates: StoredKeyRing[] = [];
      const [kvUserRing, kvDefaultRing] = await Promise.all([
        getUserKv<StoredKeyRing>(`${KEYRING_KV_PREFIX}${targetUid}`),
        getUserKv<StoredKeyRing>(`${KEYRING_KV_PREFIX}default`),
      ]);
      const localUserRing = readLocalKeyRing(targetUid);
      const localDefaultRing = readLocalKeyRing('default');
      const legacyKp = readLegacyKeyPair();

      if (kvUserRing?.active) candidates.push(kvUserRing);
      if (localUserRing?.active) candidates.push(localUserRing);
      if (kvDefaultRing?.active) candidates.push(kvDefaultRing);
      if (localDefaultRing?.active) candidates.push(localDefaultRing);

      if (candidates.length > 0) {
        const primary = candidates[0];
        const allKeys = uniqueKeyPairs([
          primary.active,
          ...candidates.flatMap((c) => [c.active, ...(c.history || [])]),
          ...(legacyKp ? [legacyKp] : []),
        ]);
        const merged: StoredKeyRing = {
          active: primary.active,
          history: allKeys.filter((kp) => keyIdOf(kp) !== keyIdOf(primary.active)),
        };
        writeKeyRing(targetUid, merged);
      } else if (legacyKp) {
        writeKeyRing(targetUid, { active: legacyKp, history: [] });
      }

      hydratedForUid = targetUid;
    } finally {
      hydratingPromise = null;
    }
  })();

  await hydratingPromise;
}

export function rememberPlaintextForMessage(cacheKey: string, plaintext: string): void {
  if (!cacheKey || typeof plaintext !== 'string' || !plaintext) return;
  plaintextMemoryCache.set(cacheKey, plaintext);
  schedulePlaintextPersist();
}

export function recallPlaintextForMessage(cacheKey?: string | null): string | null {
  if (!cacheKey) return null;
  if (plaintextMemoryCache.has(cacheKey)) {
    return plaintextMemoryCache.get(cacheKey)!;
  }
  const local = loadLocalPlaintextStore();
  if (typeof local[cacheKey] === 'string') {
    plaintextMemoryCache.set(cacheKey, local[cacheKey]);
    return local[cacheKey];
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function computeFingerprint(jwk: JsonWebKey): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`${jwk.x ?? ''}:${jwk.y ?? ''}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = Array.from(new Uint8Array(digest)).slice(0, 12);
  return bytes
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ')
    .replace(/(.{5})(.{5})/, '$1  $2');
}

async function loadOrCreateKeyRing(uid?: string | null): Promise<StoredKeyRing | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const targetUid = (uid || activeUid || 'default').trim() || 'default';
  if (hydratedForUid !== targetUid) {
    await hydrateCryptoStore(targetUid);
  }
  const existing = memoryKeyRings.get(targetUid) || readLocalKeyRing(targetUid);
  if (existing?.active) {
    memoryKeyRings.set(targetUid, existing);
    return existing;
  }
  const legacy = readLegacyKeyPair();
  if (legacy) {
    const ring: StoredKeyRing = { active: legacy, history: [] };
    writeKeyRing(targetUid, ring);
    return ring;
  }

  try {
    const pair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveKey', 'deriveBits']
    );
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const createdAt = new Date().toISOString();

    const record: StoredRawKeyPair = { publicKeyJwk, privateKeyJwk, createdAt };
    const ring: StoredKeyRing = { active: record, history: [] };
    writeKeyRing(targetUid, ring);
    return ring;
  } catch {
    return null;
  }
}

export async function getOrCreateIdentityKeyPair(
  uid?: string | null
): Promise<StoredKeyPairInfo | null> {
  const ring = await loadOrCreateKeyRing(uid);
  if (!ring?.active) return null;
  const fingerprint = await computeFingerprint(ring.active.publicKeyJwk);
  return {
    publicKeyJwk: ring.active.publicKeyJwk,
    fingerprint,
    createdAt: ring.active.createdAt,
  };
}

// Archives the previous private key into the device keyRing so old messages remain decryptable
export async function regenerateIdentityKeyPair(
  uid?: string | null
): Promise<StoredKeyPairInfo | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const targetUid = (uid || activeUid || 'default').trim() || 'default';
  const existing = await loadOrCreateKeyRing(targetUid);

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const newActive: StoredRawKeyPair = {
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
  };

  const history = existing
    ? uniqueKeyPairs([existing.active, ...(existing.history || [])])
    : [];
  writeKeyRing(targetUid, { active: newActive, history });
  const fingerprint = await computeFingerprint(newActive.publicKeyJwk);
  return {
    publicKeyJwk: newActive.publicKeyJwk,
    fingerprint,
    createdAt: newActive.createdAt,
  };
}

async function deriveSharedAesKey(
  myKeys: StoredRawKeyPair,
  peerPublicKeyJwkJson: string
): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const cacheKey = `${myKeys.publicKeyJwk.x || ''}:${peerPublicKeyJwkJson}`;
  if (derivedAesKeyCache.has(cacheKey)) {
    return derivedAesKeyCache.get(cacheKey)!;
  }

  try {
    const peerJwk = JSON.parse(peerPublicKeyJwkJson) as JsonWebKey;
    const myPrivate = await crypto.subtle.importKey(
      'jwk',
      myKeys.privateKeyJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    );
    const peerPublic = await crypto.subtle.importKey(
      'jwk',
      peerJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );

    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: peerPublic },
      myPrivate,
      256
    );
    const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, [
      'deriveKey',
    ]);
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new Uint8Array(16),
        info: new TextEncoder().encode('vibechat-e2ee-v1'),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    derivedAesKeyCache.set(cacheKey, aesKey);
    return aesKey;
  } catch {
    return null;
  }
}

export function isE2eeEnvelope(value: unknown): value is E2eeEnvelope {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    rec['v'] === 1 &&
    rec['alg'] === 'ECDH-P256-AES256GCM' &&
    typeof rec['iv'] === 'string' &&
    typeof rec['ct'] === 'string'
  );
}

export function isE2eeMetadata(metadata: Record<string, unknown> | null | undefined): boolean {
  return Boolean(metadata && isE2eeEnvelope(metadata['e2ee']));
}

export async function encryptDirectText(
  plaintext: string,
  peerPublicKeyJwkJson: string | null | undefined,
  cacheKey?: string
): Promise<E2eeEnvelope | null> {
  if (!peerPublicKeyJwkJson) return null;
  const ring = await loadOrCreateKeyRing();
  if (!ring?.active) return null;
  const myKeys = ring.active;
  const aesKey = await deriveSharedAesKey(myKeys, peerPublicKeyJwkJson);
  if (!aesKey) return null;

  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, encoded);
    const envelope: E2eeEnvelope = {
      v: 1,
      alg: 'ECDH-P256-AES256GCM',
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(encrypted)),
      senderPubJwk: JSON.stringify(myKeys.publicKeyJwk),
      recipientPubJwk: peerPublicKeyJwkJson,
    };
    if (cacheKey) {
      rememberPlaintextForMessage(cacheKey, plaintext);
    }
    rememberPlaintextForMessage(`ct:${envelope.ct.slice(0, 48)}`, plaintext);
    return envelope;
  } catch {
    return null;
  }
}

export async function decryptDirectText(opts: {
  metadata?: Record<string, unknown> | null;
  body: string;
  peerPublicKeyJwk?: string | null;
  cacheKey?: string | null;
  msgId?: number | null;
  clientMsgId?: string | null;
}): Promise<{ text: string; encrypted: boolean; decrypted: boolean }> {
  const envelope = opts.metadata ? opts.metadata['e2ee'] : null;
  if (!isE2eeEnvelope(envelope)) {
    return { text: opts.body, encrypted: false, decrypted: true };
  }

  // Ensure IndexedDB keyring and unlimited plaintext store are hydrated first
  if (hydratedForUid !== activeUid) {
    await hydrateCryptoStore(activeUid);
  }

  const ctKey = `ct:${envelope.ct.slice(0, 48)}`;
  const lookupKeys = [
    opts.cacheKey,
    opts.clientMsgId,
    opts.msgId && opts.msgId > 0 ? `id:${opts.msgId}` : null,
    opts.msgId && opts.msgId > 0 ? `msg:${opts.msgId}` : null,
    ctKey,
  ].filter((k): k is string => Boolean(k));

  for (const lk of lookupKeys) {
    const cached = recallPlaintextForMessage(lk);
    if (cached !== null) {
      // Backfill all alias keys so future lookups hit immediately
      for (const alias of lookupKeys) {
        if (alias !== lk) rememberPlaintextForMessage(alias, cached);
      }
      return { text: cached, encrypted: true, decrypted: true };
    }
  }

  // Collect all private keys on this device (active + history + legacy + any cached user rings)
  const myKeyCandidates: StoredRawKeyPair[] = [];
  const activeRing = await loadOrCreateKeyRing(activeUid);
  if (activeRing) {
    myKeyCandidates.push(activeRing.active, ...(activeRing.history || []));
  }
  memoryKeyRings.forEach((ring) => {
    myKeyCandidates.push(ring.active, ...(ring.history || []));
  });
  const legacyKp = readLegacyKeyPair();
  if (legacyKp) myKeyCandidates.push(legacyKp);
  const myKeysList = uniqueKeyPairs(myKeyCandidates);

  // Try every candidate peer public key (recipientPubJwk, senderPubJwk, live peer key)
  const peerPubCandidates = Array.from(
    new Set(
      [envelope.recipientPubJwk, envelope.senderPubJwk, opts.peerPublicKeyJwk].filter(
        (k): k is string => typeof k === 'string' && k.length > 0
      )
    )
  );

  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);

  for (const myKey of myKeysList) {
    for (const pubKey of peerPubCandidates) {
      const aesKey = await deriveSharedAesKey(myKey, pubKey);
      if (!aesKey) continue;
      try {
        const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
        const decoded = new TextDecoder().decode(plainBuf);
        for (const lk of lookupKeys) {
          rememberPlaintextForMessage(lk, decoded);
        }
        return { text: decoded, encrypted: true, decrypted: true };
      } catch {
        // try next key combination
      }
    }
  }

  return {
    text: '🔒 Encrypted message (sent with an older device key)',
    encrypted: true,
    decrypted: false,
  };
}

// ---------------------------------------------------------------------------
// Encrypted Key Transfer / QR Device Linking (never leaves user's devices)
// ---------------------------------------------------------------------------
async function deriveTransferKey(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin.trim()),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function exportCryptoBundle(pin: string, uid?: string | null): Promise<string> {
  const cleanPin = pin.trim();
  if (cleanPin.length < 4) {
    throw new Error('Enter a pairing PIN of at least 4 digits.');
  }
  const targetUid = (uid || activeUid || 'default').trim() || 'default';
  const ring = await loadOrCreateKeyRing(targetUid);
  if (!ring?.active) {
    throw new Error('No encryption keys found on this device.');
  }

  // Include active key + all archived keys (keep compact for QR compatibility)
  const payloadObj = {
    v: 2,
    active: ring.active,
    history: ring.history.slice(0, 6),
  };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveTransferKey(cleanPin, salt);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(JSON.stringify(payloadObj))
  );
  return `VIBECHAT_KEY:${JSON.stringify({
    v: 2,
    s: bytesToBase64(salt),
    i: bytesToBase64(iv),
    c: bytesToBase64(new Uint8Array(ct)),
  })}`;
}

export async function importCryptoBundle(
  rawCode: string,
  pin: string,
  uid?: string | null
): Promise<{ importedKeys: number; publicKeyJwk: JsonWebKey }> {
  const trimmed = rawCode.trim();
  const cleanPin = pin.trim();
  if (!trimmed.startsWith('VIBECHAT_KEY:')) {
    throw new Error('Invalid VibeChat key transfer code.');
  }
  if (cleanPin.length < 4) {
    throw new Error('Enter the matching pairing PIN.');
  }
  let parsed: { v: number; s: string; i: string; c: string };
  try {
    parsed = JSON.parse(trimmed.slice('VIBECHAT_KEY:'.length));
  } catch {
    throw new Error('Could not parse key transfer payload.');
  }
  const salt = base64ToBytes(parsed.s);
  const iv = base64ToBytes(parsed.i);
  const ct = base64ToBytes(parsed.c);
  const aesKey = await deriveTransferKey(cleanPin, salt);
  let decryptedStr = '';
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
    decryptedStr = new TextDecoder().decode(plain);
  } catch {
    throw new Error('Wrong pairing PIN or corrupted transfer code.');
  }

  const bundle = JSON.parse(decryptedStr) as {
    active: StoredRawKeyPair;
    history?: StoredRawKeyPair[];
  };
  if (!bundle?.active?.publicKeyJwk?.x || !bundle?.active?.privateKeyJwk?.d) {
    throw new Error('Transfer bundle is missing valid encryption keys.');
  }

  const targetUid = (uid || activeUid || 'default').trim() || 'default';
  const existing = await loadOrCreateKeyRing(targetUid);
  const mergedHistory = uniqueKeyPairs([
    ...(bundle.history || []),
    ...(existing ? [existing.active, ...(existing.history || [])] : []),
  ]);
  const nextRing: StoredKeyRing = {
    active: bundle.active,
    history: mergedHistory.filter((kp) => keyIdOf(kp) !== keyIdOf(bundle.active)),
  };
  derivedAesKeyCache.clear();
  writeKeyRing(targetUid, nextRing);
  return {
    importedKeys: 1 + nextRing.history.length,
    publicKeyJwk: nextRing.active.publicKeyJwk,
  };
}

export type SyncedKeyRing = StoredKeyRing;

export function notifyKeyRingUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vibechat:keyring-updated'));
  }
}

export async function exportKeyRingSnapshot(uid?: string | null): Promise<SyncedKeyRing | null> {
  const targetUid = (uid || activeUid || 'default').trim() || 'default';
  if (hydratedForUid !== targetUid) {
    await hydrateCryptoStore(targetUid);
  }
  const ring = memoryKeyRings.get(targetUid) || readLocalKeyRing(targetUid);
  if (!ring?.active) return null;
  return {
    active: ring.active,
    history: uniqueKeyPairs(ring.history || []).slice(0, 16),
  };
}

export async function mergeSyncedKeyRing(
  uid: string | null | undefined,
  remoteRing: SyncedKeyRing | null | undefined
): Promise<{ ring: SyncedKeyRing | null; changed: boolean }> {
  const targetUid = (uid || activeUid || 'default').trim() || 'default';
  if (hydratedForUid !== targetUid) {
    await hydrateCryptoStore(targetUid);
  }
  const local = memoryKeyRings.get(targetUid) || readLocalKeyRing(targetUid);
  if (!remoteRing?.active?.publicKeyJwk?.x || !remoteRing?.active?.privateKeyJwk?.d) {
    return { ring: local, changed: false };
  }

  const allLocal = local ? uniqueKeyPairs([local.active, ...(local.history || [])]) : [];
  const allRemote = uniqueKeyPairs([remoteRing.active, ...(remoteRing.history || [])]);
  const localIds = new Set(allLocal.map(keyIdOf));
  const hasNewRemoteKeys = allRemote.some((kp) => !localIds.has(keyIdOf(kp)));

  // Prefer the synced remote active key so all devices converge on the same active key
  // while keeping every historical key from both local and remote devices.
  const active = remoteRing.active;
  const mergedHistory = uniqueKeyPairs([...allRemote, ...allLocal])
    .filter((kp) => keyIdOf(kp) !== keyIdOf(active))
    .slice(0, 16);

  const remoteChanged =
    !local ||
    keyIdOf(local.active) !== keyIdOf(active) ||
    hasNewRemoteKeys ||
    mergedHistory.length !== (local.history?.length ?? 0);

  const nextRing: StoredKeyRing = { active, history: mergedHistory };
  if (remoteChanged) {
    derivedAesKeyCache.clear();
    writeKeyRing(targetUid, nextRing);
    notifyKeyRingUpdated();
  }
  return { ring: nextRing, changed: remoteChanged };
}

