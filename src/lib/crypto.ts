// Real browser-native Web Crypto API ECDH P-256 identity key generator.
// Public keys can be shared with the server; private keys never leave this browser.

const KEY_STORAGE_KEY = 'talkzone_ecdh_jwk_v1';

export interface StoredKeyPairInfo {
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  createdAt: string;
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

export async function getOrCreateIdentityKeyPair(): Promise<StoredKeyPairInfo | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    const existing = localStorage.getItem(KEY_STORAGE_KEY);
    if (existing) {
      const parsed = JSON.parse(existing) as {
        publicKeyJwk: JsonWebKey;
        privateKeyJwk: JsonWebKey;
        createdAt: string;
      };
      const fingerprint = await computeFingerprint(parsed.publicKeyJwk);
      return { publicKeyJwk: parsed.publicKeyJwk, fingerprint, createdAt: parsed.createdAt };
    }

    const pair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveKey']
    );
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const createdAt = new Date().toISOString();

    localStorage.setItem(
      KEY_STORAGE_KEY,
      JSON.stringify({ publicKeyJwk, privateKeyJwk, createdAt })
    );
    const fingerprint = await computeFingerprint(publicKeyJwk);
    return { publicKeyJwk, fingerprint, createdAt };
  } catch {
    return null;
  }
}

export async function regenerateIdentityKeyPair(): Promise<StoredKeyPairInfo | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  localStorage.removeItem(KEY_STORAGE_KEY);
  return getOrCreateIdentityKeyPair();
}
