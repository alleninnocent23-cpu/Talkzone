import React, { useEffect, useState } from 'react';
import { Lock, Delete, Fingerprint } from 'lucide-react';
import { api } from '../lib/api';
import { logOut } from '../lib/firebase';
import { isBiometricEnabledForUser, verifyPlatformBiometric } from '../lib/biometrics';
import { TALKZONE_LOGO_URL } from '../data';

interface PinLockOverlayProps {
  userId?: number;
  hasAppLock?: boolean;
  onUnlock: () => void;
}

export const PinLockOverlay: React.FC<PinLockOverlayProps> = ({
  userId,
  hasAppLock = true,
  onUnlock,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const biometricEnabled = isBiometricEnabledForUser(userId);

  const tryBiometricUnlock = async () => {
    if (!biometricEnabled || checking) return;
    setChecking(true);
    setError('');
    try {
      const ok = await verifyPlatformBiometric(userId);
      if (ok) {
        onUnlock();
      } else {
        setError('Biometric unlock cancelled.');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : hasAppLock
          ? 'Could not verify biometric. Enter PIN instead.'
          : 'Biometric verification failed. Tap to try again.'
      );
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (!biometricEnabled) return;
    void tryBiometricUnlock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitPin = async (value: string) => {
    setChecking(true);
    setError('');
    try {
      const ok = await api.verifyPin(value);
      if (ok) {
        onUnlock();
      } else {
        setError('Incorrect PIN. Try again.');
        setPin('');
      }
    } catch {
      setError('Could not verify PIN right now.');
    } finally {
      setChecking(false);
    }
  };

  const handleDigit = (d: string) => {
    if (checking || pin.length >= 6) return;
    const next = pin + d;
    setPin(next);
    setError('');
    if (next.length === 4 || next.length === 6) {
      submitPin(next);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-[#0a0b0a] flex flex-col items-center justify-between py-14 px-8 text-white">
      <div className="flex flex-col items-center text-center">
        <img
          src={TALKZONE_LOGO_URL}
          alt="VibeChat"
          className="w-16 h-16 rounded-2xl object-cover bg-black mb-5"
        />
        <div className="flex items-center gap-2 text-zinc-200 font-semibold text-[18px]">
          <Lock className="w-4 h-4 text-[#25d366]" />
          <span>VibeChat locked</span>
        </div>
        <p className="text-[13px] text-zinc-400 mt-1">
          {biometricEnabled && !hasAppLock
            ? 'Verify with Fingerprint or Face ID to continue'
            : biometricEnabled
            ? 'Use Fingerprint / Face ID or enter your PIN'
            : 'Enter your PIN to continue'}
        </p>

        {hasAppLock && (
          <div className="flex gap-3 mt-7">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={`w-3.5 h-3.5 rounded-full transition-colors ${
                  i < pin.length ? 'bg-[#25d366]' : 'bg-white/15'
                }`}
              />
            ))}
          </div>
        )}

        {biometricEnabled && (
          <button
            type="button"
            disabled={checking}
            onClick={() => void tryBiometricUnlock()}
            className="mt-6 min-h-[46px] px-5 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[13.5px] flex items-center gap-2 active:scale-95 transition disabled:opacity-60 whitespace-nowrap"
          >
            <Fingerprint className="w-4.5 h-4.5" />
            <span>{checking ? 'Checking…' : 'Unlock with Fingerprint / Face ID'}</span>
          </button>
        )}

        {error && <p className="text-[12.5px] text-rose-400 mt-4 max-w-xs">{error}</p>}
      </div>

      {hasAppLock ? (
        <div className="grid grid-cols-3 gap-4 max-w-[260px] w-full">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((key, idx) => {
            if (key === '') return <div key={idx} />;
            if (key === 'del') {
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPin((p) => p.slice(0, -1))}
                  aria-label="Delete digit"
                  className="liquid-glass-btn h-16 rounded-full flex items-center justify-center text-zinc-100"
                >
                  <Delete className="w-5 h-5" />
                </button>
              );
            }
            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleDigit(key)}
                className="liquid-glass-btn h-16 rounded-full text-[22px] font-medium text-white tabular-nums"
              >
                {key}
              </button>
            );
          })}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => logOut()}
          className="text-[12.5px] text-zinc-400 hover:text-white underline underline-offset-4 min-h-[44px] px-4"
        >
          Sign out to switch account
        </button>
      )}
    </div>
  );
};

