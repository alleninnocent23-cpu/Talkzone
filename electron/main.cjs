'use strict';

const { app, BrowserWindow, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const bundledConfig = (() => {
  try {
    const cfgPath = path.join(__dirname, 'app-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && typeof parsed.serverUrl === 'string' && /^https?:\/\//i.test(parsed.serverUrl)) {
        return parsed.serverUrl.trim();
      }
    }
  } catch {
    // ignore malformed optional config
  }
  return '';
})();

const DEFAULT_APP_URL =
  process.env.VIBECHAT_DESKTOP_URL ||
  bundledConfig ||
  'https://ais-pre-5qnepskpqb7aiklcr6bjwa-110663197264.us-east5.run.app';

let mainWindow = null;

const allowedOrigin = (() => {
  try {
    return new URL(DEFAULT_APP_URL).origin;
  } catch {
    return '';
  }
})();

function isAppOrigin(rawUrl) {
  if (!rawUrl || !allowedOrigin) return false;
  try {
    return new URL(rawUrl).origin === allowedOrigin;
  } catch {
    return false;
  }
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function resolveWindowIcon() {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(__dirname, 'icon.ico'),
          path.join(__dirname, 'icon.png'),
          path.join(__dirname, '..', 'public', 'assets', 'vibechat-logo.jpg'),
        ]
      : [
          path.join(__dirname, 'icon.png'),
          path.join(__dirname, '..', 'public', 'assets', 'vibechat-logo.jpg'),
        ];
  return candidates.find((p) => fs.existsSync(p));
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 380,
    minHeight: 600,
    backgroundColor: '#050505',
    title: 'VibeChat',
    autoHideMenuBar: true,
    icon: resolveWindowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppOrigin(url)) {
      return { action: 'allow' };
    }
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('file://') && !isAppOrigin(targetUrl)) {
      event.preventDefault();
      if (isSafeExternalUrl(targetUrl)) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  const localDistIndex = path.join(__dirname, '..', 'dist', 'index.html');
  if (process.env.VIBECHAT_USE_LOCAL_DIST === '1' && fs.existsSync(localDistIndex)) {
    void win.loadFile(localDistIndex);
  } else {
    void win.loadURL(DEFAULT_APP_URL);
  }

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    const allowedPermissions = new Set([
      'media',
      'mediaKeySystem',
      'notifications',
      'audioCapture',
      'videoCapture',
      'fullscreen',
      'clipboard-read',
      'clipboard-sanitized-write',
    ]);

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const requestingUrl = (details && details.requestingUrl) || webContents.getURL() || '';
      const trusted = requestingUrl.startsWith('file://') || isAppOrigin(requestingUrl);
      callback(trusted && allowedPermissions.has(permission));
    });

    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
