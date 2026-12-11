import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, EyeOff, X } from 'lucide-react';
import { CamouflageView } from './components/CamouflageView';
import { CompanionMobileView } from './components/CompanionMobileView';
import { ContextSetupView } from './components/ContextSetupView';
import { DiagnosticsView } from './components/DiagnosticsView';
import { PhoneSyncView } from './components/PhoneSyncView';
import { SessionHistoryView } from './components/SessionHistoryView';
import { StealthGuideView } from './components/StealthGuideView';
import { StealthHudWorkspace } from './components/StealthHudWorkspace';
import type {
  AnswerCard,
  CopilotProfile,
  RoomPresence,
  SettingsSection,
  StealthConfig,
  TranscriptEntry,
} from './types/copilot';
import { exportSessionNotesMarkdown } from './utils/aiStream';
import {
  clearHudPosition,
  generateRoomCode,
  type HudPosition,
  loadAnswerHistory,
  loadHudPosition,
  loadProfile,
  loadStealthConfig,
  saveAnswerHistory,
  saveHudPosition,
  saveProfile,
  saveStealthConfig,
} from './utils/storage';

interface DocumentPipApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
}

const SETTINGS_TABS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'context', label: 'Context Setup' },
  { id: 'history', label: 'Session History' },
  { id: 'sync', label: 'Phone Sync' },
  { id: 'diagnostics', label: 'Diagnostics & Accuracy' },
  { id: 'stealth', label: 'Stealth Guide' },
];

export default function App() {
  const searchParams = new URLSearchParams(window.location.search);
  const companionRoom = searchParams.get('companion');
  const hudPopupRoom = searchParams.get('hud') === '1' ? searchParams.get('room') : null;

  if (companionRoom) {
    return <CompanionMobileView roomCode={companionRoom} mode="phone" />;
  }

  if (hudPopupRoom) {
    return <CompanionMobileView roomCode={hudPopupRoom} mode="mini-hud" />;
  }

  return <DesktopApp />;
}

