import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Check,
  Crown,
  Gem,
  Loader2,
  Palette,
  ShoppingBag,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { applyPersonalization, loadPersonalization, savePersonalization } from '../lib/appearance';
import {
  STORE_CATEGORY_LABELS,
  formatNgn,
  type StoreCategory,
} from '../lib/monetizationCatalog';
import { playStickerSoundPreset, type StickerSoundPreset } from '../lib/stickers';
import type { DbUser, StoreItemView } from '../types';
import type { CheckoutOrder } from './PaymentCheckoutModal';

interface VibeStoreModalProps {
  open: boolean;
  me: DbUser;
  refreshToken?: number;
  onClose: () => void;
  onUserUpdated: (user: DbUser) => void;
  onStartCheckout: (order: CheckoutOrder) => void;
  onOpenSubscriptions: () => void;
}

const CATEGORIES: Array<{ id: 'all' | StoreCategory; label: string }> = [
  { id: 'all', label: 'All Items' },
  { id: 'sticker_pack', label: STORE_CATEGORY_LABELS.sticker_pack },
  { id: 'animated_reaction', label: STORE_CATEGORY_LABELS.animated_reaction },
  { id: 'theme', label: STORE_CATEGORY_LABELS.theme },
  { id: 'wallpaper', label: STORE_CATEGORY_LABELS.wallpaper },
  { id: 'profile_frame', label: STORE_CATEGORY_LABELS.profile_frame },
  { id: 'profile_effect', label: STORE_CATEGORY_LABELS.profile_effect },
  { id: 'profile_badge', label: STORE_CATEGORY_LABELS.profile_badge },
];

