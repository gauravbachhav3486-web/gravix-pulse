import { app, BrowserWindow, globalShortcut, ipcMain, screen, session } from 'electron';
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

  // Exclude the overlay window from OS screen sharing, recordings, and screenshots
  mainWindow.setContentProtection(true);
  mainWindow.setOpacity(1);
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  mainWindow.loadURL(APP_URL);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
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

let contentProtectionEnabled = true;

ipcMain.on('gravix:show-window', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    mainWindow.setContentProtection(contentProtectionEnabled);
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }
});

ipcMain.handle('gravix:toggle-content-protection', (_event, enabled) => {
  contentProtectionEnabled =
    typeof enabled === 'boolean' ? enabled : !contentProtectionEnabled;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setContentProtection(contentProtectionEnabled);
  }
  return contentProtectionEnabled;
});

const LOCAL_OLLAMA_HOST = '127.0.0.1';
const LOCAL_OLLAMA_PORT = 11434;
const activeOllamaRequests = new Map();

function normalizeSafeOllamaPort(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return { hostname: LOCAL_OLLAMA_HOST, port: LOCAL_OLLAMA_PORT };
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Only http://127.0.0.1:11434 or http://localhost:11434 is allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'http:' || (host !== '127.0.0.1' && host !== 'localhost') || parsed.port !== '11434') {
    throw new Error('Only http://127.0.0.1:11434 or http://localhost:11434 is allowed.');
  }
  return { hostname: LOCAL_OLLAMA_HOST, port: LOCAL_OLLAMA_PORT };
}

ipcMain.handle('ollama:listModels', async (_event, rawUrl, timeoutMs = 1500) => {
  const { hostname, port } = normalizeSafeOllamaPort(rawUrl);
  const clampedTimeout = Math.max(400, Math.min(8000, Number(timeoutMs) || 1500));

  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname,
        port,
        path: '/api/tags',
        timeout: clampedTimeout,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            resolve({ ok: false, models: [], error: `HTTP ${res.statusCode}` });
            return;
          }
          try {
            const parsed = JSON.parse(body);
            const names = Array.isArray(parsed?.models)
              ? parsed.models
                  .map((m) => (m?.name || m?.model || '').trim())
                  .filter(Boolean)
              : [];
            resolve({ ok: true, models: Array.from(new Set(names)) });
          } catch {
            resolve({ ok: false, models: [], error: 'Invalid JSON response from Ollama' });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, models: [], error: 'Connection timed out' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, models: [], error: err.message || 'Could not reach Ollama' });
    });
  });
});

ipcMain.on('ollama:abortStream', (_event, requestId) => {
  if (typeof requestId !== 'string') return;
  const req = activeOllamaRequests.get(requestId);
  if (req) {
    activeOllamaRequests.delete(requestId);
    try {
      req.destroy();
    } catch {
      // Ignore destroy errors
    }
  }
});

ipcMain.handle('ollama:chatStream', async (event, payload) => {
  const sender = event.sender;
  const requestId = typeof payload?.requestId === 'string' ? payload.requestId : `ol_${Date.now()}`;
  const model = typeof payload?.model === 'string' && payload.model.trim() ? payload.model.trim() : 'qwen2.5-coder:7b';
  const messages = Array.isArray(payload?.messages) ? payload.messages : [];
  const stream = payload?.stream !== false;
  const format = payload?.format === 'json' ? 'json' : undefined;

  let target;
  try {
    target = normalizeSafeOllamaPort(payload?.baseUrl);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  const bodyObj = { model, messages, stream };
  if (format) bodyObj.format = format;
  const postData = JSON.stringify(bodyObj);

  const sendChunk = (msg) => {
    if (!sender.isDestroyed()) {
      sender.send('ollama:chatChunk', { requestId, ...msg });
    }
  };

  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: '/api/chat',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
        },
        timeout: stream ? 60000 : 45000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          let errBody = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            errBody += chunk;
          });
          res.on('end', () => {
            activeOllamaRequests.delete(requestId);
            const errorMsg = `Ollama HTTP ${res.statusCode}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`;
            if (stream) sendChunk({ error: errorMsg, done: true });
            resolve({ ok: false, error: errorMsg });
          });
          return;
        }

        res.setEncoding('utf8');
        if (!stream) {
          let raw = '';
          res.on('data', (chunk) => {
            raw += chunk;
          });
          res.on('end', () => {
            activeOllamaRequests.delete(requestId);
            try {
              const json = JSON.parse(raw);
              const content = json?.message?.content ?? json?.response ?? '';
              resolve({ ok: true, content });
            } catch {
              resolve({ ok: false, error: 'Invalid JSON response from Ollama' });
            }
          });
          return;
        }

        let buffer = '';
        res.on('data', (chunk) => {
          buffer += chunk;
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const parsed = JSON.parse(trimmed);
              if (parsed.error) {
                sendChunk({ error: String(parsed.error), done: true });
                activeOllamaRequests.delete(requestId);
                resolve({ ok: false, error: String(parsed.error) });
                return;
              }
              const delta = parsed?.message?.content ?? parsed?.response ?? '';
              if (delta) sendChunk({ delta });
              if (parsed.done) {
                sendChunk({ done: true });
                activeOllamaRequests.delete(requestId);
                resolve({ ok: true });
                return;
              }
            } catch {
              // Ignore incomplete fragment
            }
          }
        });

        res.on('end', () => {
          if (buffer.trim()) {
            try {
              const parsed = JSON.parse(buffer.trim());
              const delta = parsed?.message?.content ?? parsed?.response ?? '';
              if (delta) sendChunk({ delta });
            } catch {
              // Ignore trailing fragment
            }
          }
          if (activeOllamaRequests.has(requestId)) {
            activeOllamaRequests.delete(requestId);
            sendChunk({ done: true });
          }
          resolve({ ok: true });
        });
      }
    );

    activeOllamaRequests.set(requestId, req);

    req.on('timeout', () => {
      if (!activeOllamaRequests.has(requestId)) return;
      activeOllamaRequests.delete(requestId);
      req.destroy();
      const errorMsg = 'Local Ollama request timed out.';
      if (stream) sendChunk({ error: errorMsg, done: true });
      resolve({ ok: false, error: errorMsg });
    });

    req.on('error', (err) => {
      if (!activeOllamaRequests.has(requestId)) {
        // Request was intentionally aborted by client
        resolve({ ok: false, aborted: true });
        return;
      }
      activeOllamaRequests.delete(requestId);
      const errorMsg = err.message || 'Could not reach local Ollama.';
      if (stream) sendChunk({ error: errorMsg, done: true });
      resolve({ ok: false, error: errorMsg });
    });

    req.write(postData);
    req.end();
  });
});

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = ['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  // Silently attach system loopback audio without any screen picker or video frames
  if (typeof session.defaultSession.setDisplayMediaRequestHandler === 'function') {
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      try {
        callback({ audio: 'loopback' });
      } catch {
        callback({});
      }
    });
  }

  try {
    await ensureBackendServer();
  } catch (err) {
    console.error('Failed to launch Gravix-Pulse backend server:', err);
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
