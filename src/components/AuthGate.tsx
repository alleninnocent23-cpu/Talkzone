import React, { useEffect, useRef, useState } from 'react';
import { TALKZONE_LOGO_URL } from '../data';
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  ShieldCheck,
  Video,
} from 'lucide-react';
import {
  createPhoneRecaptcha,
  getFriendlyAuthError,
  registerWithEmail,
  sendPhoneOtp,
  signInWithEmail,
  type ConfirmationResult,
  type RecaptchaVerifier,
} from '../lib/firebase';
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
}

export const AuthGate: React.FC<AuthGateProps> = ({
  loading,
  error,
  onSignIn,
  onClearError,
  onShowWelcome,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [mode, setMode] = useState<'main' | 'email' | 'phone' | 'otp'>('main');
  const [emailSignUp, setEmailSignUp] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('+1');
  const [otpInput, setOtpInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => getApiBaseUrl());
  const [serverSaving, setServerSaving] = useState(false);

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const confirmationRef = useRef<ConfirmationResult | null>(null);

  useEffect(() => {
    return () => {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
    };
  }, []);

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
            : 'Could not reach ChatHub at that URL. Check the link and try again.'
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

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleaned = phoneInput.replace(/[\s()-]/g, '');
    if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
      setFormError('Enter a valid international number (e.g. +14155550199).');
      return;
    }

    setBusy(true);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = createPhoneRecaptcha('tz-recaptcha-container');
      }
      const confirmation = await sendPhoneOtp(cleaned, recaptchaRef.current);
      confirmationRef.current = confirmation;
      setOtpInput('');
      setMode('otp');
    } catch (err) {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not send verification code. Ensure Phone Sign-In is enabled in Firebase Console.';
      setFormError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const code = otpInput.trim();
    if (!/^\d{6}$/.test(code)) {
      setFormError('Enter the 6-digit SMS verification code.');
      return;
    }
    if (!confirmationRef.current) {
      setFormError('Verification session expired. Please request a new code.');
      setMode('phone');
      return;
    }
    setBusy(true);
    try {
      await confirmationRef.current.confirm(code);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Invalid verification code. Try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const displayError = formError || error;

  return (
    <div className="min-h-[100dvh] w-full bg-[#050505] flex items-center justify-center p-0 md:py-6">
      <div className="relative w-full md:max-w-[412px] min-h-[100dvh] max-h-[100dvh] md:min-h-0 md:h-[852px] bg-[#0c0d0c] md:rounded-[48px] overflow-y-auto no-scrollbar shadow-[0_32px_90px_rgba(0,0,0,0.85)] border-0 md:border-[7px] md:border-[#1c1d1c] flex flex-col justify-between gap-5 px-6 py-7 sm:px-7 sm:py-9">
        <div
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #22c55e 0%, transparent 70%)' }}
        />

        <div id="tz-recaptcha-container" />

        <div className="relative z-10 flex flex-col items-center text-center pt-2 sm:pt-4">
          <img
            src={TALKZONE_LOGO_URL}
            alt="ChatHub logo"
            className="w-20 h-20 sm:w-24 sm:h-24 rounded-[24px] object-cover bg-black shadow-[0_18px_48px_rgba(34,197,94,0.28)] border border-white/[0.1]"
          />
          <h1 className="text-[30px] sm:text-[34px] font-semibold tracking-[-0.03em] text-white mt-3.5 sm:mt-4">
            ChatHub
          </h1>
          <p className="text-[13px] sm:text-[13.5px] text-zinc-400 mt-1 max-w-[280px] leading-relaxed">
            Real-time private chats, group communities, status updates, videos, and live calling.
          </p>
          {onShowWelcome && (
            <button
              type="button"
              onClick={onShowWelcome}
              className="mt-2.5 text-[12.5px] font-medium text-[#4ade80] hover:text-[#86efac] transition-colors underline underline-offset-4 decoration-[#25d366]/40 hover:decoration-[#86efac]"
            >
              Replay welcome tour
            </button>
          )}
        </div>

        <div className="relative z-10 space-y-2.5 pb-1">
          {mode === 'main' && (
            <>
              <div className="rounded-[24px] bg-[#161716] border border-white/[0.06] p-4 space-y-2.5">
                <div className="flex items-center gap-3 text-[13px] text-zinc-200">
                  <MessageCircle className="w-4 h-4 text-[#25d366] shrink-0" />
                  <span>Real-time WebSocket messaging & receipts</span>
                </div>
                <div className="flex items-center gap-3 text-[13px] text-zinc-200">
                  <Video className="w-4 h-4 text-[#25d366] shrink-0" />
                  <span>WebRTC voice & video calling + video avatars</span>
                </div>
                <div className="flex items-center gap-3 text-[13px] text-zinc-200">
                  <ShieldCheck className="w-4 h-4 text-[#25d366] shrink-0" />
                  <span>Google, Email & Phone OTP authentication</span>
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
                        placeholder="https://your-live-chathub-url.run.app"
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
                    setMode('phone');
                  }}
                  className="h-11 rounded-full bg-[#22c55e]/15 hover:bg-[#22c55e]/25 border border-[#25d366]/35 text-[#25d366] font-semibold text-[13.5px] flex items-center justify-center gap-1.5 transition-all disabled:opacity-60"
                >
                  <Phone className="w-4 h-4" />
                  <span>Phone OTP</span>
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

          {mode === 'phone' && (
            <form onSubmit={handleSendOtp} className="space-y-3.5 rounded-[24px] bg-[#161716] border border-white/[0.08] p-5">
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
                <h2 className="text-[16px] font-semibold text-white">Phone verification</h2>
              </div>

              <p className="text-[12.5px] text-zinc-400">
                Enter your phone number with country code to receive a real SMS code via Firebase Auth.
              </p>

              <input
                type="tel"
                autoFocus
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="+1 415 555 0199"
                className="w-full h-12 px-4 rounded-2xl bg-white/[0.06] border border-white/[0.1] text-[15px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
              />

              {displayError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-300">
                  {displayError}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px] flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {busy ? 'Sending code…' : 'Send SMS code'}
              </button>

              <p className="text-[11px] text-zinc-500 text-center">
                Requires Phone Sign-In enabled in your Firebase Console.
              </p>
            </form>
          )}

          {mode === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-3.5 rounded-[24px] bg-[#161716] border border-white/[0.08] p-5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('phone');
                    setFormError(null);
                  }}
                  aria-label="Back"
                  className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center text-white"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <h2 className="text-[16px] font-semibold text-white">Enter 6-digit code</h2>
              </div>

              <p className="text-[12.5px] text-zinc-400">
                We sent a verification code to <span className="text-zinc-200">{phoneInput}</span>.
              </p>

              <input
                type="text"
                inputMode="numeric"
                autoFocus
                maxLength={6}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-full h-12 px-4 rounded-2xl bg-white/[0.06] border border-white/[0.1] text-center tracking-[0.4em] text-[20px] font-semibold text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#25d366]"
              />

              {displayError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-300">
                  {displayError}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px] flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {busy ? 'Verifying…' : 'Verify & sign in'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
