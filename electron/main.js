import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, session } from 'electron';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SERVER_PORT = 3000;
const APP_URL = `http://localhost:${SERVER_PORT}`;

let mainWindow = null;
let backendServer = null;
let liveModeActive = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
      mainWindow.focus();
      mainWindow.setContentProtection(true);
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
  });
}

function checkServerReady(timeoutMs = 500) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${SERVER_PORT}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

async function waitForServer(retries = 30, delayMs = 250) {
  for (let i = 0; i < retries; i += 1) {
    if (await checkServerReady(400)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return false;
}

async function ensureBackendServer() {
  if (await checkServerReady(400)) {
    return;
  }

  const appRoot = app.getAppPath();
  const distDir = path.resolve(appRoot, 'dist');
  const bundledServerPath = path.resolve(__dirname, 'server.mjs');

  process.env.PORT = String(SERVER_PORT);
  process.env.GRAVIX_ELECTRON_MANAGED = '1';

  if (fs.existsSync(distDir)) {
    process.env.NODE_ENV = 'production';
    process.env.GRAVIX_DIST_DIR = distDir;
  }

  if (fs.existsSync(bundledServerPath)) {
    const serverMod = await import(pathToFileURL(bundledServerPath).href);
    if (typeof serverMod.startServer === 'function') {
      backendServer = await serverMod.startServer();
    }
  } else {
    throw new Error(
      'Compiled backend server (electron/server.mjs) not found. Run "npm run build:electron" first.'
    );
  }

  await waitForServer();
}

function createOverlayWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = 700;
  const winHeight = 420;
  const x = Math.round((width - winWidth) / 2);
  const y = 0;

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x,
    y,
    minWidth: 520,
    minHeight: 60,
    frame: false,
    transparent: false,
    alwaysOnTop: true,
    backgroundColor: '#0c1018',
    hasShadow: false,
    webPreferences: {
      preload: path.resolve(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  // Keep the overlay completely invisible during screen sharing on Meet, Zoom, and Teams// mainWindow.setContentProtection(true);
  mainWindow.setOpacity(1);

  //mainWindow.setContentProtection(true);
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  mainWindow.loadURL(APP_URL);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function captureEntireScreenDataUrl() {
  const shouldBlinkWindow = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  if (shouldBlinkWindow) {
    mainWindow.setOpacity(0);
    await new Promise((r) => setTimeout(r, 100));
  }

  try {
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.size;
    const scaleFactor = primaryDisplay.scaleFactor || 1;
    const fullW = Math.round(width * scaleFactor);
    const fullH = Math.round(height * scaleFactor);
    const scale = Math.min(1, 1440 / Math.max(1, fullW));
    const thumbWidth = Math.max(640, Math.round(fullW * scale));
    const thumbHeight = Math.max(360, Math.round(fullH * scale));

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: thumbWidth, height: thumbHeight },
    });

    if (!sources || sources.length === 0) {
      return null;
    }

    const targetSource =
      sources.find((src) => src.display_id === String(primaryDisplay.id)) || sources[0];

    if (!targetSource || targetSource.thumbnail.isEmpty()) {
      return null;
    }

    const jpegBuffer = targetSource.thumbnail.toJPEG(86);
    return `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`;
  } finally {
    if (shouldBlinkWindow && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(1);
    }
  }
}

function syncAltSShortcut() {
  if (liveModeActive) {
    if (!globalShortcut.isRegistered('Alt+S')) {
      globalShortcut.register('Alt+S', async () => {
        if (!liveModeActive || !mainWindow || mainWindow.isDestroyed()) return;
        try {
          const dataUrl = await captureEntireScreenDataUrl();
          if (!dataUrl || !mainWindow || mainWindow.isDestroyed()) return;
          if (!mainWindow.isVisible()) {
            mainWindow.showInactive();
          }
          mainWindow.webContents.send('gravix:screen-captured', dataUrl);
        } catch (err) {
          console.error('Alt+S silent screen capture failed:', err);
        }
      });
    }
  } else if (globalShortcut.isRegistered('Alt+S')) {
    globalShortcut.unregister('Alt+S');
  }
}

ipcMain.on('gravix:set-ignore-mouse', (_event, ignore, options) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setIgnoreMouseEvents(Boolean(ignore), options || { forward: true });
  }
});

ipcMain.on('gravix:hide-window', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
});

ipcMain.on('gravix:show-window', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    mainWindow.setContentProtection(true);
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }
});

ipcMain.on('gravix:set-live-mode', (_event, active) => {
  liveModeActive = Boolean(active);
  syncAltSShortcut();
});

ipcMain.handle('gravix:capture-screen', async () => {
  try {
    return await captureEntireScreenDataUrl();
  } catch {
    return null;
  }
});

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = ['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  if (typeof session.defaultSession.setDisplayMediaRequestHandler === 'function') {
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        callback({ video: sources[0], audio: 'loopback' });
      } catch {
        callback({});
      }
    });
  }

  try {
    await ensureBackendServer();
  } catch (err) {
    console.error('Failed to launch Gravix Pulse backend server:', err);
  }

  createOverlayWindow();

  const registered = globalShortcut.register('CommandOrControl+Shift+H', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
      mainWindow.focus();
      mainWindow.setContentProtection(true);
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
    }
  });

  if (!registered) {
    console.warn('Failed to register global shortcut Ctrl+Shift+H');
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createOverlayWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (backendServer && typeof backendServer.close === 'function') {
    backendServer.close();
  }
});
