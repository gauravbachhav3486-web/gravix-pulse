import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, ExternalLink, EyeOff, PictureInPicture2, X } from 'lucide-react';
import { CamouflageView } from './components/CamouflageView';
import { CompanionMobileView } from './components/CompanionMobileView';
import { ContextSetupView } from './components/ContextSetupView';
import { DiagnosticsView } from './components/DiagnosticsView';
import { PhoneSyncView } from './components/PhoneSyncView';
import { QuickStartFaqModal } from './components/QuickStartFaqModal';
import { SessionHistoryView } from './components/SessionHistoryView';
import { StealthGuideView } from './components/StealthGuideView';
import { StealthHudWorkspace } from './components/StealthHudWorkspace';
import type {
  AnswerCard,
  CopilotProfile,
  RatingRoleTag,
  RatingsSummary,
  RoomPresence,
  SettingsSection,
  StealthConfig,
  TranscriptEntry,
} from './types/copilot';
import { DEFAULT_RATINGS_SUMMARY, fetchRatings } from './utils/ratingsApi';
import { exportSessionNotesMarkdown } from './utils/aiStream';
import {
  clearHudPosition,
  generateRoomCode,
  generateRoomToken,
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
  { id: 'stealth', label: 'Overlay & Privacy' },
];

export default function App() {
  const searchParams = new URLSearchParams(window.location.search);
  const companionRoom = searchParams.get('companion');
  const hudPopupRoom = searchParams.get('hud') === '1' ? searchParams.get('room') : null;
  const urlRoomToken = searchParams.get('token') || '';

  if (companionRoom) {
    return <CompanionMobileView roomCode={companionRoom} roomToken={urlRoomToken} mode="phone" />;
  }

  if (hudPopupRoom) {
    return <CompanionMobileView roomCode={hudPopupRoom} roomToken={urlRoomToken} mode="mini-hud" />;
  }

  return <DesktopApp />;
}

