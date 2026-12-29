import { PictureInPicture2 } from 'lucide-react';
import { CompanionMobileView } from './CompanionMobileView';
import type { DrawerTab } from './ControlDrawer';
import type { StealthConfig } from '../types/copilot';

export function DesktopLandingBackdrop({
  isElectron,
  onOpenDrawerTab,
}: {
  isElectron: boolean;
  onOpenDrawerTab: (tab: DrawerTab) => void;
}) {
  if (isElectron) {
    return (
      <h1 className="sr-only">
        Gravix-Pulse — Real-Time AI Meeting, Coding &amp; Mock-Interview Practice Copilot
      </h1>
    );
  }
  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 pt-24 pb-12 text-center select-none">
      <div className="max-w-xl space-y-4">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-100">
          Gravix-Pulse
        </h1>
        <p className="text-sm text-slate-400 leading-relaxed">
          Click <strong className="text-slate-200 font-medium">Mic</strong> in the top Dynamic Island to start listening, press{' '}
          <kbd className="px-1.5 py-0.5 rounded bg-white/8 text-slate-200 text-xs">Ctrl+V</kbd> to analyze copied text or images, or open{' '}
          <strong className="text-slate-200 font-medium">•••</strong> for Settings, JD Gap Analyzer, and FAQ.
        </p>
        <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onOpenDrawerTab('context')}
            className="px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            Open Settings &amp; JD Gap Analyzer
          </button>
          <button
            type="button"
            onClick={() => onOpenDrawerTab('faq')}
            className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white border border-white/10 hover:border-white/20 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            Quick Start &amp; FAQ
          </button>
        </div>
      </div>
    </main>
  );
}

export function PipActiveBanner({ onDock }: { onDock: () => void }) {
  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] w-[92vw] max-w-[520px] rounded-2xl border border-indigo-400/35 bg-[#0c1018]/95 px-4 py-3 shadow-2xl flex items-center justify-between gap-3">
      <div className="min-w-0 flex items-center gap-2.5">
        <PictureInPicture2 className="w-4 h-4 text-indigo-300 shrink-0" />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate">Floating Dynamic Island Active</div>
          <div className="text-[11px] text-slate-400 truncate">
            Tab disguised as &quot;New Tab&quot; · Keep this tab open for live mic capture.
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={onDock}
        className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
      >
        Dock Here
      </button>
    </div>
  );
}

export function FallbackMiniHudDrawer({
  stealthConfig,
  hudUrlCopied,
  onCopyUrl,
  onClose,
}: {
  stealthConfig: StealthConfig;
  hudUrlCopied: boolean;
  onCopyUrl: () => void;
  onClose: () => void;
}) {
  return (
    <aside className="fixed bottom-4 right-4 z-50 w-[380px] max-w-[calc(100vw-2rem)] h-[500px] rounded-xl border border-slate-700/90 bg-[#0A0D12]/95 shadow-2xl overflow-hidden flex flex-col">
      <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-[#111620]">
        <span className="text-xs font-medium text-slate-200">Floating Mini-HUD</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCopyUrl}
            className="px-2 py-1 text-[11px] text-indigo-300 hover:text-white border border-slate-700 rounded cursor-pointer whitespace-nowrap"
          >
            {hudUrlCopied ? 'Copied URL' : 'Copy Window URL'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        <CompanionMobileView
          roomCode={stealthConfig.sessionRoomCode}
          roomToken={stealthConfig.sessionRoomToken}
          mode="mini-hud"
        />
      </div>
    </aside>
  );
}
