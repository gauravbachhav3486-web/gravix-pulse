import { useState } from 'react';
import { Check, Download, Monitor, Shield, Smartphone } from 'lucide-react';

export function StealthGuideView() {
  const [downloaded, setDownloaded] = useState(false);

  const electronMainCode = `// Optional Always-On-Top Desktop Overlay Launcher (Windows & macOS)
// 1. npm init -y && npm install electron
// 2. Replace "start": "electron main.js" in package.json and run npm start
const { app, BrowserWindow, globalShortcut, session } = require('electron');

const APP_URL = '${window.location.origin}';

app.whenReady().then(() => {
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    callback({ audio: 'loopback' });
  });

  const win = new BrowserWindow({
    width: 700,
    height: 420,
    alwaysOnTop: true,
    transparent: false,
    backgroundColor: '#0c1018',
    frame: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });

  // Excludes overlay from OS screen sharing, recordings, and screenshots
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
    a.download = 'gravix-pulse-desktop-launcher.js';
    a.click();
    URL.revokeObjectURL(url);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2000);
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
      <div className="border-b border-slate-800/80 pb-6 space-y-1">
        <h2 className="text-2xl font-semibold text-white">Overlay, Focus Notes &amp; Workspace Privacy Guide</h2>
        <p className="text-sm text-slate-400">
          Choose the display layout that best fits your mock interview practice, live study session, or collaborative meeting.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-xl border border-slate-800 bg-[#111620] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Monitor className="w-4 h-4 text-indigo-400" />
            <span>Single Window / Tab Share</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Works in Chrome, Edge, Firefox, Safari, and Brave. Click <strong className="text-slate-200">Float HUD</strong> in the top bar to float Gravix-Pulse above your coding editor or practice video in always-on-top PiP mode.
          </p>
          <div className="text-xs font-mono text-emerald-400 pt-1">
            Clean Workspace Layout
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111620] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Smartphone className="w-4 h-4 text-indigo-400" />
            <span>Second-Screen Companion</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Prefer a clutter-free desktop while presenting? Open <strong className="text-slate-200">Phone Sync</strong>, scan the QR code on your phone, and press <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">Ctrl+Shift+H</kbd> to switch desktop to Focus Notes.
          </p>
          <div className="text-xs font-mono text-emerald-400 pt-1">
            Dual-Screen Teleprompter
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111620] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Shield className="w-4 h-4 text-indigo-400" />
            <span>Always-On-Top Desktop App</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Want a floating desktop window on Windows or macOS with global hotkeys? Use our Electron launcher below to pin Gravix-Pulse right beneath your webcam for natural eye contact during mock interviews.
          </p>
          <div className="text-xs font-mono text-indigo-400 pt-1">
            Optional Desktop Launcher
          </div>
        </div>
      </div>

      {/* Downloadable Desktop Overlay Launcher */}
      <div className="rounded-xl border border-slate-800 bg-[#111620] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-white">Optional Desktop Overlay Launcher (main.js)</h3>
            <p className="text-xs text-slate-400">
              Runs Gravix-Pulse inside an always-on-top protected window with silent audio-only loopback and OS screenshot exclusion.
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