export const VibeStoreModal: React.FC<VibeStoreModalProps> = ({
  open,
  me,
  refreshToken = 0,
  onClose,
  onUserUpdated,
  onStartCheckout,
  onOpenSubscriptions,
}) => {
  const [items, setItems] = useState<StoreItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState<'all' | StoreCategory>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const onUserUpdatedRef = useRef(onUserUpdated);
  onUserUpdatedRef.current = onUserUpdated;

  const loadItems = useCallback(async (background = false) => {
    if (!background || !hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const list = await api.getStoreItems();
      setItems(list);
      hasLoadedRef.current = true;
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Unable to load store');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      hasLoadedRef.current = false;
      return;
    }
    if (!hasLoadedRef.current) {
      setToast(null);
      void loadItems(false);
    } else if (refreshToken > 0) {
      void loadItems(true);
    }
  }, [open, refreshToken, loadItems]);

  if (!open) return null;

  const filtered = category === 'all' ? items : items.filter((i) => i.category === category);

  const handleEquip = async (item: StoreItemView) => {
    if (!item.accessible) return;
    const slotMap: Partial<Record<StoreCategory, 'badge' | 'frame' | 'effect' | 'theme'>> = {
      profile_badge: 'badge',
      profile_frame: 'frame',
      profile_effect: 'effect',
      theme: 'theme',
    };
    const slot = slotMap[item.category];
    setBusyId(item.id);
    setToast(null);
    try {
      if (slot) {
        const nextItemId = item.equipped ? null : item.id;
        const updated = await api.equipCosmetic(slot, nextItemId);
        onUserUpdatedRef.current(updated);
        if (slot === 'theme' && !item.equipped) {
          const cfg = item.previewConfig as { accentColor?: string; bubbleColor?: string };
          if (cfg.accentColor && cfg.bubbleColor) {
            const cur = loadPersonalization();
            const nextPers = {
              ...cur,
              accentColor: cfg.accentColor,
              bubbleColor: cfg.bubbleColor,
            };
            savePersonalization(nextPers);
            applyPersonalization(nextPers);
            await api.updatePreferences({
              accentColor: cfg.accentColor,
              bubbleColor: cfg.bubbleColor,
            });
          }
        }
        await loadItems(true);
        setToast(nextItemId ? `${item.title} equipped!` : `${item.title} unequipped.`);
      } else if (item.category === 'wallpaper') {
        const cfg = item.previewConfig as { cssBackground?: string };
        localStorage.setItem(
          'tz_store_wallpaper_v1',
          JSON.stringify({ id: item.id, title: item.title, cssBackground: cfg.cssBackground || '' })
        );
        window.dispatchEvent(new CustomEvent('tz-appearance-changed'));
        setToast(`${item.title} applied to your chat backgrounds!`);
      } else {
        setToast(`${item.title} is active in your chat picker!`);
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to apply item');
    } finally {
      setBusyId(null);
    }
  };

  const renderPreview = (item: StoreItemView) => {
    const cfg = item.previewConfig as Record<string, unknown>;
    if (item.category === 'sticker_pack') {
      const stickers = Array.isArray(cfg['stickers'])
        ? (cfg['stickers'] as Array<{ id: string; emoji: string; label: string; bg?: string; soundPreset?: string }>)
        : [];
      return (
        <div className="grid grid-cols-3 gap-1.5 p-2 rounded-xl bg-black/40 border border-white/5">
          {stickers.slice(0, 6).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                if (s.soundPreset) {
                  playStickerSoundPreset(s.soundPreset as StickerSoundPreset);
                }
              }}
              style={{ background: s.bg || '#1f2937' }}
              className="rounded-lg p-1.5 flex flex-col items-center justify-center gap-0.5 hover:scale-105 transition"
              title="Tap to preview sound"
            >
              <span className="text-[18px] leading-none">{s.emoji}</span>
              <span className="text-[9px] text-white/90 truncate max-w-full flex items-center gap-0.5">
                {s.soundPreset && <Volume2 className="w-2.5 h-2.5 shrink-0" />}
                {s.label}
              </span>
            </button>
          ))}
        </div>
      );
    }

    if (item.category === 'animated_reaction') {
      const emojis = Array.isArray(cfg['emojis']) ? (cfg['emojis'] as string[]) : [];
      return (
        <div className="flex items-center justify-center gap-2 py-4 px-2 rounded-xl bg-black/40 border border-white/5">
          {emojis.map((em) => (
            <span key={em} className="text-[22px] animate-bounce" style={{ animationDuration: '2.2s' }}>
              {em}
            </span>
          ))}
        </div>
      );
    }

    if (item.category === 'theme') {
      return (
        <div
          className="h-20 rounded-xl p-3 flex items-end justify-between border border-white/10"
          style={{ background: String(cfg['gradient'] || '#25d366') }}
        >
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-black/45 text-white">
            Accent {String(cfg['accentColor'] || '')}
          </span>
          <Palette className="w-4 h-4 text-white/90" />
        </div>
      );
    }

    if (item.category === 'wallpaper') {
      return (
        <div
          className="h-20 rounded-xl p-3 flex items-end justify-between border border-white/10"
          style={{ background: String(cfg['cssBackground'] || '#0b100d') }}
        >
          <span className="text-[11px] text-white/85 bg-black/40 px-2 py-0.5 rounded-full">
            Chat Backdrop
          </span>
        </div>
      );
    }

    if (item.category === 'profile_frame') {
      return (
        <div className="h-20 rounded-xl bg-black/40 border border-white/5 flex items-center justify-center">
          <div
            className="w-14 h-14 rounded-full p-[3px]"
            style={{
              background: String(cfg['ringGradient'] || 'linear-gradient(135deg,#25d366,#2dd4bf)'),
              boxShadow: String(cfg['glow'] || ''),
            }}
          >
            <div className="w-full h-full rounded-full bg-[#181918] flex items-center justify-center text-white/80 text-[15px] font-bold">
              {me.displayName.slice(0, 2).toUpperCase()}
            </div>
          </div>
        </div>
      );
    }

    if (item.category === 'profile_effect') {
      const colors = Array.isArray(cfg['colors']) ? (cfg['colors'] as string[]) : ['#25d366', '#14b8a6'];
      return (
        <div
          className="h-20 rounded-xl border border-white/10 flex items-center justify-center relative overflow-hidden"
          style={{
            background: `radial-gradient(circle at 30% 40%, ${colors[0]}44, transparent 60%), radial-gradient(circle at 75% 70%, ${colors[1]}44, transparent 60%), #0d100e`,
          }}
        >
          <Sparkles className="w-6 h-6 text-white/90 animate-pulse" />
        </div>
      );
    }

    // profile_badge
    const iconType = String(cfg['icon'] || '');
    const badgeLabel = String(cfg['label'] || 'Badge');
    if (iconType === 'crown') {
      return (
        <div className="h-20 rounded-xl flex items-center justify-center gap-2.5 px-3">
          <Crown className="w-6 h-6 text-amber-400 shrink-0" />
          <span className="text-[12px] font-semibold uppercase tracking-wide text-amber-300">
            {badgeLabel}
          </span>
        </div>
      );
    }
    if (iconType === 'sparkles') {
      return (
        <div className="h-20 rounded-xl flex items-center justify-center gap-2.5 px-3">
          <Sparkles className="w-6 h-6 text-[#4ade80] shrink-0" />
          <span className="text-[12px] font-semibold uppercase tracking-wide text-[#4ade80]">
            {badgeLabel}
          </span>
        </div>
      );
    }
    if (iconType === 'verified') {
      return (
        <div className="h-20 rounded-xl flex items-center justify-center gap-2.5 px-3">
          <BadgeCheck className="w-6 h-6 text-[#25d366] shrink-0" />
          <span className="text-[12px] font-semibold uppercase tracking-wide text-emerald-300">
            {badgeLabel}
          </span>
        </div>
      );
    }
    return (
      <div className="h-20 rounded-xl flex items-center justify-center gap-2.5 px-3">
        {iconType === 'gem' ? (
          <Gem className="w-6 h-6 text-sky-400 shrink-0" />
        ) : (
          <span className="text-[20px] font-bold" style={{ color: String(cfg['color'] || '#25d366') }}>
            {String(cfg['symbol'] || '✦')}
          </span>
        )}
        <span className="text-[12px] font-semibold uppercase tracking-wide text-sky-300">
          {badgeLabel}
        </span>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-5xl bg-[#0e100f] border border-white/10 rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden text-white flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#25d366]/15 border border-[#25d366]/30 flex items-center justify-center text-[#25d366]">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold truncate">VibeChat Digital Store</h2>
              <p className="text-[12px] text-white/55 truncate">
                Stickers, animated reactions, themes, wallpapers, frames & digital badges
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenSubscriptions}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-[12px] font-medium whitespace-nowrap"
            >
              <Crown className="w-3.5 h-3.5" />
              <span>Plus & Pro Unlock Perks</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full hover:bg-white/10 text-white/70 hover:text-white transition"
              aria-label="Close store"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Pills */}
        <div className="flex items-center gap-2 px-5 py-3 border-b border-white/10 overflow-x-auto shrink-0">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 rounded-xl text-[12px] font-medium transition whitespace-nowrap ${
                category === c.id
                  ? 'bg-[#25d366] text-[#06180b] font-semibold'
                  : 'bg-white/[0.05] text-white/75 hover:bg-white/10'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Grid */}
        <div className="p-5 overflow-y-auto space-y-4">
          {toast && (
            <div className="rounded-xl bg-[#25d366]/15 border border-[#25d366]/35 px-4 py-2.5 text-[12.5px] text-[#bbf7d0] flex items-center justify-between gap-2">
              <span>{toast}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-white/60 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-white/60 text-[13px]">
              <Loader2 className="w-4 h-4 animate-spin text-[#25d366]" />
              <span>Loading VibeChat Store...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((item) => {
                const equippable =
                  item.category === 'profile_badge' ||
                  item.category === 'profile_frame' ||
                  item.category === 'profile_effect' ||
                  item.category === 'theme' ||
                  item.category === 'wallpaper';

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-3">
                      {renderPreview(item)}
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-[14px] font-semibold text-white">{item.title}</h3>
                          {item.includedInTier ? (
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 uppercase ${
                                item.includedInTier === 'pro'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-[#25d366]/20 text-[#25d366]'
                              }`}
                            >
                              In {item.includedInTier}
                            </span>
                          ) : item.id === 'badge-verified-creator' ? (
                            <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 uppercase bg-emerald-500/20 text-emerald-300">
                              All Plans
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[12px] text-white/60 mt-1">{item.description}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[14px] font-bold text-white tabular-nums">
                        {item.owned
                          ? 'Owned'
                          : item.unlockedBySubscription
                          ? 'Included'
                          : formatNgn(item.priceNgn)}
                      </span>

                      {item.accessible ? (
                        equippable ? (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => handleEquip(item)}
                            className={`px-3.5 py-1.5 rounded-xl text-[12px] font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
                              item.equipped
                                ? 'bg-white/15 text-white border border-white/25'
                                : 'bg-[#25d366] text-[#06180b]'
                            }`}
                          >
                            {item.equipped && <Check className="w-3.5 h-3.5" />}
                            <span>
                              {item.equipped
                                ? 'Equipped'
                                : item.category === 'wallpaper'
                                ? 'Apply Backdrop'
                                : 'Equip'}
                            </span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#25d366]">
                            <Check className="w-3.5 h-3.5" />
                            <span>Unlocked in Chats</span>
                          </span>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            onStartCheckout({
                              purpose: 'store_item',
                              targetId: item.id,
                              title: item.title,
                              subtitle: `${STORE_CATEGORY_LABELS[item.category]} · Permanent unlock`,
                              amountNgn: item.priceNgn,
                            })
                          }
                          className="px-3.5 py-1.5 rounded-xl bg-[#25d366] hover:bg-[#22c55e] text-[#06180b] text-[12px] font-semibold whitespace-nowrap transition"
                        >
                          Buy · {formatNgn(item.priceNgn)}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
