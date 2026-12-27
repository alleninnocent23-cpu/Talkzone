import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Copy,
  Loader2,
  Move,
  QrCode,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  User,
  Crown,
  ShoppingBag,
  BarChart3,
  Briefcase,
  BadgeCheck,
  Trash2,
} from 'lucide-react';
import type { DbUser } from '../types';
import { getStoreItemById } from '../lib/monetizationCatalog';
import { api, compressImageFile } from '../lib/api';
import {
  DEFAULT_AVATAR_FRAME,
  frameStyle,
  loadAvatarFrame,
  saveAvatarFrame,
  type AvatarFrame,
} from '../lib/appearance';
import { isVideoFile } from '../lib/media';
import { useResolvedMedia } from '../lib/useResolvedMedia';
import {
  createLocalMediaId,
  dataUrlToBlob,
  registerRemoteLocalMediaAlias,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import { HERO_PROFILE_IMAGE } from '../data';
import { Avatar } from './Avatar';
import { QrInviteModal } from './QrInviteModal';

interface ProfileScreenProps {
  me: DbUser;
  onUpdated: (user: DbUser) => void;
  onBack?: () => void;
  onNotify: (msg: string) => void;
  onScannedInvite?: (payload: { type: 'user' | 'group'; value: string }) => void;
  onOpenSubscriptions?: () => void;
  onOpenStore?: () => void;
  onOpenBusiness?: () => void;
  onOpenInsights?: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  me,
  onUpdated,
  onBack,
  onNotify,
  onScannedInvite,
  onOpenSubscriptions,
  onOpenStore,
  onOpenBusiness,
  onOpenInsights,
}) => {
  const [displayName, setDisplayName] = useState(me.displayName);
  const [username, setUsername] = useState(me.username || '');
  const [phone, setPhone] = useState(me.phone || '');
  const [bio, setBio] = useState(me.bio || '');
  const [frame, setFrame] = useState<AvatarFrame>(() => loadAvatarFrame());
  const [showAdjuster, setShowAdjuster] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; posX: number; posY: number } | null>(null);

  const { url: previewSrc, isVideo, poster: previewPoster, savePoster: savePreviewPoster } =
    useResolvedMedia(me.avatarUrl || HERO_PROFILE_IMAGE, { cacheOffline: true });

  const updateFrame = (next: AvatarFrame) => {
    setFrame(next);
    saveAvatarFrame(next);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      posX: frame.posX,
      posY: frame.posY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const nextX = Math.min(100, Math.max(0, start.posX - dx * 0.45));
    const nextY = Math.min(100, Math.max(0, start.posY - dy * 0.45));
    updateFrame({ ...frame, posX: Math.round(nextX), posY: Math.round(nextY) });
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const isVid = isVideoFile(file);
      if (isVid && file.size > 30 * 1024 * 1024) {
        setError('Profile video must be under 30 MB.');
        return;
      }
      const mediaId = createLocalMediaId();
      const localBlob = isVid
        ? file
        : dataUrlToBlob(await compressImageFile(file, 960, 0.86));
      const localMime = (
        isVid ? file.type || 'video/mp4' : localBlob.type || 'image/jpeg'
      )
        .split(';')[0]
        .trim();
      const uploadName =
        file.name || (isVid ? 'profile-video.mp4' : 'profile-photo.jpg');
      await saveDeviceMedia(mediaId, localBlob, localMime, uploadName);

      try {
        const uploaded = await api.uploadProfileMedia(
          localBlob,
          uploadName,
          localMime
        );
        registerRemoteLocalMediaAlias(uploaded.url, mediaId, isVid, undefined, true);
        onUpdated(uploaded.user);
        setShowAdjuster(true);
        onNotify(
          isVid
            ? 'Profile video saved to cloud storage'
            : 'Profile photo saved to cloud storage'
        );
      } catch (uploadErr) {
        if (!navigator.onLine) {
          const localRef = `local:${mediaId}`;
          onUpdated({ ...me, avatarUrl: localRef });
          setShowAdjuster(true);
          onNotify('Saved on device — will sync when online');
          return;
        }
        throw uploadErr;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload profile media');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleRemovePhoto = async () => {
    if (!me.avatarUrl || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const updated = await api.updateMe({ avatarUrl: null });
      onUpdated(updated);
      setShowAdjuster(false);
      onNotify('Profile media removed from cloud storage');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove profile media');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError('Display name is required.');
      return;
    }
    setSaving(true);
    try {
      saveAvatarFrame(frame);
      const updated = await api.updateMe({
        displayName: trimmedName,
        username: username.trim().replace(/^@/, '').toLowerCase() || null,
        phone: phone.trim() || null,
        bio: bio.trim(),
      });
      onUpdated(updated);
      onNotify('Profile saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyHandle = async () => {
    const handle = me.username ? `@${me.username}` : me.phone || me.email;
    try {
      await navigator.clipboard.writeText(handle);
      setCopied(true);
      onNotify(`Copied ${handle}`);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Could not copy to clipboard');
    }
  };

  const handleShare = async () => {
    const text = `Connect with ${me.displayName} on VibeChat${me.username ? ` (@${me.username})` : ''}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'VibeChat Profile', text });
        return;
      } catch {
        // User cancelled share
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      onNotify('Profile info copied to share');
    } catch {
      onNotify('Could not share profile');
    }
  };

  return (
    <div className="anim-screen-enter relative z-10 flex flex-col h-full bg-[#0c0d0c] text-white overflow-hidden">
      <div className="pointer-events-auto absolute top-0 left-0 right-0 z-20 flex items-center justify-between px-4 pt-4 pb-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="w-10 h-10 rounded-full bg-white/[0.1] backdrop-blur-md border border-white/[0.14] hover:bg-white/[0.16] flex items-center justify-center transition-colors"
            >
              <ArrowLeft className="w-4.5 h-4.5" />
            </button>
          )}
          <h1 className="text-[19px] font-semibold tracking-tight drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)]">
            Profile
          </h1>
        </div>
        <button
          type="button"
          onClick={handleShare}
          className="h-9.5 px-3.5 rounded-full bg-white/[0.1] backdrop-blur-md border border-white/[0.14] hover:bg-white/[0.16] text-[12.5px] font-medium flex items-center gap-1.5 transition-colors"
        >
          <Share2 className="w-3.5 h-3.5 text-[#25d366]" />
          Share
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-28 md:pb-12 no-scrollbar">
        {(() => {
          const effectItem = getStoreItemById(me.equippedEffectId);
          const effectType = effectItem?.previewConfig?.effectType as string | undefined;
          const heroBackdropClass =
            effectType === 'stardust'
              ? 'bg-[radial-gradient(ellipse_at_top,rgba(245,158,11,0.34),rgba(168,85,247,0.22)_48%,#0c0d0c_85%)]'
              : effectType === 'aurora'
              ? 'bg-[radial-gradient(ellipse_at_top,rgba(37,211,102,0.32),rgba(20,184,166,0.2)_48%,#0c0d0c_85%)]'
              : effectType === 'ember'
              ? 'bg-[radial-gradient(ellipse_at_top,rgba(249,115,22,0.34),rgba(244,63,94,0.22)_48%,#0c0d0c_85%)]'
              : 'bg-[radial-gradient(ellipse_at_top,rgba(196,138,94,0.34),rgba(55,41,34,0.26)_48%,#0c0d0c_85%)]';
          return (
        <div className={`flex flex-col items-center pt-16 pb-6 px-4 mb-2 ${heroBackdropClass}`}>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowAdjuster((v) => !v)}
              aria-label="Adjust profile photo or video"
              className="block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
            >
              <Avatar
                src={me.avatarUrl || undefined}
                name={me.displayName}
                size="xl"
                isOnline
                frame={frame}
                frameId={me.equippedFrameId}
                effectId={me.equippedEffectId}
                badgeId={me.equippedBadgeId}
                className="ring-2 ring-white/[0.18] shadow-[0_18px_40px_rgba(0,0,0,0.48)]"
              />
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label="Upload profile photo or video"
              className="absolute bottom-0 right-1 w-9 h-9 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] flex items-center justify-center shadow-lg border-2 border-[#0c0d0c] transition-colors disabled:opacity-60"
            >
              {uploading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Camera className="w-4 h-4" />
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/*"
              className="hidden"
              onChange={handlePhotoChange}
            />
          </div>

          <div className="mt-3 flex items-center gap-2 flex-wrap justify-center">
            <button
              type="button"
              onClick={() => setShowAdjuster((v) => !v)}
              className="h-8 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-[12px] font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#25d366]" />
              {showAdjuster ? 'Hide framing controls' : 'Adjust photo / video framing'}
            </button>
            {me.avatarUrl && (
              <button
                type="button"
                onClick={handleRemovePhoto}
                disabled={uploading}
                className="h-8 px-3 rounded-full bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/25 text-[12px] font-medium text-rose-300 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
          </div>

          <p className="mt-1.5 text-[11px] text-zinc-500">
            Saved in cloud storage for everyone (photos or looping videos up to 30 MB)
          </p>

          <div className="mt-3 flex items-center gap-1.5 flex-wrap justify-center">
            <h2 className="text-[18px] font-semibold">{me.displayName}</h2>
            {(me.businessVerified || me.equippedBadgeId === 'badge-verified-creator') && (
              <BadgeCheck className="w-4.5 h-4.5 text-[#25d366] shrink-0" />
            )}
            {me.subscriptionTier === 'pro' && (
              <span className="text-amber-300 text-[11px] font-semibold uppercase inline-flex items-center gap-1">
                <Crown className="w-3.5 h-3.5 text-amber-400" /> Pro
              </span>
            )}
            {me.subscriptionTier === 'plus' && (
              <span className="text-[#4ade80] text-[11px] font-semibold uppercase">
                Plus
              </span>
            )}
            {me.businessVerified ? (
              <span className="text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1">
                <BadgeCheck className="w-3.5 h-3.5 text-[#25d366]" /> Verified Business
              </span>
            ) : me.equippedBadgeId === 'badge-verified-creator' ? (
              <span className="text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1">
                <BadgeCheck className="w-3.5 h-3.5 text-[#25d366]" /> Verified Creator
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={handleCopyHandle}
            className="mt-1 inline-flex items-center gap-1.5 text-[12.5px] text-zinc-400 hover:text-zinc-200 transition-colors"
          >
            <span>{me.username ? `@${me.username}` : me.phone || me.email}</span>
            {copied ? (
              <Check className="w-3.5 h-3.5 text-[#25d366]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowQr(true)}
            className="mt-3 h-8.5 px-4 rounded-full bg-[#25d366]/15 hover:bg-[#25d366]/25 border border-[#25d366]/40 text-[#25d366] text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <QrCode className="w-3.5 h-3.5" />
            My QR code & scan
          </button>

          {(onOpenSubscriptions || onOpenStore || onOpenBusiness || onOpenInsights) && (
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
              {onOpenSubscriptions && (
                <button
                  type="button"
                  onClick={onOpenSubscriptions}
                  className="h-8 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-[11.5px] font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Crown className="w-3.5 h-3.5 text-amber-400" />
                  {me.subscriptionTier === 'free' ? 'Upgrade' : 'Subscription'}
                </button>
              )}
              {onOpenStore && (
                <button
                  type="button"
                  onClick={onOpenStore}
                  className="h-8 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-[11.5px] font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ShoppingBag className="w-3.5 h-3.5 text-[#25d366]" />
                  Store
                </button>
              )}
              {onOpenBusiness && (
                <button
                  type="button"
                  onClick={onOpenBusiness}
                  className="h-8 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-[11.5px] font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Briefcase className="w-3.5 h-3.5 text-sky-400" />
                  Business
                </button>
              )}
              {onOpenInsights && (
                <button
                  type="button"
                  onClick={onOpenInsights}
                  className="h-8 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.1] text-[11.5px] font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-purple-400" />
                  Insights
                </button>
              )}
            </div>
          )}
        </div>
          );
        })()}

        <div className="px-4 max-w-2xl mx-auto w-full">
        {/* Interactive Profile Photo / Video Framing Adjuster */}
        {showAdjuster && (
          <div className="mb-5 rounded-[26px] bg-[#181918] border border-white/[0.08] p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
                <Move className="w-3.5 h-3.5 text-[#25d366]" />
                <span>Header preview — drag to position</span>
              </div>
              <button
                type="button"
                onClick={() => updateFrame(DEFAULT_AVATAR_FRAME)}
                className="text-[11.5px] text-zinc-400 hover:text-white inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>

            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="relative w-full h-44 rounded-2xl overflow-hidden bg-black border border-white/[0.12] cursor-grab active:cursor-grabbing touch-none select-none"
            >
              {isVideo ? (
                <video
                  key={previewSrc}
                  src={previewSrc}
                  poster={previewPoster || undefined}
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="auto"
                  disablePictureInPicture
                  onLoadedData={(e) => {
                    savePreviewPoster(e.currentTarget);
                    e.currentTarget.play().catch(() => {});
                  }}
                  onCanPlay={(e) => {
                    e.currentTarget.play().catch(() => {});
                  }}
                  style={frameStyle(frame)}
                  className="w-full h-full object-cover pointer-events-none"
                />
              ) : (
                <img
                  src={previewSrc}
                  alt="Framing preview"
                  referrerPolicy="no-referrer"
                  draggable={false}
                  style={frameStyle(frame)}
                  className="w-full h-full object-cover pointer-events-none"
                />
              )}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/70 to-transparent flex items-end px-3 pb-2">
                <span className="text-[12px] text-white/85 font-medium">
                  Chats header preview ({frame.zoom.toFixed(2)}×)
                </span>
              </div>
            </div>

            <div className="space-y-2.5 text-[12px]">
              <label className="block">
                <div className="flex justify-between text-zinc-400 mb-1">
                  <span>Zoom</span>
                  <span className="tabular-nums text-zinc-200">{frame.zoom.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={2.5}
                  step={0.05}
                  value={frame.zoom}
                  onChange={(e) => updateFrame({ ...frame, zoom: Number(e.target.value) })}
                  className="w-full accent-[#25d366]"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-zinc-400 mb-1">
                  <span>Horizontal</span>
                  <span className="tabular-nums text-zinc-200">{Math.round(frame.posX)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={frame.posX}
                  onChange={(e) => updateFrame({ ...frame, posX: Number(e.target.value) })}
                  className="w-full accent-[#25d366]"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-zinc-400 mb-1">
                  <span>Vertical</span>
                  <span className="tabular-nums text-zinc-200">{Math.round(frame.posY)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={frame.posY}
                  onChange={(e) => updateFrame({ ...frame, posY: Number(e.target.value) })}
                  className="w-full accent-[#25d366]"
                />
              </label>
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div className="rounded-3xl bg-[#181918] border border-white/[0.06] p-4 space-y-4">
            <div>
              <label className="block text-[11.5px] font-medium text-zinc-400 mb-1.5">
                Display name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={60}
                placeholder="Your name"
                className="w-full h-11 px-3.5 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60"
              />
            </div>

            <div>
              <label className="block text-[11.5px] font-medium text-zinc-400 mb-1.5">
                Unique username
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-3.5 text-zinc-500 text-[14px]">@</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={32}
                  placeholder="username"
                  className="w-full h-11 pl-8 pr-3.5 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11.5px] font-medium text-zinc-400 mb-1.5">
                About / Bio
              </label>
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={200}
                rows={3}
                placeholder="Hey there! I am using VibeChat."
                className="w-full p-3.5 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60 resize-none"
              />
            </div>

            <div>
              <label className="block text-[11.5px] font-medium text-zinc-400 mb-1.5">
                Phone number (optional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={24}
                placeholder="+1 555 000 0000"
                className="w-full h-11 px-3.5 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[14px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]/60"
              />
            </div>

            <div className="pt-1 border-t border-white/[0.06] flex items-center gap-2 text-[12px] text-zinc-400">
              <User className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
              <span className="truncate">Signed in as {me.email}</span>
            </div>
          </div>

          {error && <p className="text-[12.5px] text-red-400 px-1">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full h-12 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[14px] flex items-center justify-center gap-2 shadow-lg transition-colors disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : null}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </form>
        </div>
      </div>

      {showQr && (
        <QrInviteModal
          title="My VibeChat QR Code"
          subtitle="Let friends scan this to start chatting with you instantly."
          shareUrl={`${window.location.origin}/?addUser=${encodeURIComponent(
            me.username || String(me.id)
          )}`}
          shareCodeLabel={me.username ? `@${me.username}` : `ID #${me.id}`}
          onClose={() => setShowQr(false)}
          onScannedPayload={(payload) => {
            setShowQr(false);
            onScannedInvite?.(payload);
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
