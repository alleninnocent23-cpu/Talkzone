import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { TALKZONE_LOGO_URL } from '../data';
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  MessageCircle,
  Phone,
  ShieldCheck,
  Video,
} from 'lucide-react';
import {
  createPhoneRecaptcha,
  sendPhoneOtp,
  type ConfirmationResult,
  type RecaptchaVerifier,
} from '../lib/firebase';

interface AuthGateProps {
  loading: boolean;
  error: string | null;
  onSignIn: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ loading, error, onSignIn }) => {
  const [signingIn, setSigningIn] = useState(false);
  const [mode, setMode] = useState<'main' | 'phone' | 'otp'>('main');
  const [phoneInput, setPhoneInput] = useState('+1');
  const [otpInput, setOtpInput] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    setPhoneError(null);
    try {
      await onSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    const cleaned = phoneInput.replace(/[\s()-]/g, '');
    if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
      setPhoneError('Enter a valid international number (e.g. +14155550199).');
      return;
    }

    setBusy(true);
    try {
      if (!Capacitor.isNativePlatform() && !recaptchaRef.current) {
        recaptchaRef.current = createPhoneRecaptcha('tz-recaptcha-container');
      }
      const confirmation = await sendPhoneOtp(cleaned, recaptchaRef.current ?? undefined);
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
      setPhoneError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    const code = otpInput.trim();
    if (!/^\d{6}$/.test(code)) {
      setPhoneError('Enter the 6-digit SMS verification code.');
      return;
    }
    if (!confirmationRef.current) {
      setPhoneError('Verification session expired. Please request a new code.');
      setMode('phone');
      return;
    }
    setBusy(true);
    try {
      await confirmationRef.current.confirm(code);
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : 'Invalid verification code. Try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const displayError = phoneError || error;

  return (
    <div className="min-h-[100dvh] w-full bg-[#050505] flex items-center justify-center p-0 md:py-6">
      <div className="relative w-full md:max-w-[412px] h-[100dvh] md:h-[852px] bg-[#0c0d0c] md:rounded-[48px] overflow-hidden shadow-[0_32px_90px_rgba(0,0,0,0.85)] border-0 md:border-[7px] md:border-[#1c1d1c] flex flex-col justify-between px-7 py-12">
        <div
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #22c55e 0%, transparent 70%)' }}
        />

        <div id="tz-recaptcha-container" />

        <div className="relative z-10 flex flex-col items-center text-center pt-8">
          <img
            src={TALKZONE_LOGO_URL}
            alt="TalkZone logo"
            className="w-28 h-28 rounded-[28px] object-cover bg-black shadow-[0_18px_48px_rgba(34,197,94,0.28)] border border-white/[0.1]"
          />
          <h1 className="text-[36px] font-semibold tracking-[-0.03em] text-white mt-6">
            TalkZone
          </h1>
          <p className="text-[14px] text-zinc-400 mt-2 max-w-[280px] leading-relaxed">
            Real-time private chats, group communities, status updates, videos, and live calling.
          </p>
        </div>

        <div className="relative z-10 space-y-4">
          {mode === 'main' && (
            <>
              <div className="rounded-[24px] bg-[#161716] border border-white/[0.06] p-4 space-y-3">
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
                  <span>Google & Firebase Phone OTP authentication</span>
                </div>
              </div>

              {displayError && (
                <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-2.5 text-[12.5px] text-rose-300 text-center">
                  {displayError}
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

              <button
                type="button"
                disabled={loading || signingIn}
                onClick={() => {
                  setPhoneError(null);
                  setMode('phone');
                }}
                className="w-full h-12 rounded-full bg-[#22c55e]/15 hover:bg-[#22c55e]/25 border border-[#25d366]/35 text-[#25d366] font-semibold text-[14.5px] flex items-center justify-center gap-2 transition-all disabled:opacity-60"
              >
                <Phone className="w-4 h-4" />
                <span>Sign in with Phone Number</span>
              </button>
            </>
          )}

          {mode === 'phone' && (
            <form onSubmit={handleSendOtp} className="space-y-3.5 rounded-[24px] bg-[#161716] border border-white/[0.08] p-5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('main');
                    setPhoneError(null);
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
                    setPhoneError(null);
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
