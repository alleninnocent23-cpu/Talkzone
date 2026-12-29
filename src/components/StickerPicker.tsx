import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Loader2,
  Plus,
  Share2,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  createLocalMediaId,
  getDeviceMedia,
  getDeviceMediaUrl,
  saveDeviceMedia,
} from '../lib/deviceMedia';
import type { StoreItemView } from '../types';
import {
  deleteCustomStickerAsync,
  getAllStickers,
  getStickerSections,
  loadCustomStickersAsync,
  onStickersChange,
  saveCustomStickerAsync,
  stickerHasSound,
  type StickerItem,
  type StickerSoundPreset,
} from '../lib/stickers';
import {
  buildStickerPackZip,
  parseStickerPackZip,
  renderEmojiStickerToPng,
  renderTrayIconFromBlob,
  sanitizeZipName,
  type StickerPackManifestItem,
  type ZipWriteEntry,
} from '../lib/stickerPackZip';

interface StickerTileProps {
  sticker: StickerItem;
  onSelect: (s: StickerItem) => void;
  onDelete?: (id: string) => void;
}

const StickerTile: React.FC<StickerTileProps> = ({ sticker, onSelect, onDelete }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!sticker.mediaId) {
      setUrl(null);
      return;
    }
    let alive = true;
    getDeviceMediaUrl(sticker.mediaId).then((res) => {
      if (alive) setUrl(res);
    });
    return () => {
      alive = false;
    };
  }, [sticker.mediaId]);

  const hasSound = stickerHasSound(sticker);

  return (
    <div className="relative group">
      <button
        type="button"
        onClick={() => onSelect(sticker)}
        className="w-full aspect-square rounded-2xl overflow-hidden flex flex-col items-center justify-center bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] transition-transform active:scale-95 relative"
      >
        {sticker.kind === 'emoji' ? (
          <div
            className="w-full h-full flex flex-col items-center justify-center p-1"
            style={{ background: sticker.bg }}
          >
            <span className="text-[30px] leading-none">{sticker.emoji}</span>
            <span className="text-[9.5px] font-bold text-white/90 uppercase mt-0.5 truncate max-w-full px-1">
              {sticker.label}
            </span>
          </div>
        ) : sticker.kind === 'video' && url ? (
          <video
            src={url}
            autoPlay
            muted
            loop
            playsInline
            className="w-full h-full object-cover"
          />
        ) : url ? (
          <img
            src={url}
            alt={sticker.label}
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="text-[11px] text-zinc-400">{sticker.label}</span>
        )}

        {hasSound && (
          <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/40 backdrop-blur-md border border-white/20 flex items-center justify-center">
            <Volume2 className="w-2.5 h-2.5 text-white" />
          </span>
        )}
      </button>

      {sticker.isCustom && onDelete && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(sticker.id);
          }}
          aria-label={`Delete ${sticker.label}`}
          className="absolute -top-1 -left-1 w-5 h-5 rounded-full bg-rose-500/90 text-white flex items-center justify-center opacity-90 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition-opacity shadow"
        >
          <Trash2 className="w-2.5 h-2.5" />
        </button>
      )}
    </div>
  );
};

interface StickerPickerProps {
  onSelect: (sticker: StickerItem) => void;
  onOpenCreator: (sections: string[]) => void;
  onClose: () => void;
  refreshToken: number;
  preferredSection?: string | null;
  storeItems?: StoreItemView[];
  onNotify?: (msg: string) => void;
}

function buildStoreStickers(storeItems: StoreItemView[]): StickerItem[] {
  const out: StickerItem[] = [];
  for (const item of storeItems) {
    if (item.category !== 'sticker_pack' || !item.accessible) continue;
    const section = String(item.previewConfig?.sectionName || item.title);
    const list = Array.isArray(item.previewConfig?.stickers)
      ? (item.previewConfig.stickers as Array<Record<string, unknown>>)
      : [];
    list.forEach((st, idx) => {
      out.push({
        id: String(st.id || `${item.id}-${idx}`),
        section,
        label: String(st.label || 'Sticker'),
        kind: 'emoji',
        emoji: String(st.emoji || '✨'),
        bg: String(st.bg || 'linear-gradient(135deg,#059669,#14532d)'),
        soundPreset: (st.soundPreset as StickerSoundPreset | undefined) || undefined,
        createdAt: 100 + idx,
      });
    });
  }
  return out;
}