function DesktopApp() {
  const isElectron = Boolean(window.gravixElectron?.isElectron);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('context');
  const [isCamouflaged, setIsCamouflaged] = useState(false);

  const [profile, setProfile] = useState<CopilotProfile>(() => loadProfile());
  const [stealthConfig, setStealthConfig] = useState<StealthConfig>(() => loadStealthConfig());
  const [hudPos, setHudPos] = useState<HudPosition | null>(() => loadHudPosition());
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [answers, setAnswers] = useState<AnswerCard[]>(() => loadAnswerHistory());
  const [pendingPastedImage, setPendingPastedImage] = useState<string | null>(null);
  const [presence, setPresence] = useState<RoomPresence>({
    desktopCount: 1,
    companionCount: 0,
    connected: false,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const lastEscTimeRef = useRef<number>(0);
  const commandHandlerRef = useRef<((cmd: string, customPrompt?: string) => void) | null>(null);

  const registerCommandHandler = useCallback(
    (handler: (cmd: string, customPrompt?: string) => void) => {
      commandHandlerRef.current = handler;
    },
    []
  );

  // Sync document title when toggling Panic Camouflage
  useEffect(() => {
    document.title = isCamouflaged
      ? 'Array.prototype.reduce() - JavaScript | MDN'
      : 'Gravix Pulse — Stealth AI Interview & Coding Copilot';
  }, [isCamouflaged]);

  // Global panic hide hotkeys: Ctrl+Shift+H or double-tap Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        if (window.gravixElectron?.isElectron) {
          window.gravixElectron.hideWindow();
        } else {
          setIsCamouflaged((prev) => !prev);
        }
        return;
      }
      if (e.key === 'Escape') {
        const now = Date.now();
        if (now - lastEscTimeRef.current < 380) {
          if (window.gravixElectron?.isElectron) {
            window.gravixElectron.hideWindow();
          } else {
            setIsCamouflaged((prev) => !prev);
          }
          lastEscTimeRef.current = 0;
        } else {
          lastEscTimeRef.current = now;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Keep Ctrl+V strictly for pasting clipboard images/text (never hijacks text paste or screen capture)
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextField =
        Boolean(target) &&
        (target?.tagName === 'INPUT' ||
          target?.tagName === 'TEXTAREA' ||
          Boolean(target?.isContentEditable));
      const clipboard = e.clipboardData;
      if (!clipboard) return;

      let imageFile: File | null = null;
      if (clipboard.items) {
        for (const item of Array.from(clipboard.items)) {
          if (item.type.startsWith('image/')) {
            imageFile = item.getAsFile();
            if (imageFile) break;
          }
        }
      }
      if (!imageFile && clipboard.files) {
        for (const file of Array.from(clipboard.files)) {
          if (file.type.startsWith('image/')) {
            imageFile = file;
            break;
          }
        }
      }
      if (!imageFile) return;

      if (!isTextField) {
        e.preventDefault();
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        if (dataUrl) {
          setPendingPastedImage(dataUrl);
          setIsCamouflaged(false);
          setSettingsOpen(false);
        }
      };
      reader.readAsDataURL(imageFile);
    };
    document.addEventListener('paste', handleGlobalPaste, true);
    return () => document.removeEventListener('paste', handleGlobalPaste, true);
  }, []);

  useEffect(() => {
    saveAnswerHistory(answers);
  }, [answers]);

  // Connect WebSocket room for Phone Sync & Detached HUD
  useEffect(() => {
    let reconnectTimer: number | null = null;
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(
        stealthConfig.sessionRoomCode
      )}&role=desktop`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setPresence((prev) => ({ ...prev, connected: true }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type: string;
            desktopCount?: number;
            companionCount?: number;
            command?: string;
            customPrompt?: string;
          };
          if (msg.type === 'room:init' || msg.type === 'presence:update') {
            setPresence({
              desktopCount: msg.desktopCount ?? 1,
              companionCount: msg.companionCount ?? 0,
              connected: true,
            });
          } else if (msg.type === 'companion:command' && msg.command) {
            commandHandlerRef.current?.(msg.command, msg.customPrompt);
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = () => {
        setPresence((prev) => ({ ...prev, connected: false }));
        if (!unmounted) {
          reconnectTimer = window.setTimeout(connect, 2200);
        }
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [stealthConfig.sessionRoomCode]);

  const sendWs = useCallback((payload: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const handleUpdateProfile = (next: CopilotProfile) => {
    setProfile(next);
    saveProfile(next);
  };

  const handleUpdateStealth = (patch: Partial<StealthConfig>) => {
    setStealthConfig((prev) => {
      const next = { ...prev, ...patch };
      saveStealthConfig(next);
      return next;
    });
  };

  const handleRegenerateRoom = () => {
    handleUpdateStealth({ sessionRoomCode: generateRoomCode() });
  };

  const handleChangeHudPos = useCallback((next: HudPosition | null) => {
    setHudPos(next);
    if (next) {
      saveHudPosition(next);
    } else {
      clearHudPosition();
    }
  }, []);

  const handleAddTranscript = useCallback(
    (entry: TranscriptEntry) => {
      setTranscript((prev) => [...prev, entry].slice(-100));
      sendWs({ type: 'transcript:add', entry });
    },
    [sendWs]
  );

  const handleClearTranscript = useCallback(() => {
    setTranscript([]);
    sendWs({ type: 'transcript:clear' });
  }, [sendWs]);

  const handleStartAnswer = useCallback(
    (card: AnswerCard) => {
      setAnswers((prev) => [card, ...prev].slice(0, 25));
      sendWs({ type: 'answer:start', answer: card });
    },
    [sendWs]
  );

  const handleAppendAnswerChunk = useCallback(
    (answerId: string, delta: string) => {
      setAnswers((prev) =>
        prev.map((a) => (a.id === answerId ? { ...a, markdownContent: a.markdownContent + delta } : a))
      );
      sendWs({ type: 'answer:chunk', answerId, delta });
    },
    [sendWs]
  );

  const handleCompleteAnswer = useCallback(
    (answerId: string, status: AnswerCard['status'], errorMsg?: string) => {
      setAnswers((prev) =>
        prev.map((a) => (a.id === answerId ? { ...a, status, errorMessage: errorMsg } : a))
      );
      sendWs({ type: 'answer:done', answerId, status });
    },
    [sendWs]
  );

  const [floatingHudOpen, setFloatingHudOpen] = useState(false);
  const [hudUrlCopied, setHudUrlCopied] = useState(false);
  const [exportingNotes, setExportingNotes] = useState(false);

  const handleExportSessionNotes = async () => {
    if (exportingNotes) return;
    setExportingNotes(true);
    try {
      await exportSessionNotesMarkdown({ profile, transcript, answers });
    } finally {
      setExportingNotes(false);
    }
  };

  const handleDetachHud = async () => {
    const hudUrl = `${window.location.origin}/?hud=1&room=${encodeURIComponent(
      stealthConfig.sessionRoomCode
    )}`;

    const docPip = (window as unknown as { documentPictureInPicture?: DocumentPipApi })
      .documentPictureInPicture;

    if (docPip) {
      try {
        const pipWindow = await docPip.requestWindow({ width: 440, height: 640 });
        pipWindow.document.body.style.margin = '0';
        pipWindow.document.body.style.background = '#0A0D12';
        const iframe = pipWindow.document.createElement('iframe');
        iframe.src = hudUrl;
        iframe.style.width = '100vw';
        iframe.style.height = '100vh';
        iframe.style.border = 'none';
        pipWindow.document.body.appendChild(iframe);
        return;
      } catch {
        // Fallback to floating mini-HUD overlay
      }
    }

    setFloatingHudOpen((prev) => !prev);
  };

  const handleCopyMiniHudUrl = async () => {
    const hudUrl = `${window.location.origin}/?hud=1&room=${encodeURIComponent(
      stealthConfig.sessionRoomCode
    )}`;
    try {
      await navigator.clipboard.writeText(hudUrl);
      setHudUrlCopied(true);
      setTimeout(() => setHudUrlCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (isCamouflaged) {
    return <CamouflageView onRestore={() => setIsCamouflaged(false)} />;
  }

  return (
    <div
      onMouseMove={(e) => {
        if (!isElectron) return;
        if (e.target === e.currentTarget) {
          window.gravixElectron?.setIgnoreMouseEvents(true, { forward: true });
        }
      }}
      className={`min-h-screen w-full ${isElectron ? 'bg-transparent' : 'bg-[#07090D]'}`}
    >
      {/* Top-Center Pinned & Draggable Floating Command Bar */}
      <StealthHudWorkspace
        profile={profile}
        stealthConfig={stealthConfig}
        presence={presence}
        transcript={transcript}
        answers={answers}
        pendingPastedImage={pendingPastedImage}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((prev) => !prev)}
        onCloseSettings={() => setSettingsOpen(false)}
        onUpdateProfile={handleUpdateProfile}
        onClearPendingPastedImage={() => setPendingPastedImage(null)}
        onUpdateStealth={handleUpdateStealth}
        onAddTranscript={handleAddTranscript}
        onClearTranscript={handleClearTranscript}
        onStartAnswer={handleStartAnswer}
        onAppendAnswerChunk={handleAppendAnswerChunk}
        onCompleteAnswer={handleCompleteAnswer}
        hudPos={hudPos}
        onChangeHudPos={handleChangeHudPos}
        registerCommandHandler={registerCommandHandler}
      />

      {/* Settings & Diagnostics Drawer (Anchored cleanly below the floating HUD bar) */}
      {settingsOpen && (
        <section
          id="gravix-settings-drawer"
          onMouseEnter={() => window.gravixElectron?.setIgnoreMouseEvents(false)}
          style={{
            position: 'fixed',
            top: isElectron
              ? '54px'
              : `${Math.min(Math.max(56, (hudPos?.y ?? 4) + 54), Math.max(56, window.innerHeight - 360))}px`,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 9998,
          }}
          className={`w-[calc(100vw-24px)] ${
            isElectron ? 'max-w-[680px]' : 'max-w-4xl'
          } rounded-[16px] border border-white/10 shadow-[0_18px_50px_rgba(0,0,0,0.68)] overflow-hidden flex flex-col hud-frosted-bar`}
        >
          {/* Settings Top Strip */}
          <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 bg-black/25">
            <nav className="flex items-center gap-4 overflow-x-auto">
              {SETTINGS_TABS.map((tab) => {
                const isActive = settingsSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSettingsSection(tab.id)}
                    className={`text-xs font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'text-white border-indigo-500'
                        : 'text-slate-400 border-transparent hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-3 text-xs shrink-0">
              <div className="hidden sm:flex items-center gap-1.5">
                <span className="text-slate-400">Opacity</span>
                <input
                  type="range"
                  min={0.55}
                  max={0.98}
                  step={0.02}
                  value={stealthConfig.hudOpacity}
                  onChange={(e) => handleUpdateStealth({ hudOpacity: Number(e.target.value) })}
                  className="w-16 accent-indigo-500 cursor-pointer"
                  aria-label="HUD Opacity"
                />
                <span className="font-mono tabular-nums text-slate-300 w-8">
                  {Math.round(stealthConfig.hudOpacity * 100)}%
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleExportSessionNotes()}
                disabled={exportingNotes}
                title="Download Markdown session summary, Q&A log, and key technical terms"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Download className="w-3 h-3" />
                <span>{exportingNotes ? 'Exporting...' : 'Export Notes (.md)'}</span>
              </button>

              {!isElectron && hudPos && (
                <button
                  type="button"
                  onClick={() => handleChangeHudPos(null)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <span>Re-center HUD</span>
                </button>
              )}

              {!isElectron && (
                <button
                  type="button"
                  onClick={() => void handleDetachHud()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-200 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/30 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Detach</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsCamouflaged(true)}
                title="Switch tab to neutral MDN reference (Ctrl+Shift+H)"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-300 hover:text-white border border-white/10 rounded-md cursor-pointer whitespace-nowrap"
              >
                <EyeOff className="w-3 h-3" />
                <span>Camouflage</span>
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Settings Content */}
          <div
            className={`overflow-y-auto ${
              isElectron ? 'max-h-[315px]' : 'max-h-[calc(100vh-140px)]'
            }`}
          >
            {settingsSection === 'context' && (
              <ContextSetupView
                profile={profile}
                onUpdateProfile={handleUpdateProfile}
                onBackToHud={() => setSettingsOpen(false)}
              />
            )}

            {settingsSection === 'history' && (
              <SessionHistoryView
                profile={profile}
                answers={answers}
                transcript={transcript}
                onClearHistory={() => setAnswers([])}
              />
            )}

            {settingsSection === 'sync' && (
              <PhoneSyncView
                roomCode={stealthConfig.sessionRoomCode}
                presence={presence}
                onRegenerateRoom={handleRegenerateRoom}
              />
            )}

            {settingsSection === 'diagnostics' && (
              <DiagnosticsView profile={profile} presence={presence} />
            )}

            {settingsSection === 'stealth' && <StealthGuideView />}
          </div>
        </section>
      )}

      {/* Browser Fallback Floating Mini-HUD Drawer (when Document PiP is unavailable) */}
      {floatingHudOpen && (
        <aside className="fixed bottom-4 right-4 z-50 w-[380px] max-w-[calc(100vw-2rem)] h-[500px] rounded-xl border border-slate-700/90 bg-[#0A0D12]/95 shadow-2xl overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-[#111620]">
            <span className="text-xs font-medium text-slate-200">Floating Mini-HUD</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyMiniHudUrl()}
                className="px-2 py-1 text-[11px] text-indigo-300 hover:text-white border border-slate-700 rounded cursor-pointer whitespace-nowrap"
              >
                {hudUrlCopied ? 'Copied URL' : 'Copy Window URL'}
              </button>
              <button
                type="button"
                onClick={() => setFloatingHudOpen(false)}
                className="px-2 py-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            <CompanionMobileView roomCode={stealthConfig.sessionRoomCode} mode="mini-hud" />
          </div>
        </aside>
      )}
    </div>
  );
}
