import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { resolveApiUrl } from './endpoints';

const INSTALLED_BUILD_KEY = 'vibechat_installed_build_v1';
const SHELL_CACHE_NAME = 'vibechat-shell-v5';

export interface AppVersionManifest {
  version: string;
  buildId: string;
  builtAt: string;
  apkUrl?: string;
  notes: string[];
}

export interface UpdateCheckResult {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string;
  currentBuildId: string;
  latestBuildId: string;
  notes: string[];
  hasWaitingSw: boolean;
  isBundledApk: boolean;
  apkUrl?: string;
}

export function isBundledNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (!Capacitor.isNativePlatform()) return false;
  const origin = window.location?.origin || '';
  return (
    origin.startsWith('capacitor://') ||
    origin === 'https://localhost' ||
    origin === 'http://localhost' ||
    origin === 'file://'
  );
}

export function getCurrentVersion(): string {
  try {
    return typeof __VIBECHAT_VERSION__ === 'string' && __VIBECHAT_VERSION__
      ? __VIBECHAT_VERSION__
      : '2.5.0';
  } catch {
    return '2.5.0';
  }
}

export function getCurrentBuildId(): string {
  try {
    return typeof __VIBECHAT_BUILD_ID__ === 'string' && __VIBECHAT_BUILD_ID__
      ? __VIBECHAT_BUILD_ID__
      : 'dev';
  } catch {
    return 'dev';
  }
}

export function getInstalledBuildId(): string {
  const running = getCurrentBuildId();
  try {
    const saved = localStorage.getItem(INSTALLED_BUILD_KEY);
    if (saved) return saved;
    if (running && running !== 'dev') {
      localStorage.setItem(INSTALLED_BUILD_KEY, running);
    }
  } catch {
    // ignore storage limits
  }
  return running;
}

export function markBuildInstalled(buildId: string): void {
  if (!buildId) return;
  try {
    localStorage.setItem(INSTALLED_BUILD_KEY, buildId);
  } catch {
    // ignore
  }
}

export async function registerOfflineServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    // On the very first online visit, cache the active app shell & hashed JS/CSS
    // immediately so every subsequent launch works offline even without reloading first.
    if (
      getCurrentBuildId() !== 'dev' &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      const urls: string[] = [
        '/',
        '/index.html',
        '/manifest.json',
        '/assets/vibechat-logo.jpg',
        '/assets/vibechat-notif-badge.png',
      ];
      try {
        document.querySelectorAll('script[src]').forEach((el) => {
          const src = el.getAttribute('src');
          if (src && src.startsWith('/')) urls.push(src);
        });
        document.querySelectorAll('link[href]').forEach((el) => {
          const rel = (el.getAttribute('rel') || '').toLowerCase();
          const href = el.getAttribute('href');
          if (
            href &&
            href.startsWith('/') &&
            (rel.includes('stylesheet') || rel.includes('modulepreload') || rel.includes('icon'))
          ) {
            urls.push(href);
          }
        });
      } catch {
        // ignore DOM read errors
      }
      void precacheAppShellForOffline(urls);
    }
    return reg;
  } catch {
    return null;
  }
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const currentVersion = getCurrentVersion();
  const currentBuildId = getInstalledBuildId();
  let hasWaitingSw = false;

  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg =
        (await navigator.serviceWorker.getRegistration('/')) ||
        (await navigator.serviceWorker.getRegistration('/sw.js'));
      if (reg) {
        await reg.update().catch(() => {});
        hasWaitingSw = Boolean(reg.waiting);
      }
    } catch {
      // ignore SW errors
    }
  }

  const bundledApk = isBundledNativeApp();

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      updateAvailable: hasWaitingSw,
      currentVersion,
      latestVersion: currentVersion,
      currentBuildId,
      latestBuildId: currentBuildId,
      notes: [],
      hasWaitingSw,
      isBundledApk: bundledApk,
    };
  }

  try {
    const res = await fetch(resolveApiUrl('/api/app-version'), {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error('Version check failed');
    }
    const data = (await res.json()) as Partial<AppVersionManifest>;
    const latestVersion = typeof data.version === 'string' && data.version ? data.version : currentVersion;
    const latestBuildId = typeof data.buildId === 'string' && data.buildId ? data.buildId : currentBuildId;
    const apkUrl = typeof data.apkUrl === 'string' && /^https?:\/\//i.test(data.apkUrl) ? data.apkUrl : undefined;
    const notes = Array.isArray(data.notes)
      ? data.notes.filter((n): n is string => typeof n === 'string' && Boolean(n.trim()))
      : [];

    // Remember the first observed build ID when running dev mode so we don't prompt immediately
    if (currentBuildId === 'dev' && latestBuildId !== 'dev') {
      markBuildInstalled(latestBuildId);
      return {
        updateAvailable: hasWaitingSw,
        currentVersion,
        latestVersion,
        currentBuildId: latestBuildId,
        latestBuildId,
        notes,
        hasWaitingSw,
        isBundledApk: bundledApk,
        apkUrl,
      };
    }

    const buildChanged =
      Boolean(latestBuildId) &&
      Boolean(currentBuildId) &&
      latestBuildId !== currentBuildId;

    return {
      updateAvailable: buildChanged || hasWaitingSw,
      currentVersion,
      latestVersion,
      currentBuildId,
      latestBuildId,
      notes,
      hasWaitingSw,
      isBundledApk: bundledApk,
      apkUrl,
    };
  } catch {
    return {
      updateAvailable: hasWaitingSw,
      currentVersion,
      latestVersion: currentVersion,
      currentBuildId,
      latestBuildId: currentBuildId,
      notes: [],
      hasWaitingSw,
      isBundledApk: bundledApk,
    };
  }
}

