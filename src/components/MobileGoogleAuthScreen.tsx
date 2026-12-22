import React, { useEffect, useRef, useState } from 'react';
import { signInWithPopup, signInWithRedirect } from 'firebase/auth';
import { ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { TALKZONE_LOGO_URL } from '../data';
import {
  auth,
  checkRedirectSignInResult,
  completeMobileGoogleHandoff,
  completeMobileGoogleIdTokenHandoff,
  getFriendlyAuthError,
  GOOGLE_OAUTH_CLIENT_ID,
  googleAuthProvider,
} from '../lib/firebase';

interface MobileGoogleAuthScreenProps {
  sessionId: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

const PENDING_SESSION_KEY = 'vibechat_pending_mobile_auth';

function isLikelyNonChromeMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (!isMobile) return false;
  // Firefox, Brave, Samsung Internet, Opera, Edge, DuckDuckGo, Mi Browser, Kiwi, Safari block or break nested popups
  return /Firefox|FxiOS|SamsungBrowser|OPR|Opera|EdgA|EdgiOS|DuckDuckGo|MiuiBrowser|YaBrowser|UCBrowser|CriOS|Version\/.*Safari/i.test(
    ua
  );
}

export const MobileGoogleAuthScreen: React.FC<MobileGoogleAuthScreenProps> = ({ sessionId }) => {
  const [status, setStatus] = useState<'ready' | 'working' | 'done' | 'error'>('working');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const gsiRef = useRef<HTMLDivElement>(null);

  const effectiveSessionId =
    sessionId ||
    (() => {
      try {
        return sessionStorage.getItem(PENDING_SESSION_KEY) || localStorage.getItem(PENDING_SESSION_KEY) || '';
      } catch {
        return '';
      }
    })();

  const deepLinkUrl = `com.vibechat.app://auth?session=${encodeURIComponent(effectiveSessionId)}`;
  const intentFallbackUrl = `intent://auth?session=${encodeURIComponent(
    effectiveSessionId
  )}#Intent;scheme=com.vibechat.app;package=com.vibechat.app;end`;

  const returnToApp = () => {
    try {
      sessionStorage.removeItem(PENDING_SESSION_KEY);
      localStorage.removeItem(PENDING_SESSION_KEY);
    } catch {
      // ignore
    }
    const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
    try {
      window.location.href = deepLinkUrl;
    } catch {
      // ignore
    }
    if (isAndroid) {
      window.setTimeout(() => {
        try {
          window.location.href = intentFallbackUrl;
        } catch {
          // user can still tap Return to VibeChat
        }
      }, 450);
    }
  };

  useEffect(() => {
    if (effectiveSessionId) {
      try {
        sessionStorage.setItem(PENDING_SESSION_KEY, effectiveSessionId);
        localStorage.setItem(PENDING_SESSION_KEY, effectiveSessionId);
      } catch {
        // ignore
      }
    }
    let active = true;
    (async () => {
      try {
        const redirResult = await checkRedirectSignInResult();
        if (!active) return;
        if (redirResult && effectiveSessionId) {
          await completeMobileGoogleHandoff(effectiveSessionId, redirResult);
          if (!active) return;
          setStatus('done');
          returnToApp();
          return;
        }
      } catch (err) {
        if (active) {
          setErrorMsg(getFriendlyAuthError(err));
          setStatus('error');
          return;
        }
      }
      if (active) setStatus('ready');
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSessionId]);

  // Official Google Identity Services button — works reliably in Chrome, Firefox, Brave, Edge, Opera, Samsung Internet & Safari
  useEffect(() => {
    if (!GOOGLE_OAUTH_CLIENT_ID || !effectiveSessionId || status === 'done') return;
    let cancelled = false;
    const scriptId = 'vibechat-gsi-client';

    const initGsi = () => {
      if (cancelled || !gsiRef.current || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        callback: async (resp) => {
          if (!resp.credential) return;
          setStatus('working');
          setErrorMsg(null);
          try {
            await completeMobileGoogleIdTokenHandoff(effectiveSessionId, resp.credential);
            setStatus('done');
            returnToApp();
          } catch (err) {
            setErrorMsg(getFriendlyAuthError(err));
            setStatus('error');
          }
        },
      });
      gsiRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(gsiRef.current, {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        width: 280,
      });
    };

    if (window.google?.accounts?.id) {
      initGsi();
    } else if (!document.getElementById(scriptId)) {
      const s = document.createElement('script');
      s.id = scriptId;
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = initGsi;
      document.head.appendChild(s);
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSessionId, status]);

  const handleContinue = async () => {
    setStatus('working');
    setErrorMsg(null);
    // Persist session across redirects in any browser
    try {
      sessionStorage.setItem(PENDING_SESSION_KEY, effectiveSessionId);
      localStorage.setItem(PENDING_SESSION_KEY, effectiveSessionId);
    } catch {
      // ignore
    }

    // Non-Chrome mobile browsers frequently block nested popups or lose window.opener — use redirect directly
    if (isLikelyNonChromeMobileBrowser()) {
      try {
        await signInWithRedirect(auth, googleAuthProvider);
        return;
      } catch (redirErr) {
        setErrorMsg(getFriendlyAuthError(redirErr));
        setStatus('error');
        return;
      }
    }

    try {
      const res = await signInWithPopup(auth, googleAuthProvider);
      await completeMobileGoogleHandoff(effectiveSessionId, res);
      setStatus('done');
      returnToApp();
    } catch (err) {
      const code = (err as { code?: string } | null)?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/internal-error' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        try {
          await signInWithRedirect(auth, googleAuthProvider);
          return;
        } catch (redirErr) {
          setErrorMsg(getFriendlyAuthError(redirErr));
          setStatus('error');
          return;
        }
      }
      setErrorMsg(getFriendlyAuthError(err));
      setStatus('error');
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#0c0d0c] text-white flex items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm rounded-[32px] bg-[#161716] border border-white/[0.08] p-7 text-center shadow-2xl space-y-5">
        <img
          src={TALKZONE_LOGO_URL}
          alt="VibeChat logo"
          className="w-20 h-20 rounded-[22px] object-cover mx-auto border border-white/[0.1]"
        />
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight">VibeChat</h1>
          <p className="text-[13.5px] text-zinc-400 mt-1">
            {status === 'done'
              ? 'Signed in! Returning you to the VibeChat app…'
              : 'Sign in with Google using any browser to continue in VibeChat.'}
          </p>
        </div>

        {errorMsg && (
          <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-2.5 text-[12.5px] text-rose-300">
            {errorMsg}
          </div>
        )}

        {status === 'done' ? (
          <div className="space-y-3">
            <div className="w-12 h-12 rounded-full bg-[#25d366]/15 border border-[#25d366]/35 flex items-center justify-center mx-auto text-[#25d366]">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <a
              href={deepLinkUrl}
              onClick={(e) => {
                e.preventDefault();
                returnToApp();
              }}
              className="w-full h-12 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14.5px] flex items-center justify-center gap-2 transition-colors"
            >
              Return to VibeChat
            </a>
            <p className="text-[11.5px] text-zinc-500">
              If your browser stays open, tap Return to VibeChat or switch back to the app — sign-in completes automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-3 flex flex-col items-center">
            <button
              type="button"
              disabled={status === 'working'}
              onClick={handleContinue}
              className="w-full h-12 rounded-full bg-white hover:bg-zinc-100 text-[#0c0d0c] font-semibold text-[14.5px] flex items-center justify-center gap-2.5 shadow-xl transition-all disabled:opacity-60"
            >
              {status === 'working' && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{status === 'working' ? 'Connecting…' : 'Continue with Google'}</span>
              {status !== 'working' && <ArrowRight className="w-4 h-4" />}
            </button>

            <div ref={gsiRef} className="min-h-[44px] flex items-center justify-center" />
          </div>
        )}
      </div>
    </div>
  );
};
