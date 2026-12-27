import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';

interface DynamicLockState {
  enabled: boolean;
  rotatedAt: string | null;
  verifiedCount: number;
  blockedAttempts: number;
  windowCodes: Record<string, string>;
}

interface DynamicLockCardProps {
  onNotify: (msg: string) => void;
  hidden?: boolean;
}

export const DynamicLockCard: React.FC<DynamicLockCardProps> = ({
  onNotify,
  hidden = true,
}) => {
  const [state, setState] = useState<DynamicLockState>({
    enabled: false,
    rotatedAt: null,
    verifiedCount: 0,
    blockedAttempts: 0,
    windowCodes: {},
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [testCode, setTestCode] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const clockOffsetSecRef = useRef(0);
  const refreshingWindowRef = useRef(false);

  const applyServerState = useCallback(
    (res: Awaited<ReturnType<typeof api.getDynamicLock>>) => {
      clockOffsetSecRef.current = res.serverTimeSec - Math.floor(Date.now() / 1000);
      setState({
        enabled: res.enabled,
        rotatedAt: res.rotatedAt,
        verifiedCount: res.verifiedCount,
        blockedAttempts: res.blockedAttempts,
        windowCodes: res.windowCodes || {},
      });
    },
    []
  );

  const loadStatus = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await api.getDynamicLock();
      applyServerState(res);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Rotating lock service unavailable. Tap Retry.'
      );
    } finally {
      setLoading(false);
    }
  }, [applyServerState]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (hidden || !state.enabled) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      const sec = Math.floor(now / 1000) + clockOffsetSecRef.current;
      if (!state.windowCodes[String(sec + 5)] && !refreshingWindowRef.current) {
        refreshingWindowRef.current = true;
        api
          .getDynamicLock()
          .then((res) => applyServerState(res))
          .catch(() => {})
          .finally(() => {
            refreshingWindowRef.current = false;
          });
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [hidden, state.enabled, state.windowCodes, applyServerState]);

  if (hidden) {
    return null;
  }

  const currentEpochSec = Math.floor(nowMs / 1000) + clockOffsetSecRef.current;
  const activeCode = state.windowCodes[String(currentEpochSec)] || '';
  const subSecondProgress = (nowMs % 1000) / 1000;

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    setVerifyResult(null);
    try {
      const res = await api.toggleDynamicLock(!state.enabled);
      applyServerState(res);
      setRevealed(false);
      onNotify(
        res.enabled
          ? 'Dynamic rotating lock enabled (rotates every second)'
          : 'Dynamic rotating lock turned off'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update dynamic lock');
    } finally {
      setBusy(false);
    }
  };

  const handleResetSecret = async () => {
    if (busy) return;
    setBusy(true);
    setVerifyResult(null);
    try {
      const res = await api.resetDynamicLockSecret();
      applyServerState(res);
      setTestCode('');
      onNotify('Shield secret reset — all previous passwords invalidated');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not reset shield secret');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!activeCode) return;
    try {
      await navigator.clipboard.writeText(activeCode);
      setCopied(true);
      onNotify('Current 1-second password copied');
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      onNotify('Could not copy password');
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testCode.trim() || verifyBusy) return;
    setVerifyBusy(true);
    setVerifyResult(null);
    try {
      const res = await api.verifyDynamicLock(testCode.trim());
      setState((prev) => ({
        ...prev,
        verifiedCount: res.verifiedCount ?? prev.verifiedCount,
        blockedAttempts: res.blockedAttempts ?? prev.blockedAttempts,
      }));
      setVerifyResult({
        ok: res.valid,
        text: res.valid
          ? 'Verified against live server key.'
          : res.error || 'Expired or invalid password — blocked.',
      });
    } catch (err) {
      setVerifyResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Verification blocked.',
      });
    } finally {
      setVerifyBusy(false);
    }
  };

  return (
    <div className="pt-2 border-t border-white/[0.05] space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <ShieldCheck className="w-4 h-4 text-[#25d366] shrink-0" />
          <div className="min-w-0">
            <p className="text-[13.5px] font-medium">Dynamic rotating lock</p>
            <p className="text-[11.5px] text-zinc-400 leading-snug">
              Generates a new cryptographic password every second (HMAC-SHA256). Works alongside your PIN and biometric unlock.
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          aria-label="Dynamic rotating lock"
          disabled={loading || busy}
          onClick={() => void handleToggle()}
          className={`w-11 h-6 rounded-full transition-colors relative shrink-0 disabled:opacity-50 ${
            state.enabled ? 'bg-[#25d366]' : 'bg-zinc-700'
          }`}
        >
          <span
            className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
              state.enabled ? 'left-5.5' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      {loadError && !state.enabled && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-3 py-2 flex items-center justify-between gap-2 text-[11.5px] text-red-300">
          <span className="truncate">{loadError}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadStatus();
            }}
            className="text-white font-medium underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {state.enabled && (
        <div className="rounded-2xl bg-[#101210] border border-white/[0.07] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] text-zinc-400">Live 1-second password</p>
              <p className="font-mono text-[14.5px] font-semibold tracking-wider text-white tabular-nums mt-0.5 truncate">
                {revealed
                  ? activeCode || 'Syncing…'
                  : activeCode
                  ? '••••-••••-••••-••••'
                  : 'Syncing…'}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setRevealed((v) => !v)}
                aria-label={revealed ? 'Hide password' : 'Reveal password'}
                className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-200 transition-colors"
              >
                {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                disabled={!activeCode}
                onClick={() => void handleCopy()}
                aria-label="Copy current rotating password"
                className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-200 transition-colors disabled:opacity-40"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-[#25d366]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full bg-[#25d366] transition-[width] duration-150 ease-linear"
              style={{ width: `${Math.max(4, Math.round((1 - subSecondProgress) * 100))}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 tabular-nums">
            <span>
              Rotates every 1s · Verified {state.verifiedCount} · Blocked {state.blockedAttempts}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleResetSecret()}
              className="text-[#25d366] hover:text-[#4ade80] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Reset secret</span>
            </button>
          </div>

          <form onSubmit={handleVerify} className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={testCode}
              onChange={(e) => setTestCode(e.target.value.toUpperCase())}
              placeholder="Paste password to test"
              aria-label="Test rotating password"
              className="flex-1 h-9 px-3 rounded-xl bg-white/[0.05] border border-white/[0.08] font-mono text-[12px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366] min-w-0"
            />
            <button
              type="submit"
              disabled={verifyBusy || !testCode.trim()}
              className="h-9 px-3.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-[12px] font-medium text-white shrink-0 disabled:opacity-45 inline-flex items-center gap-1.5"
            >
              {verifyBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>Verify</span>
            </button>
          </form>

          {verifyResult && (
            <p
              className={`text-[11.5px] ${
                verifyResult.ok ? 'text-[#4ade80]' : 'text-red-400'
              }`}
            >
              {verifyResult.text}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
