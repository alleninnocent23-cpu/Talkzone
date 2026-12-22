import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { Camera, Check, Copy, Image as ImageIcon, Loader2, QrCode, Share2, X } from 'lucide-react';

interface QrInviteModalProps {
  mode?: 'show' | 'scan';
  title: string;
  subtitle: string;
  shareUrl: string;
  shareCodeLabel?: string;
  onClose: () => void;
  onScannedPayload: (payload: { type: 'user' | 'group'; value: string }) => void;
  onNotify: (msg: string) => void;
}

export function parseInvitePayload(raw: string): { type: 'user' | 'group'; value: string } | null {
  const text = raw.trim();
  if (!text) return null;

  // Check URL query params first
  try {
    const parsed = new URL(text, window.location.origin);
    const join = parsed.searchParams.get('join');
    if (join) return { type: 'group', value: join.trim() };
    const addUser = parsed.searchParams.get('addUser');
    if (addUser) return { type: 'user', value: addUser.trim() };
  } catch {
    // not a full URL, try custom formats below
  }

  if (text.startsWith('vibechat:join:')) {
    return { type: 'group', value: text.slice('vibechat:join:'.length).trim() };
  }
  if (text.startsWith('vibechat:user:')) {
    return { type: 'user', value: text.slice('vibechat:user:'.length).trim() };
  }
  if (text.startsWith('@')) {
    return { type: 'user', value: text.slice(1).trim() };
  }
  // Bare invite codes are typically 6–24 alphanumeric/dash chars
  if (/^[a-zA-Z0-9_-]{6,32}$/.test(text)) {
    return { type: 'group', value: text };
  }
  return null;
}

export const QrInviteModal: React.FC<QrInviteModalProps> = ({
  mode = 'show',
  title,
  subtitle,
  shareUrl,
  shareCodeLabel,
  onClose,
  onScannedPayload,
  onNotify,
}) => {
  const [tab, setTab] = useState<'show' | 'scan'>(mode);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [decoding, setDecoding] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(shareUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#0c0d0c', light: '#ffffff' },
    })
      .then((url) => {
        if (alive) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [shareUrl]);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (tab !== 'scan') {
      stopCamera();
    }
    return () => stopCamera();
  }, [tab]);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera not available — upload a QR photo or paste a link below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      const tick = () => {
        const v = videoRef.current;
        const c = canvasRef.current;
        if (!v || !c || !streamRef.current) return;
        if (v.readyState === v.HAVE_ENOUGH_DATA) {
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.drawImage(v, 0, 0, c.width, c.height);
            const imgData = ctx.getImageData(0, 0, c.width, c.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height);
            if (code?.data) {
              const parsed = parseInvitePayload(code.data);
              if (parsed) {
                stopCamera();
                onScannedPayload(parsed);
                return;
              }
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setCameraError('Camera permission denied — upload a QR photo or paste a link below.');
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setDecoding(true);
    try {
      const imgUrl = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not read image'));
        img.src = imgUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      URL.revokeObjectURL(imgUrl);
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height);
      if (!code?.data) {
        onNotify('No QR code detected in that image');
        return;
      }
      const parsed = parseInvitePayload(code.data);
      if (!parsed) {
        onNotify('QR code is not a valid VibeChat invite');
        return;
      }
      onScannedPayload(parsed);
    } catch {
      onNotify('Could not scan that QR image');
    } finally {
      setDecoding(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onNotify('Invite link copied');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Could not copy link');
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title, text: subtitle, url: shareUrl });
        return;
      } catch {
        // fallback to copy
      }
    }
    void handleCopy();
  };

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInvitePayload(manualInput);
    if (!parsed) {
      onNotify('Enter a valid invite link, group code, or @username');
      return;
    }
    onScannedPayload(parsed);
  };

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="anim-modal-pop liquid-glass-menu w-full max-w-[350px] rounded-[28px] p-5 space-y-4 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <QrCode className="w-4.5 h-4.5 text-[#25d366] shrink-0" />
            <h3 className="text-[15.5px] font-bold truncate">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR invite"
            className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-white/[0.06] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setTab('show')}
            className={`h-8.5 rounded-xl text-[12.5px] font-semibold transition-all ${
              tab === 'show' ? 'bg-[#25d366] text-[#09120b]' : 'text-zinc-300 hover:bg-white/[0.06]'
            }`}
          >
            My QR Code
          </button>
          <button
            type="button"
            onClick={() => setTab('scan')}
            className={`h-8.5 rounded-xl text-[12.5px] font-semibold transition-all ${
              tab === 'scan' ? 'bg-[#25d366] text-[#09120b]' : 'text-zinc-300 hover:bg-white/[0.06]'
            }`}
          >
            Scan / Join
          </button>
        </div>

        {tab === 'show' ? (
          <div className="space-y-3 text-center">
            <p className="text-[12.5px] text-zinc-400">{subtitle}</p>
            <div className="mx-auto w-56 h-56 rounded-3xl bg-white p-3 flex items-center justify-center shadow-lg">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt={title} className="w-full h-full object-contain rounded-xl" />
              ) : (
                <Loader2 className="w-6 h-6 animate-spin text-zinc-500" />
              )}
            </div>
            {shareCodeLabel && (
              <p className="text-[12px] font-mono text-zinc-300 tracking-wide">{shareCodeLabel}</p>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopy}
                className="h-10 rounded-full bg-white/[0.09] hover:bg-white/[0.15] text-[13px] font-medium flex items-center justify-center gap-1.5"
              >
                {copied ? <Check className="w-4 h-4 text-[#25d366]" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy link'}
              </button>
              <button
                type="button"
                onClick={handleShare}
                className="h-10 rounded-full bg-[#25d366] text-[#09120b] text-[13px] font-semibold flex items-center justify-center gap-1.5"
              >
                <Share2 className="w-4 h-4" />
                Share
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative w-full aspect-square max-h-56 mx-auto rounded-2xl bg-black/50 border border-white/[0.1] overflow-hidden flex flex-col items-center justify-center p-3 text-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`absolute inset-0 w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              <canvas ref={canvasRef} className="hidden" />
              {!cameraActive && (
                <div className="space-y-2.5">
                  <Camera className="w-8 h-8 mx-auto text-zinc-400" />
                  <p className="text-[12px] text-zinc-400">
                    {cameraError || 'Scan a friend or group QR code using your camera or an image.'}
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={startCamera}
                      className="h-9 px-3.5 rounded-full bg-[#25d366] text-[#09120b] text-[12px] font-semibold"
                    >
                      Open camera
                    </button>
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      disabled={decoding}
                      className="h-9 px-3.5 rounded-full bg-white/[0.1] text-white text-[12px] font-medium flex items-center gap-1"
                    >
                      {decoding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
                      Upload
                    </button>
                  </div>
                </div>
              )}
              {cameraActive && (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="absolute bottom-2.5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/70 text-[11.5px] text-white border border-white/20"
                >
                  Stop camera
                </button>
              )}
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleImageUpload}
            />

            <form onSubmit={submitManual} className="flex gap-1.5">
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Paste link, code, or @username"
                className="flex-1 h-9 px-3 rounded-xl bg-white/[0.06] border border-white/[0.1] text-[12.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
              />
              <button
                type="submit"
                className="h-9 px-3.5 rounded-xl bg-[#25d366] text-[#09120b] text-[12.5px] font-semibold"
              >
                Go
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
