import React, { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { api } from '../lib/api';
import {
  isBiometricEnabledForUser,
  isPlatformBiometricSupported,
  registerPlatformBiometric,
  verifyPlatformBiometric,
} from '../lib/biometrics';

interface UnlockModalProps {
  title: string;
  subtitle: string;
  userId: number;
  userEmail: string;
  userDisplayName: string;
  hasPin: boolean;
  onVerified: () => void;
  onPinCreated?: () => void;
  onCancel: () => void;
}

export const UnlockModal: React.FC<UnlockModalProps> = ({
  title,
  subtitle,
  userId,
  userEmail,
  userDisplayName,
  hasPin,
  onVerified,
  onPinCreated,
  onCancel,
}) => {
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(() =>
    isBiometricEnabledForUser(userId)
  );
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    isPlatformBiometricSupported()
      .then(setBiometricSupported)
      .catch(() => setBiometricSupported(false));
  }, []);

  const handleBiometricVerify = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const ok = await verifyPlatformBiometric(userId);
      if (ok) {
        onVerified();
      } else {
        setError('Biometric verification did not complete.');
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Biometric verification failed. Try PIN instead.'
      );
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!biometricEnabled) return;
    // Automatically prompt device biometric once for a frictionless unlock
    void handleBiometricVerify();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleEnableBiometricNow = async () => {
    setBusy(true);
    setError('');
    try {
      await registerPlatformBiometric({
        userId,
        email: userEmail,
        displayName: userDisplayName,
      });
      setBiometricEnabled(true);
      await api.updatePreferences({ biometricEnabled: true }).catch(() => {});
      onVerified();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not enable biometric unlock on this device.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePinVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,6}$/.test(pin)) {
      setError('Enter your 4–6 digit PIN.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const ok = await api.verifyPin(pin);
      if (ok) {
        onVerified();
      } else {
        setError('Incorrect PIN.');
        setPin('');
      }
    } catch {
      setError('Could not verify PIN right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePinNow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,6}$/.test(newPin)) {
      setError('Choose a 4–6 digit PIN.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.setPin(newPin);
      onPinCreated?.();
      onVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="anim-backdrop-fade fixed inset-0 z-[95] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 text-white">
      <div className="anim-modal-pop w-full max-w-xs rounded-[28px] bg-[#161816] border border-white/[0.1] p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[#25d366]/15 border border-[#25d366]/35 flex items-center justify-center shrink-0">
              <Lock className="w-4.5 h-4.5 text-[#25d366]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[16px] font-semibold truncate">{title}</h3>
              <p className="text-[12px] text-zinc-400 leading-snug">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel unlock"
            className="w-9 h-9 rounded-full hover:bg-white/[0.08] flex items-center justify-center text-zinc-400 hover:text-white shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {biometricEnabled && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleBiometricVerify()}
            className="w-full min-h-[46px] rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-[0.99] transition disabled:opacity-60 whitespace-nowrap"
          >
            <Fingerprint className="w-4.5 h-4.5" />
            <span>{busy ? 'Verifying…' : 'Use Fingerprint / Face ID'}</span>
          </button>
        )}

        {hasPin ? (
          <form onSubmit={handlePinVerify} className="space-y-2.5">
            <label className="block text-[11.5px] text-zinc-400">
              {biometricEnabled ? 'Or enter App Lock PIN' : 'Enter App Lock PIN'}
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoFocus={!biometricEnabled}
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, ''));
                  setError('');
                }}
                placeholder="4–6 digits"
                className="flex-1 h-11 px-3.5 rounded-xl bg-white/[0.06] border border-white/[0.1] text-[14px] text-white tracking-widest focus:outline-none focus:border-[#25d366] tabular-nums"
              />
              <button
                type="submit"
                disabled={busy || pin.length < 4}
                className="px-4 h-11 rounded-xl bg-white/[0.12] hover:bg-white/[0.18] text-[13px] font-semibold disabled:opacity-45 whitespace-nowrap"
              >
                Unlock
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3 pt-1">
            {!biometricEnabled && biometricSupported && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleEnableBiometricNow()}
                className="w-full min-h-[46px] rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[13.5px] flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Fingerprint className="w-4.5 h-4.5" />
                <span>Protect with Fingerprint / Face ID</span>
              </button>
            )}

            <form onSubmit={handleCreatePinNow} className="space-y-2 border-t border-white/[0.07] pt-3">
              <p className="text-[11.5px] text-zinc-400 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#25d366]" />
                <span>
                  {biometricSupported
                    ? 'Or set a 4–6 digit lock PIN'
                    : 'Set a 4–6 digit PIN to protect locked chats'}
                </span>
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={newPin}
                  onChange={(e) => {
                    setNewPin(e.target.value.replace(/\D/g, ''));
                    setError('');
                  }}
                  placeholder="Create PIN"
                  className="flex-1 h-11 px-3.5 rounded-xl bg-white/[0.06] border border-white/[0.1] text-[14px] text-white tracking-widest focus:outline-none focus:border-[#25d366] tabular-nums"
                />
                <button
                  type="submit"
                  disabled={busy || newPin.length < 4}
                  className="px-4 h-11 rounded-xl bg-white/[0.14] hover:bg-white/[0.2] text-[13px] font-semibold disabled:opacity-45 whitespace-nowrap"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        )}

        {error && (
          <p className="text-[12px] text-rose-400 text-center flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </div>
    </div>
  );
};
