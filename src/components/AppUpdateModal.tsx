import React, { useState } from 'react';
import { CheckCircle2, Download, Loader2, ShieldCheck, Sparkles, X } from 'lucide-react';
import { applyAppUpdate, type UpdateCheckResult } from '../lib/appUpdate';
import { TALKZONE_LOGO_URL } from '../data';

interface AppUpdateModalProps {
  update: UpdateCheckResult;
  onDismiss: () => void;
}

export const AppUpdateModal: React.FC<AppUpdateModalProps> = ({ update, onDismiss }) => {
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState('Preparing update…');

  const isApkDownload = Boolean(update.isBundledApk && update.apkUrl);
  const isDesktopDownload = Boolean(update.isDesktopApp && update.desktopUrl);
  const isExternalInstaller = isApkDownload || isDesktopDownload;

  const handleUpdateNow = async () => {
    if (updating) return;
    setUpdating(true);
    setProgress(8);
    setStatusLabel(
      isDesktopDownload
        ? 'Opening installer download…'
        : isApkDownload
        ? 'Opening APK download…'
        : 'Checking saved chats & media…'
    );
    try {
      await applyAppUpdate(
        update.latestBuildId,
        (pct, label) => {
          setProgress(pct);
          setStatusLabel(label);
        },
        {
          isBundledApk: update.isBundledApk,
          apkUrl: update.apkUrl,
          isDesktopApp: update.isDesktopApp,
          desktopUrl: update.desktopUrl,
        }
      );
      if (isExternalInstaller) {
        window.setTimeout(() => onDismiss(), 1200);
      }
    } catch {
      setUpdating(false);
      setStatusLabel('Update failed. Please check your connection and retry.');
    }
  };

  return (
    <div className="fixed inset-0 z-[220] flex items-center justify-center p-5 bg-black/75 backdrop-blur-md">
      <div className="relative w-full max-w-[360px] rounded-[30px] bg-[#161817]/95 border border-white/[0.12] shadow-[0_28px_80px_rgba(0,0,0,0.72)] overflow-hidden text-white">
        {/* Ambient emerald top glow */}
        <div className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-64 h-40 rounded-full bg-[#25d366]/20 blur-3xl" />

        {!updating && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Update later"
            className="absolute top-4 right-4 z-10 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-400 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="relative p-6 flex flex-col items-center text-center">
          {/* App logo with update badge */}
          <div className="relative mb-4">
            <div className="w-[72px] h-[72px] rounded-[22px] overflow-hidden bg-black border border-white/[0.14] shadow-[0_10px_30px_rgba(37,211,102,0.28)]">
              <img
                src={TALKZONE_LOGO_URL}
                alt="VibeChat"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-[#25d366] text-[#052e16] flex items-center justify-center shadow-lg border-2 border-[#161817]">
              <Sparkles className="w-3.5 h-3.5" />
            </div>
          </div>

          <h2 className="text-[21px] font-bold tracking-tight">Update Available</h2>
          <p className="text-[12.5px] text-zinc-400 mt-1">
            Version <span className="text-zinc-200 font-medium">{update.currentVersion}</span>
            {' → '}
            <span className="text-[#25d366] font-semibold">{update.latestVersion}</span>
          </p>

          {update.notes.length > 0 && (
            <div className="w-full mt-4 rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3.5 text-left space-y-2">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400">
                What&apos;s new
              </p>
              {update.notes.slice(0, 4).map((note, idx) => (
                <div key={idx} className="flex items-start gap-2 text-[12.5px] text-zinc-200 leading-snug">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#25d366] shrink-0 mt-0.5" />
                  <span>{note}</span>
                </div>
              ))}
            </div>
          )}

          <div className="w-full mt-3.5 flex items-start gap-2 rounded-2xl bg-[#25d366]/[0.08] border border-[#25d366]/20 px-3 py-2.5 text-left">
            <ShieldCheck className="w-4 h-4 text-[#25d366] shrink-0 mt-0.5" />
            <p className="text-[11.5px] text-zinc-200/90 leading-snug">
              All your chats, photos, videos, statuses, and encryption keys stay safely on your {update.isDesktopApp ? 'computer' : 'phone'} and keep working offline after updating.
            </p>
          </div>

          {updating ? (
            <div className="w-full mt-5 space-y-2.5">
              <div className="w-full h-2.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#25d366] transition-all duration-300 ease-out"
                  style={{ width: `${Math.max(8, Math.min(100, progress))}%` }}
                />
              </div>
              <div className="flex items-center justify-center gap-2 text-[12.5px] text-zinc-200 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#25d366]" />
                <span>{statusLabel}</span>
              </div>
            </div>
          ) : (
            <div className="w-full mt-5 space-y-2">
              <button
                type="button"
                onClick={handleUpdateNow}
                className="w-full h-12 rounded-full bg-[#25d366] hover:bg-[#2be06f] active:scale-[0.98] text-[#052e16] font-bold text-[14.5px] flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(37,211,102,0.3)] transition-all"
              >
                <Download className="w-4 h-4" />
                {isDesktopDownload ? 'Download Installer' : isApkDownload ? 'Download Update' : 'Update App'}
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="w-full h-10 rounded-full text-[13px] font-medium text-zinc-400 hover:text-white hover:bg-white/[0.05] transition-colors"
              >
                Continue offline
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
