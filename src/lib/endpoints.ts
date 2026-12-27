// Resolves API and WebSocket URLs for both the web app and the Capacitor Android APK.
// In the browser, requests use the current origin.
// In an Android APK build, VITE_API_BASE_URL or the live VibeChat Cloud Run URL provides
// the default server URL, and users can override it at runtime if needed.

const SERVER_URL_STORAGE_KEY = 'vibechat_server_url';
const LEGACY_BROKEN_HOST = 'vibechatl.ai.studio';
export const DEFAULT_LIVE_SERVER_URL = 'https://chathubapp.ai.studio';
const FALLBACK_SERVER_URLS = [
  DEFAULT_LIVE_SERVER_URL,
  'https://ais-pre-5qnepskpqb7aiklcr6bjwa-110663197264.us-east5.run.app',
];

const rawBuildBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const buildTimeBase =
  rawBuildBase && !rawBuildBase.includes(LEGACY_BROKEN_HOST) ? rawBuildBase : '';

function isNativeAppOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const origin = window.location?.origin || '';
  return (
    origin.startsWith('capacitor://') ||
    origin.startsWith('tauri://') ||
    origin === 'https://tauri.localhost' ||
    origin === 'http://tauri.localhost' ||
    origin === 'https://localhost' ||
    origin === 'http://localhost' ||
    origin === 'file://'
  );
}

function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname === LEGACY_BROKEN_HOST) return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getDefaultApiBaseUrl(): string {
  if (buildTimeBase) return buildTimeBase;
  if (isNativeAppOrigin()) return DEFAULT_LIVE_SERVER_URL;
  return '';
}

export function getApiBaseUrl(): string {
  try {
    const stored = localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (stored) {
      const normalized = normalizeServerUrl(stored);
      if (normalized) return normalized;
      // Clear stale broken host automatically
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage access issues
  }
  return getDefaultApiBaseUrl();
}

export function setCustomApiBaseUrl(rawUrl: string): string {
  const normalized = normalizeServerUrl(rawUrl);
  if (!normalized) {
    throw new Error('Enter a valid URL starting with https:// or http://');
  }
  try {
    localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
  } catch {
    // ignore storage failures
  }
  return normalized;
}

export function clearCustomApiBaseUrl(): void {
  try {
    localStorage.removeItem(SERVER_URL_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function resolveApiUrl(input: string): string {
  if (/^https?:\/\//i.test(input)) return input;
  const path = input.startsWith('/') ? input : `/${input}`;
  const base = getApiBaseUrl();
  if (base) {
    return `${base}${path}`;
  }
  return path;
}

export function resolveMediaUrl(url?: string | null): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('local:') ||
    /^https?:\/\//i.test(trimmed)
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('/api/media/profiles/')) {
    return resolveApiUrl(trimmed);
  }
  return trimmed;
}

export function resolveWsUrl(token: string): string {
  const base = getApiBaseUrl();
  if (base) {
    const wsBase = base.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/ws?token=${encodeURIComponent(token)}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

export async function checkServerHealth(overrideBaseUrl?: string): Promise<{
  ok: boolean;
  status: number;
  url: string;
}> {
  const base = overrideBaseUrl ? normalizeServerUrl(overrideBaseUrl) : getApiBaseUrl();
  if (!base) {
    return { ok: false, status: 0, url: '' };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${base}/api/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, url: base };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { ok: false, status: res.status, url: base };
    }
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return { ok: Boolean(data?.ok), status: res.status, url: base };
  } catch {
    return { ok: false, status: 0, url: base };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function resolveLiveServerBase(): Promise<{
  ok: boolean;
  status: number;
  url: string;
}> {
  const candidates = Array.from(
    new Set([getApiBaseUrl(), buildTimeBase, ...FALLBACK_SERVER_URLS].filter(Boolean))
  );
  let bestError = { ok: false, status: 0, url: candidates[0] || '' };
  for (const candidate of candidates) {
    const result = await checkServerHealth(candidate);
    if (result.ok) {
      if (result.url && result.url !== getApiBaseUrl()) {
        try {
          localStorage.setItem(SERVER_URL_STORAGE_KEY, result.url);
        } catch {
          // ignore
        }
      }
      return result;
    }
    if (result.status > 0 || bestError.status === 0) {
      bestError = result;
    }
  }
  return bestError;
}
