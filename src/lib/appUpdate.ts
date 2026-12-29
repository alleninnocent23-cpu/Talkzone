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
  desktopVersion?: string;
  desktopUrl?: string;
  desktopWinMsiUrl?: string;
  desktopLinuxUrl?: string;
  desktopLinuxDebUrl?: string;
  desktopMacUrl?: string;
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
  isDesktopApp: boolean;
  desktopUrl?: string;
  desktopVersion?: string;
}

export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  const origin = window.location?.origin || '';
  return (
    origin.startsWith('tauri://') ||
    origin === 'http://tauri.localhost' ||
    origin === 'https://tauri.localhost' ||
    '__TAURI_INTERNALS__' in window
  );
}

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function safeHttpsOrHttp(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

function pickDesktopInstallerUrl(feed: {
  desktopUrl?: string;
  desktopWinMsiUrl?: string;
  desktopLinuxUrl?: string;
  desktopLinuxDebUrl?: string;
  desktopMacUrl?: string;
}): string | undefined {
  const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '').toLowerCase();
  if (ua.includes('mac os') || ua.includes('macintosh')) {
    return safeHttpsOrHttp(feed.desktopMacUrl) || safeHttpsOrHttp(feed.desktopUrl);
  }
  if (ua.includes('linux') && !ua.includes('android')) {
    return (
      safeHttpsOrHttp(feed.desktopLinuxUrl) ||
      safeHttpsOrHttp(feed.desktopLinuxDebUrl) ||
      safeHttpsOrHttp(feed.desktopUrl)
    );
  }
  return safeHttpsOrHttp(feed.desktopUrl) || safeHttpsOrHttp(feed.desktopWinMsiUrl);
}

function getBakedDesktopFeedUrl(): string | undefined {
  try {
    const env = import.meta.env as Record<string, string | undefined>;
    return safeHttpsOrHttp(env?.VITE_DESKTOP_UPDATE_URL);
  } catch {
    return undefined;
  }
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
      : '1.0.0';
  } catch {
    return '1.0.0';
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
  const desktopApp = isTauriDesktop();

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
      isDesktopApp: desktopApp,
    };
  }

  let latestVersion = currentVersion;
  let latestBuildId = currentBuildId;
  let apkUrl: string | undefined;
  let desktopVersion: string | undefined;
  let desktopUrl: string | undefined;
  let notes: string[] = [];

  try {
    const res = await fetch(resolveApiUrl('/api/app-version'), {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as Partial<AppVersionManifest>;
      latestVersion = typeof data.version === 'string' && data.version ? data.version : currentVersion;
      latestBuildId = typeof data.buildId === 'string' && data.buildId ? data.buildId : currentBuildId;
      apkUrl = safeHttpsOrHttp(data.apkUrl);
      desktopVersion = typeof data.desktopVersion === 'string' && data.desktopVersion.trim()
        ? data.desktopVersion.trim()
        : undefined;
      desktopUrl = pickDesktopInstallerUrl(data);
      notes = Array.isArray(data.notes)
        ? data.notes.filter((n): n is string => typeof n === 'string' && Boolean(n.trim()))
        : [];
    }
  } catch {
    // desktop feed below can still succeed independently
  }

  if (desktopApp) {
    const feedUrl = getBakedDesktopFeedUrl();
    if (feedUrl) {
      try {
        const feedRes = await fetch(feedUrl, { method: 'GET', cache: 'no-store' });
        if (feedRes.ok) {
          const feed = (await feedRes.json()) as {
            version?: string;
            buildId?: string;
            winUrl?: string;
            winMsiUrl?: string;
            linuxUrl?: string;
            linuxDebUrl?: string;
            macUrl?: string;
            notes?: string[];
          };
          if (typeof feed.version === 'string' && feed.version.trim()) {
            desktopVersion = feed.version.trim();
            latestVersion = feed.version.trim();
          }
          if (typeof feed.buildId === 'string' && feed.buildId.trim()) {
            latestBuildId = feed.buildId.trim();
          }
          const picked = pickDesktopInstallerUrl({
            desktopUrl: feed.winUrl,
            desktopWinMsiUrl: feed.winMsiUrl,
            desktopLinuxUrl: feed.linuxUrl,
            desktopLinuxDebUrl: feed.linuxDebUrl,
            desktopMacUrl: feed.macUrl,
          });
          if (picked) desktopUrl = picked;
          if (Array.isArray(feed.notes) && feed.notes.length > 0) {
            notes = feed.notes.filter((n): n is string => typeof n === 'string' && Boolean(n.trim()));
          }
        }
      } catch {
        // fall back to /api/app-version response
      }
    }

    const newerBinary =
      Boolean(desktopVersion) &&
      compareSemver(desktopVersion!, currentVersion) > 0 &&
      Boolean(desktopUrl);

    if (newerBinary) {
      return {
        updateAvailable: true,
        currentVersion,
        latestVersion: desktopVersion!,
        currentBuildId,
        latestBuildId,
        notes,
        hasWaitingSw,
        isBundledApk: false,
        isDesktopApp: true,
        desktopUrl,
        desktopVersion,
      };
    }

    // For Tauri desktop builds, only prompt when a newer desktop binary version exists
    // (avoid prompting on unrelated web preview server boots).
    return {
      updateAvailable: false,
      currentVersion,
      latestVersion: desktopVersion || currentVersion,
      currentBuildId,
      latestBuildId,
      notes,
      hasWaitingSw,
      isBundledApk: false,
      isDesktopApp: true,
      desktopUrl,
      desktopVersion,
    };
  }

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
      isDesktopApp: false,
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
    isDesktopApp: false,
  };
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

function triggerExternalDownload(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function applyAppUpdate(
  latestBuildId: string,
  onProgress?: (percent: number, label: string) => void,
  opts?: { isBundledApk?: boolean; apkUrl?: string; isDesktopApp?: boolean; desktopUrl?: string }
): Promise<void> {
  if (opts?.isDesktopApp && opts?.desktopUrl) {
    onProgress?.(40, 'Opening latest VibeChat Desktop installer…');
    triggerExternalDownload(opts.desktopUrl);
    markBuildInstalled(latestBuildId);
    onProgress?.(100, 'Run the downloaded installer to finish updating.');
    return;
  }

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
