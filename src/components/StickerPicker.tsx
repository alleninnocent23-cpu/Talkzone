import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Volume2, X } from 'lucide-react';
import { getDeviceMediaUrl } from '../lib/deviceMedia';
import {
  deleteCustomStickerAsync,
  getAllStickers,
  getStickerSections,
  loadCustomStickersAsync,
  onStickersChange,
  stickerHasSound,
  type StickerItem,
} from '../lib/stickers';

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
}

export const StickerPicker: React.FC<StickerPickerProps> = ({
  onSelect,
  onOpenCreator,
  onClose,
  refreshToken,
  preferredSection,
}) => {
  const [stickers, setStickers] = useState<StickerItem[]>(() => getAllStickers());
  const sections = getStickerSections(stickers);
  const [activeSection, setActiveSection] = useState<string>('Sound');

  useEffect(() => {
    let alive = true;
    const sync = async () => {
      const custom = await loadCustomStickersAsync();
      if (!alive) return;
      const next = getAllStickers(custom);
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
  }, [refreshToken, preferredSection]);

  const itemsInSection = stickers.filter((s) =>
    activeSection === 'My Stickers'
      ? s.isCustom && (!s.section || s.section === 'My Stickers')
      : s.section === activeSection
  );

  const handleDelete = async (id: string) => {
    const nextCustom = await deleteCustomStickerAsync(id);
    setStickers(getAllStickers(nextCustom));
  };

  return (
    <div
      data-chat-popup="true"
      className="mx-3 mb-2 rounded-3xl bg-[#161716]/95 backdrop-blur-2xl border border-white/[0.12] p-3 shadow-2xl space-y-2.5"
    >
      {/* Header row with sections + create '+' button */}
      <div className="flex items-center gap-1.5">
        <div className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {sections.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => setActiveSection(sec)}
              className={`h-7 px-3 rounded-full text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeSection === sec
                  ? 'bg-[#25d366] text-[#08120a] font-semibold'
                  : 'bg-white/[0.07] text-zinc-300 hover:bg-white/[0.12]'
              }`}
            >
              {sec}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onOpenCreator(sections)}
          aria-label="Create sticker"
          title="Create sticker"
          className="w-7 h-7 rounded-full bg-[#25d366] hover:bg-[#1fb355] text-[#08120a] flex items-center justify-center shrink-0"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close stickers"
          className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-zinc-300 flex items-center justify-center shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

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
          Tap + to create a custom sticker with optional sound. Saved on your device.
        </p>
      )}
    </div>
  );
};
