const BIOMETRIC_CRED_KEY = 'tz_biometric_cred_v1';
const BIOMETRIC_EVENT = 'tz-biometric-changed';

export interface StoredBiometricCred {
  credentialId: string;
  userId: number;
  deviceLabel: string;
  createdAt: string;
}

function bytesToB64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlToBytes(str: string): Uint8Array {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function isPlatformBiometricSupported(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !window.PublicKeyCredential ||
    !navigator.credentials
  ) {
    return false;
  }
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return true;
  } catch {
    return false;
  }
}

export function getStoredBiometricCred(userId?: number): StoredBiometricCred | null {
  try {
    const raw = localStorage.getItem(BIOMETRIC_CRED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredBiometricCred;
    if (!parsed?.credentialId) return null;
    if (userId !== undefined && parsed.userId !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isBiometricEnabledForUser(userId?: number): boolean {
  return Boolean(getStoredBiometricCred(userId));
}

export function onBiometricChange(listener: () => void): () => void {
  window.addEventListener(BIOMETRIC_EVENT, listener);
  return () => window.removeEventListener(BIOMETRIC_EVENT, listener);
}

export async function registerPlatformBiometric(params: {
  userId: number;
  email: string;
  displayName: string;
}): Promise<StoredBiometricCred> {
  const supported = await isPlatformBiometricSupported();
  if (!supported) {
    throw new Error('Fingerprint or Face ID hardware is unavailable in this browser.');
  }

  const challenge = window.crypto.getRandomValues(new Uint8Array(32));
  const userIdBytes = new TextEncoder().encode(`vibechat:${params.userId}`);

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: {
        name: 'VibeChat',
        id: window.location.hostname || undefined,
      },
      user: {
        id: userIdBytes,
        name: params.email || `user-${params.userId}@vibechat.app`,
        displayName: params.displayName || 'VibeChat User',
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Biometric registration was cancelled.');
  }

  const entry: StoredBiometricCred = {
    credentialId: bytesToB64Url(credential.rawId),
    userId: params.userId,
    deviceLabel: navigator.userAgent.includes('Android')
      ? 'Android Biometric'
      : navigator.userAgent.includes('iPhone') || navigator.userAgent.includes('iPad')
      ? 'Face ID / Touch ID'
      : 'Device Biometric',
    createdAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(BIOMETRIC_CRED_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent(BIOMETRIC_EVENT));
  return entry;
}

export async function verifyPlatformBiometric(userId?: number): Promise<boolean> {
  const cred = getStoredBiometricCred(userId);
  if (!cred) {
    throw new Error('Biometric unlock is not set up on this device yet.');
  }
  const challenge = window.crypto.getRandomValues(new Uint8Array(32));
  const allowId = b64UrlToBytes(cred.credentialId);

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [
        {
          id: allowId as unknown as BufferSource,
          type: 'public-key',
          transports: ['internal'],
        },
      ],
      userVerification: 'required',
      timeout: 60_000,
    },
  });

  return Boolean(assertion);
}

export function disablePlatformBiometric() {
  try {
    localStorage.removeItem(BIOMETRIC_CRED_KEY);
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(BIOMETRIC_EVENT));
}
