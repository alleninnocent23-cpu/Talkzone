import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  PhoneAuthProvider,
  signInWithCredential,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { resolveApiUrl } from './endpoints';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = Capacitor.isNativePlatform()
  ? initializeAuth(app, { persistence: indexedDBLocalPersistence })
  : getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export async function signInWithGoogle(): Promise<UserCredential> {
  if (!Capacitor.isNativePlatform()) {
    return signInWithPopup(auth, googleAuthProvider);
  }

  const result = await FirebaseAuthentication.signInWithGoogle({
    skipNativeAuth: true,
  });
  const idToken = result.credential?.idToken;
  if (!idToken) {
    throw new Error('Google sign-in did not return an ID token.');
  }

  return signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
}

export const logOut = () => signOut(auth);

export function createPhoneRecaptcha(containerId: string): RecaptchaVerifier {
  return new RecaptchaVerifier(auth, containerId, {
    size: 'invisible',
  });
}

export interface ConfirmationResult {
  confirm(verificationCode: string): Promise<UserCredential>;
}

export async function sendPhoneOtp(
  phoneNumber: string,
  verifier?: RecaptchaVerifier
): Promise<ConfirmationResult> {
  if (!Capacitor.isNativePlatform()) {
    if (!verifier) {
      throw new Error('A reCAPTCHA verifier is required for web phone sign-in.');
    }
    return signInWithPhoneNumber(auth, phoneNumber, verifier);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout>;
    const listeners: PluginListenerHandle[] = [];

    const finish = async (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      await Promise.all(listeners.map((listener) => listener.remove()));
      callback();
    };

    const fail = (error: Error) => {
      void finish(() => reject(error)).catch(reject);
    };

    const start = async () => {
      listeners.push(
        await FirebaseAuthentication.addListener('phoneCodeSent', ({ verificationId }) => {
          void finish(() =>
            resolve({
              confirm: (verificationCode) => {
                const credential = PhoneAuthProvider.credential(
                  verificationId,
                  verificationCode
                );
                return signInWithCredential(auth, credential);
              },
            })
          ).catch(reject);
        })
      );
      listeners.push(
        await FirebaseAuthentication.addListener(
          'phoneVerificationFailed',
          ({ code, message }) => {
            fail(new Error(code ? `${code}: ${message}` : message));
          }
        )
      );

      timeout = setTimeout(() => {
        fail(new Error('Phone verification timed out. Please try again.'));
      }, 120_000);

      await FirebaseAuthentication.signInWithPhoneNumber({
        phoneNumber,
        skipNativeAuth: true,
        timeout: 0,
      });
    };

    void start().catch((error: unknown) => {
      fail(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

export type { RecaptchaVerifier };

export async function getIdToken(): Promise<string | null> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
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
