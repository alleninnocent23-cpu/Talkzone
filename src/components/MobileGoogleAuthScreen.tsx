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

export const MobileGoogleAuthScreen: React.FC<MobileGoogleAuthScreenProps> = ({ sessionId }) => {
  const [status, setStatus] = useState<'ready' | 'working' | 'done' | 'error'>('working');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const gsiRef = useRef<HTMLDivElement>(null);

  const deepLinkUrl = `com.chathub.app://auth?session=${encodeURIComponent(sessionId)}`;

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const redirResult = await checkRedirectSignInResult();
        if (!active) return;
        if (redirResult) {
          await completeMobileGoogleHandoff(sessionId, redirResult);
          if (!active) return;
          setStatus('done');
          window.location.href = deepLinkUrl;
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
  }, [sessionId, deepLinkUrl]);

  // Also load official Google Identity Services button as direct JWT fallback inside Chrome Custom Tabs
  useEffect(() => {
    if (!GOOGLE_OAUTH_CLIENT_ID || status === 'done') return;
    let cancelled = false;
    const scriptId = 'chathub-gsi-client';

    const initGsi = () => {
      if (cancelled || !gsiRef.current || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        callback: async (resp) => {
          if (!resp.credential) return;
          setStatus('working');
          setErrorMsg(null);
          try {
            await completeMobileGoogleIdTokenHandoff(sessionId, resp.credential);
            setStatus('done');
            window.location.href = deepLinkUrl;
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
  }, [sessionId, deepLinkUrl, status]);

  const handleContinue = async () => {
    setStatus('working');
    setErrorMsg(null);
    try {
      const res = await signInWithPopup(auth, googleAuthProvider);
      await completeMobileGoogleHandoff(sessionId, res);
      setStatus('done');
      window.location.href = deepLinkUrl;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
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
          alt="ChatHub logo"
          className="w-20 h-20 rounded-[22px] object-cover mx-auto border border-white/[0.1]"
        />
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight">ChatHub</h1>
          <p className="text-[13.5px] text-zinc-400 mt-1">
            {status === 'done'
              ? 'Signed in! Returning you to the ChatHub app…'
              : 'Sign in with Google to continue in the ChatHub app.'}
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
              className="w-full h-12 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14.5px] flex items-center justify-center gap-2 transition-colors"
            >
              Return to ChatHub
            </a>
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
