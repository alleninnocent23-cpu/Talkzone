import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  RecaptchaVerifier,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type Auth,
  type ConfirmationResult,
  type UserCredential,
} from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import firebaseConfig from '../../firebase-applet-config.json';
import { getApiBaseUrl, resolveApiUrl, resolveLiveServerBase } from './endpoints';

const ACCOUNT_SLOTS = ['default', 'slot_2', 'slot_3', 'slot_4'] as const;
const ACTIVE_SLOT_KEY = 'vibechat_active_account_slot_v1';
const SAVED_ACCOUNTS_KEY = 'vibechat_saved_accounts_v1';
const LINKED_SESSION_KEY = 'vibechat_linked_session_v1';

export interface SavedAccountEntry {
  slotId: string;
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  lastUsedAt: number;
}

export interface LinkedSessionEntry {
  deviceToken: string;
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export function getLinkedSession(): LinkedSessionEntry | null {
  try {
    const raw = localStorage.getItem(LINKED_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LinkedSessionEntry>;
    if (
      parsed &&
      typeof parsed.deviceToken === 'string' &&
      parsed.deviceToken.startsWith('vc_dev_') &&
      typeof parsed.uid === 'string' &&
      parsed.uid.length > 0
    ) {
      return {
        deviceToken: parsed.deviceToken,
        uid: parsed.uid,
        email: typeof parsed.email === 'string' ? parsed.email : '',
        displayName: typeof parsed.displayName === 'string' ? parsed.displayName : 'VibeChat User',
        avatarUrl: typeof parsed.avatarUrl === 'string' ? parsed.avatarUrl : null,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveLinkedSession(session: LinkedSessionEntry): void {
  try {
    localStorage.setItem(LINKED_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
  emitActiveAccountChange();
}

export function clearLinkedSession(): void {
  try {
    localStorage.removeItem(LINKED_SESSION_KEY);
  } catch {
    // ignore
  }
  emitActiveAccountChange();
}

const app = getApps().find((a) => a.name === '[DEFAULT]') || initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });
export const GOOGLE_OAUTH_CLIENT_ID = firebaseConfig.oAuthClientId || '';

const accountChangeListeners = new Set<() => void>();

function emitActiveAccountChange() {
  for (const cb of accountChangeListeners) {
    try {
      cb();
    } catch {
      // ignore
    }
  }
}

export function onActiveAccountChange(cb: () => void): () => void {
  accountChangeListeners.add(cb);
  return () => {
    accountChangeListeners.delete(cb);
  };
}

export function getActiveAccountSlotId(): string {
  try {
    const raw = localStorage.getItem(ACTIVE_SLOT_KEY);
    if (raw && (ACCOUNT_SLOTS as readonly string[]).includes(raw)) return raw;
  } catch {
    // ignore
  }
  return 'default';
}

function getAppForSlot(slotId: string): FirebaseApp {
  if (!slotId || slotId === 'default') return app;
  const existing = getApps().find((a) => a.name === slotId);
  return existing || initializeApp(firebaseConfig, slotId);
}

export function getAuthForSlot(slotId: string): Auth {
  if (!slotId || slotId === 'default') return auth;
  return getAuth(getAppForSlot(slotId));
}

export function getActiveAuth(): Auth {
  return getAuthForSlot(getActiveAccountSlotId());
}

export function getSavedAccounts(): SavedAccountEntry[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedAccountEntry =>
        Boolean(item && typeof item.slotId === 'string' && typeof item.uid === 'string')
    );
  } catch {
    return [];
  }
}

function writeSavedAccounts(list: SavedAccountEntry[]): void {
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function upsertSavedAccount(entry: Omit<SavedAccountEntry, 'lastUsedAt'>): SavedAccountEntry[] {
  const current = getSavedAccounts().filter(
    (a) => a.slotId !== entry.slotId && a.uid !== entry.uid
  );
  const next: SavedAccountEntry[] = [
    { ...entry, lastUsedAt: Date.now() },
    ...current,
  ].slice(0, ACCOUNT_SLOTS.length);
  writeSavedAccounts(next);
  return next;
}

export function allocateFreeAccountSlot(): string {
  const used = new Set(getSavedAccounts().map((a) => a.slotId));
  for (const slot of ACCOUNT_SLOTS) {
    if (!used.has(slot)) return slot;
  }
  return 'slot_4';
}

export async function switchToAccountSlot(slotId: string): Promise<boolean> {
  const targetAuth = getAuthForSlot(slotId);
  await targetAuth.authStateReady();
  try {
    localStorage.setItem(ACTIVE_SLOT_KEY, slotId);
  } catch {
    // ignore
  }
  emitActiveAccountChange();
  return Boolean(targetAuth.currentUser);
}

export async function removeSavedAccountSlot(slotId: string): Promise<void> {
  const targetAuth = getAuthForSlot(slotId);
  await signOut(targetAuth).catch(() => {});
  const remaining = getSavedAccounts().filter((a) => a.slotId !== slotId);
  writeSavedAccounts(remaining);
  if (getActiveAccountSlotId() === slotId) {
    const fallback = remaining[0]?.slotId || 'default';
    try {
      localStorage.setItem(ACTIVE_SLOT_KEY, fallback);
    } catch {
      // ignore
    }
    emitActiveAccountChange();
  }
}

export function getFriendlyAuthError(err: unknown): string {
  const code = (err as { code?: string } | null)?.code || '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in window closed before finishing. Try again or use Email below.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by the browser. Trying redirect or use Email below.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Google OAuth yet. Use Email or Phone sign-in below.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in Firebase Console yet.';
    case 'auth/user-not-found':
    case 'auth/invalid-credential':
      return 'No matching account or wrong password. Try creating a new account or check your password.';
    case 'auth/email-already-in-use':
      return 'An account already exists for that email. Switch to Sign in instead.';
    case 'auth/network-request-failed':
      return 'Network error while signing in. Check your connection and try again.';
    default:
      return err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
  }
}

export function isNativeMobileApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function createMobileSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '');
  }
  return `mob_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

async function signInWithGoogleNative(targetAuth: Auth = getActiveAuth()): Promise<UserCredential> {
  const health = await resolveLiveServerBase();
  const baseUrl = health.url || getApiBaseUrl();
  const sessionId = createMobileSessionId();
  const handoffPageUrl = baseUrl
    ? `${baseUrl}/?mobileAuth=${encodeURIComponent(sessionId)}`
    : resolveApiUrl(`/?mobileAuth=${encodeURIComponent(sessionId)}`);

  if (!/^https?:\/\//i.test(handoffPageUrl)) {
    throw new Error(
      'Mobile Google sign-in requires a configured HTTPS server URL. Set your live server URL below.'
    );
  }

  if (!health.ok) {
    if (health.status === 404) {
      throw new Error(
        `VibeChat server (${baseUrl || 'configured URL'}) returned 404 because the app has not been published yet. Click Publish/Share in AI Studio first, or set another live server URL below.`
      );
    }
    throw new Error(
      `Cannot reach the VibeChat server (${baseUrl || 'no URL'}) right now. Make sure the app is published and you have internet access, or update your server URL below.`
    );
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    const pageCheck = await fetch(handoffPageUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (pageCheck.status === 404) {
      throw new Error(
        'VibeChat sign-in page returned 404 (not published yet). Publish your app or enter your live server URL below.'
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('404')) {
      throw err;
    }
    // Non-404 pre-flight issues still allow Custom Tabs / default browser attempt
  }

  const pollUrl = `${(baseUrl || getApiBaseUrl()).replace(/\/+$/, '')}/api/auth/mobile-session/${encodeURIComponent(
    sessionId
  )}`;

  return new Promise<UserCredential>((resolve, reject) => {
    let settled = false;
    let pollInFlight = false;
    let pollTimer: number | null = null;
    let timeoutTimer: number | null = null;
    let urlHandle: { remove: () => Promise<void> } | null = null;
    let finishedHandle: { remove: () => Promise<void> } | null = null;
    let stateHandle: { remove: () => Promise<void> } | null = null;
    let resumeHandle: { remove: () => Promise<void> } | null = null;

    const cleanup = () => {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      urlHandle?.remove().catch(() => {});
      finishedHandle?.remove().catch(() => {});
      stateHandle?.remove().catch(() => {});
      resumeHandle?.remove().catch(() => {});
      Browser.close().catch(() => {});
    };

    const checkSession = async (): Promise<boolean> => {
      if (settled || pollInFlight) return settled;
      pollInFlight = true;
      try {
        const res = await fetch(pollUrl, { cache: 'no-store' });
        if (!res.ok) return false;
        const data = (await res.json()) as {
          ready?: boolean;
          idToken?: string | null;
          accessToken?: string | null;
        };
        if (data.ready && (data.idToken || data.accessToken)) {
          settled = true;
          cleanup();
          const cred = GoogleAuthProvider.credential(
            data.idToken || null,
            data.accessToken || null
          );
          const userCred = await signInWithCredential(targetAuth, cred);
          resolve(userCred);
          return true;
        }
      } catch {
        // Keep polling on transient network hiccups while browser is open
      } finally {
        pollInFlight = false;
      }
      return false;
    };

    timeoutTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Google sign-in timed out. Please try again.'));
    }, 3 * 60 * 1000);

    CapApp.addListener('appUrlOpen', async (event) => {
      if (settled) return;
      if (event.url && event.url.startsWith('com.vibechat.app://auth')) {
        await checkSession();
      }
    })
      .then((h) => {
        urlHandle = h;
      })
      .catch(() => {});

    // Any browser (Firefox, Brave, Opera, Samsung Internet, Edge, DuckDuckGo) triggers appStateChange/resume when returning
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!settled && isActive) {
        void checkSession();
      }
    })
      .then((h) => {
        stateHandle = h;
      })
      .catch(() => {});

    CapApp.addListener('resume', () => {
      if (!settled) {
        void checkSession();
      }
    })
      .then((h) => {
        resumeHandle = h;
      })
      .catch(() => {});

    Browser.addListener('browserFinished', async () => {
      if (settled) return;
      // Generous retry window so non-Chrome browsers handing back tokens never get cancelled prematurely
      for (const waitMs of [0, 800, 1400, 2200]) {
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }
        if (settled) return;
        const ok = await checkSession();
        if (ok || settled) return;
      }
      if (!settled && document.visibilityState === 'visible') {
        settled = true;
        cleanup();
        reject(new Error('Google sign-in was cancelled. You can retry or use Email below.'));
      }
    })
      .then((h) => {
        finishedHandle = h;
      })
      .catch(() => {});

    pollTimer = window.setInterval(() => {
      void checkSession();
    }, 1000);

    Browser.open({ url: handoffPageUrl }).catch(() => {
      if (settled) return;
      // Fallback: open with the phone's default browser if Custom Tabs is unavailable
      try {
        const a = document.createElement('a');
        a.href = handoffPageUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } catch {
        settled = true;
        cleanup();
        reject(new Error('Could not open a browser for Google sign-in. Please use Email below.'));
      }
    });
  });
}

export async function completeMobileGoogleHandoff(
  sessionId: string,
  result: UserCredential
): Promise<void> {
  let activeResult = result;
  let credential = GoogleAuthProvider.credentialFromResult(activeResult);
  if (!credential?.idToken && !credential?.accessToken && activeResult.user) {
    try {
      activeResult = await reauthenticateWithPopup(activeResult.user, googleAuthProvider);
      credential = GoogleAuthProvider.credentialFromResult(activeResult);
    } catch {
      // ignore fallback error
    }
  }
  const firebaseIdToken = await activeResult.user.getIdToken();
  const res = await fetch(resolveApiUrl('/api/auth/mobile-session'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      firebaseIdToken,
      googleIdToken: credential?.idToken || '',
      googleAccessToken: credential?.accessToken || '',
    }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Could not hand off Google sign-in to VibeChat app.');
  }
}

export async function completeMobileGoogleIdTokenHandoff(
  sessionId: string,
  googleIdToken: string
): Promise<void> {
  const cred = GoogleAuthProvider.credential(googleIdToken);
  const userCred = await signInWithCredential(auth, cred);
  const firebaseIdToken = await userCred.user.getIdToken();
  const res = await fetch(resolveApiUrl('/api/auth/mobile-session'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      firebaseIdToken,
      googleIdToken,
      googleAccessToken: '',
    }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Could not hand off Google sign-in to VibeChat app.');
  }
}

export const signInWithGoogle = async (
  targetAuth: Auth = getActiveAuth()
): Promise<UserCredential | null> => {
  if (isNativeMobileApp()) {
    return signInWithGoogleNative(targetAuth);
  }
  try {
    return await signInWithPopup(targetAuth, googleAuthProvider);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code || '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/internal-error'
    ) {
      await signInWithRedirect(targetAuth, googleAuthProvider);
      return null;
    }
    throw err;
  }
};

export async function signInSlotWithGoogle(slotId: string): Promise<UserCredential | null> {
  const slotAuth = getAuthForSlot(slotId);
  const res = await signInWithGoogle(slotAuth);
  if (res?.user) {
    upsertSavedAccount({
      slotId,
      uid: res.user.uid,
      email: res.user.email || '',
      displayName: res.user.displayName || res.user.email?.split('@')[0] || 'VibeChat User',
      avatarUrl: res.user.photoURL || null,
    });
    await switchToAccountSlot(slotId);
  }
  return res;
}

export async function signInSlotWithEmail(
  slotId: string,
  email: string,
  password: string
): Promise<UserCredential> {
  const slotAuth = getAuthForSlot(slotId);
  const res = await signInWithEmailAndPassword(slotAuth, email.trim(), password);
  upsertSavedAccount({
    slotId,
    uid: res.user.uid,
    email: res.user.email || email.trim(),
    displayName: res.user.displayName || email.split('@')[0] || 'VibeChat User',
    avatarUrl: res.user.photoURL || null,
  });
  await switchToAccountSlot(slotId);
  return res;
}

export async function registerSlotWithEmail(
  slotId: string,
  displayName: string,
  email: string,
  password: string
): Promise<UserCredential> {
  const slotAuth = getAuthForSlot(slotId);
  const res = await createUserWithEmailAndPassword(slotAuth, email.trim(), password);
  const cleanName = displayName.trim();
  if (cleanName) {
    await updateProfile(res.user, { displayName: cleanName }).catch(() => {});
  }
  upsertSavedAccount({
    slotId,
    uid: res.user.uid,
    email: res.user.email || email.trim(),
    displayName: cleanName || email.split('@')[0] || 'VibeChat User',
    avatarUrl: res.user.photoURL || null,
  });
  await switchToAccountSlot(slotId);
  return res;
}

export async function checkRedirectSignInResult(): Promise<UserCredential | null> {
  try {
    return await getRedirectResult(getActiveAuth());
  } catch {
    return null;
  }
}

export async function signInWithEmail(
  email: string,
  password: string
): Promise<UserCredential> {
  return signInWithEmailAndPassword(getActiveAuth(), email.trim(), password);
}

export async function registerWithEmail(
  displayName: string,
  email: string,
  password: string
): Promise<UserCredential> {
  const cred = await createUserWithEmailAndPassword(getActiveAuth(), email.trim(), password);
  const cleanName = displayName.trim();
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
  }
  return cred;
}

export const logOut = async () => {
  const linked = getLinkedSession();
  if (linked) {
    try {
      await fetch(resolveApiUrl('/api/auth/link/revoke'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${linked.deviceToken}` },
      });
    } catch {
      // ignore network errors during logout
    }
    clearLinkedSession();
    return;
  }
  const activeSlot = getActiveAccountSlotId();
  await removeSavedAccountSlot(activeSlot);
};

export function createPhoneRecaptcha(containerId: string): RecaptchaVerifier {
  return new RecaptchaVerifier(getActiveAuth(), containerId, {
    size: 'invisible',
  });
}

export async function sendPhoneOtp(
  phoneNumber: string,
  verifier: RecaptchaVerifier
): Promise<ConfirmationResult> {
  return signInWithPhoneNumber(getActiveAuth(), phoneNumber, verifier);
}

export type { ConfirmationResult, RecaptchaVerifier };

export async function getIdToken(): Promise<string | null> {
  const linked = getLinkedSession();
  if (linked?.deviceToken) {
    return linked.deviceToken;
  }
  const activeAuth = getActiveAuth();
  await activeAuth.authStateReady();
  const user = activeAuth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const linked = getLinkedSession();
  if (linked?.deviceToken) {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${linked.deviceToken}`);
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(resolveApiUrl(input), { ...init, headers });
    if (res.status === 401) {
      clearLinkedSession();
    }
    return res;
  }
  const activeAuth = getActiveAuth();
  await activeAuth.authStateReady();
  const user = activeAuth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(resolveApiUrl(input), { ...init, headers });
}