function extFromMime(mime: string, kind: 'image' | 'video'): string {
  const m = mime.toLowerCase();
  if (m.includes('webp')) return 'webp';
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('gif')) return 'gif';
  if (m.includes('webm')) return 'webm';
  if (m.includes('mp4')) return 'mp4';
  return kind === 'video' ? 'mp4' : 'png';
}

export const StickerPicker: React.FC<StickerPickerProps> = ({
  onSelect,
  onOpenCreator,
  onClose,
  refreshToken,
  preferredSection,
  storeItems = [],
  onNotify,
}) => {
  const [stickers, setStickers] = useState<StickerItem[]>(() => [
    ...getAllStickers(),
    ...buildStoreStickers(storeItems),
  ]);
  const sections = getStickerSections(stickers);
  const [activeSection, setActiveSection] = useState<string>('Sound');
  const [busyMode, setBusyMode] = useState<'import' | 'share' | null>(null);
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [lastDownloadedPack, setLastDownloadedPack] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let alive = true;
    const sync = async () => {
      const custom = await loadCustomStickersAsync();
      if (!alive) return;
      const storePackStickers = buildStoreStickers(storeItems);
      const base = getAllStickers(custom);
      const seen = new Set(base.map((s) => s.id));
      const next = [...base, ...storePackStickers.filter((s) => !seen.has(s.id))];
      setStickers(next);
      const secs = getStickerSections(next);
      if (preferredSection && secs.includes(preferredSection)) {
        setActiveSection(preferredSection);
      } else if (!secs.includes(activeSection)) {
        setActiveSection(secs[0] || 'My Stickers');
      }
    };
    sync();
    const unsub = onStickersChange(() => {
      sync();
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [refreshToken, preferredSection, storeItems]);

  const itemsInSection = stickers.filter((s) =>
    activeSection === 'My Stickers'
      ? s.isCustom && (!s.section || s.section === 'My Stickers')
      : s.section === activeSection
  );

  const handleDelete = async (id: string) => {
    const nextCustom = await deleteCustomStickerAsync(id);
    const storePackStickers = buildStoreStickers(storeItems);
    setStickers([...getAllStickers(nextCustom), ...storePackStickers]);
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    if (selected.length === 0) return;

    setBusyMode('import');
    try {
      const first = selected[0];
      const lower = first.name.toLowerCase();

      if (lower.endsWith('.wastickers') || lower.endsWith('.zip')) {
        const parsed = await parseStickerPackZip(first);
        const targetSection = parsed.packName || 'Imported Pack';
        let importedCount = 0;

        // Import emoji entries from a VibeChat manifest if present
        if (parsed.manifest?.stickers) {
          for (const entry of parsed.manifest.stickers) {
            if (entry.kind === 'emoji' && entry.emoji) {
              const id = `stk-imp-${Date.now()}-${importedCount}-${Math.random().toString(36).slice(2, 6)}`;
              await saveCustomStickerAsync({
                id,
                section: targetSection,
                label: (entry.label || 'Sticker').slice(0, 24),
                kind: 'emoji',
                emoji: entry.emoji,
                bg: entry.bg || 'linear-gradient(135deg, #22c55e, #0f766e)',
                soundPreset: entry.soundPreset,
                isCustom: true,
                createdAt: Date.now() + importedCount,
              });
              importedCount++;
            }
          }
        }

        // Import image / video stickers from the archive
        const manifestByFile = new Map(
          (parsed.manifest?.stickers || [])
            .filter((s) => s.file)
            .map((s) => [String(s.file).toLowerCase(), s])
        );

        for (const f of parsed.files) {
          const mediaId = createLocalMediaId();
          await saveDeviceMedia(mediaId, f.blob, f.mime, f.name);
          const meta = manifestByFile.get(f.name.toLowerCase());
          const fallbackLabel = f.name
            .replace(/\.[^.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .trim()
            .slice(0, 24);
          const id = `stk-imp-${Date.now()}-${importedCount}-${Math.random().toString(36).slice(2, 6)}`;
          await saveCustomStickerAsync({
            id,
            section: targetSection,
            label: (meta?.label || fallbackLabel || `Sticker ${importedCount + 1}`).slice(0, 24),
            kind: f.kind,
            mediaId,
            mediaMime: f.mime,
            soundPreset: meta?.soundPreset,
            isCustom: true,
            createdAt: Date.now() + importedCount,
          });
          importedCount++;
        }

        if (importedCount === 0) {
          onNotify?.('No stickers found inside that pack file.');
        } else {
          setActiveSection(targetSection);
          onNotify?.(`Imported ${importedCount} sticker${importedCount === 1 ? '' : 's'} into "${targetSection}"`);
        }
        return;
      }

      // Direct image/video sticker import (e.g. saved WhatsApp sticker files)
      const targetSection = activeSection === 'Sound' || activeSection === 'Reactions' || activeSection === 'Vibes'
        ? 'My Stickers'
        : activeSection;
      let importedCount = 0;
      for (const file of selected.slice(0, 30)) {
        const mime = file.type || '';
        const isVideo = mime.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);
        const isImage = mime.startsWith('image/') || /\.(webp|png|jpg|jpeg|gif)$/i.test(file.name);
        if (!isVideo && !isImage) continue;
        if (file.size > 8 * 1024 * 1024) continue;
        const mediaId = createLocalMediaId();
        const safeMime = mime || (isVideo ? 'video/mp4' : 'image/webp');
        await saveDeviceMedia(mediaId, file, safeMime, file.name);
        const label = file.name
          .replace(/\.[^.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 24) || `Sticker ${importedCount + 1}`;
        await saveCustomStickerAsync({
          id: `stk-imp-${Date.now()}-${importedCount}-${Math.random().toString(36).slice(2, 6)}`,
          section: targetSection,
          label,
          kind: isVideo ? 'video' : 'image',
          mediaId,
          mediaMime: safeMime,
          isCustom: true,
          createdAt: Date.now() + importedCount,
        });
        importedCount++;
      }

      if (importedCount === 0) {
        onNotify?.('Select a .wastickers pack, .zip, or sticker image/video files.');
      } else {
        setActiveSection(targetSection);
        onNotify?.(`Added ${importedCount} sticker${importedCount === 1 ? '' : 's'} to "${targetSection}"`);
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Could not import sticker pack');
    } finally {
      setBusyMode(null);
    }
  };

  const buildCurrentPackFile = async (): Promise<File | null> => {
    if (itemsInSection.length === 0) {
      onNotify?.('Add at least one sticker to this pack before sharing.');
      return null;
    }
    const zipEntries: ZipWriteEntry[] = [];
    const manifestItems: StickerPackManifestItem[] = [];
    let trayPng: Uint8Array | null = null;
    let fileIdx = 1;

    for (const s of itemsInSection.slice(0, 30)) {
      if (s.kind === 'emoji') {
        try {
          const pngBytes = await renderEmojiStickerToPng(
            s.emoji || '✨',
            s.label,
            s.bg || 'linear-gradient(135deg, #22c55e, #0f766e)',
            512
          );
          const fileName = `${String(fileIdx++).padStart(2, '0')}.png`;
          zipEntries.push({ name: fileName, data: pngBytes });
          if (!trayPng) {
            trayPng = await renderTrayIconFromBlob(new Blob([new Uint8Array(pngBytes)], { type: 'image/png' }));
          }
          manifestItems.push({
            file: fileName,
            label: s.label,
            kind: 'emoji',
            emoji: s.emoji,
            bg: s.bg,
            soundPreset: s.soundPreset,
          });
        } catch {
          manifestItems.push({
            label: s.label,
            kind: 'emoji',
            emoji: s.emoji,
            bg: s.bg,
            soundPreset: s.soundPreset,
          });
        }
      } else if (s.mediaId) {
        const rec = await getDeviceMedia(s.mediaId);
        if (!rec) continue;
        const mime = rec.mime || s.mediaMime || (s.kind === 'video' ? 'video/mp4' : 'image/webp');
        const ext = extFromMime(mime, s.kind);
        const fileName = `${String(fileIdx++).padStart(2, '0')}.${ext}`;
        const bytes = new Uint8Array(await rec.blob.arrayBuffer());
        zipEntries.push({ name: fileName, data: bytes });
        if (!trayPng && s.kind === 'image') {
          trayPng = await renderTrayIconFromBlob(rec.blob);
        }
        manifestItems.push({
          file: fileName,
          label: s.label,
          kind: s.kind,
          soundPreset: s.soundPreset,
        });
      }
    }

    if (zipEntries.length === 0) {
      onNotify?.('No local sticker media available to export in this pack.');
      return null;
    }

    return buildStickerPackZip({
      packName: activeSection,
      author: 'VibeChat',
      trayPng,
      manifest: {
        format: 'vibechat-sticker-pack-v1',
        packName: activeSection,
        author: 'VibeChat',
        stickers: manifestItems,
      },
      files: zipEntries,
    });
  };

  const triggerDownload = (file: File) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleSharePack = async (mode: 'share' | 'download') => {
    if (busyMode) return;
    setBusyMode('share');
    try {
      const packFile = await buildCurrentPackFile();
      if (!packFile) return;

      if (mode === 'share' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const shareData: ShareData = {
          title: `${activeSection} Sticker Pack`,
          text: `My "${activeSection}" sticker pack from VibeChat (${itemsInSection.length} stickers). Open with WhatsApp Sticker Maker or import in VibeChat!`,
          files: [packFile],
        };
        if (!navigator.canShare || navigator.canShare({ files: [packFile] })) {
          try {
            await navigator.share(shareData);
            onNotify?.(`Shared "${activeSection}" sticker pack`);
            setShowSharePanel(false);
            return;
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') return;
            // fall through to download
          }
        }
      }

      triggerDownload(packFile);
      setLastDownloadedPack(packFile.name);
      onNotify?.(`Downloaded ${packFile.name} — attach it in WhatsApp or Sticker Maker!`);
    } finally {
      setBusyMode(null);
    }
  };

  const waShareText = encodeURIComponent(
    `Here is my "${activeSection}" sticker pack (${itemsInSection.length} stickers) made in VibeChat! Open the attached ${sanitizeZipName(activeSection)}.wastickers file with WhatsApp Sticker Maker or import it inside VibeChat.`
  );

  return (
    <div
      data-chat-popup="true"
      className="liquid-glass-menu mx-3 mb-2 rounded-3xl p-3 space-y-2.5"
    >
      <input
        ref={importInputRef}
        type="file"
        multiple
        accept=".wastickers,.zip,.webp,.png,.jpg,.jpeg,.gif,.mp4,.webm"
        onChange={handleImportFiles}
        className="hidden"
      />

      {/* Header row with sections + import / share / create / close buttons */}
      <div className="flex items-center gap-1.5">
        <div className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {sections.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => {
                setActiveSection(sec);
                setShowSharePanel(false);
                setLastDownloadedPack(null);
              }}
              className={`h-7 px-3 rounded-full text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-all ${
                activeSection === sec
                  ? 'liquid-glass-green text-[#07130a] font-semibold'
                  : 'liquid-glass-subtle text-zinc-200 hover:brightness-110'
              }`}
            >
              {sec}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={busyMode !== null}
          onClick={() => importInputRef.current?.click()}
          aria-label="Import sticker pack from WhatsApp"
          title="Import WhatsApp .wastickers or images"
          className="w-7 h-7 rounded-full liquid-glass-btn text-zinc-200 flex items-center justify-center shrink-0 disabled:opacity-50"
        >
          {busyMode === 'import' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Upload className="w-3.5 h-3.5" />
          )}
        </button>

        <button
          type="button"
          disabled={busyMode !== null || itemsInSection.length === 0}
          onClick={() => {
            setShowSharePanel((v) => !v);
            setLastDownloadedPack(null);
          }}
          aria-label="Share sticker pack"
          title={`Share "${activeSection}" pack to WhatsApp`}
          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors ${
            showSharePanel
              ? 'bg-[#25d366] text-[#052e16]'
              : 'liquid-glass-btn text-zinc-200'
          }`}
        >
          <Share2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onOpenCreator(sections)}
          aria-label="Create sticker"
          title="Create sticker"
          className="w-7 h-7 rounded-full liquid-glass-green text-[#07130a] flex items-center justify-center shrink-0"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close stickers"
          className="w-7 h-7 rounded-full liquid-glass-btn text-zinc-200 flex items-center justify-center shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Share / WhatsApp Export bar */}
      {showSharePanel && (
        <div className="rounded-2xl bg-black/40 border border-white/[0.1] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-white truncate">
                Share &ldquo;{activeSection}&rdquo; ({itemsInSection.length})
              </p>
              <p className="text-[10.5px] text-zinc-400">
                Exports a WhatsApp-ready .wastickers pack
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSharePanel(false)}
              className="text-zinc-400 hover:text-white p-1"
              aria-label="Close share options"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={busyMode !== null}
              onClick={() => handleSharePack('share')}
              className="flex-1 min-w-[130px] h-8 px-3 rounded-xl bg-[#25d366] hover:bg-[#2be06f] text-[#052e16] text-[11.5px] font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {busyMode === 'share' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Share2 className="w-3.5 h-3.5" />
              )}
              Share to WhatsApp
            </button>
            <button
              type="button"
              disabled={busyMode !== null}
              onClick={() => handleSharePack('download')}
              className="h-8 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 text-[11.5px] font-medium flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              .wastickers
            </button>
            <a
              href={`https://wa.me/?text=${waShareText}`}
              target="_blank"
              rel="noopener noreferrer"
              className="h-8 px-3 rounded-xl border border-[#25d366]/40 text-[#4ade80] hover:bg-[#25d366]/15 text-[11.5px] font-medium flex items-center justify-center"
            >
              Open WhatsApp
            </a>
          </div>
          {lastDownloadedPack && (
            <p className="text-[10.5px] text-emerald-300">
              Saved <span className="font-semibold">{lastDownloadedPack}</span> — attach it in WhatsApp or Sticker Maker.
            </p>
          )}
        </div>
      )}

      {/* Sticker grid */}
      <div className="max-h-52 overflow-y-auto no-scrollbar grid grid-cols-4 gap-2">
        {/* Always show quick '+' tile inside My Stickers */}
        {activeSection === 'My Stickers' && (
          <button
            type="button"
            onClick={() => onOpenCreator(sections)}
            className="aspect-square rounded-2xl border border-dashed border-[#25d366]/60 bg-[#25d366]/10 hover:bg-[#25d366]/18 flex flex-col items-center justify-center gap-1 text-[#25d366] text-[10.5px] font-semibold"
          >
            <Plus className="w-5 h-5" />
            <span>Create</span>
          </button>
        )}

        {itemsInSection.map((sticker) => (
          <StickerTile
            key={sticker.id}
            sticker={sticker}
            onSelect={onSelect}
            onDelete={handleDelete}
          />
        ))}
      </div>

      {activeSection === 'My Stickers' && itemsInSection.length === 0 && (
        <p className="text-[11px] text-zinc-400 text-center pb-1">
          Tap + to create a sticker, tap a received sticker to save it, or upload a WhatsApp .wastickers pack.
        </p>
      )}
    </div>
  );
};
