import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { TALKZONE_LOGO_URL } from '../data';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Laptop,
  Loader2,
  Mail,
  MessageCircle,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Video,
} from 'lucide-react';
import {
  getFriendlyAuthError,
  registerWithEmail,
  saveLinkedSession,
  signInWithEmail,
} from '../lib/firebase';
import { api } from '../lib/api';
import {
  checkServerHealth,
  getApiBaseUrl,
  setCustomApiBaseUrl,
} from '../lib/endpoints';

interface AuthGateProps {
  loading: boolean;
  error: string | null;
  onSignIn: () => Promise<void> | void;
  onClearError?: () => void;
  onShowWelcome?: () => void;
  onLinkedSuccess?: () => void;
}

interface LinkSessionState {
  sessionId: string;
  pollSecret: string;
  qrPayload: string;
  pairingCode: string;
  expiresAtMs: number;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  loading,
  error,
  onSignIn,
  onClearError,
  onShowWelcome,
  onLinkedSuccess,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [mode, setMode] = useState<'main' | 'email' | 'link'>('main');
  const [emailSignUp, setEmailSignUp] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => getApiBaseUrl());
  const [serverSaving, setServerSaving] = useState(false);

  // QR Account Linking state
  const [linkSession, setLinkSession] = useState<LinkSessionState | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkExpired, setLinkExpired] = useState(false);
  const [linkApproved, setLinkApproved] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const pollTimerRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const stopLinkTimers = useCallback(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const startLinkSession = useCallback(async () => {
    stopLinkTimers();
    setLinkLoading(true);
    setLinkExpired(false);
    setLinkApproved(false);
    setFormError(null);
    setQrDataUrl('');
    try {
      const created = await api.startDeviceLink();
      const base = getApiBaseUrl();
      const origin = (() => {
        try {
          return base ? new URL(base).origin : window.location.origin;
        } catch {
          return '';
        }
      })();
      const fullPayload =
        origin && (/^https:\/\//i.test(origin) || origin.startsWith('http://localhost'))
          ? `${created.qrPayload}|${origin}`
          : created.qrPayload;
      const dataUrl = await QRCode.toDataURL(fullPayload, {
        width: 320,
        margin: 4,
        errorCorrectionLevel: 'M',
        color: { dark: '#0c0d0c', light: '#ffffff' },
      });
      const expiresAtMs = new Date(created.expiresAt).getTime();
      setQrDataUrl(dataUrl);
      setSecondsLeft(Math.max(0, Math.round((expiresAtMs - Date.now()) / 1000)));
      setLinkSession({
        sessionId: created.sessionId,
        pollSecret: created.pollSecret,
        qrPayload: fullPayload,
        pairingCode: created.pairingCode,
        expiresAtMs,
      });
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Could not generate a link QR code. Check your connection and try again.'
      );
      setLinkSession(null);
    } finally {
      setLinkLoading(false);
    }
  }, [stopLinkTimers]);

  useEffect(() => {
    if (mode !== 'link') {
      stopLinkTimers();
      return;
    }
    void startLinkSession();
    return () => stopLinkTimers();
  }, [mode, startLinkSession, stopLinkTimers]);

  useEffect(() => {
    if (mode !== 'link' || !linkSession || linkExpired || linkApproved) return;

    countdownTimerRef.current = window.setInterval(() => {
      const left = Math.max(0, Math.round((linkSession.expiresAtMs - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) {
        setLinkExpired(true);
        stopLinkTimers();
      }
    }, 1000);

    let polling = false;
    pollTimerRef.current = window.setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const res = await api.pollDeviceLink(linkSession.sessionId, linkSession.pollSecret);
        if (res.status === 'expired') {
          setLinkExpired(true);
          stopLinkTimers();
          return;
        }
        if (res.status === 'approved') {
          stopLinkTimers();
          setLinkApproved(true);
          saveLinkedSession({
            deviceToken: res.deviceToken,
            uid: res.user.uid,
            email: res.user.email,
            displayName: res.user.displayName,
            avatarUrl: res.user.avatarUrl,
          });
          onLinkedSuccess?.();
        }
      } catch {
        // transient network hiccup; keep polling until expiry
      } finally {
        polling = false;
      }
    }, 1500);

    return () => stopLinkTimers();
  }, [mode, linkSession, linkExpired, linkApproved, stopLinkTimers, onLinkedSuccess]);

  const handleGoogleClick = async () => {
    setSigningIn(true);
    setFormError(null);
    try {
      await onSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  const handleSaveServerUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = serverUrlInput.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      setFormError('Enter a valid https:// server URL.');
      return;
    }
    setServerSaving(true);
    try {
      const check = await checkServerHealth(trimmed);
      if (!check.ok) {
        setFormError(
          check.status === 404
            ? 'That URL returned HTTP 404. Make sure the app is published and live first.'
            : 'Could not reach VibeChat at that URL. Check the link and try again.'
        );
        return;
      }
      const saved = setCustomApiBaseUrl(trimmed);
      setServerUrlInput(saved);
      setShowServerConfig(false);
      setFormError(null);
      onClearError?.();
    } finally {
      setServerSaving(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const email = emailInput.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFormError('Enter a valid email address.');
      return;
    }
    if (passwordInput.length < 6) {
      setFormError('Password must be at least 6 characters.');
      return;
    }
    if (emailSignUp && !nameInput.trim()) {
      setFormError('Enter your display name.');
      return;
    }
    setBusy(true);
    try {
      if (emailSignUp) {
        await registerWithEmail(nameInput, email, passwordInput);
      } else {
        await signInWithEmail(email, passwordInput);
      }
    } catch (err) {
      setFormError(getFriendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const formattedCode = linkSession?.pairingCode
    ? `${linkSession.pairingCode.slice(0, 3)}-${linkSession.pairingCode.slice(3)}`
    : '';
  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const displayError = formError || error;

  return (
    <div className="min-h-[100dvh] w-full bg-[#060706] flex items-center justify-center p-0 md:px-8 md:py-10 lg:px-12 relative overflow-hidden">
      <div
        className="pointer-events-none absolute -top-32 left-1/4 w-[480px] h-[480px] rounded-full opacity-20 blur-3xl"
        style={{ background: 'radial-gradient(circle, #22c55e 0%, transparent 70%)' }}
      />
      <div
        className="pointer-events-none hidden md:block absolute -bottom-32 right-1/4 w-[420px] h-[420px] rounded-full opacity-12 blur-3xl"
        style={{ background: 'radial-gradient(circle, #14b8a6 0%, transparent 70%)' }}
      />

      <div className="relative z-10 w-full md:max-w-[1040px] min-h-[100dvh] md:min-h-0 bg-[#0c0d0c] md:bg-transparent overflow-y-auto md:overflow-visible no-scrollbar flex flex-col justify-between md:grid md:grid-cols-[1.08fr_minmax(340px,430px)] md:items-center gap-6 md:gap-12 lg:gap-16 px-6 py-8 sm:px-8 sm:py-10 md:p-0">
        <div className="relative z-10 flex flex-col items-center text-center md:items-start md:text-left pt-2 sm:pt-4 md:pt-0">
          <img
            src={TALKZONE_LOGO_URL}
            alt="VibeChat logo"
            className="w-20 h-20 sm:w-24 sm:h-24 md:w-20 md:h-20 rounded-[24px] object-cover bg-black shadow-[0_18px_48px_rgba(34,197,94,0.28)] border border-white/[0.1]"
          />
          <h1 className="text-[30px] sm:text-[36px] md:text-[48px] lg:text-[54px] font-semibold tracking-[-0.035em] leading-[1.05] text-white mt-4 md:mt-6">
            VibeChat
          </h1>
          <p className="text-[13.5px] sm:text-[14.5px] md:text-[16px] text-zinc-400 mt-2 md:mt-3.5 max-w-[300px] md:max-w-[440px] leading-relaxed">
            Real-time private chats, group communities, status updates, videos, and live calling across your phone and computer.
          </p>
          <div className="hidden md:flex flex-col gap-3 mt-7 text-[14px] text-zinc-300">
            <div className="flex items-center gap-3">
              <MessageCircle className="w-4.5 h-4.5 text-[#25d366] shrink-0" />
              <span>Instant WebSocket messaging, reactions &amp; voice notes</span>
            </div>
            <div className="flex items-center gap-3">
              <Video className="w-4.5 h-4.5 text-[#25d366] shrink-0" />
              <span>Smooth low-data voice &amp; video calls worldwide</span>
            </div>
            <div className="flex items-center gap-3">
              <Laptop className="w-4.5 h-4.5 text-[#25d366] shrink-0" />
              <span>Link your phone account instantly with QR code</span>
            </div>
          </div>
          {onShowWelcome && (
            <button
              type="button"
              onClick={onShowWelcome}
              className="mt-3 md:mt-7 text-[12.5px] md:text-[13.5px] font-medium text-[#4ade80] hover:text-[#86efac] transition-colors underline underline-offset-4 decoration-[#25d366]/40 hover:decoration-[#86efac]"
            >
              Replay welcome tour
            </button>
          )}
        </div>

        <div className="relative z-10 space-y-2.5 pb-1 md:p-7 md:rounded-[32px] md:bg-[#101210]/90 md:border md:border-white/[0.08] md:shadow-[0_28px_80px_rgba(0,0,0,0.62)]">
          {mode === 'main' && (
            <>
              <div className="rounded-[24px] bg-[#161716] border border-white/[0.06] p-4 space-y-2.5">
                <div className="flex items-center gap-3 text-[13px] text-zinc-200">
                  <MessageCircle className="w-4 h-4 text-[#25d366] shrink-0" />
                  <span>Real-time WebSocket messaging &amp; receipts</span>
                </div>
                <div className="flex items-center gap-3 text-[13px] text-zinc-200">
                  <Video className="w-4 h-4 text-[#25d366] shrink-0" />
                  <span>WebRTC voice &amp; video calling + video avatars</span>
                </div>
                <div className="flex items-center gap-3 text-[13px] text-zinc-200">
                  <ShieldCheck className="w-4 h-4 text-[#25d366] shrink-0" />
                  <span>Google, Email &amp; QR account linking</span>
                </div>
              </div>

              {displayError && (
                <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-[12.5px] text-rose-300 text-center space-y-2.5">
                  <p>{displayError}</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFormError(null);
                        setMode('email');
                      }}
                      className="inline-flex items-center justify-center px-3 py-1 rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-white text-[11.5px] font-medium"
                    >
                      Sign in with Email instead
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowServerConfig((s) => !s)}
                      className="inline-flex items-center justify-center px-3 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-[11.5px] font-medium"
                    >
                      {showServerConfig ? 'Hide server URL' : 'Change server URL'}
                    </button>
                  </div>
                  {showServerConfig && (
                    <form onSubmit={handleSaveServerUrl} className="pt-1 space-y-2 text-left">
                      <input
                        type="url"
                        value={serverUrlInput}
                        onChange={(e) => setServerUrlInput(e.target.value)}
                        placeholder="https://chathubapp.ai.studio"
                        className="w-full h-9 px-3 rounded-xl bg-black/40 border border-white/[0.14] text-[12px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
                      />
                      <button
                        type="submit"
                        disabled={serverSaving}
                        className="w-full h-8 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[12px] flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        {serverSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {serverSaving ? 'Checking server…' : 'Verify & save URL'}
                      </button>
                    </form>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={loading || signingIn}
                onClick={handleGoogleClick}
                className="w-full h-12 rounded-full bg-white hover:bg-zinc-100 active:scale-[0.99] text-[#0c0d0c] font-semibold text-[14.5px] flex items-center justify-center gap-2.5 shadow-xl transition-all disabled:opacity-60"
              >
                <span>
                  {loading || signingIn ? 'Connecting…' : 'Continue with Google'}
                </span>
                {!loading && !signingIn && <ArrowRight className="w-4 h-4" />}
              </button>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={loading || signingIn}
                  onClick={() => {
                    setFormError(null);
                    setMode('email');
                  }}
                  className="h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-white font-semibold text-[13.5px] flex items-center justify-center gap-1.5 transition-all disabled:opacity-60"
                >
                  <Mail className="w-4 h-4 text-[#25d366]" />
                  <span>Email</span>
                </button>

                <button
                  type="button"
                  disabled={loading || signingIn}
                  onClick={() => {
                    setFormError(null);
                    setMode('link');
                  }}
                  className="h-11 rounded-full bg-[#22c55e]/15 hover:bg-[#22c55e]/25 border border-[#25d366]/35 text-[#25d366] font-semibold text-[13.5px] flex items-center justify-center gap-1.5 transition-all disabled:opacity-60"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Link account</span>
                </button>
              </div>
            </>
          )}

          {mode === 'email' && (
            <form onSubmit={handleEmailAuth} className="space-y-3 rounded-[24px] bg-[#161716] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('main');
                      setFormError(null);
                    }}
                    aria-label="Back"
                    className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center text-white"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <h2 className="text-[16px] font-semibold text-white">
                    {emailSignUp ? 'Create account' : 'Email sign in'}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEmailSignUp((s) => !s);
                    setFormError(null);
                  }}
                  className="text-[12px] text-[#25d366] font-medium hover:underline"
                >
                  {emailSignUp ? 'Use existing' : 'Create new'}
                </button>
              </div>

              {emailSignUp && (
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Display name"
                  className="w-full h-11 px-4 rounded-2xl bg-white/[0.06] border border-white/[0.1] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
                />
              )}

              <input
                type="email"
                autoFocus
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="w-full h-11 px-4 rounded-2xl bg-white/[0.06] border border-white/[0.1] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
              />

              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="w-full h-11 px-4 rounded-2xl bg-white/[0.06] border border-white/[0.1] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
              />

              {displayError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-300 space-y-1.5">
                  <p>{displayError}</p>
                  {!emailSignUp && (
                    <button
                      type="button"
                      onClick={() => {
                        setEmailSignUp(true);
                        setFormError(null);
                      }}
                      className="text-[11.5px] text-[#25d366] font-medium hover:underline"
                    >
                      New here? Create account with this email →
                    </button>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px] flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {busy
                  ? emailSignUp
                    ? 'Creating account…'
                    : 'Signing in…'
                  : emailSignUp
                  ? 'Create account'
                  : 'Sign in'}
              </button>
            </form>
          )}

          {mode === 'link' && (
            <div className="space-y-3.5 rounded-[24px] bg-[#161716] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      stopLinkTimers();
                      setMode('main');
                      setFormError(null);
                    }}
                    aria-label="Back"
                    className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center text-white"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <h2 className="text-[16px] font-semibold text-white">Link account</h2>
                </div>
                {!linkApproved && (
                  <button
                    type="button"
                    disabled={linkLoading}
                    onClick={() => void startLinkSession()}
                    aria-label="Refresh QR code"
                    className="inline-flex items-center gap-1 text-[12px] text-[#25d366] font-medium hover:text-[#4ade80] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${linkLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                )}
              </div>

              {linkApproved ? (
                <div className="py-6 flex flex-col items-center text-center gap-3">
                  <div className="w-14 h-14 rounded-full bg-[#22c55e]/15 text-[#25d366] flex items-center justify-center">
                    <CheckCircle2 className="w-7 h-7" />
                  </div>
                  <p className="text-[15px] font-semibold text-white">Account linked!</p>
                  <p className="text-[12.5px] text-zinc-400">Signing you in to VibeChat…</p>
                </div>
              ) : (
                <>
                  <div className="flex flex-col items-center gap-3">
                    <div className="relative w-52 h-52 rounded-2xl bg-white p-2.5 flex items-center justify-center overflow-hidden">
                      {linkLoading ? (
                        <Loader2 className="w-7 h-7 animate-spin text-[#0c0d0c]" />
                      ) : qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt="VibeChat account link QR code"
                          className={`w-full h-full object-contain ${linkExpired ? 'opacity-20' : ''}`}
                        />
                      ) : (
                        <QrCode className="w-10 h-10 text-zinc-400" />
                      )}
                      {linkExpired && !linkLoading && (
                        <button
                          type="button"
                          onClick={() => void startLinkSession()}
                          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/70 text-white text-[12.5px] font-semibold"
                        >
                          <RefreshCw className="w-5 h-5 text-[#25d366]" />
                          <span>QR expired — tap to reload</span>
                        </button>
                      )}
                    </div>

                    {formattedCode && !linkExpired && (
                      <div className="w-full rounded-2xl bg-black/40 border border-white/[0.08] px-4 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-[11.5px] text-zinc-400">Backup code</span>
                        <span className="text-[16px] font-mono font-semibold tracking-[0.2em] text-white">
                          {formattedCode}
                        </span>
                      </div>
                    )}
                  </div>

                  {displayError && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-300 text-center">
                      {displayError}
                    </div>
                  )}

                  <ol className="text-[12px] text-zinc-400 space-y-1.5 list-decimal list-inside px-1">
                    <li>Open VibeChat on your phone.</li>
                    <li>
                      Go to <span className="text-zinc-200 font-medium">Settings → Linked devices</span>.
                    </li>
                    <li>
                      Tap <span className="text-[#4ade80] font-medium">Link desktop</span> and scan this QR code.
                    </li>
                  </ol>

                  {!linkExpired && linkSession && (
                    <p className="text-[11px] text-zinc-500 text-center tabular-nums">
                      Code expires in {mins}:{secs}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
