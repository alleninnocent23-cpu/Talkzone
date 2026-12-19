// Resolves API and WebSocket URLs for both the web app and the Capacitor Android APK.
// In the browser, requests use the current origin.
// In an Android APK build, set VITE_API_BASE_URL to your deployed TalkZone server URL.

const configuredBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function resolveApiUrl(input: string): string {
  if (/^https?:\/\//i.test(input)) return input;
  const path = input.startsWith('/') ? input : `/${input}`;
  if (configuredBase) {
    return `${configuredBase}${path}`;
  }
  return path;
}

export function resolveWsUrl(token: string): string {
  if (configuredBase) {
    const wsBase = configuredBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/ws?token=${encodeURIComponent(token)}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}
