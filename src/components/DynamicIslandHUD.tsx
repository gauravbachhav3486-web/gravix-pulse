import { type CSSProperties, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  MessageSquare,
  Mic,
  MicOff,
  MoreHorizontal,
  Pause,
  Play,
  ScrollText,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  platformBridge,
  resolveEffectiveTranscriptionEngine,
  sessionStore,
  useLocalWhisperState,
  useSessionState,
} from '../core';
import type {
  AnswerCard,
  CopilotProfile,
  InterviewRound,
  RoomPresence,
  StealthConfig,
  TranscriptEntry,
} from '../types/copilot';
import { hasCustomResume } from '../utils/resumeParser';
import {
  loadTeleprompterEnabled,
  loadTeleprompterSpeed,
  saveTeleprompterEnabled,
  saveTeleprompterSpeed,
  type TeleprompterSpeed,
} from '../utils/storage';
import { MarkdownRenderer } from './MarkdownRenderer';

export interface DynamicIslandHUDProps {
  isElectron: boolean;
  isPoppedOut?: boolean;
  pipWindow?: Window | null;
  profile: CopilotProfile;
  stealthConfig: StealthConfig;
  presence: RoomPresence;
  transcript: TranscriptEntry[];
  answers: AnswerCard[];
  micActive: boolean;
  micInterim: string;
  micLevel: number;
  systemAudioActive: boolean;
  systemAudioLevel: number;
  answerExpanded: boolean;
  activeAnswerIndex: number;
  askBarOpen: boolean;
  drawerOpen: boolean;
  toastMessage: { kind: 'info' | 'error'; message: string } | null;
  onToggleMic: () => void;
  onToggleSystemAudio: () => void;
  onToggleDrawer: () => void;
  onToggleAnswerExpanded: () => void;
  onCloseAnswer: () => void;
  onChangeAnswerIndex: (index: number) => void;
  onToggleAskBar: (open: boolean) => void;
  onSubmitQuestion: (question: string) => void;
  onAskBack: () => void;
  onCancelActive: () => void;
  onClearAll: () => void;
  onDropImageFile: (file: File) => void;
  onUserTyping: (draft: string) => void;
  onClearToast: () => void;
  onChangeRound?: (round: InterviewRound) => void;
  onOpenProfileTab?: () => void;
  hasGeminiKey?: boolean;
  speechRecognitionSupported?: boolean;
  onRequireGeminiKey?: () => void;
}

const HUD_ROUNDS: Array<{ id: InterviewRound; short: string; title: string }> = [
  { id: 'hr', short: 'HR', title: 'HR Round (Zero code, warm storytelling)' },
  { id: 'tech', short: 'Tech', title: 'Tech Round (Role depth, code only when asked)' },
  { id: 'managerial', short: 'Mgr', title: 'Managerial Round (Impact, ownership, STAR)' },
];

function formatLanguageBadge(
  raw: string | null | undefined,
  fallback: CopilotProfile['spokenLanguage']
): string {
  const clean = (raw || '').trim();
  if (clean) {
    const lower = clean.toLowerCase();
    if (lower.includes('menglish')) return 'Menglish';
    if (lower.includes('hinglish')) return 'Hinglish';
    if (lower.includes('marathi') || lower === 'mr' || lower === 'mr-in') return 'MR';
    if (lower.includes('hindi') || lower === 'hi' || lower === 'hi-in') return 'HI';
    if (lower.includes('english') || lower === 'en' || lower === 'en-in') return 'EN';
    return clean.slice(0, 10);
  }
  if (fallback === 'mr-IN') return 'MR';
  if (fallback === 'hi-IN') return 'HI';
  if (fallback === 'en-IN') return 'EN';
  return 'Auto';
}

/**
 * Stateless 3-state Dynamic Island HUD driven strictly by src/core/sessionStore.
 * - IDLE: compact dark glass pill (~240px)
 * - LISTENING / DETECTING_INTENT: expanded horizontal pill with waveform + language badge
 * - STREAMING_ANSWER / ERROR (or expanded answer): frosted-glass answer card (max-w-[640px])
 */
