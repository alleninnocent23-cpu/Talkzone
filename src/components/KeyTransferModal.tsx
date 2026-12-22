import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  Camera,
  Check,
  Copy,
  KeyRound,
  Loader2,
  QrCode,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { exportCryptoBundle, importCryptoBundle } from '../lib/crypto';
import { api } from '../lib/api';

interface KeyTransferModalProps {
  uid: string;
  onImported: (publicKeyJwk: JsonWebKey) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function generatePin(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
}

export const KeyTransferModal: React.FC<KeyTransferModalProps> = ({
  uid,
  onImported,
  onClose,
  onNotify,
}) => {
  const [tab, setTab] = useState<'export' | 'import'>('export');
  const [pin, setPin] = useState(() => generatePin());
  const [exportCode, setExportCode] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [exporting, setExporting] = useState(false);
  const [copied, setCopied] = useState(false);

  const [importCode, setImportCode] = useState('');
  const [importPin, setImportPin] = useState('');
  const [importing, setImporting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stopScanner = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScanning(false);
  };

  useEffect(() => {
    return () => stopScanner();
  }, []);

  const handleGenerateExport = async () => {
    setError(null);
    setExporting(true);
    try {
      const code = await exportCryptoBundle(pin, uid);
      setExportCode(code);
      // Generate QR code only if payload fits comfortably in a scannable QR
      if (code.length <= 2600) {
        const url = await QRCode.toDataURL(code, {
          width: 260,
          margin: 2,
          color: { dark: '#052e16', light: '#ffffff' },
          errorCorrectionLevel: 'L',
        });
        setQrDataUrl(url);
      } else {
        setQrDataUrl('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare key transfer.');
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    if (tab === 'export') {
      void handleGenerateExport();
    } else {
      stopScanner();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const handleCopyCode = async () => {
    if (!exportCode) return;
    try {
      await navigator.clipboard.writeText(exportCode);
      setCopied(true);
      onNotify('Encrypted transfer code copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Select and copy the code manually');
    }
  };

  const startScanner = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setScanning(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
        const scanLoop = () => {
          const vid = videoRef.current;
          const cvs = canvasRef.current;
          if (!vid || !cvs || !streamRef.current) return;
          if (vid.readyState >= 2) {
            cvs.width = vid.videoWidth;
            cvs.height = vid.videoHeight;
            const ctx = cvs.getContext('2d');
            if (ctx) {
              ctx.drawImage(vid, 0, 0, cvs.width, cvs.height);
              const imgData = ctx.getImageData(0, 0, cvs.width, cvs.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height);
              if (decoded?.data && decoded.data.startsWith('VIBECHAT_KEY:')) {
                setImportCode(decoded.data);
                stopScanner();
                onNotify('QR code scanned! Enter the 6-digit PIN to import.');
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanLoop);
        };
        rafRef.current = requestAnimationFrame(scanLoop);
      }, 120);
    } catch {
      setError('Camera access denied. Upload a QR screenshot or paste the transfer code.');
    }
  };

  const handleScanImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const cvs = document.createElement('canvas');
        cvs.width = img.width;
        cvs.height = img.height;
        const ctx = cvs.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, cvs.width, cvs.height);
          const decoded = jsQR(data.data, data.width, data.height);
          if (decoded?.data && decoded.data.startsWith('VIBECHAT_KEY:')) {
            setImportCode(decoded.data);
            onNotify('QR image read! Enter the 6-digit PIN to unlock.');
          } else {
            setError('No valid VibeChat key QR code found in that image.');
          }
        }
        URL.revokeObjectURL(url);
      };
      img.src = url;
    } catch {
      setError('Could not read QR image.');
    }
  };

  const handleImport = async () => {
    setError(null);
    setImporting(true);
    try {
      const res = await importCryptoBundle(importCode, importPin, uid);
      await api.updateMe({ publicKeyJwk: JSON.stringify(res.publicKeyJwk) }).catch(() => {});
      onImported(res.publicKeyJwk);
      onNotify(`Imported ${res.importedKeys} encryption key${res.importedKeys === 1 ? '' : 's'}!`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
      <div className="w-full max-w-[390px] max-h-[90vh] overflow-y-auto rounded-[28px] bg-[#161817] border border-white/[0.1] shadow-2xl text-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#25d366]/15 text-[#25d366] flex items-center justify-center">
              <QrCode className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-[16px] font-bold">Link Device &amp; Transfer Keys</h3>
              <p className="text-[11.5px] text-zinc-400">Move encryption keys safely phone-to-phone</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopScanner();
              onClose();
            }}
            className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-white/[0.05]">
          <button
            type="button"
            onClick={() => setTab('export')}
            className={`h-9 rounded-full text-[13px] font-semibold transition-colors ${
              tab === 'export' ? 'bg-[#25d366] text-[#052e16]' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Export from Phone
          </button>
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`h-9 rounded-full text-[13px] font-semibold transition-colors ${
              tab === 'import' ? 'bg-[#25d366] text-[#052e16]' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Import on New Phone
          </button>
        </div>

        {error && (
          <div className="rounded-2xl bg-red-500/15 border border-red-400/25 px-3 py-2 text-[12px] text-red-200">
            {error}
          </div>
        )}

        {tab === 'export' ? (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/[0.08] px-3.5 py-2.5">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-zinc-400">6-digit pairing PIN</p>
                <p className="text-[22px] font-mono font-bold tracking-[0.22em] text-[#25d366]">
                  {pin}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = generatePin();
                  setPin(next);
                  setExportCode('');
                  setQrDataUrl('');
                  window.setTimeout(() => void handleGenerateExport(), 30);
                }}
                className="px-3 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium"
              >
                New PIN
              </button>
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl bg-white p-4 min-h-[220px]">
              {exporting ? (
                <Loader2 className="w-7 h-7 animate-spin text-emerald-700" />
              ) : qrDataUrl ? (
                <img src={qrDataUrl} alt="Key Transfer QR Code" className="w-52 h-52 rounded-lg" />
              ) : (
                <div className="text-center text-zinc-700 text-[12px] px-4 space-y-1.5">
                  <KeyRound className="w-8 h-8 mx-auto text-emerald-700" />
                  <p className="font-semibold">Key ring is too large for a single QR code.</p>
                  <p>Tap &ldquo;Copy encrypted code&rdquo; below and paste it on your new phone.</p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleCopyCode()}
              disabled={!exportCode}
              className="w-full h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[13.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-45"
            >
              {copied ? <Check className="w-4 h-4 text-[#25d366]" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied encrypted code' : 'Copy encrypted transfer code'}
            </button>

            <div className="flex items-start gap-2 rounded-2xl bg-[#25d366]/[0.08] border border-[#25d366]/20 px-3 py-2 text-[11.5px] text-zinc-200/90">
              <ShieldCheck className="w-4 h-4 text-[#25d366] shrink-0 mt-0.5" />
              <span>
                Your keys are encrypted with this PIN on-device using PBKDF2 + AES-256-GCM and never uploaded to any server.
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {scanning ? (
              <div className="relative rounded-2xl overflow-hidden bg-black aspect-square">
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                <canvas ref={canvasRef} className="hidden" />
                <button
                  type="button"
                  onClick={stopScanner}
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 px-4 h-9 rounded-full bg-black/75 border border-white/20 text-[12.5px] font-medium"
                >
                  Stop camera
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void startScanner()}
                  className="h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12.5px] font-medium flex items-center justify-center gap-1.5"
                >
                  <Camera className="w-4 h-4 text-[#25d366]" /> Scan QR
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12.5px] font-medium flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-4 h-4 text-[#25d366]" /> QR image
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleScanImage}
                />
              </div>
            )}

            <textarea
              value={importCode}
              onChange={(e) => setImportCode(e.target.value)}
              placeholder="Or paste VIBECHAT_KEY:... code here"
              rows={3}
              className="w-full rounded-2xl bg-white/[0.05] border border-white/[0.1] px-3 py-2.5 text-[12px] font-mono outline-none focus:border-[#25d366]/60 resize-none"
            />

            <input
              type="text"
              inputMode="numeric"
              value={importPin}
              onChange={(e) => setImportPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))}
              placeholder="Enter 6-digit pairing PIN"
              className="w-full h-11 rounded-2xl bg-white/[0.05] border border-white/[0.1] px-3.5 text-[14px] font-mono tracking-widest outline-none focus:border-[#25d366]/60"
            />

            <button
              type="button"
              onClick={() => void handleImport()}
              disabled={importing || !importCode.trim() || importPin.length < 4}
              className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#2be06f] text-[#052e16] font-bold text-[14px] flex items-center justify-center gap-2 disabled:opacity-45"
            >
              {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              Import Encryption Keys
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
