import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Film,
  Image as ImageIcon,
  Loader2,
  Plus,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { api, compressImageFile } from '../lib/api';
import { isVideoFile } from '../lib/media';
import {
  createLocalMediaId,
  dataUrlToBlob,
  deleteDeviceMedia,
  registerRemoteLocalMediaAlias,
  removeRemoteLocalMediaAlias,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import {
  detectVideoDurationMs,
  formatDurationBadge,
  serializeStatusSlides,
  type StatusSlide,
} from '../lib/statusSlides';
import { FadeHeaderScrim } from './FadeHeader';

interface DraftSlide {
  id: string;
  type: 'image' | 'video' | 'text';
  file?: File;
  previewUrl?: string;
  mime?: string;
  caption: string;
  backgroundColor: string;
  durationMs: number;
}

interface StatusEditorModalProps {
  onClose: () => void;
  onPosted: () => void;
  onNotify: (title: string, body: string) => void;
}

const STATUS_COLORS = ['#14532d', '#1e3a8a', '#581c87', '#7f1d1d', '#27272a'];
const MAX_VIDEO_BYTES = 60 * 1024 * 1024; // 60 MB local device storage cap

export const StatusEditorModal: React.FC<StatusEditorModalProps> = ({
  onClose,
  onPosted,
  onNotify,
}) => {
  const [slides, setSlides] = useState<DraftSlide[]>([
    {
      id: createLocalMediaId(),
      type: 'text',
      caption: '',
      backgroundColor: STATUS_COLORS[0],
      durationMs: 5000,
    },
  ]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [posting, setPosting] = useState(false);
  const [addingMedia, setAddingMedia] = useState(false);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const current = slides[Math.min(activeIdx, slides.length - 1)];

  const updateCurrent = (patch: Partial<DraftSlide>) => {
    setSlides((prev) => prev.map((s, i) => (i === activeIdx ? { ...s, ...patch } : s)));
  };

  const handleAddFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setAddingMedia(true);
    try {
      const added: DraftSlide[] = [];
      for (const file of files) {
        const isVid = isVideoFile(file);
        if (isVid && file.size > MAX_VIDEO_BYTES) {
          onNotify('Video too large', 'Please pick a video under 60 MB.');
          continue;
        }
        const previewUrl = URL.createObjectURL(file);
        previewUrlsRef.current.push(previewUrl);
        const durationMs = isVid ? await detectVideoDurationMs(previewUrl) : 5000;
        added.push({
          id: createLocalMediaId(),
          type: isVid ? 'video' : 'image',
          file,
          previewUrl,
          mime: file.type || (isVid ? 'video/mp4' : 'image/jpeg'),
          caption: '',
          backgroundColor: '#000000',
          durationMs,
        });
      }

      if (added.length > 0) {
        setSlides((prev) => {
          // Replace the empty starter text slide if the user hasn't typed anything yet
          const isOnlyEmptyStarter =
            prev.length === 1 && prev[0].type === 'text' && !prev[0].caption.trim();
          const next = isOnlyEmptyStarter ? added : [...prev, ...added];
          setActiveIdx(isOnlyEmptyStarter ? 0 : prev.length);
          return next;
        });
      }
    } catch {
      onNotify('Media error', 'Could not read selected file.');
    } finally {
      setAddingMedia(false);
    }
  };

  const handleAddTextSlide = () => {
    const slide: DraftSlide = {
      id: createLocalMediaId(),
      type: 'text',
      caption: '',
      backgroundColor: STATUS_COLORS[slides.length % STATUS_COLORS.length],
      durationMs: 5000,
    };
    setSlides((prev) => {
      setActiveIdx(prev.length);
      return [...prev, slide];
    });
  };

  const handleRemoveSlide = (idx: number) => {
    if (slides.length === 1) {
      setSlides([
        {
          id: createLocalMediaId(),
          type: 'text',
          caption: '',
          backgroundColor: STATUS_COLORS[0],
          durationMs: 5000,
        },
      ]);
      setActiveIdx(0);
      return;
    }
    setSlides((prev) => prev.filter((_, i) => i !== idx));
    setActiveIdx((cur) => Math.max(0, Math.min(cur, slides.length - 2)));
  };

  const canPost = slides.some((s) => (s.type === 'text' ? s.caption.trim().length > 0 : Boolean(s.file)));

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = slides.filter((s) =>
      s.type === 'text' ? s.caption.trim().length > 0 : Boolean(s.file)
    );
    if (valid.length === 0) return;

    setPosting(true);
    const savedTempIds: string[] = [];
    const savedAliases: string[] = [];
    try {
      const finalSlides: StatusSlide[] = [];
      const expiresAt = Date.now() + 24 * 60 * 60 * 1000;

      for (const s of valid) {
        if ((s.type === 'image' || s.type === 'video') && s.file) {
          if (!navigator.onLine) {
            throw new Error('Connect to the internet to share photo or video statuses with everyone.');
          }
          const mediaId = `sts-${createLocalMediaId()}`;
          const rawMime = s.mime || s.file.type || (s.type === 'video' ? 'video/mp4' : 'image/jpeg');
          const fileName = s.file.name || `status-${s.type}.${s.type === 'video' ? 'mp4' : 'jpg'}`;

          let uploadBlob: Blob = s.file;
          let uploadMime = rawMime;

          if (s.type === 'image') {
            try {
              const compressedDataUrl = await compressImageFile(s.file, 1440, 0.84);
              const compressedBlob = dataUrlToBlob(compressedDataUrl);
              if (compressedBlob.size > 0 && compressedBlob.size < s.file.size) {
                uploadBlob = compressedBlob;
                uploadMime = compressedBlob.type || 'image/jpeg';
              }
            } catch {
              uploadBlob = s.file;
              uploadMime = rawMime;
            }
          }

          await saveDeviceMedia(mediaId, uploadBlob, uploadMime, fileName, { expiresAt });
          savedTempIds.push(mediaId);
          const uploaded = await api.uploadFile(uploadBlob, fileName, uploadMime);
          registerRemoteLocalMediaAlias(uploaded.url, mediaId, s.type === 'video', expiresAt);
          savedAliases.push(uploaded.url);

          finalSlides.push({
            id: s.id,
            type: s.type,
            mediaUrl: uploaded.url,
            mime: uploaded.mime || uploadMime,
            caption: s.caption.trim(),
            backgroundColor: '#000000',
            durationMs: s.durationMs,
          });
        } else {
          finalSlides.push({
            id: s.id,
            type: 'text',
            mediaUrl: null,
            caption: s.caption.trim(),
            backgroundColor: s.backgroundColor,
            durationMs: s.durationMs,
          });
        }
      }

      const first = finalSlides[0];
      await api.postStatus({
        type: first.type,
        content: serializeStatusSlides(finalSlides),
        mediaUrl: first.mediaUrl || null,
        backgroundColor: first.backgroundColor || STATUS_COLORS[0],
        caption: first.caption || null,
      });

      onPosted();
      onNotify(
        'Status posted',
        finalSlides.length > 1
          ? `${finalSlides.length} slides shared · auto-deletes everywhere after 24h.`
          : 'Shared · auto-deletes online and on your phone after 24h.'
      );
    } catch (err) {
      for (const url of savedAliases) {
        removeRemoteLocalMediaAlias(url);
      }
      for (const id of savedTempIds) {
        await deleteDeviceMedia(id).catch(() => {});
      }
      onNotify('Status error', err instanceof Error ? err.message : 'Failed to publish status.');
    } finally {
      setPosting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex flex-col justify-between overflow-hidden text-white"
      style={{
        backgroundColor: current.type === 'text' ? current.backgroundColor : '#000000',
      }}
    >
      {/* Full-screen active slide preview */}
      <div className="absolute inset-0 flex items-center justify-center">
        {current.type === 'image' && current.previewUrl && (
          <img
            src={current.previewUrl}
            alt="Status slide preview"
            className="w-full h-full object-contain"
          />
        )}
        {current.type === 'video' && current.previewUrl && (
          <video
            key={current.previewUrl}
            src={current.previewUrl}
            playsInline
            autoPlay
            loop
            muted
            className="w-full h-full object-contain bg-black"
          />
        )}
      </div>

      {/* Transparent floating header */}
      <FadeHeaderScrim height={96} className="z-10" />
      <div className="relative z-20 flex items-center justify-between px-4 pt-4">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close status editor"
          className="w-10 h-10 rounded-full liquid-glass-btn text-white flex items-center justify-center"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2">
          {current.type === 'text' &&
            STATUS_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => updateCurrent({ backgroundColor: c })}
                className={`w-6 h-6 rounded-full border-2 ${
                  current.backgroundColor === c ? 'border-white scale-110' : 'border-white/25'
                } transition-transform`}
                style={{ backgroundColor: c }}
                aria-label="Pick background color"
              />
            ))}

          <button
            type="button"
            onClick={handleAddTextSlide}
            aria-label="Add text slide"
            title="Add text slide"
            className="w-9 h-9 rounded-full liquid-glass-btn text-white flex items-center justify-center"
          >
            <Type className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            disabled={addingMedia}
            aria-label="Add photo or video"
            title="Add photos or videos"
            className="w-9 h-9 rounded-full liquid-glass-btn text-white flex items-center justify-center disabled:opacity-60"
          >
            {addingMedia ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ImageIcon className="w-4 h-4" />
            )}
          </button>
          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            onChange={handleAddFiles}
            className="hidden"
          />
        </div>
      </div>

      {/* Transparent caption input & bottom multi-slide strip */}
      <form
        onSubmit={handlePost}
        className="relative z-20 flex-1 flex flex-col justify-between px-4 pt-4 pb-[max(1.75rem,calc(env(safe-area-inset-bottom)+1.25rem))]"
      >
        {/* Center caption only for text slides */}
        <div className="flex-1 flex items-center justify-center">
          {current.type === 'text' && (
            <textarea
              value={current.caption}
              onChange={(e) => updateCurrent({ caption: e.target.value })}
              placeholder="Type a status…"
              rows={4}
              maxLength={400}
              autoFocus
              className="w-full max-w-sm bg-transparent text-center text-white placeholder-white/60 text-[26px] font-semibold focus:outline-none resize-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
            />
          )}
        </div>

        <div className="space-y-3">
          {/* Transparent floating caption for image / video slides */}
          {current.type !== 'text' && (
            <div className="px-2">
              <textarea
                value={current.caption}
                onChange={(e) => updateCurrent({ caption: e.target.value })}
                placeholder="Add a transparent caption…"
                rows={2}
                maxLength={300}
                className="w-full bg-transparent text-center text-white placeholder-white/75 text-[16.5px] font-medium focus:outline-none resize-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]"
              />
            </div>
          )}

          {/* Slide strip allowing multiple images & videos in one post + add button */}
          <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pt-2 pb-1">
            {slides.map((s, idx) => (
              <div key={s.id} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`relative w-12 h-14 rounded-xl overflow-hidden border-2 transition ${
                    idx === activeIdx
                      ? 'border-[#25d366] ring-2 ring-[#25d366]/35 opacity-100'
                      : 'border-white/25 opacity-80'
                  }`}
                  style={{
                    backgroundColor: s.type === 'text' ? s.backgroundColor : '#111',
                  }}
                >
                  {s.type === 'image' && s.previewUrl && (
                    <img src={s.previewUrl} alt="" className="w-full h-full object-cover" />
                  )}
                  {s.type === 'video' && (
                    <div className="w-full h-full flex items-center justify-center bg-zinc-900">
                      <Film className="w-4 h-4 text-[#25d366]" />
                    </div>
                  )}
                  {s.type === 'text' && (
                    <div className="w-full h-full flex items-center justify-center px-1 text-[9px] font-medium text-white/90 truncate">
                      {s.caption.trim() || 'Aa'}
                    </div>
                  )}
                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/65 text-[8.5px] font-medium tabular-nums">
                    {formatDurationBadge(s.durationMs)}
                  </span>
                </button>
                {(slides.length > 1 || s.type !== 'text') && (
                  <button
                    type="button"
                    onClick={() => handleRemoveSlide(idx)}
                    aria-label="Remove slide"
                    className="absolute -top-1.5 -right-1.5 w-4.5 h-4.5 rounded-full bg-black/80 border border-white/20 flex items-center justify-center text-white hover:bg-rose-600"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            ))}

            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                disabled={addingMedia}
                aria-label="Add another photo or video to this post"
                className="liquid-glass-btn w-12 h-14 rounded-xl border-dashed border-white/45 flex flex-col items-center justify-center gap-0.5 text-white"
              >
                <Plus className="w-4 h-4" />
                <span className="text-[8.5px] font-medium">Add</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] text-white/75 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
              {slides.length} slide{slides.length === 1 ? '' : 's'} · auto-deletes everywhere after 24h
            </span>
            <button
              type="submit"
              disabled={posting || !canPost}
              className="liquid-glass-green h-11 px-6 rounded-full text-[#07130a] font-semibold text-[14px] disabled:opacity-50"
            >
              {posting ? 'Uploading…' : 'Post status'}
            </button>
          </div>
        </div>
      </form>
    </div>,
    document.body
  );
};
