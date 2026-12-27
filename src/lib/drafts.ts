// Local per-conversation message draft storage with reactive change events.

const DRAFTS_KEY = 'tz_chat_drafts_v1';
const DRAFTS_EVENT = 'tz-drafts-changed';

export type DraftMap = Record<string, string>;

export function loadAllDrafts(): DraftMap {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: DraftMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim().length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadDraft(conversationId: number): string {
  const all = loadAllDrafts();
  return all[String(conversationId)] || '';
}

export function saveDraft(conversationId: number, text: string): void {
  const all = loadAllDrafts();
  const key = String(conversationId);
  if (text.trim().length === 0) {
    if (!(key in all)) return;
    delete all[key];
  } else {
    if (all[key] === text) return;
    all[key] = text;
  }
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(DRAFTS_EVENT));
}

export function saveAllDrafts(next: DraftMap): void {
  const clean: DraftMap = {};
  for (const [k, v] of Object.entries(next)) {
    if (/^\d{1,12}$/.test(k) && typeof v === 'string' && v.trim().length > 0) {
      clean[k] = v.slice(0, 4000);
    }
  }
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(DRAFTS_EVENT));
}

export function mergeSyncedDrafts(remote: DraftMap | undefined | null): DraftMap {
  if (!remote || typeof remote !== 'object') return loadAllDrafts();
  const local = loadAllDrafts();
  const merged: DraftMap = { ...local };
  let changed = false;
  for (const [k, v] of Object.entries(remote)) {
    if (!/^\d{1,12}$/.test(k) || typeof v !== 'string') continue;
    const trimmed = v.slice(0, 4000);
    if (!trimmed.trim()) continue;
    // Keep non-empty active local draft; pull remote draft if local is empty
    if (!(k in merged) || !merged[k].trim()) {
      merged[k] = trimmed;
      changed = true;
    }
  }
  if (changed) {
    try {
      localStorage.setItem(DRAFTS_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(DRAFTS_EVENT));
  }
  return merged;
}

export function clearDraft(conversationId: number): void {
  saveDraft(conversationId, '');
}

export function onDraftsChange(listener: () => void): () => void {
  window.addEventListener(DRAFTS_EVENT, listener);
  return () => window.removeEventListener(DRAFTS_EVENT, listener);
}