function DesktopApp() {
  const isElectron = Boolean(window.gravixElectron?.isElectron);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('context');
  const [helpOpen, setHelpOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gravix_pulse_onboarded') !== 'true';
    } catch {
      return false;
    }
  });
  const [isCamouflaged, setIsCamouflaged] = useState(false);

  const [profile, setProfile] = useState<CopilotProfile>(() => loadProfile());
  const [stealthConfig, setStealthConfig] = useState<StealthConfig>(() => loadStealthConfig());
  const [hudPos, setHudPos] = useState<HudPosition | null>(() => loadHudPosition());
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [answers, setAnswers] = useState<AnswerCard[]>(() => loadAnswerHistory());
  const [pendingPastedImage, setPendingPastedImage] = useState<string | null>(null);
  const [ratingsSummary, setRatingsSummary] = useState<RatingsSummary>(DEFAULT_RATINGS_SUMMARY);
  const [presence, setPresence] = useState<RoomPresence>({
    desktopCount: 1,
    companionCount: 0,
    connected: false,
  });

  useEffect(() => {
    let cancelled = false;
    fetchRatings()
      .then((data) => {
        if (!cancelled) setRatingsSummary(data);
      })
      .catch(() => {
        // Keep seeded fallback summary if offline/unreachable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const wsRef = useRef<WebSocket | null>(null);
  const lastEscTimeRef = useRef<number>(0);
  const commandHandlerRef = useRef<((cmd: string, customPrompt?: string) => void) | null>(null);

  const registerCommandHandler = useCallback(
    (handler: (cmd: string, customPrompt?: string) => void) => {
      commandHandlerRef.current = handler;
    },
    []
  );

  // Sync document title when toggling Focus Notes
  useEffect(() => {
    document.title = isCamouflaged
      ? 'Focus Notes — Gravix-Pulse'
      : 'Gravix-Pulse — Real-Time AI Copilot';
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
          setHelpOpen(false);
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
      )}&token=${encodeURIComponent(stealthConfig.sessionRoomToken)}&role=desktop`;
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

      ws.onclose = (ev) => {
        setPresence((prev) => ({ ...prev, connected: false }));
        if (ev.code === 4401 || ev.code === 4403) {
          // Rotate room credentials cleanly if a collision or stale token occurred
          const nextRoom = generateRoomCode();
          const nextToken = generateRoomToken();
          setStealthConfig((prev) => {
            const next = { ...prev, sessionRoomCode: nextRoom, sessionRoomToken: nextToken };
            saveStealthConfig(next);
            return next;
          });
          return;
        }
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
  }, [stealthConfig.sessionRoomCode, stealthConfig.sessionRoomToken]);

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
    handleUpdateStealth({
      sessionRoomCode: generateRoomCode(),
      sessionRoomToken: generateRoomToken(),
    });
  };

  const handleDismissHelp = useCallback(() => {
    try {
      localStorage.setItem('gravix_pulse_onboarded', 'true');
    } catch {
      // Ignore storage quota errors
    }
    setHelpOpen(false);
  }, []);

  const handleOpenSettingsFromHelp = useCallback(() => {
    try {
      localStorage.setItem('gravix_pulse_onboarded', 'true');
    } catch {
      // Ignore storage quota errors
    }
    setHelpOpen(false);
    setSettingsSection('context');
    setSettingsOpen(true);
  }, []);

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
  const [pipMountNode, setPipMountNode] = useState<HTMLElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const popupWindowRef = useRef<Window | null>(null);

  const closePipOverlay = useCallback(() => {
    try {
      pipWindowRef.current?.close();
    } catch {
      // Ignore close error
    }
    pipWindowRef.current = null;
    setPipMountNode(null);
  }, []);

  useEffect(() => {
    return () => {
      try {
        pipWindowRef.current?.close();
      } catch {
        // Ignore cleanup error
      }
    };
  }, []);

  const openPopOutOverlay = useCallback(
    async (options?: {
      allowToggleClose?: boolean;
      useInAppDrawerFallback?: boolean;
    }): Promise<{ opened: boolean; mode: 'pip' | 'popup' | 'closed' | 'blocked' }> => {
      const { allowToggleClose = false, useInAppDrawerFallback = false } = options ?? {};

      if (pipWindowRef.current && !pipWindowRef.current.closed && pipMountNode) {
        if (allowToggleClose) {
          closePipOverlay();
          return { opened: false, mode: 'closed' };
        }
        try {
          pipWindowRef.current.focus();
        } catch {
          // Ignore focus restriction
        }
        return { opened: true, mode: 'pip' };
      }

      const hudUrl = `${window.location.origin}/?hud=1&room=${encodeURIComponent(
        stealthConfig.sessionRoomCode
      )}&token=${encodeURIComponent(stealthConfig.sessionRoomToken)}`;

      const docPip = (window as unknown as { documentPictureInPicture?: DocumentPipApi })
        .documentPictureInPicture;

      if (docPip) {
        try {
          const pipWindow = await docPip.requestWindow({ width: 680, height: 320 });

          // Copy stylesheets & theme setup so Tailwind / frosted HUD styles render identically
          pipWindow.document.title = 'Gravix-Pulse — Live Overlay';
          pipWindow.document.documentElement.className = document.documentElement.className;

          Array.from(document.head.querySelectorAll('style, link[rel="stylesheet"]')).forEach(
            (node) => {
              pipWindow.document.head.appendChild(node.cloneNode(true));
            }
          );

          pipWindow.document.body.style.margin = '0';
          pipWindow.document.body.style.padding = '0';
          pipWindow.document.body.style.background = '#07090D';
          pipWindow.document.body.style.color = '#e2e8f0';
          pipWindow.document.body.style.overflowX = 'hidden';

          try {
            const left = Math.max(0, Math.round((window.screen.availWidth - 680) / 2));
            pipWindow.moveTo(left, 16);
          } catch {
            // Browser may lock PiP initial coordinates
          }

          const mountEl = pipWindow.document.createElement('div');
          mountEl.id = 'gravix-pip-root';
          mountEl.style.width = '100%';
          mountEl.style.minHeight = '100vh';
          pipWindow.document.body.appendChild(mountEl);

          pipWindowRef.current = pipWindow;
          setPipMountNode(mountEl);

          pipWindow.addEventListener(
            'pagehide',
            () => {
              pipWindowRef.current = null;
              setPipMountNode(null);
            },
            { once: true }
          );

          return { opened: true, mode: 'pip' };
        } catch {
          // Fall through to window.open popup fallback
        }
      }

      try {
        const left = Math.max(0, Math.round((window.screen.availWidth - 680) / 2));
        const popup = window.open(
          hudUrl,
          'gravix_pulse_overlay',
          `popup=yes,width=680,height=320,left=${left},top=16,resizable=yes,scrollbars=yes`
        );
        if (popup) {
          popupWindowRef.current = popup;
          try {
            popup.focus();
          } catch {
            // Ignore focus error
          }
          return { opened: true, mode: 'popup' };
        }
      } catch {
        // Popup blocked or disallowed
      }

      if (useInAppDrawerFallback) {
        setFloatingHudOpen((prev) => !prev);
      }
      return { opened: false, mode: 'blocked' };
    },
    [closePipOverlay, pipMountNode, stealthConfig.sessionRoomCode, stealthConfig.sessionRoomToken]
  );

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
    await openPopOutOverlay({ allowToggleClose: true, useInAppDrawerFallback: true });
  };

  const handleCopyMiniHudUrl = async () => {
    const hudUrl = `${window.location.origin}/?hud=1&room=${encodeURIComponent(
      stealthConfig.sessionRoomCode
    )}&token=${encodeURIComponent(stealthConfig.sessionRoomToken)}`;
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
      {isElectron ? (
        <h1 className="sr-only">
          Gravix-Pulse — Real-Time AI Meeting, Coding &amp; Mock-Interview Practice Copilot
        </h1>
      ) : (
        <main className="min-h-screen flex flex-col items-center justify-center px-6 pt-28 pb-12 text-center pointer-events-none select-none">
          <div className="max-w-2xl space-y-3">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-100">
              Gravix-Pulse — Real-Time AI Meeting, Coding &amp; Mock-Interview Practice Copilot
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              Webcam-aligned teleprompter, multilingual speech transcription, screen-snapshot analysis, local Ollama or Gemini streaming, and second-screen companion sync.
            </p>
          </div>
        </main>
      )}
      {/* Top-Center Pinned & Draggable Floating Command Bar (or Portaled into Always-On-Top Document PiP) */}
      {(() => {
        const hudElement = (
          <StealthHudWorkspace
            profile={profile}
            stealthConfig={stealthConfig}
            presence={presence}
            transcript={transcript}
            answers={answers}
            pendingPastedImage={pendingPastedImage}
            settingsOpen={settingsOpen}
            helpOpen={helpOpen}
            onToggleSettings={() => {
              if (pipMountNode) closePipOverlay();
              setSettingsOpen((prev) => !prev);
            }}
            onCloseSettings={() => setSettingsOpen(false)}
            onToggleHelp={() => {
              if (pipMountNode) closePipOverlay();
              setHelpOpen((prev) => !prev);
            }}
            onCloseHelp={() => setHelpOpen(false)}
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
            ratingsSummary={ratingsSummary}
            onUpdateRatingsSummary={setRatingsSummary}
            isPoppedOut={Boolean(pipMountNode)}
            pipWindow={pipWindowRef.current}
            onTogglePopOut={() => openPopOutOverlay({ allowToggleClose: true })}
            onAutoOpenPopOut={() => openPopOutOverlay({ allowToggleClose: false })}
          />
        );

        if (pipMountNode) {
          return (
            <>
              {createPortal(hudElement, pipMountNode)}
              <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] w-[92vw] max-w-[560px] rounded-2xl border border-indigo-400/35 bg-[#0c1018]/95 px-4 py-3 shadow-2xl flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-2.5">
                  <PictureInPicture2 className="w-4 h-4 text-indigo-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      Gravix-Pulse is floating in Always-On-Top Overlay
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      Keep this tab open so live audio capture continues in the background.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closePipOverlay}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Dock Here
                </button>
              </div>
            </>
          );
        }

        return hudElement;
      })()}

      {/* Settings & Diagnostics Drawer (Anchored cleanly below the floating HUD bar) */}
      {settingsOpen && (
        <section
          id="gravix-settings-drawer"
          onMouseEnter={() => window.gravixElectron?.setIgnoreMouseEvents(false)}
          style={{
            position: 'fixed',
            top: isElectron
              ? '54px'
              : `${Math.min(
                  Math.max(
                    window.innerWidth < 768 ? 94 : 56,
                    (hudPos?.y ?? 4) + (window.innerWidth < 768 ? 92 : 54)
                  ),
                  Math.max(94, window.innerHeight - 320)
                )}px`,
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
                title="Switch tab to Focus Notes view (Ctrl+Shift+H)"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-300 hover:text-white border border-white/10 rounded-md cursor-pointer whitespace-nowrap"
              >
                <EyeOff className="w-3 h-3" />
                <span>Focus Notes</span>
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
                roomToken={stealthConfig.sessionRoomToken}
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

      {/* Quick Start & Searchable 7-Question FAQ Modal */}
      {helpOpen && !settingsOpen && (
        <QuickStartFaqModal
          isElectron={isElectron}
          topOffsetPx={
            isElectron
              ? 54
              : Math.min(
                  Math.max(
                    window.innerWidth < 768 ? 94 : 56,
                    (hudPos?.y ?? 4) + (window.innerWidth < 768 ? 92 : 54)
                  ),
                  Math.max(94, window.innerHeight - 320)
                )
          }
          onDismiss={handleDismissHelp}
          onOpenSettings={handleOpenSettingsFromHelp}
          ratingsSummary={ratingsSummary}
          defaultRoleTag={
            (profile.targetRoleCategory === 'data-analyst' ||
            profile.targetRoleCategory === 'data-scientist'
              ? 'Data Analyst'
              : profile.targetRoleCategory === 'python-fullstack'
                ? 'Full-Stack'
                : 'SDE') as RatingRoleTag
          }
          onUpdateRatingsSummary={setRatingsSummary}
        />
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
            <CompanionMobileView
              roomCode={stealthConfig.sessionRoomCode}
              roomToken={stealthConfig.sessionRoomToken}
              mode="mini-hud"
            />
          </div>
        </aside>
      )}
    </div>
  );
}
