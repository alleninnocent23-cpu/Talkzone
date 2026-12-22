import React, { useMemo, useState } from 'react';
import { Check, Globe, Languages, Search, X } from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  loadPreferredLanguage,
  savePreferredLanguage,
} from '../lib/language';
import { api } from '../lib/api';

interface LanguageSetupModalProps {
  userId?: number | null;
  isFirstSetup?: boolean;
  onComplete: (language: string) => void;
  onClose?: () => void;
}

export const LanguageSetupModal: React.FC<LanguageSetupModalProps> = ({
  userId,
  isFirstSetup = false,
  onComplete,
  onClose,
}) => {
  const [selected, setSelected] = useState<string>(() => loadPreferredLanguage(userId));
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return SUPPORTED_LANGUAGES;
    return SUPPORTED_LANGUAGES.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.nativeName.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q) ||
        (l.regionHint && l.regionHint.toLowerCase().includes(q))
    );
  }, [search]);

  const handleSave = async (chosen = selected) => {
    const finalLang = chosen.trim() || 'English';
    setSaving(true);
    savePreferredLanguage(finalLang, userId, true);
    try {
      await api.updatePreferences({
        preferredLanguage: finalLang,
        languageSetupDone: true,
      });
    } catch {
      // Saved locally offline; preference syncs next time online
    } finally {
      setSaving(false);
      onComplete(finalLang);
    }
  };

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[165] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={!isFirstSetup && onClose ? onClose : undefined}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="anim-modal-pop liquid-glass-menu w-full max-w-md max-h-[88vh] rounded-[28px] border border-white/[0.14] shadow-2xl flex flex-col overflow-hidden text-white"
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-3 border-b border-white/[0.08] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#25d366]/18 border border-[#25d366]/40 text-[#25d366] flex items-center justify-center shrink-0">
              <Languages className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-[17px] font-bold tracking-tight">
                {isFirstSetup ? 'Welcome! Choose your language' : 'Preferred language'}
              </h2>
              <p className="text-[12px] text-zinc-300 mt-0.5 leading-snug">
                VibeChat uses this when translating incoming messages and voice transcripts for you.
              </p>
            </div>
          </div>
          {!isFirstSetup && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close language picker"
              className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Search input */}
        <div className="px-4 pt-3 pb-2">
          <div className="flex items-center gap-2 rounded-2xl bg-black/35 border border-white/[0.1] px-3.5 h-10">
            <Search className="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search language (e.g. Spanish, Yoruba, Arabic)…"
              className="flex-1 bg-transparent text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Language Grid */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-1.5 space-y-1.5 no-scrollbar">
          {filtered.map((lang) => {
            const active = selected.toLowerCase() === lang.name.toLowerCase();
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => setSelected(lang.name)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border text-left transition-all ${
                  active
                    ? 'bg-[#25d366]/18 border-[#25d366]/60 text-white'
                    : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.06] text-zinc-200'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold truncate">{lang.nativeName}</p>
                  <p className="text-[11.5px] text-zinc-400 truncate">
                    {lang.name}
                    {lang.regionHint ? ` · ${lang.regionHint}` : ''}
                  </p>
                </div>
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-[#25d366] text-[#07130a]'
                      : 'border border-white/20 text-transparent'
                  }`}
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                </span>
              </button>
            );
          })}

          {filtered.length === 0 && search.trim() && (
            <button
              type="button"
              onClick={() => setSelected(search.trim())}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-[#25d366]/14 border border-[#25d366]/45 text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Globe className="w-4 h-4 text-[#25d366] shrink-0" />
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-white truncate">
                    Use custom language: “{search.trim()}”
                  </p>
                  <p className="text-[11px] text-zinc-300">
                    Translate messages into {search.trim()}
                  </p>
                </div>
              </div>
              <Check className="w-4 h-4 text-[#25d366] shrink-0" />
            </button>
          )}
        </div>

        {/* Footer CTA */}
        <div className="px-4 py-3.5 border-t border-white/[0.08] bg-black/30 flex items-center gap-2">
          {isFirstSetup && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave('English')}
              className="h-11 px-4 rounded-full liquid-glass-btn text-[13px] font-medium text-zinc-200 shrink-0"
            >
              Keep English
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(selected)}
            className="flex-1 h-11 rounded-full liquid-glass-green text-[#07130a] text-[13.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            <span>
              {saving ? 'Saving…' : `Use ${selected}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
