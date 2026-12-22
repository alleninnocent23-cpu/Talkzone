const LOCKED_EVENT = 'tz-locked-chats-changed';

function storageKey(userId: number): string {
  return `tz_locked_chats_v1_${userId}`;
}

export function loadLockedChatIds(userId?: number): number[] {
  if (!userId || userId <= 0) return [];
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.map(Number).filter((id) => Number.isInteger(id) && id > 0))
    );
  } catch {
    return [];
  }
}

export function saveLockedChatIds(userId: number, ids: number[]): number[] {
  const clean = Array.from(
    new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))
  );
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(clean));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(LOCKED_EVENT));
  return clean;
}

export function onLockedChatsChange(listener: () => void): () => void {
  window.addEventListener(LOCKED_EVENT, listener);
  return () => window.removeEventListener(LOCKED_EVENT, listener);
}
