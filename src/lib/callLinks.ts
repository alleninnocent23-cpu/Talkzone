import { DEFAULT_LIVE_SERVER_URL, getApiBaseUrl } from './endpoints';

export interface ParsedCallLink {
  conversationId: number;
  isVideo: boolean;
  name: string;
}

export function buildCallLink(
  conversationId: number,
  isVideo: boolean,
  name: string
): string {
  const configured = getApiBaseUrl();
  const winOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const isLocalShell =
    !winOrigin ||
    winOrigin.startsWith('capacitor://') ||
    /^https?:\/\/localhost(?::\d+)?$/i.test(winOrigin);
  const origin = configured || (!isLocalShell ? winOrigin : DEFAULT_LIVE_SERVER_URL);
  const params = new URLSearchParams({
    joinCall: String(conversationId),
    mode: isVideo ? 'video' : 'voice',
    name: name.trim() || 'Group call',
  });
  return `${origin}/?${params.toString()}`;
}

export function parseCallLink(text?: string | null): ParsedCallLink | null {
  if (!text) return null;
  const match = text.match(
    /(?:https?:\/\/[^\s]*|vibechat:\/\/[^\s]*)\?[^\s]*\bjoinCall=(\d+)[^\s]*/i
  );
  const rawUrl = match ? match[0] : null;
  if (!rawUrl) {
    // Also accept bare query strings when reading window.location.search
    if (!/\bjoinCall=(\d+)/i.test(text)) return null;
    try {
      const params = new URLSearchParams(text.startsWith('?') ? text : `?${text}`);
      const convId = Number(params.get('joinCall'));
      if (!Number.isInteger(convId) || convId <= 0) return null;
      return {
        conversationId: convId,
        isVideo: params.get('mode') !== 'voice',
        name: (params.get('name') || 'Group call').slice(0, 80),
      };
    } catch {
      return null;
    }
  }
  try {
    const u = new URL(rawUrl);
    const convId = Number(u.searchParams.get('joinCall'));
    if (!Number.isInteger(convId) || convId <= 0) return null;
    return {
      conversationId: convId,
      isVideo: u.searchParams.get('mode') !== 'voice',
      name: (u.searchParams.get('name') || 'Group call').slice(0, 80),
    };
  } catch {
    return null;
  }
}
