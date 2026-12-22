export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
  regionHint?: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English', regionHint: 'Global' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', regionHint: 'Spain & Americas' },
  { code: 'fr', name: 'French', nativeName: 'Français', regionHint: 'France & Africa' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', regionHint: 'Brazil & Portugal' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', regionHint: 'MENA' },
  { code: 'zh', name: 'Chinese (Simplified)', nativeName: '中文 (简体)', regionHint: 'China & Asia' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', regionHint: 'India' },
  { code: 'yo', name: 'Yoruba', nativeName: 'Yorùbá', regionHint: 'Nigeria & West Africa' },
  { code: 'ig', name: 'Igbo', nativeName: 'Asụsụ Igbo', regionHint: 'Nigeria' },
  { code: 'ha', name: 'Hausa', nativeName: 'Harshen Hausa', regionHint: 'West Africa' },
  { code: 'pcm', name: 'Nigerian Pidgin', nativeName: 'Naija Pidgin', regionHint: 'West Africa' },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', regionHint: 'East Africa' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', regionHint: 'Europe' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', regionHint: 'Italy' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', regionHint: 'Japan' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', regionHint: 'Korea' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', regionHint: 'Eastern Europe' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', regionHint: 'Türkiye' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', regionHint: 'Netherlands & Belgium' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', regionHint: 'Indonesia' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', regionHint: 'Vietnam' },
  { code: 'tl', name: 'Tagalog', nativeName: 'Tagalog / Filipino', regionHint: 'Philippines' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', regionHint: 'Bangladesh & India' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', regionHint: 'Poland' },
];

const LANG_KEY = 'vibechat_preferred_lang_v1';
const SETUP_DONE_KEY = 'vibechat_lang_setup_done_v1';
const AUTO_OFFER_KEY = 'vibechat_auto_translate_hint_v1';

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

export function onPreferredLanguageChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function userKey(base: string, userId?: number | null): string {
  return userId && userId > 0 ? `${base}_u${userId}` : base;
}

export function loadPreferredLanguage(userId?: number | null): string {
  try {
    const scoped = userId && userId > 0 ? localStorage.getItem(userKey(LANG_KEY, userId)) : null;
    const globalVal = localStorage.getItem(LANG_KEY);
    return (scoped || globalVal || 'English').trim() || 'English';
  } catch {
    return 'English';
  }
}

export function hasCompletedLanguageSetup(userId?: number | null): boolean {
  try {
    if (userId && userId > 0) {
      const scopedDone = localStorage.getItem(userKey(SETUP_DONE_KEY, userId));
      if (scopedDone === '1') return true;
    }
    return localStorage.getItem(SETUP_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

export function savePreferredLanguage(
  languageName: string,
  userId?: number | null,
  markSetupDone = true
): void {
  const clean = languageName.trim() || 'English';
  try {
    localStorage.setItem(LANG_KEY, clean);
    if (userId && userId > 0) {
      localStorage.setItem(userKey(LANG_KEY, userId), clean);
    }
    if (markSetupDone) {
      localStorage.setItem(SETUP_DONE_KEY, '1');
      if (userId && userId > 0) {
        localStorage.setItem(userKey(SETUP_DONE_KEY, userId), '1');
      }
    }
  } catch {
    // ignore storage limits
  }
  notifyListeners();
}

export function loadAutoOfferTranslate(): boolean {
  try {
    return localStorage.getItem(AUTO_OFFER_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveAutoOfferTranslate(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_OFFER_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
  notifyListeners();
}