async function precacheAppShellForOffline(urls: string[]): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const cache = await caches.open(SHELL_CACHE_NAME);
    const unique = Array.from(new Set(urls.filter(Boolean)));
    await Promise.all(
      unique.map(async (u) => {
        try {
          const res = await fetch(u, { cache: 'reload' });
          if (res && res.ok) {
            await cache.put(u, res.clone());
          }
        } catch {
          // ignore individual asset error
        }
      })
    );
  } catch {
    // ignore Cache Storage errors
  }
}

function extractAssetUrlsFromHtml(html: string): string[] {
  const urls: string[] = ['/', '/index.html', '/manifest.json'];
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script[src]').forEach((el) => {
      const src = el.getAttribute('src');
      if (src && src.startsWith('/')) urls.push(src);
    });
    doc.querySelectorAll('link[href]').forEach((el) => {
      const rel = (el.getAttribute('rel') || '').toLowerCase();
      const href = el.getAttribute('href');
      if (
        href &&
        href.startsWith('/') &&
        (rel.includes('stylesheet') || rel.includes('modulepreload') || rel.includes('icon'))
      ) {
        urls.push(href);
      }
    });
  } catch {
    // ignore parse failure
  }
  return Array.from(new Set(urls));
}

export async function applyAppUpdate(
  latestBuildId: string,
  onProgress?: (percent: number, label: string) => void,
  opts?: { isBundledApk?: boolean; apkUrl?: string }
): Promise<void> {
  if (opts?.isBundledApk && opts?.apkUrl) {
    onProgress?.(40, 'Opening latest VibeChat APK download…');
    try {
      await Browser.open({ url: opts.apkUrl });
    } catch {
      window.location.href = opts.apkUrl;
    }
    markBuildInstalled(latestBuildId);
    onProgress?.(100, 'Install the downloaded APK to finish updating.');
    return;
  }

  onProgress?.(15, 'Keeping chats, media & encryption keys safe…');

  // 1. Download fresh app shell HTML & assets into Cache Storage so the updated app works offline!
  let assetUrls: string[] = ['/', '/index.html', '/manifest.json'];
  try {
    const htmlRes = await fetch('/', { cache: 'reload' });
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      assetUrls = extractAssetUrlsFromHtml(html);
    }
  } catch {
    // continue with core URLs
  }

  onProgress?.(45, 'Downloading update for offline use…');
  await precacheAppShellForOffline(assetUrls);

  // 2. Activate any waiting Service Worker so the new bundle takes over immediately
  onProgress?.(78, 'Activating new version…');
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg =
        (await navigator.serviceWorker.getRegistration('/')) ||
        (await navigator.serviceWorker.getRegistration('/sw.js'));
      if (reg?.waiting) {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
          reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
          window.setTimeout(finish, 1800);
        });
      } else if (reg?.active) {
        reg.active.postMessage({ type: 'PRECACHE_URLS', urls: assetUrls });
      }
    } catch {
      // ignore SW activation errors
    }
  }

  // 3. Record installed build ID (IndexedDB, device media & E2EE keyring are untouched!)
  markBuildInstalled(latestBuildId);
  onProgress?.(100, 'Restarting VibeChat…');

  await new Promise((r) => window.setTimeout(r, 350));
  window.location.reload();
}
