import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  Keyboard,
  Laptop,
  Loader2,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { getIdToken } from '../lib/firebase';
import { checkServerHealth, getApiBaseUrl } from '../lib/endpoints';

interface LinkDeviceScannerModalProps {
  onClose: () => void;
  onLinked: (deviceLabel: string) => void;
  onNotify: (msg: string) => void;
}

interface PendingMatch {
  qrPayload?: string;
  pairingCode?: string;
  targetServerOrigin?: string;
  deviceLabel: string;
  expiresAt: string;
}

function extractQrOrigin(raw: string): string | undefined {
  const pipeIdx = raw.indexOf('|');
  if (pipeIdx < 0) return undefined;
  const candidate = raw.slice(pipeIdx + 1).trim();
  if (!candidate) return undefined;
  try {
    const u = new URL(candidate);
    if (
      u.protocol === 'https:' ||
      (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))
    ) {
      return u.origin;
    }
  } catch {
    // ignore invalid origin
  }
  return undefined;
}

async function callTargetServer<T>(
  origin: string | undefined,
  path: string,
  body: Record<string, unknown>
): Promise<T> {
  if (!origin) {
    if (path.endsWith('/inspect')) {
      return (await api.inspectDeviceLink(body as { qrPayload?: string; pairingCode?: string })) as T;
    }
    return (await api.approveDeviceLink(body as { qrPayload?: string; pairingCode?: string })) as T;
  }
  const token = await getIdToken();
  if (!token) throw new Error('You must be signed in on your phone first.');
  const res = await fetch(`${origin}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const LinkDeviceScannerModal: React.FC<LinkDeviceScannerModalProps> = ({
  onClose,
  onLinked,
  onNotify,
}) => {
  const [tab, setTab] = useState<'scan' | 'code'>('scan');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingMatch, setPendingMatch] = useState<PendingMatch | null>(null);
  const [approvedLabel, setApprovedLabel] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const inspectingRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const inspectCandidate = useCallback(
    async (input: { qrPayload?: string; pairingCode?: string }) => {
      if (inspectingRef.current) return;
      inspectingRef.current = true;
      setBusy(true);
      setError(null);
      try {
        let targetOrigin: string | undefined;
        if (input.qrPayload) {
          const qrOrigin = extractQrOrigin(input.qrPayload);
          const localBase = getApiBaseUrl();
          if (qrOrigin && (!localBase || new URL(localBase).origin !== qrOrigin)) {
            const health = await checkServerHealth(qrOrigin);
            if (health.ok) {
              targetOrigin = qrOrigin;
            }
          }
        }
        const info = await callTargetServer<{
          sessionId: string;
          deviceLabel: string;
          expiresAt: string;
        }>(targetOrigin, '/api/auth/link/inspect', input);

        stopCamera();
        setPendingMatch({
          ...input,
          targetServerOrigin: targetOrigin,
          deviceLabel: info.deviceLabel,
          expiresAt: info.expiresAt,
        });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Could not verify that QR code. Please refresh it.'
        );
      } finally {
        setBusy(false);
        inspectingRef.current = false;
      }
    },
    [stopCamera]
  );

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera is unavailable here. Upload a QR photo or enter the 6-digit code.');
      return;
    }

    let stream: MediaStream | null = null;
    const attempts: MediaStreamConstraints[] = [
      { video: { facingMode: { exact: 'environment' } }, audio: false },
      { video: { facingMode: { ideal: 'environment' } }, audio: false },
      { video: true, audio: false },
    ];
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch {
        // try next camera option
      }
    }
    if (!stream) {
      setCameraError('Camera permission denied. Allow camera access, upload a QR screenshot, or enter the 6-digit code.');
      return;
    }

    streamRef.current = stream;
    setCameraActive(true);
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      await video.play().catch(() => {});
    }

    const scanFrame = () => {
      const v = videoRef.current;
      const c = canvasRef.current;
      if (!v || !c || !streamRef.current) return;
      if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && !inspectingRef.current) {
        const width = Math.min(v.videoWidth, 640);
        const scale = width / v.videoWidth;
        const height = Math.round(v.videoHeight * scale);
        c.width = width;
        c.height = height;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(v, 0, 0, width, height);
          const imageData = ctx.getImageData(0, 0, width, height);
          const decoded = jsQR(imageData.data, width, height, {
            inversionAttempts: 'attemptBoth',
          });
          if (decoded?.data && decoded.data.trim().startsWith('vibechat:link:')) {
            void inspectCandidate({ qrPayload: decoded.data.trim() });
            return;
          }
        }
      }
      rafRef.current = requestAnimationFrame(scanFrame);
    };
    rafRef.current = requestAnimationFrame(scanFrame);
  }, [inspectCandidate]);

  useEffect(() => {
    if (tab === 'scan' && !pendingMatch && !approvedLabel) {
      void startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [tab, pendingMatch, approvedLabel, startCamera, stopCamera]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read image'));
        reader.readAsDataURL(file);
      });
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image file'));
        el.src = dataUrl;
      });
      const canvas = document.createElement('canvas');
      const maxDim = 1024;
      const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * ratio));
      canvas.height = Math.max(1, Math.round(img.height * ratio));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not decode image');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, canvas.width, canvas.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!decoded?.data || !decoded.data.trim().startsWith('vibechat:link:')) {
        setError('No valid VibeChat link QR code found in that image.');
        return;
      }
      await inspectCandidate({ qrPayload: decoded.data.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not scan that image.');
    } finally {
      setBusy(false);
    }
  };

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = codeInput.replace(/\D/g, '');
    if (digits.length !== 6) {
      setError('Enter the 6-digit pairing code shown on your desktop.');
      return;
    }
    await inspectCandidate({ pairingCode: digits });
  };

  const handleApprove = async () => {
    if (!pendingMatch) return;
    setBusy(true);
    setError(null);
    try {
      const res = await callTargetServer<{ ok: boolean; deviceLabel: string }>(
        pendingMatch.targetServerOrigin,
        '/api/auth/link/approve',
        {
          qrPayload: pendingMatch.qrPayload,
          pairingCode: pendingMatch.pairingCode,
        }
      );
      setApprovedLabel(res.deviceLabel);
      setPendingMatch(null);
      onLinked(res.deviceLabel);
      onNotify(`Linked ${res.deviceLabel}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve this link request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[180] bg-black/80 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[28px] bg-[#141514] border border-white/[0.1] p-5 text-white shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-[#22c55e]/15 flex items-center justify-center text-[#25d366] shrink-0">
              <QrCode className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold truncate">Link a desktop device</h2>
              <p className="text-[11.5px] text-zinc-400 truncate">
                Scan the QR code on VibeChat Desktop
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {approvedLabel ? (
          <div className="py-6 text-center space-y-3">
            <div className="w-14 h-14 rounded-full bg-[#22c55e]/15 text-[#25d366] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h3 className="text-[17px] font-semibold">Desktop linked</h3>
              <p className="text-[13px] text-zinc-400">
                <span className="text-white font-medium">{approvedLabel}</span> is now signed in to your account.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px]"
            >
              Done
            </button>
          </div>
        ) : pendingMatch ? (
          <div className="space-y-4 py-2">
            <div className="rounded-2xl bg-white/[0.05] border border-white/[0.08] p-4 flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-[#22c55e]/15 text-[#25d366] flex items-center justify-center shrink-0">
                <Laptop className="w-5.5 h-5.5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                  Confirm device
                </p>
                <p className="text-[14.5px] font-semibold text-white truncate">
                  {pendingMatch.deviceLabel}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 text-[12.5px] text-zinc-300 px-1">
              <ShieldCheck className="w-4 h-4 text-[#25d366] shrink-0 mt-0.5" />
              <p>
                Only approve this if you just opened VibeChat on this computer. You can revoke it anytime from Linked devices.
              </p>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-300">
                {error}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPendingMatch(null);
                  setError(null);
                }}
                className="h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[13.5px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleApprove}
                className="h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] text-[13.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {busy ? 'Linking…' : 'Link & sign in'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setTab('scan');
                  setError(null);
                }}
                className={`h-9 rounded-full text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  tab === 'scan'
                    ? 'bg-[#25d366] text-[#09120b]'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                Scan QR
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('code');
                  setError(null);
                }}
                className={`h-9 rounded-full text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  tab === 'code'
                    ? 'bg-[#25d366] text-[#09120b]'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Keyboard className="w-3.5 h-3.5" />
                Enter code
              </button>
            </div>

            {tab === 'scan' ? (
              <div className="space-y-3">
                <div className="relative aspect-square w-full max-w-[290px] mx-auto rounded-3xl overflow-hidden bg-black border border-white/[0.12] flex items-center justify-center">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className={`w-full h-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                  />
                  <canvas ref={canvasRef} className="hidden" />
                  {cameraActive && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-48 h-48 rounded-2xl border-2 border-[#25d366]/90" />
                    </div>
                  )}
                  {!cameraActive && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center gap-2 text-zinc-400">
                      <Camera className="w-8 h-8 text-zinc-500" />
                      <p className="text-[12.5px]">
                        {cameraError || 'Starting camera…'}
                      </p>
                      {cameraError && (
                        <button
                          type="button"
                          onClick={() => void startCamera()}
                          className="mt-1 px-4 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-white text-[12px] font-medium"
                        >
                          Retry camera
                        </button>
                      )}
                    </div>
                  )}
                  {busy && (
                    <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                      <Loader2 className="w-7 h-7 animate-spin text-[#25d366]" />
                    </div>
                  )}
                </div>

                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleImageUpload}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                  className="w-full h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-[13px] font-medium flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <ImageIcon className="w-4 h-4 text-[#25d366]" />
                  Scan from screenshot / photo
                </button>
              </div>
            ) : (
              <form onSubmit={handleCodeSubmit} className="space-y-3 py-1">
                <p className="text-[12.5px] text-zinc-400">
                  Type the 6-digit pairing code displayed under the QR code on your computer.
                </p>
                <input
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  maxLength={7}
                  value={codeInput}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setCodeInput(
                      digits.length > 3 ? `${digits.slice(0, 3)}-${digits.slice(3)}` : digits
                    );
                  }}
                  placeholder="482-915"
                  className="w-full h-13 px-4 rounded-2xl bg-white/[0.06] border border-white/[0.12] text-center tracking-[0.35em] text-[22px] font-semibold text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#25d366]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px] flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {busy ? 'Checking code…' : 'Continue'}
                </button>
              </form>
            )}

            {error && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12px] text-rose-300 text-center">
                {error}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
