import React, { useState } from 'react';
import { Lock, Delete } from 'lucide-react';
import { api } from '../lib/api';
import { TALKZONE_LOGO_URL } from '../data';

interface PinLockOverlayProps {
  onUnlock: () => void;
}

export const PinLockOverlay: React.FC<PinLockOverlayProps> = ({ onUnlock }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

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
          alt="TalkZone"
          className="w-16 h-16 rounded-2xl object-cover bg-black mb-5"
        />
        <div className="flex items-center gap-2 text-zinc-200 font-semibold text-[18px]">
          <Lock className="w-4 h-4 text-[#25d366]" />
          <span>TalkZone locked</span>
        </div>
        <p className="text-[13px] text-zinc-400 mt-1">Enter your PIN to continue</p>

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
        {error && <p className="text-[12.5px] text-rose-400 mt-4">{error}</p>}
      </div>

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
                className="h-16 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-200"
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
              className="h-16 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-[22px] font-medium text-white tabular-nums transition-colors"
            >
              {key}
            </button>
          );
        })}
      </div>
    </div>
  );
};
