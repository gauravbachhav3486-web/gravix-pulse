import { useState } from 'react';
import { Check, Download, Monitor, Shield, Smartphone } from 'lucide-react';

export function StealthGuideView() {
  const [downloaded, setDownloaded] = useState(false);

  const electronMainCode = `// Optional OS-Level Capture-Invisible Wrapper (Windows & macOS)
// 1. npm init -y && npm install electron
// 2. Replace "start": "electron main.js" in package.json and run npm start
const { app, BrowserWindow, globalShortcut } = require('electron');

const APP_URL = '${window.location.origin}';

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 460,
    height: 680,
    alwaysOnTop: true,
    transparent: true,
    frame: false,
    skipTaskbar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });

  // Excludes this window from Zoom, Teams, Meet, and OS screen capture
  win.setContentProtection(true);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadURL(APP_URL);

  globalShortcut.register('CommandOrControl+Shift+H', () => {
    if (win.isVisible()) win.hide();
    else win.show();
  });
});
`;

  const handleDownloadWrapper = () => {
    const blob = new Blob([electronMainCode], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gravix-pulse-stealth-wrapper.js';
    a.click();
    URL.revokeObjectURL(url);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2000);
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
      <div className="border-b border-slate-800/80 pb-6 space-y-1">
        <h1 className="text-2xl font-semibold text-white">Cross-Browser Screen-Share Stealth Guide</h1>
        <p className="text-sm text-slate-400">
          Pick the exact isolation layer that matches your browser and how your interviewer asks you to share your screen.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-xl border border-slate-800 bg-[#111620] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Monitor className="w-4 h-4 text-indigo-400" />
            <span>Tab / Window Share</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Works in Chrome, Edge, Firefox, Safari, and Brave. Click <strong className="text-slate-200">Detach HUD</strong> in the top bar to move the AI overlay into a separate mini window (or always-on-top PiP in Chromium), then share only your LeetCode tab or IDE window.
          </p>
          <div className="text-xs font-mono text-emerald-400 pt-1">
            100% Hidden from Shared Window
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111620] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Smartphone className="w-4 h-4 text-indigo-400" />
            <span>Entire Screen Share</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Because browsers cannot block OS-level full-screen capture, open <strong className="text-slate-200">Phone Sync</strong>, scan the QR code on your phone, and tap <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">Ctrl+Shift+H</kbd> on desktop to switch this tab into neutral reference notes.
          </p>
          <div className="text-xs font-mono text-emerald-400 pt-1">
            Zero Footprint on Shared Display
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111620] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Shield className="w-4 h-4 text-indigo-400" />
            <span>OS Capture Exclusion</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Want a native transparent floating window on Windows/macOS that even Entire Screen share cannot record? Download the 25-line Electron launcher below wrapping this exact web app with <code className="text-indigo-300">setContentProtection(true)</code>.
          </p>
          <div className="text-xs font-mono text-indigo-400 pt-1">
            Optional Desktop Launcher
          </div>
        </div>
      </div>

      {/* Downloadable OS Stealth Launcher */}
      <div className="rounded-xl border border-slate-800 bg-[#111620] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">Optional Native Stealth Launcher (main.js)</h2>
            <p className="text-xs text-slate-400">
              Runs Gravix Pulse inside an OS-excluded always-on-top window invisible to Zoom, Meet, Teams, and OBS.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadWrapper}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {downloaded ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
            <span>{downloaded ? 'Downloaded Script' : 'Download Launcher'}</span>
          </button>
        </div>

        <pre className="p-4 rounded-lg bg-[#07090D] border border-slate-800/90 text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
          <code>{electronMainCode}</code>
        </pre>
      </div>
    </div>
  );
}
