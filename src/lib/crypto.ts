// Real browser-native Web Crypto API ECDH P-256 + HKDF + AES-256-GCM encryption.
// Public keys can be shared with the server; private keys never leave this device.

const KEY_STORAGE_KEY = 'talkzone_ecdh_jwk_v1';
const PLAINTEXT_CACHE_KEY = 'talkzone_e2ee_plain_v1';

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
}

interface StoredRawKeyPair {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

const derivedAesKeyCache = new Map<string, CryptoKey>();
const plaintextMemoryCache = new Map<string, string>();

function loadPlaintextStore(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PLAINTEXT_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function rememberPlaintextForMessage(cacheKey: string, plaintext: string): void {
  if (!cacheKey || !plaintext) return;
  plaintextMemoryCache.set(cacheKey, plaintext);
  try {
    const store = loadPlaintextStore();
    store[cacheKey] = plaintext;
    const keys = Object.keys(store);
    if (keys.length > 400) {
      for (const oldKey of keys.slice(0, keys.length - 400)) {
        delete store[oldKey];
      }
    }
    localStorage.setItem(PLAINTEXT_CACHE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

function recallPlaintextForMessage(cacheKey?: string | null): string | null {
  if (!cacheKey) return null;
  if (plaintextMemoryCache.has(cacheKey)) {
    return plaintextMemoryCache.get(cacheKey)!;
  }
  try {
    const store = loadPlaintextStore();
    if (typeof store[cacheKey] === 'string') {
      plaintextMemoryCache.set(cacheKey, store[cacheKey]);
      return store[cacheKey];
    }
  } catch {
    // ignore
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

async function loadOrCreateRawKeyPair(): Promise<StoredRawKeyPair | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    const existing = localStorage.getItem(KEY_STORAGE_KEY);
    if (existing) {
      return JSON.parse(existing) as StoredRawKeyPair;
    }

    const pair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveKey', 'deriveBits']
    );
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const createdAt = new Date().toISOString();

    const record: StoredRawKeyPair = { publicKeyJwk, privateKeyJwk, createdAt };
    localStorage.setItem(KEY_STORAGE_KEY, JSON.stringify(record));
    return record;
  } catch {
    return null;
  }
}

export async function getOrCreateIdentityKeyPair(): Promise<StoredKeyPairInfo | null> {
  const raw = await loadOrCreateRawKeyPair();
  if (!raw) return null;
  const fingerprint = await computeFingerprint(raw.publicKeyJwk);
  return { publicKeyJwk: raw.publicKeyJwk, fingerprint, createdAt: raw.createdAt };
}

export async function regenerateIdentityKeyPair(): Promise<StoredKeyPairInfo | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  localStorage.removeItem(KEY_STORAGE_KEY);
  derivedAesKeyCache.clear();
  return getOrCreateIdentityKeyPair();
}

async function deriveSharedAesKey(peerPublicKeyJwkJson: string): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const myKeys = await loadOrCreateRawKeyPair();
  if (!myKeys) return null;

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
        info: new TextEncoder().encode('chathub-e2ee-v1'),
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
  const myKeys = await loadOrCreateRawKeyPair();
  const aesKey = await deriveSharedAesKey(peerPublicKeyJwkJson);
  if (!myKeys || !aesKey) return null;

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
}): Promise<{ text: string; encrypted: boolean; decrypted: boolean }> {
  const envelope = opts.metadata ? opts.metadata['e2ee'] : null;
  if (!isE2eeEnvelope(envelope)) {
    return { text: opts.body, encrypted: false, decrypted: true };
  }

  const cached =
    recallPlaintextForMessage(opts.cacheKey) ||
    recallPlaintextForMessage(`ct:${envelope.ct.slice(0, 48)}`);
  if (cached !== null) {
    return { text: cached, encrypted: true, decrypted: true };
  }

  const candidateKeys = [opts.peerPublicKeyJwk, envelope.senderPubJwk].filter(
    (k): k is string => typeof k === 'string' && k.length > 0
  );

  for (const pubKey of candidateKeys) {
    const aesKey = await deriveSharedAesKey(pubKey);
    if (!aesKey) continue;
    try {
      const iv = base64ToBytes(envelope.iv);
      const ct = base64ToBytes(envelope.ct);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
      const decoded = new TextDecoder().decode(plainBuf);
      if (opts.cacheKey) {
        rememberPlaintextForMessage(opts.cacheKey, decoded);
      }
      rememberPlaintextForMessage(`ct:${envelope.ct.slice(0, 48)}`, decoded);
      return { text: decoded, encrypted: true, decrypted: true };
    } catch {
      // try next key
    }
  }

  return {
    text: '🔒 Encrypted message (device key rotated)',
    encrypted: true,
    decrypted: false,
  };
}