export function DynamicIslandHUD(props: DynamicIslandHUDProps) {
  const {
    isElectron,
    isPoppedOut = false,
    pipWindow = null,
    profile,
    stealthConfig,
    presence,
    transcript,
    answers,
    micActive,
    micInterim,
    micLevel,
    systemAudioActive,
    systemAudioLevel,
    answerExpanded,
    activeAnswerIndex,
    askBarOpen,
    drawerOpen,
    toastMessage,
    onToggleMic,
    onToggleSystemAudio,
    onToggleDrawer,
    onToggleAnswerExpanded,
    onCloseAnswer,
    onChangeAnswerIndex,
    onToggleAskBar,
    onSubmitQuestion,
    onAskBack,
    onCancelActive,
    onClearAll,
    onDropImageFile,
    onUserTyping,
    onClearToast,
    onChangeRound,
    onOpenProfileTab,
    hasGeminiKey = true,
    speechRecognitionSupported = false,
    onRequireGeminiKey,
  } = props;

  const session = useSessionState();
  const whisperState = useLocalWhisperState();

  // Ephemeral presentation-only UI state
  const [promptInput, setPromptInput] = useState('');
  const [dragOverCard, setDragOverCard] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [teleprompterEnabled, setTeleprompterEnabled] = useState<boolean>(() =>
    loadTeleprompterEnabled()
  );
  const [teleprompterSpeed, setTeleprompterSpeed] = useState<TeleprompterSpeed>(() =>
    loadTeleprompterSpeed()
  );
  const [teleprompterPaused, setTeleprompterPaused] = useState(false);
  const [teleprompterHoverPaused, setTeleprompterHoverPaused] = useState(false);
  const [resumeReminderDismissed, setResumeReminderDismissed] = useState(false);

  const askInputRef = useRef<HTMLInputElement | null>(null);
  const answerScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollCarryRef = useRef(0);

  const activeRound: InterviewRound = profile.interviewRound ?? 'tech';
  const hasResume = hasCustomResume(profile);
  const effectiveEngine = resolveEffectiveTranscriptionEngine(profile.transcriptionEngine);
  const showWhisperProgressPill =
    !isPoppedOut && (whisperState.status === 'downloading' || whisperState.status === 'loading');

  const activeCard = answers[activeAnswerIndex] ?? answers[0];
  const activeCardId = activeCard?.id ?? null;

  useEffect(() => {
    scrollCarryRef.current = 0;
    if (answerScrollRef.current) answerScrollRef.current.scrollTop = 0;
    setTeleprompterPaused(false);
  }, [activeCardId]);

  useEffect(() => {
    if (askBarOpen) {
      window.setTimeout(() => askInputRef.current?.focus(), 40);
    }
  }, [askBarOpen]);

  // Smooth Teleprompter rAF auto-scroll
  useEffect(() => {
    if (
      !answerExpanded ||
      !teleprompterEnabled ||
      teleprompterPaused ||
      teleprompterHoverPaused ||
      !activeCardId
    ) {
      return;
    }
    const hostWindow = pipWindow && !pipWindow.closed ? pipWindow : window;
    const pxPerSec = teleprompterSpeed === 2 ? 54 : teleprompterSpeed === 1.5 ? 36 : 22;
    let rafId = 0;
    let lastTs = hostWindow.performance.now();

    const tick = (now: number) => {
      const dtMs = Math.min(80, Math.max(0, now - lastTs));
      lastTs = now;
      const el = answerScrollRef.current;
      if (el && el.scrollHeight > el.clientHeight + 2) {
        const maxTop = el.scrollHeight - el.clientHeight;
        if (el.scrollTop < maxTop) {
          scrollCarryRef.current += (pxPerSec * dtMs) / 1000;
          if (scrollCarryRef.current >= 1) {
            const step = Math.floor(scrollCarryRef.current);
            scrollCarryRef.current -= step;
            el.scrollTop = Math.min(maxTop, el.scrollTop + step);
          }
        }
      }
      rafId = hostWindow.requestAnimationFrame(tick);
    };
    rafId = hostWindow.requestAnimationFrame(tick);
    return () => hostWindow.cancelAnimationFrame(rafId);
  }, [
    activeCardId,
    answerExpanded,
    pipWindow,
    teleprompterEnabled,
    teleprompterHoverPaused,
    teleprompterPaused,
    teleprompterSpeed,
  ]);

  const handleCopyAnswer = async (card: AnswerCard) => {
    if (await platformBridge.copyToClipboard(card.markdownContent)) {
      setCopiedId(card.id);
      setTimeout(() => setCopiedId(null), 1500);
    }
  };

  const toggleTeleprompter = () => {
    setTeleprompterEnabled((prev) => {
      const next = !prev;
      saveTeleprompterEnabled(next);
      setTeleprompterPaused(false);
      scrollCarryRef.current = 0;
      return next;
    });
  };

  const cycleTeleprompterSpeed = () => {
    const next: TeleprompterSpeed =
      teleprompterSpeed === 1 ? 1.5 : teleprompterSpeed === 1.5 ? 2 : 1;
    setTeleprompterSpeed(next);
    saveTeleprompterSpeed(next);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = promptInput.trim();
    const latest =
      transcript.filter((t) => t.speaker === 'interviewer').slice(-1)[0]?.text ||
      transcript[transcript.length - 1]?.text ||
      '';
    const target = typed || latest;
    if (!target) return;
    if (typed) {
      setPromptInput('');
      onUserTyping('');
    }
    onSubmitQuestion(target);
  };

  // Pure FSM-derived visual states
  const isListening = session.status === 'LISTENING';
  const isDetecting = session.status === 'DETECTING_INTENT';
  const isStreaming = session.status === 'STREAMING_ANSWER';
  const isError = session.status === 'ERROR';
  const isBusy = isDetecting || isStreaming;

  const visualState: 'idle' | 'listening' | 'answer' =
    (isStreaming || answerExpanded) && activeCard
      ? 'answer'
      : isError && activeCard && answerExpanded
        ? 'answer'
        : isListening || isDetecting || isError || askBarOpen || Boolean(toastMessage)
          ? 'listening'
          : 'idle';

  const activeLevel = systemAudioActive ? systemAudioLevel : micLevel;
  const langBadge = formatLanguageBadge(session.detectedLanguage, profile.spokenLanguage);
  const liveSubtitle = micInterim || transcript[transcript.length - 1]?.text || '';
  const errorText = isError ? session.errorMessage : null;

  const pulseDotClass = isError
    ? 'bg-red-400 shadow-[0_0_10px_rgba(248,113,113,0.9)]'
    : isBusy
      ? 'bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)] animate-pulse'
      : isListening
        ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse'
        : presence.connected
          ? 'bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.7)]'
          : 'bg-slate-400 shadow-[0_0_6px_rgba(148,163,184,0.45)]';

  const widthClass =
    visualState === 'answer'
      ? 'w-[min(640px,95vw)]'
      : visualState === 'listening'
        ? 'w-[min(500px,95vw)]'
        : 'w-[min(376px,94vw)]';

  const surfaceStyle: CSSProperties = {
    backgroundColor: `rgba(10, 14, 22, ${Math.max(0.8, stealthConfig.hudOpacity)})`,
    backdropFilter: stealthConfig.blurEnabled ? 'blur(22px) saturate(140%)' : 'none',
    WebkitBackdropFilter: stealthConfig.blurEnabled ? 'blur(22px) saturate(140%)' : 'none',
  };

  const dockStyle: CSSProperties = isPoppedOut
    ? { width: '100%' }
    : {
        position: 'fixed',
        top: '0px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9999,
      };

  const showResumeReminder =
    !isPoppedOut &&
    !hasResume &&
    !drawerOpen &&
    visualState !== 'answer' &&
    !resumeReminderDismissed &&
    !showWhisperProgressPill;

  return (
    <>
    <aside
      aria-label="Gravix-Pulse Dynamic Island"
      style={{ ...surfaceStyle, ...dockStyle }}
      onMouseEnter={() => platformBridge.setIgnoreMouseEvents(false)}
      onMouseLeave={() => {
        if (!drawerOpen && visualState === 'idle') {
          platformBridge.setIgnoreMouseEvents(true, { forward: true });
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOverCard(true);
      }}
      onDragLeave={() => setDragOverCard(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOverCard(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onDropImageFile(file);
      }}
      className={`${widthClass} ${
        isPoppedOut
          ? 'rounded-b-[18px] border-b border-white/10'
          : 'rounded-t-none rounded-b-[22px] border-x border-b border-white/10 shadow-[0_16px_44px_rgba(0,0,0,0.68)]'
      } ${
        dragOverCard ? 'ring-1 ring-indigo-400/70' : ''
      } overflow-hidden transition-[width,border-radius,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]`}
    >
      {/* Top Pill Bar (Docked flush top: 0px, webcam-aligned notch style) */}
      <div
        className={`h-[42px] px-3 flex items-center justify-between gap-2 select-none ${
          isElectron ? 'app-drag' : ''
        }`}
      >
        <button
          type="button"
          onClick={() => {
            if (activeCard) onToggleAnswerExpanded();
          }}
          className="app-no-drag flex items-center gap-1.5 min-w-0 cursor-pointer text-left shrink-0"
          title={activeCard ? 'Toggle latest answer card' : 'Gravix-Pulse'}
        >
          <span className={`w-2 h-2 rounded-full shrink-0 transition-colors ${pulseDotClass}`} />
          <span className="font-display text-[13px] font-semibold tracking-tight text-white whitespace-nowrap">
            Gravix-Pulse
          </span>
        </button>

        {/* 1-Click Live Interview Round Switcher */}
        {onChangeRound && (
          <div
            role="group"
            aria-label="Switch interview round"
            className="app-no-drag inline-flex items-center p-0.5 rounded-full bg-white/6 border border-white/10 shrink-0"
          >
            {HUD_ROUNDS.map((round) => {
              const isSelected = activeRound === round.id;
              return (
                <button
                  key={round.id}
                  type="button"
                  onClick={() => onChangeRound(round.id)}
                  title={round.title}
                  aria-pressed={isSelected}
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap leading-none ${
                    isSelected
                      ? round.id === 'hr'
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : round.id === 'managerial'
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'bg-indigo-500/35 text-indigo-100'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {round.short}
                </button>
              );
            })}
          </div>
        )}

        {visualState !== 'idle' && (
          <div className="flex items-center gap-1.5 min-w-0">
            {isBusy ? (
              <span
                className="inline-flex items-center gap-1 shrink-0"
                aria-label={isDetecting ? 'Detecting intent' : 'Streaming answer'}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce" />
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce [animation-delay:120ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce [animation-delay:240ms]" />
              </span>
            ) : isListening ? (
              <span
                className="inline-flex items-center gap-[2px] h-3.5 shrink-0"
                aria-label={`Audio level ${activeLevel}%`}
              >
                {[0.38, 0.72, 1, 0.68, 0.42].map((weight, idx) => (
                  <span
                    key={idx}
                    className={`w-[2px] rounded-full transition-[height] duration-75 ${
                      systemAudioActive ? 'bg-indigo-400' : 'bg-emerald-400'
                    }`}
                    style={{
                      height: `${Math.max(22, Math.min(100, Math.round(activeLevel * weight + 18)))}%`,
                    }}
                  />
                ))}
              </span>
            ) : null}

            <span
              title="Detected spoken language"
              className="text-[10px] font-mono font-medium uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/8 text-slate-200 whitespace-nowrap shrink-0 tabular-nums"
            >
              {langBadge}
            </span>
          </div>
        )}

        <div className="app-no-drag flex items-center gap-1 shrink-0">
          {isElectron && visualState !== 'idle' && (
            <button
              type="button"
              onClick={onToggleSystemAudio}
              aria-label={
                systemAudioActive ? 'Stop system audio loopback' : 'Start system audio loopback'
              }
              title={
                systemAudioActive
                  ? 'Silent system audio loopback active'
                  : 'Silent system audio loopback (no screen recording)'
              }
              className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                systemAudioActive
                  ? 'bg-indigo-500/25 text-indigo-300'
                  : 'text-slate-400 hover:text-white hover:bg-white/10'
              }`}
            >
              {systemAudioActive ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const needsGeminiForMic = effectiveEngine === 'cloud-gemini' && !hasGeminiKey;
              if (!micActive && needsGeminiForMic && onRequireGeminiKey) {
                onRequireGeminiKey();
                return;
              }
              onToggleMic();
            }}
            aria-label={
              micActive
                ? 'Mute microphone'
                : effectiveEngine === 'local-whisper'
                  ? 'Start microphone (On-Device Whisper)'
                  : effectiveEngine === 'browser-speech' || speechRecognitionSupported || hasGeminiKey
                    ? 'Start microphone'
                    : 'Enter Gemini API key to enable microphone'
            }
            title={
              micActive
                ? effectiveEngine === 'local-whisper'
                  ? 'Listening via On-Device Whisper (100% offline, click to mute)'
                  : effectiveEngine === 'browser-speech'
                    ? 'Listening via Browser Instant Speech (click to mute)'
                    : 'Listening via Cloud Gemini Audio (click to mute)'
                : effectiveEngine === 'local-whisper'
                  ? 'Start Live Mic (On-Device Whisper — 100% Free & Offline)'
                  : effectiveEngine === 'browser-speech'
                    ? 'Start Live Mic (Browser Instant Speech — Zero Download)'
                    : hasGeminiKey
                      ? 'Start Live Mic (Cloud Gemini Audio — Multilingual Boost)'
                      : 'Enter your free Google Gemini API key in Settings to enable Cloud Gemini audio'
            }
            className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
              micActive
                ? 'bg-emerald-500/25 text-emerald-300'
                : effectiveEngine === 'cloud-gemini' && !hasGeminiKey
                  ? 'text-amber-300/90 hover:text-amber-200 hover:bg-amber-500/15'
                  : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              onToggleAskBar(false);
              onToggleDrawer();
            }}
            aria-label="Open menu"
            aria-expanded={drawerOpen}
            title="Settings, JD Gap Analyzer & FAQ"
            className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
              drawerOpen
                ? 'bg-indigo-500/30 text-white'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* State 2: LISTENING / DETECTING_INTENT Strip */}
      {visualState === 'listening' && (
        <div className="app-no-drag border-t border-white/8 px-3 py-2 space-y-1.5">
          {liveSubtitle && !askBarOpen && (
            <button
              type="button"
              onClick={() => onSubmitQuestion(liveSubtitle)}
              className="w-full flex items-center justify-between gap-2 text-left text-xs group cursor-pointer"
            >
              <span className="text-slate-100 truncate group-hover:text-white">
                {liveSubtitle}
              </span>
              <span className="text-[10px] font-medium text-indigo-300 group-hover:text-indigo-200 whitespace-nowrap shrink-0">
                Answer →
              </span>
            </button>
          )}

          {!liveSubtitle && (isListening || isDetecting) && !askBarOpen && !errorText && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <span className="truncate">
                {isDetecting
                  ? 'Detecting language & intent…'
                  : systemAudioActive
                    ? 'Listening to system audio loopback…'
                    : 'Listening for speech…'}
              </span>
              {isDetecting ? (
                <button
                  type="button"
                  onClick={onCancelActive}
                  className="text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onToggleAskBar(true)}
                  className="text-indigo-300 hover:text-indigo-200 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Type / Ctrl+V
                </button>
              )}
            </div>
          )}

          {askBarOpen && (
            <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
              <input
                ref={askInputRef}
                type="text"
                value={promptInput}
                onChange={(e) => {
                  setPromptInput(e.target.value);
                  onUserTyping(e.target.value);
                }}
                placeholder="Ask a question or press Ctrl+V to paste image…"
                className="flex-1 min-w-0 h-7 px-2.5 text-xs rounded-lg bg-black/45 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              <button
                type="submit"
                aria-label="Send question"
                className="w-7 h-7 rounded-lg inline-flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 text-white shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onToggleAskBar(false)}
                aria-label="Close ask input"
                className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/5 shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {(errorText || toastMessage) && (
            <div
              role="status"
              className={`flex items-center justify-between gap-2 text-[11px] ${
                errorText || toastMessage?.kind === 'error' ? 'text-red-300' : 'text-slate-300'
              }`}
            >
              <span className="truncate">{errorText || toastMessage?.message}</span>
              <button
                type="button"
                onClick={() => {
                  sessionStore.clearError();
                  onClearToast();
                }}
                className="text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* State 3: STREAMING_ANSWER / ERROR Answer Card */}
      {visualState === 'answer' && activeCard && (
        <div className="app-no-drag border-t border-white/10 flex flex-col">
          <div className="px-4 py-2 border-b border-white/8 bg-black/20 flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2 text-xs">
              <span className="font-medium text-slate-100 truncate">{activeCard.prompt}</span>
              {session.technicalIntent && (
                <span className="hidden sm:inline text-[11px] text-slate-400 truncate max-w-[160px]">
                  · {session.technicalIntent}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-slate-400">
              {answers.length > 1 && (
                <div className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                  <button
                    type="button"
                    disabled={activeAnswerIndex >= answers.length - 1}
                    onClick={() => onChangeAnswerIndex(Math.min(answers.length - 1, activeAnswerIndex + 1))}
                    aria-label="Older answer"
                    className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>
                    {activeAnswerIndex + 1}/{answers.length}
                  </span>
                  <button
                    type="button"
                    disabled={activeAnswerIndex <= 0}
                    onClick={() => onChangeAnswerIndex(Math.max(0, activeAnswerIndex - 1))}
                    aria-label="Newer answer"
                    className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <span className="font-mono tabular-nums">{activeCard.createdAt}</span>
            </div>
          </div>

          <div
            ref={answerScrollRef}
            onMouseEnter={() => setTeleprompterHoverPaused(true)}
            onMouseLeave={() => setTeleprompterHoverPaused(false)}
            className={`px-4 py-3 overflow-y-auto ${
              isElectron || isPoppedOut ? 'max-h-[260px]' : 'max-h-[min(360px,56vh)]'
            }`}
          >
            {activeCard.status === 'error' && !activeCard.markdownContent ? (
              <div className="py-3 text-xs text-red-300 space-y-1">
                <div className="font-medium text-red-200">Unable to generate answer</div>
                <p className="text-red-300/90 leading-relaxed">
                  {activeCard.errorMessage || 'Check your API key or Local Ollama settings.'}
                </p>
              </div>
            ) : activeCard.status === 'cancelled' && !activeCard.markdownContent ? (
              <div className="py-3 text-xs text-slate-400">Request cancelled.</div>
            ) : activeCard.markdownContent ? (
              <MarkdownRenderer
                content={activeCard.markdownContent}
                compact
                teleprompter={teleprompterEnabled}
              />
            ) : (
              <div className="py-4 flex items-center gap-2 text-xs text-slate-300">
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
                <span>Drafting concise talking points…</span>
              </div>
            )}

            {activeCard.status === 'error' && activeCard.markdownContent && (
              <div className="mt-2 pt-2 border-t border-red-500/20 text-[11px] text-red-300">
                {activeCard.errorMessage || 'Stream interrupted.'}
              </div>
            )}
          </div>

          {askBarOpen && (
            <form
              onSubmit={handleSubmit}
              className="px-3 py-2 border-t border-white/8 bg-black/25 flex items-center gap-1.5"
            >
              <input
                ref={askInputRef}
                type="text"
                value={promptInput}
                onChange={(e) => {
                  setPromptInput(e.target.value);
                  onUserTyping(e.target.value);
                }}
                placeholder="Ask follow-up or paste with Ctrl+V…"
                className="flex-1 min-w-0 h-7 px-2.5 text-xs rounded-lg bg-black/50 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              <button
                type="submit"
                className="h-7 px-2.5 text-[11px] font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer shrink-0"
              >
                Send
              </button>
              <button
                type="button"
                onClick={() => onToggleAskBar(false)}
                aria-label="Cancel follow-up"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          <div className="px-3 py-2 border-t border-white/10 bg-black/30 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleTeleprompter}
                aria-pressed={teleprompterEnabled}
                title="Toggle centered auto-scrolling teleprompter mode"
                className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  teleprompterEnabled
                    ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/35'
                    : 'text-slate-300 hover:text-white hover:bg-white/8 border border-transparent'
                }`}
              >
                <ScrollText className="w-3.5 h-3.5" />
                <span>Teleprompter</span>
              </button>

              {teleprompterEnabled && (
                <>
                  <button
                    type="button"
                    onClick={() => setTeleprompterPaused((p) => !p)}
                    aria-label={teleprompterPaused ? 'Resume scroll' : 'Pause scroll'}
                    className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-white/8 cursor-pointer"
                  >
                    {teleprompterPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={cycleTeleprompterSpeed}
                    title="Cycle scroll speed"
                    className="h-7 px-1.5 font-mono tabular-nums text-slate-300 hover:text-white hover:bg-white/8 rounded-lg cursor-pointer"
                  >
                    {teleprompterSpeed}x
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => onToggleAskBar(!askBarOpen)}
                className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/8 cursor-pointer whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Ask</span>
              </button>

              <button
                type="button"
                onClick={onAskBack}
                className="hidden sm:inline-flex items-center gap-1 h-7 px-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/8 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3 text-indigo-300" />
                <span>Ask Back</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopyAnswer(activeCard)}
                className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/8 cursor-pointer whitespace-nowrap"
              >
                {copiedId === activeCard.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedId === activeCard.id ? 'Copied' : 'Copy'}</span>
              </button>

              {isBusy && (
                <button
                  type="button"
                  onClick={onCancelActive}
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-amber-200 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Cancel</span>
                </button>
              )}

              <button
                type="button"
                onClick={onClearAll}
                title="Clear answers and transcript"
                className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-slate-300 hover:text-red-300 hover:bg-white/8 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleAskBar(false);
                  onCloseAnswer();
                }}
                title="Collapse back to Dynamic Island pill"
                className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-slate-200 hover:text-white bg-white/8 hover:bg-white/14 cursor-pointer whitespace-nowrap"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>

    {showWhisperProgressPill && (
      <div
        role="status"
        aria-live="polite"
        style={{
          position: 'fixed',
          top: visualState === 'listening' ? '92px' : '48px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 9997,
        }}
        onMouseEnter={() => platformBridge.setIgnoreMouseEvents(false)}
        className="app-no-drag inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full border border-indigo-400/30 bg-[#0A0E16]/90 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.48)] text-[11px] text-slate-200 whitespace-nowrap"
      >
        <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse shrink-0" />
        <span>
          {whisperState.status === 'loading'
            ? `Initializing offline voice model${whisperState.backend ? ` (${whisperState.backend.toUpperCase()})` : ''}...`
            : 'Downloading offline voice model (40MB)...'}
        </span>
        <span className="font-mono tabular-nums text-indigo-300">
          {whisperState.progress > 0 ? `${whisperState.progress}%` : ''}
        </span>
        <span className="w-16 h-1.5 rounded-full bg-white/10 overflow-hidden shrink-0">
          <span
            className="block h-full bg-indigo-400 transition-[width] duration-150"
            style={{ width: `${Math.max(8, Math.min(100, whisperState.progress))}%` }}
          />
        </span>
      </div>
    )}

    {showResumeReminder && (
      <div
        role="status"
        style={{
          position: 'fixed',
          top: visualState === 'listening' ? '92px' : '48px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 9997,
        }}
        onMouseEnter={() => platformBridge.setIgnoreMouseEvents(false)}
        className="app-no-drag inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border border-white/10 bg-[#0A0E16]/85 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-[11px] text-slate-300 whitespace-nowrap"
      >
        <button
          type="button"
          onClick={() => onOpenProfileTab?.()}
          className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
          <span>Add Resume in Menu for personalized answers</span>
        </button>
        <button
          type="button"
          onClick={() => setResumeReminderDismissed(true)}
          aria-label="Dismiss resume reminder"
          className="p-0.5 text-slate-500 hover:text-slate-200 cursor-pointer"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    )}
    </>
  );
}
