import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Image as ImageIcon,
  Mic,
  Music,
  Play,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { isVideoFile } from '../lib/media';
import {
  createLocalMediaId,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import {
  STICKER_SOUND_PRESETS,
  playStickerSoundPreset,
  saveCustomStickerAsync,
  type StickerItem,
  type StickerSoundPreset,
} from '../lib/stickers';

const BADGE_COLORS = [
  { id: 'emerald', bg: 'linear-gradient(135deg, #22c55e, #0f766e)' },
  { id: 'sunset', bg: 'linear-gradient(135deg, #f97316, #db2777)' },
  { id: 'indigo', bg: 'linear-gradient(135deg, #6366f1, #8b5cf6)' },
  { id: 'ocean', bg: 'linear-gradient(135deg, #06b6d4, #2563eb)' },
  { id: 'obsidian', bg: 'linear-gradient(135deg, #27272a, #09090b)' },
];

interface StickerCreatorModalProps {
  existingSections: string[];
  onClose: () => void;
  onCreated: (sticker: StickerItem) => void;
  onNotify: (msg: string) => void;
}

const FAST_PASSTHROUGH_BYTES = 350 * 1024;
const STICKER_MAX_DIM = 512;

async function optimizeStickerImageFast(
  file: File
): Promise<{ blob: Blob; mime: string; preMaterialized: boolean }> {
  const type = (file.type || '').toLowerCase();
  if (
    type === 'image/gif' ||
    /\.gif$/i.test(file.name)
  ) {
    return { blob: file, mime: 'image/gif', preMaterialized: false };
  }
  if (
    file.size <= FAST_PASSTHROUGH_BYTES &&
    (type === 'image/webp' || type === 'image/png' || type === 'image/jpeg')
  ) {
    return { blob: file, mime: type, preMaterialized: false };
  }

  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;
  try {
    let sourceWidth = 0;
    let sourceHeight = 0;
    let drawable: CanvasImageSource;

    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
      drawable = bitmap;
    } else {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl!;
      });
      sourceWidth = img.naturalWidth || img.width;
      sourceHeight = img.naturalHeight || img.height;
      drawable = img;
    }

    const scale = Math.min(1, STICKER_MAX_DIM / Math.max(sourceWidth || 1, sourceHeight || 1));
    const w = Math.max(1, Math.round(sourceWidth * scale));
    const h = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: file, mime: type || 'image/jpeg', preMaterialized: false };
    ctx.drawImage(drawable, 0, 0, w, h);

    // WebP encoding is dramatically faster & smaller than PNG data URLs while keeping transparency.
    const encoded = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.84)
    );
    if (encoded && encoded.size > 0) {
      return { blob: encoded, mime: encoded.type || 'image/webp', preMaterialized: true };
    }
    const fallbackJpeg = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85)
    );
    if (fallbackJpeg && fallbackJpeg.size > 0) {
      return { blob: fallbackJpeg, mime: 'image/jpeg', preMaterialized: true };
    }
    return { blob: file, mime: type || 'image/jpeg', preMaterialized: false };
  } catch {
    return { blob: file, mime: type || 'image/jpeg', preMaterialized: false };
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export const StickerCreatorModal: React.FC<StickerCreatorModalProps> = ({
  existingSections,
  onClose,
  onCreated,
  onNotify,
}) => {
  const [mode, setMode] = useState<'media' | 'badge'>('media');
  const [label, setLabel] = useState('');
  const [section, setSection] = useState('My Stickers');
  const [customSection, setCustomSection] = useState('');
  const [emoji, setEmoji] = useState('😎');
  const [bg, setBg] = useState(BADGE_COLORS[0].bg);

  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaIsVideo, setMediaIsVideo] = useState(false);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState<string | null>(null);

  const [soundMode, setSoundMode] = useState<'none' | 'preset' | 'file' | 'record'>('none');
  const [soundPreset, setSoundPreset] = useState<StickerSoundPreset>('pop');
  const [soundBlob, setSoundBlob] = useState<Blob | null>(null);
  const [soundName, setSoundName] = useState('');
  const [soundPreviewUrl, setSoundPreviewUrl] = useState<string | null>(null);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);

  const mediaInputRef = useRef<HTMLInputElement>(null);
  const soundInputRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const preparedImageRef = useRef<Promise<{ blob: Blob; mime: string; preMaterialized: boolean }> | null>(null);

  useEffect(() => {
    return () => {
      if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
      if (soundPreviewUrl) URL.revokeObjectURL(soundPreviewUrl);
      recRef.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, [mediaPreviewUrl, soundPreviewUrl]);

  const handlePickMedia = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const isVid = isVideoFile(file);
    if (isVid && file.size > 20 * 1024 * 1024) {
      onNotify('Video sticker must be under 20 MB.');
      return;
    }
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setMediaFile(file);
    setMediaIsVideo(isVid);
    setMediaPreviewUrl(URL.createObjectURL(file));
    // Pre-optimize the photo in the background while the user picks label/section/sound
    // so tapping "Save" completes almost instantaneously.
    preparedImageRef.current = isVid ? null : optimizeStickerImageFast(file);
    if (!label) {
      setLabel(file.name.replace(/\.[^.]+$/, '').slice(0, 14));
    }
  };

  const handlePickSound = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (file.size > 6 * 1024 * 1024) {
      onNotify('Sound clip must be under 6 MB.');
      return;
    }
    if (soundPreviewUrl) URL.revokeObjectURL(soundPreviewUrl);
    setSoundBlob(file);
    setSoundName(file.name);
    setSoundPreviewUrl(URL.createObjectURL(file));
    setSoundMode('file');
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify('Audio recording is unavailable on this device.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 300) return;
        if (soundPreviewUrl) URL.revokeObjectURL(soundPreviewUrl);
        setSoundBlob(blob);
        setSoundName('Recorded sound');
        setSoundPreviewUrl(URL.createObjectURL(blob));
        setSoundMode('record');
      };
      recRef.current = rec;
      rec.start();
      setRecording(true);
      window.setTimeout(() => {
        if (recRef.current && recRef.current.state === 'recording') {
          recRef.current.stop();
          setRecording(false);
        }
      }, 8000);
    } catch {
      onNotify('Microphone permission denied.');
    }
  };

  const stopRecording = () => {
    recRef.current?.stop();
    setRecording(false);
  };

  const testSound = () => {
    if (previewMuted) return;
    if (soundMode === 'preset') {
      playStickerSoundPreset(soundPreset);
    } else if ((soundMode === 'file' || soundMode === 'record') && soundPreviewUrl) {
      if (!previewAudioRef.current) {
        previewAudioRef.current = new Audio(soundPreviewUrl);
      } else {
        previewAudioRef.current.src = soundPreviewUrl;
      }
      previewAudioRef.current.currentTime = 0;
      previewAudioRef.current.play().catch(() => {});
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'media' && !mediaFile) {
      onNotify('Pick a photo, GIF, or short video first.');
      return;
    }
    setSaving(true);
    try {
      const targetSection = customSection.trim() || section || 'My Stickers';
      let mediaId: string | undefined;
      let mediaMime: string | undefined;
      let kind: StickerItem['kind'] = 'emoji';
      let soundMediaId: string | undefined;
      let soundMime: string | undefined;
      const writeTasks: Array<Promise<unknown>> = [];

      if (mode === 'media' && mediaFile) {
        mediaId = `stk-${createLocalMediaId()}`;
        if (mediaIsVideo) {
          kind = 'video';
          mediaMime =
            mediaFile.type && mediaFile.type.startsWith('video/')
              ? mediaFile.type
              : 'video/mp4';
          writeTasks.push(saveDeviceMedia(mediaId, mediaFile, mediaMime, mediaFile.name));
        } else {
          kind = 'image';
          const prepared = await (preparedImageRef.current || optimizeStickerImageFast(mediaFile));
          mediaMime = prepared.mime;
          writeTasks.push(
            saveDeviceMedia(mediaId, prepared.blob, prepared.mime, mediaFile.name, {
              skipMaterialize: prepared.preMaterialized,
            })
          );
        }
      }

      if ((soundMode === 'file' || soundMode === 'record') && soundBlob) {
        soundMediaId = `stk-snd-${createLocalMediaId()}`;
        soundMime = soundBlob.type || 'audio/webm';
        writeTasks.push(
          saveDeviceMedia(soundMediaId, soundBlob, soundMime, soundName || 'sticker-sound')
        );
      }

      if (writeTasks.length > 0) {
        await Promise.all(writeTasks);
      }

      const item: StickerItem = {
        id: `custom-${Date.now()}`,
        section: targetSection,
        label: label.trim() || (mode === 'badge' ? emoji : 'Sticker'),
        kind,
        emoji: mode === 'badge' ? emoji : undefined,
        bg: mode === 'badge' ? bg : undefined,
        mediaId,
        mediaMime,
        soundMediaId,
        soundMime,
        soundPreset: soundMode === 'preset' ? soundPreset : undefined,
        isCustom: true,
        createdAt: Date.now(),
      };

      await saveCustomStickerAsync(item);
      onCreated(item);
      onNotify(`Saved sticker to "${targetSection}"`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save sticker to device');
    } finally {
      setSaving(false);
    }
  };

  const hasAnySound =
    soundMode === 'preset' ||
    ((soundMode === 'file' || soundMode === 'record') && Boolean(soundBlob)) ||
    (mode === 'media' && mediaIsVideo);

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-sm rounded-[28px] bg-[#181918] border border-white/[0.1] p-5 shadow-2xl max-h-[90vh] overflow-y-auto no-scrollbar">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[17px] font-semibold text-white">Create sticker</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full liquid-glass-btn flex items-center justify-center text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="flex gap-1.5 mb-3">
          <button
            type="button"
            onClick={() => setMode('media')}
            className={`flex-1 h-9 rounded-full text-[12.5px] font-medium transition-all ${
              mode === 'media' ? 'liquid-glass-active text-[#0e0f0e] font-semibold' : 'liquid-glass-subtle text-zinc-200'
            }`}
          >
            Photo / Video / GIF
          </button>
          <button
            type="button"
            onClick={() => setMode('badge')}
            className={`flex-1 h-9 rounded-full text-[12.5px] font-medium transition-all ${
              mode === 'badge' ? 'liquid-glass-active text-[#0e0f0e] font-semibold' : 'liquid-glass-subtle text-zinc-200'
            }`}
          >
            Emoji / Text
          </button>
        </div>

        {/* Live sticker preview with transparent mute/unmute button */}
        <div className="flex justify-center mb-4">
          <div className="relative w-32 h-32 rounded-3xl overflow-hidden flex items-center justify-center shadow-xl border border-white/[0.1] bg-[#101110]">
            {mode === 'media' ? (
              mediaPreviewUrl ? (
                mediaIsVideo ? (
                  <video
                    src={mediaPreviewUrl}
                    autoPlay
                    loop
                    playsInline
                    muted={previewMuted}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <img
                    src={mediaPreviewUrl}
                    alt="Sticker preview"
                    className="w-full h-full object-cover"
                  />
                )
              ) : (
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  className="flex flex-col items-center gap-1.5 text-zinc-400 hover:text-white text-[11.5px]"
                >
                  <ImageIcon className="w-6 h-6 text-[#25d366]" />
                  <span>Tap to pick</span>
                </button>
              )
            ) : (
              <div
                className="w-full h-full flex flex-col items-center justify-center p-2 text-center"
                style={{ background: bg }}
              >
                <span className="text-5xl leading-none">{emoji || '✨'}</span>
                {label && (
                  <span className="mt-1.5 text-[11px] font-bold uppercase tracking-wide text-white drop-shadow truncate max-w-full">
                    {label}
                  </span>
                )}
              </div>
            )}

            {hasAnySound && (
              <button
                type="button"
                onClick={() => {
                  const nextMuted = !previewMuted;
                  setPreviewMuted(nextMuted);
                  if (!nextMuted) testSound();
                }}
                aria-label={previewMuted ? 'Unmute sticker preview' : 'Mute sticker preview'}
                className="liquid-glass-btn absolute bottom-2 right-2 w-7 h-7 rounded-full flex items-center justify-center text-white"
              >
                {previewMuted ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*,.gif,.mp4,.webm,.mov,.m4v"
            className="hidden"
            onChange={handlePickMedia}
          />
          <input
            ref={soundInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
            className="hidden"
            onChange={handlePickSound}
          />

          {mode === 'media' ? (
            <button
              type="button"
              onClick={() => mediaInputRef.current?.click()}
              className="liquid-glass-btn w-full h-9 rounded-full text-[12.5px] text-white font-medium flex items-center justify-center gap-1.5"
            >
              <ImageIcon className="w-3.5 h-3.5 text-[#25d366]" />
              {mediaFile ? `Change (${mediaFile.name})` : 'Choose photo, GIF, or video'}
            </button>
          ) : (
            <div className="space-y-2">
              <input
                type="text"
                value={emoji}
                onChange={(e) => setEmoji(e.target.value)}
                maxLength={4}
                placeholder="Emoji (e.g. 😎)"
                className="w-full h-9 rounded-xl bg-[#232423] border border-white/[0.08] px-3 text-[15px] text-white focus:outline-none focus:border-[#22c55e]"
              />
              <div className="flex gap-2 justify-center">
                {BADGE_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setBg(c.bg)}
                    className={`w-7 h-7 rounded-full border-2 ${
                      bg === c.bg ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ background: c.bg }}
                  />
                ))}
              </div>
            </div>
          )}

          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={18}
            placeholder="Label (e.g. Mood, GG)"
            className="w-full h-9 rounded-xl bg-[#232423] border border-white/[0.08] px-3 text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#22c55e]"
          />

          {/* Section selector */}
          <div className="grid grid-cols-2 gap-2">
            <select
              value={section}
              onChange={(e) => setSection(e.target.value)}
              className="h-9 rounded-xl bg-[#232423] border border-white/[0.08] px-2.5 text-[12.5px] text-white focus:outline-none focus:border-[#22c55e]"
            >
              {existingSections.map((sec) => (
                <option key={sec} value={sec} className="bg-[#181918]">
                  {sec}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={customSection}
              onChange={(e) => setCustomSection(e.target.value)}
              maxLength={18}
              placeholder="Or new section…"
              className="h-9 rounded-xl bg-[#232423] border border-white/[0.08] px-3 text-[12.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#22c55e]"
            />
          </div>

          {/* Optional sound controls */}
          <div className="rounded-2xl bg-black/25 border border-white/[0.07] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-zinc-300 flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-[#25d366]" />
                Sticker sound (optional)
              </span>
              {soundMode !== 'none' && (
                <button
                  type="button"
                  onClick={() => {
                    setSoundMode('none');
                    setSoundBlob(null);
                    setSoundName('');
                  }}
                  className="text-[11px] text-rose-400"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSoundMode('preset')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium ${
                  soundMode === 'preset' ? 'bg-[#25d366] text-[#08120a]' : 'bg-white/[0.08] text-zinc-300'
                }`}
              >
                Preset
              </button>
              <button
                type="button"
                onClick={() => soundInputRef.current?.click()}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 ${
                  soundMode === 'file' ? 'bg-[#25d366] text-[#08120a]' : 'bg-white/[0.08] text-zinc-300'
                }`}
              >
                <Music className="w-3 h-3" /> Audio file
              </button>
              <button
                type="button"
                onClick={recording ? stopRecording : startRecording}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 ${
                  recording
                    ? 'bg-red-500 text-white animate-pulse'
                    : soundMode === 'record'
                    ? 'bg-[#25d366] text-[#08120a]'
                    : 'bg-white/[0.08] text-zinc-300'
                }`}
              >
                {recording ? <Square className="w-3 h-3 fill-white" /> : <Mic className="w-3 h-3" />}
                {recording ? 'Stop' : 'Record'}
              </button>
            </div>

            {soundMode === 'preset' && (
              <div className="flex items-center gap-2 pt-1">
                <select
                  value={soundPreset}
                  onChange={(e) => setSoundPreset(e.target.value as StickerSoundPreset)}
                  className="flex-1 h-8 rounded-lg bg-[#232423] border border-white/[0.08] px-2 text-[12px] text-white"
                >
                  {STICKER_SOUND_PRESETS.map((p) => (
                    <option key={p.id} value={p.id} className="bg-[#181918]">
                      {p.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => playStickerSoundPreset(soundPreset)}
                  className="h-8 px-2.5 rounded-lg bg-white/[0.1] text-white text-[11.5px] flex items-center gap-1"
                >
                  <Play className="w-3 h-3" /> Test
                </button>
              </div>
            )}

            {(soundMode === 'file' || soundMode === 'record') && soundBlob && (
              <div className="flex items-center justify-between text-[11.5px] text-zinc-300 pt-1">
                <span className="truncate">{soundName || 'Custom sound'}</span>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewMuted(false);
                    testSound();
                  }}
                  className="px-2 py-0.5 rounded-full bg-white/[0.1] text-white shrink-0 flex items-center gap-1"
                >
                  <Play className="w-3 h-3" /> Play
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full h-11 rounded-full bg-[#25d366] hover:bg-[#1fb355] disabled:opacity-50 text-[#08120a] font-semibold text-[13.5px]"
          >
            {saving ? 'Saving…' : 'Save sticker'}
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
};
