import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Code2,
  Copy,
  GripVertical,
  HelpCircle,
  ImagePlus,
  MessageSquare,
  Mic,
  MicOff,
  Pause,
  Play,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  AnswerCard,
  CopilotProfile,
  FollowUpAction,
  PreferredLanguage,
  RatingRoleTag,
  RatingsSummary,
  ResponseLanguage,
  RoleCategory,
  RoomPresence,
  SpokenLanguage,
  StealthConfig,
  TranscriptEntry,
} from '../types/copilot';
import {
  streamAnswer,
  streamAskBackQuestions,
  streamScreenAnalysis,
  transcribeAudioChunk,
} from '../utils/aiStream';
import {
  type HudPosition,
  loadTeleprompterEnabled,
  loadTeleprompterSpeed,
  saveTeleprompterEnabled,
  saveTeleprompterSpeed,
  type TeleprompterSpeed,
} from '../utils/storage';
import { MarkdownRenderer } from './MarkdownRenderer';
import { RatingPillButton, RatingsFeedbackPopover } from './RatingsFeedbackPopover';

interface StealthHudWorkspaceProps {
  profile: CopilotProfile;
  stealthConfig: StealthConfig;
  presence: RoomPresence;
  transcript: TranscriptEntry[];
  answers: AnswerCard[];
  pendingPastedImage: string | null;
  settingsOpen: boolean;
  helpOpen: boolean;
  onToggleSettings: () => void;
  onCloseSettings: () => void;
  onToggleHelp: () => void;
  onCloseHelp: () => void;
  onUpdateProfile: (next: CopilotProfile) => void;
  onClearPendingPastedImage: () => void;
  onUpdateStealth: (patch: Partial<StealthConfig>) => void;
  onAddTranscript: (entry: TranscriptEntry) => void;
  onClearTranscript: () => void;
  onStartAnswer: (card: AnswerCard) => void;
  onAppendAnswerChunk: (answerId: string, delta: string) => void;
  onCompleteAnswer: (answerId: string, status: AnswerCard['status'], errorMsg?: string) => void;
  hudPos: HudPosition | null;
  onChangeHudPos: (pos: HudPosition | null) => void;
  registerCommandHandler: (handler: (cmd: string, customPrompt?: string) => void) => void;
  ratingsSummary: RatingsSummary;
  onUpdateRatingsSummary: (next: RatingsSummary) => void;
  isPoppedOut?: boolean;
  pipWindow?: Window | null;
  onTogglePopOut?: () => Promise<unknown>;
  onAutoOpenPopOut?: () => Promise<{ opened: boolean; mode: string }>;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const QUICK_ROLE_OPTIONS: Array<{
  value: RoleCategory;
  short: string;
  label: string;
  defaultRole: string;
  defaultLang: PreferredLanguage;
}> = [
  {
    value: 'python-fullstack',
    short: 'Py-FS',
    label: 'Python Full-Stack',
    defaultRole: 'Python Full-Stack Developer',
    defaultLang: 'Python',
  },
  {
    value: 'sde-dsa',
    short: 'SDE',
    label: 'SDE / DSA',
    defaultRole: 'Software Engineer (SDE / DSA)',
    defaultLang: 'JavaScript / TypeScript',
  },
  {
    value: 'data-analyst',
    short: 'Analyst',
    label: 'Data Analyst',
    defaultRole: 'Senior Data Analyst',
    defaultLang: 'SQL',
  },
  {
    value: 'data-scientist',
    short: 'ML/DS',
    label: 'Data Scientist',
    defaultRole: 'Data Scientist / ML Engineer',
    defaultLang: 'Python',
  },
  {
    value: 'custom',
    short: 'Custom',
    label: 'Custom Role',
    defaultRole: 'Custom Tech Role',
    defaultLang: 'Python',
  },
];

const QUICK_CODE_LANGUAGES: PreferredLanguage[] = [
  'Python',
  'SQL',
  'Excel Formulas / DAX',
  'JavaScript / TypeScript',
  'Java',
  'C++',
  'C',
  'Go',
  'R',
];

const QUICK_SPOKEN_OPTIONS: Array<{ value: SpokenLanguage; short: string; label: string }> = [
  { value: 'auto', short: 'Auto', label: 'Auto (MR/HI/EN)' },
  { value: 'mr-IN', short: 'MR', label: 'Marathi (mr-IN)' },
  { value: 'hi-IN', short: 'HI', label: 'Hindi (hi-IN)' },
  { value: 'en-IN', short: 'EN', label: 'Indian EN (en-IN)' },
];

const QUICK_REPLY_OPTIONS: Array<{ value: ResponseLanguage; short: string; label: string }> = [
  { value: 'English', short: 'EN', label: 'English' },
  { value: 'Hinglish', short: 'Hinglish', label: 'Hinglish' },
  { value: 'Marathi', short: 'मराठी', label: 'Marathi (मराठी)' },
];

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function isQualifiedAutoQuestion(phrase: string): boolean {
  const trimmed = phrase.trim();
  if (!trimmed) return false;
  if (trimmed.includes('?')) return true;
  if (/^(what|why|how|explain|write|difference|kay|kya|kasa)\b/i.test(trimmed)) {
    return true;
  }
  return countWords(trimmed) >= 6;
}

export function StealthHudWorkspace({
  profile,
  stealthConfig,
  presence,
  transcript,
  answers,
  pendingPastedImage,
  settingsOpen,
  helpOpen,
  onToggleSettings,
  onCloseSettings,
  onToggleHelp,
  onCloseHelp,
  onUpdateProfile,
  onClearPendingPastedImage,
  onUpdateStealth,
  onAddTranscript,
  onClearTranscript,
  onStartAnswer,
  onAppendAnswerChunk,
  onCompleteAnswer,
  hudPos,
  onChangeHudPos,
  registerCommandHandler,
  ratingsSummary,
  onUpdateRatingsSummary,
  isPoppedOut = false,
  pipWindow = null,
  onTogglePopOut,
  onAutoOpenPopOut,
}: StealthHudWorkspaceProps) {
  const isElectron = Boolean(window.gravixElectron?.isElectron);
  const [liveMode, setLiveMode] = useState(false);
  const [screenArmed, setScreenArmed] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [micInterim, setMicInterim] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [speakerMode, setSpeakerMode] = useState<'interviewer' | 'candidate'>('interviewer');
  const [tabAudioActive, setTabAudioActive] = useState(false);
  const [capturingFrame, setCapturingFrame] = useState(false);

  const [askBarOpen, setAskBarOpen] = useState(false);
  const [roleQuickOpen, setRoleQuickOpen] = useState(false);
  const [ratingPopoverOpen, setRatingPopoverOpen] = useState(false);
  const [snapModalOpen, setSnapModalOpen] = useState(false);
  const [snapDragOver, setSnapDragOver] = useState(false);
  const [answerDrawerOpen, setAnswerDrawerOpen] = useState(false);
  const [activeAnswerIndex, setActiveAnswerIndex] = useState(0);

  const [promptInput, setPromptInput] = useState('');
  const [answerMode, setAnswerMode] = useState<'qa' | 'coding'>('coding');
  const [teleprompterEnabled, setTeleprompterEnabled] = useState<boolean>(() =>
    loadTeleprompterEnabled()
  );
  const [teleprompterSpeed, setTeleprompterSpeed] = useState<TeleprompterSpeed>(() =>
    loadTeleprompterSpeed()
  );
  const [teleprompterPaused, setTeleprompterPaused] = useState(false);
  const [teleprompterHoverPaused, setTeleprompterHoverPaused] = useState(false);
  const [toast, setToast] = useState<{ id: number; kind: 'info' | 'error'; message: string } | null>(null);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [tabAudioLevel, setTabAudioLevel] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pastedPreview, setPastedPreview] = useState<string | null>(null);

  const showToast = useCallback((message: string, kind: 'info' | 'error' = 'info') => {
    setToast({ id: Date.now(), kind, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast(null);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const micStreamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const micClipLoopStopRef = useRef<(() => void) | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const micMeterIntervalRef = useRef<number | null>(null);

  const tabAudioStreamRef = useRef<MediaStream | null>(null);
  const tabAudioCtxRef = useRef<AudioContext | null>(null);
  const tabAnimFrameRef = useRef<number | null>(null);
  const tabMeterIntervalRef = useRef<number | null>(null);
  const tabClipLoopStopRef = useRef<(() => void) | null>(null);
  const armedScreenStreamRef = useRef<MediaStream | null>(null);
  const armedVideoRef = useRef<HTMLVideoElement | null>(null);
  const lastSnapAtRef = useRef<number>(0);
  const triggerInstantSnapRef = useRef<((options?: { allowToggleModal?: boolean }) => Promise<void>) | null>(null);
  const onAutoOpenPopOutRef = useRef(onAutoOpenPopOut);
  onAutoOpenPopOutRef.current = onAutoOpenPopOut;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const askInputRef = useRef<HTMLInputElement | null>(null);
  const snapDropzoneRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const answerScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollCarryRef = useRef(0);
  const promptInputRef = useRef(promptInput);
  promptInputRef.current = promptInput;
  const [isDraggingHud, setIsDraggingHud] = useState(false);

  const isLiveSession = liveMode || micActive || tabAudioActive || screenArmed;

  const clampHudPosition = useCallback(
    (x: number, y: number, barWidth?: number): HudPosition => {
      const maxHudW = isElectron ? 680 : 760;
      const width =
        barWidth ?? hudRef.current?.getBoundingClientRect().width ?? Math.min(maxHudW, window.innerWidth - 16);
      const maxLeft = Math.max(4, window.innerWidth - width - 4);
      const maxTop = Math.max(4, window.innerHeight - 52);
      return {
        x: Math.round(Math.min(Math.max(4, x), maxLeft)),
        y: Math.round(Math.min(Math.max(4, y), maxTop)),
      };
    },
    [isElectron]
  );

  useEffect(() => {
    if (isElectron || isPoppedOut || !hudPos) return;
    const handleResize = () => {
      const clamped = clampHudPosition(hudPos.x, hudPos.y);
      if (clamped.x !== hudPos.x || clamped.y !== hudPos.y) {
        onChangeHudPos(clamped);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isElectron, isPoppedOut, hudPos, clampHudPosition, onChangeHudPos]);

  const handleGripPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isElectron || isPoppedOut || e.button !== 0 || !hudRef.current) return;
      e.preventDefault();

      const el = hudRef.current;
      const rect = el.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const originLeft = rect.left;
      const originTop = rect.top;
      const barWidth = rect.width;

      let moved = false;
      let latestLeft = originLeft;
      let latestTop = originTop;
      let rafId: number | null = null;

      setIsDraggingHud(true);

      const applyVisualPos = () => {
        rafId = null;
        if (!hudRef.current) return;
        hudRef.current.style.left = `${latestLeft}px`;
        hudRef.current.style.top = `${latestTop}px`;
        hudRef.current.style.transform = 'none';
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        const clamped = clampHudPosition(originLeft + dx, originTop + dy, barWidth);
        latestLeft = clamped.x;
        latestTop = clamped.y;
        if (rafId === null) {
          rafId = window.requestAnimationFrame(applyVisualPos);
        }
      };

      const onPointerUp = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        setIsDraggingHud(false);
        if (moved) {
          onChangeHudPos({ x: latestLeft, y: latestTop });
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [isElectron, isPoppedOut, clampHudPosition, onChangeHudPos]
  );

  const handleGripDoubleClick = useCallback(() => {
    if (isElectron || isPoppedOut || !hudPos) return;
    onChangeHudPos(null);
    showToast('HUD pinned back to top-center');
  }, [isElectron, isPoppedOut, hudPos, onChangeHudPos, showToast]);

  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;

  const answersRef = useRef(answers);
  answersRef.current = answers;

  const spokenLanguageRef = useRef(profile.spokenLanguage);
  spokenLanguageRef.current = profile.spokenLanguage;

  const speakerModeRef = useRef(speakerMode);
  speakerModeRef.current = speakerMode;

  const tabAudioActiveRef = useRef(tabAudioActive);
  tabAudioActiveRef.current = tabAudioActive;

  const autoTriggerEnabledRef = useRef(stealthConfig.autoTriggerQuestions);
  autoTriggerEnabledRef.current = stealthConfig.autoTriggerQuestions;

  const autoTriggerBufferRef = useRef<string>('');
  const silenceTimerRef = useRef<number | null>(null);
  const lastAutoTriggeredTextRef = useRef<string>('');
  const lastDispatchedAutoTextRef = useRef<string>('');
  const lastUserTypingAtRef = useRef<number>(0);
  const triggerAnswerRef = useRef<
    ((questionText: string, modeOverride?: 'qa' | 'coding', followUpAction?: FollowUpAction) => Promise<void>) | null
  >(null);

  const isUserCurrentlyTyping = useCallback((): boolean => {
    if (Date.now() - lastUserTypingAtRef.current < 2500) {
      return true;
    }
    const checkActiveInput = (win: Window | null | undefined): boolean => {
      try {
        const el = win?.document?.activeElement as HTMLElement | null | undefined;
        if (!el) return false;
        return (
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          Boolean(el.isContentEditable)
        );
      } catch {
        return false;
      }
    };
    return checkActiveInput(window) || checkActiveInput(pipWindow);
  }, [pipWindow]);

  const clearSilenceAutoTrigger = useCallback((clearBuffer = false) => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (clearBuffer) {
      autoTriggerBufferRef.current = '';
    }
  }, []);

  const scheduleSilenceAutoTriggerRef = useRef<(delayMs?: number, allowSameQueue?: boolean) => void>(
    () => {}
  );

  const flushAutoTriggerBuffer = useCallback(() => {
    silenceTimerRef.current = null;
    const phrase = autoTriggerBufferRef.current.trim();
    if (!autoTriggerEnabledRef.current || !phrase) {
      autoTriggerBufferRef.current = '';
      return;
    }
    if (isUserCurrentlyTyping()) {
      scheduleSilenceAutoTriggerRef.current(1500, true);
      return;
    }
    if (!isQualifiedAutoQuestion(phrase)) {
      return;
    }
    if (phrase.toLowerCase() === lastDispatchedAutoTextRef.current.toLowerCase()) {
      autoTriggerBufferRef.current = '';
      return;
    }
    autoTriggerBufferRef.current = '';
    lastAutoTriggeredTextRef.current = phrase;
    lastDispatchedAutoTextRef.current = phrase;
    void triggerAnswerRef.current?.(phrase);
  }, [isUserCurrentlyTyping]);

  const scheduleSilenceAutoTrigger = useCallback(
    (delayMs = 1500, allowSameQueue = false) => {
      if (!autoTriggerEnabledRef.current) return;
      const candidate = autoTriggerBufferRef.current.trim();
      if (!isQualifiedAutoQuestion(candidate)) return;
      const normalizedCandidate = candidate.toLowerCase();
      if (
        !allowSameQueue &&
        (normalizedCandidate === lastAutoTriggeredTextRef.current.toLowerCase() ||
          normalizedCandidate === lastDispatchedAutoTextRef.current.toLowerCase())
      ) {
        return;
      }
      lastAutoTriggeredTextRef.current = candidate;
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
      }
      silenceTimerRef.current = window.setTimeout(() => {
        flushAutoTriggerBuffer();
      }, delayMs);
    },
    [flushAutoTriggerBuffer]
  );

  scheduleSilenceAutoTriggerRef.current = scheduleSilenceAutoTrigger;

  useEffect(() => {
    if (!stealthConfig.autoTriggerQuestions) {
      clearSilenceAutoTrigger(true);
    }
  }, [stealthConfig.autoTriggerQuestions, clearSilenceAutoTrigger]);

  const buildTranscriptContext = useCallback((): string => {
    return transcriptRef.current
      .slice(-12)
      .map((t) => `[${t.speaker === 'interviewer' ? 'Interviewer' : 'Candidate'}]: ${t.text}`)
      .join('\n');
  }, []);

  const triggerAnswer = useCallback(
    async (
      questionText: string,
      modeOverride?: 'qa' | 'coding',
      followUpAction?: FollowUpAction
    ) => {
      const cleanQuestion = questionText.trim();
      const context = buildTranscriptContext();
      if (!cleanQuestion && !context) {
        setAskBarOpen(true);
        showToast('Type a question, speak into mic, or paste a screenshot (Ctrl+V).', 'info');
        return;
      }

      clearSilenceAutoTrigger(true);
      setToast(null);
      onCloseSettings();
      onCloseHelp();
      setRoleQuickOpen(false);
      setActiveAnswerIndex(0);
      setAnswerDrawerOpen(true);

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const effectiveMode = modeOverride ?? answerMode;
      const cardId = `ans_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const displayPrompt =
        followUpAction && cleanQuestion
          ? `${cleanQuestion} (${followUpAction.replace('_', ' ')})`
          : cleanQuestion || 'Answer latest speaker question';

      onStartAnswer({
        id: cardId,
        prompt: displayPrompt,
        mode: effectiveMode,
        markdownContent: '',
        status: 'streaming',
        createdAt: nowTimeLabel(),
      });

      await streamAnswer(
        {
          question: cleanQuestion || 'Answer the latest question based on the live transcript.',
          transcriptContext: context,
          profile,
          mode: effectiveMode,
          followUpAction,
          signal: controller.signal,
        },
        {
          onChunk: (delta) => onAppendAnswerChunk(cardId, delta),
          onDone: () => onCompleteAnswer(cardId, 'complete'),
          onCancel: () => {
            onCompleteAnswer(cardId, 'cancelled', 'Cancelled');
          },
          onError: (msg) => {
            onCompleteAnswer(cardId, 'error', msg);
            showToast(msg, 'error');
          },
        }
      );
    },
    [
      answerMode,
      buildTranscriptContext,
      clearSilenceAutoTrigger,
      onAppendAnswerChunk,
      onCloseHelp,
      onCloseSettings,
      onCompleteAnswer,
      onStartAnswer,
      profile,
      showToast,
    ]
  );

  triggerAnswerRef.current = triggerAnswer;

  const triggerAskBack = useCallback(async () => {
    clearSilenceAutoTrigger(true);
    setToast(null);
    onCloseSettings();
    onCloseHelp();
    setRoleQuickOpen(false);
    setAskBarOpen(false);
    setSnapModalOpen(false);
    setActiveAnswerIndex(0);
    setAnswerDrawerOpen(true);

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const cardId = `askback_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const recentTopics = answersRef.current
      .slice(0, 8)
      .map((a) => a.prompt)
      .join('\n');

    onStartAnswer({
      id: cardId,
      prompt: 'Follow-Up Questions to Ask (Ask Back)',
      mode: 'qa',
      markdownContent: '',
      status: 'streaming',
      createdAt: nowTimeLabel(),
    });

    await streamAskBackQuestions(
      {
        transcriptContext: buildTranscriptContext(),
        recentTopics,
        profile,
        signal: controller.signal,
      },
      {
        onChunk: (delta) => onAppendAnswerChunk(cardId, delta),
        onDone: () => onCompleteAnswer(cardId, 'complete'),
        onCancel: () => {
          onCompleteAnswer(cardId, 'cancelled', 'Cancelled');
        },
        onError: (msg) => {
          onCompleteAnswer(cardId, 'error', msg);
          showToast(msg, 'error');
        },
      }
    );
  }, [
    buildTranscriptContext,
    clearSilenceAutoTrigger,
    onAppendAnswerChunk,
    onCloseHelp,
    onCloseSettings,
    onCompleteAnswer,
    onStartAnswer,
    profile,
    showToast,
  ]);

  const analyzeImageBase64 = useCallback(
    async (dataUrl: string, customPrompt?: string) => {
      setToast(null);
      onCloseSettings();
      onCloseHelp();
      setRoleQuickOpen(false);
      setAskBarOpen(false);
      setSnapModalOpen(false);
      setSnapDragOver(false);
      setActiveAnswerIndex(0);
      setAnswerDrawerOpen(true);

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const cardId = `vis_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      onStartAnswer({
        id: cardId,
        prompt: customPrompt?.trim() || 'Screen Capture Analysis & Solution',
        mode: 'screen-vision',
        markdownContent: '',
        status: 'streaming',
        createdAt: nowTimeLabel(),
        hasImage: true,
      });

      await streamScreenAnalysis(
        {
          imageBase64: dataUrl,
          mimeType,
          transcriptContext: buildTranscriptContext(),
          profile,
          prompt: customPrompt,
          signal: controller.signal,
        },
        {
          onChunk: (delta) => onAppendAnswerChunk(cardId, delta),
          onDone: () => onCompleteAnswer(cardId, 'complete'),
          onCancel: () => {
            onCompleteAnswer(cardId, 'cancelled', 'Cancelled');
          },
          onError: (msg) => {
            onCompleteAnswer(cardId, 'error', msg);
            showToast(msg, 'error');
          },
        }
      );
    },
    [
      buildTranscriptContext,
      onAppendAnswerChunk,
      onCloseHelp,
      onCloseSettings,
      onCompleteAnswer,
      onStartAnswer,
      profile,
      showToast,
    ]
  );

  const blobToDataUrl = useCallback((blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && reader.result) {
          resolve(reader.result);
        } else {
          reject(new Error('Empty image data'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.readAsDataURL(blob);
    });
  }, []);

  const readImageFromClipboard = useCallback(async (): Promise<string | null> => {
    if (typeof navigator.clipboard?.read !== 'function') {
      return null;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          return await blobToDataUrl(blob);
        }
      }
      return null;
    } catch {
      return null;
    }
  }, [blobToDataUrl]);

  const handleImageFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) {
        showToast('Please select or drop a valid image file (PNG, JPG, WebP).', 'error');
        return;
      }
      try {
        const dataUrl = await blobToDataUrl(file);
        setPastedPreview(dataUrl);
        await analyzeImageBase64(dataUrl, promptInputRef.current.trim() || undefined);
      } catch {
        showToast('Could not read the selected image.', 'error');
      }
    },
    [analyzeImageBase64, blobToDataUrl, showToast]
  );

  const openSnapDropzoneModal = useCallback(() => {
    onCloseSettings();
    onCloseHelp();
    setRoleQuickOpen(false);
    setAskBarOpen(false);
    setSnapModalOpen(true);
    window.setTimeout(() => snapDropzoneRef.current?.focus(), 40);
  }, [onCloseHelp, onCloseSettings]);

  const handleManualClipboardRead = useCallback(async () => {
    const clipboardDataUrl = await readImageFromClipboard();
    if (clipboardDataUrl) {
      setPastedPreview(clipboardDataUrl);
      await analyzeImageBase64(clipboardDataUrl, promptInputRef.current.trim() || undefined);
      return;
    }
    showToast('No image found in clipboard yet — take a screenshot (Win+Shift+S) and press Ctrl+V.', 'info');
    snapDropzoneRef.current?.focus();
  }, [analyzeImageBase64, readImageFromClipboard, showToast]);

  const disarmScreenCapture = useCallback(() => {
    setScreenArmed(false);
    if (armedVideoRef.current) {
      armedVideoRef.current.srcObject = null;
      armedVideoRef.current = null;
    }
    armedScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
    armedScreenStreamRef.current = null;
  }, []);

  const setHudCaptureHidden = useCallback((hidden: boolean) => {
    const hudEl = hudRef.current;
    if (hudEl) {
      hudEl.style.visibility = hidden ? 'hidden' : 'visible';
      hudEl.style.opacity = hidden ? '0' : '1';
    }
    const settingsEl = document.getElementById('gravix-settings-drawer');
    if (settingsEl) {
      settingsEl.style.visibility = hidden ? 'hidden' : 'visible';
      settingsEl.style.opacity = hidden ? '0' : '1';
    }
    const helpEl = document.getElementById('gravix-help-modal');
    if (helpEl) {
      helpEl.style.visibility = hidden ? 'hidden' : 'visible';
      helpEl.style.opacity = hidden ? '0' : '1';
    }
  }, []);

  const withHudHiddenForCapture = useCallback(
    async <T,>(captureFn: () => Promise<T>): Promise<T> => {
      setHudCaptureHidden(true);
      try {
        await new Promise((r) => setTimeout(r, 100));
        return await captureFn();
      } finally {
        setHudCaptureHidden(false);
      }
    },
    [setHudCaptureHidden]
  );

  const grabFrameFromArmedStream = useCallback(async (): Promise<string> => {
    const stream = armedScreenStreamRef.current;
    const videoEl = armedVideoRef.current;
    if (!stream || !videoEl || stream.getVideoTracks().every((t) => t.readyState === 'ended')) {
      throw new Error('Armed screen stream is not active');
    }

    if (videoEl.readyState < 2) {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('Screen frame timed out')), 2500);
        videoEl.onloadeddata = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
    }

    return await withHudHiddenForCapture(async () => {
      const width = videoEl.videoWidth || 1280;
      const height = videoEl.videoHeight || 720;
      const scale = Math.min(1, 1440 / width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize canvas for screen frame');
      }
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.86);
    });
  }, [withHudHiddenForCapture]);

  const armScreenCapture = useCallback(
    async (options?: { captureImmediately?: boolean }): Promise<boolean> => {
      const captureImmediately = Boolean(options?.captureImmediately);
      setToast(null);

      // Electron desktop app captures silently without any permission dialog
      if (isElectron && window.gravixElectron?.captureScreen) {
        setLiveMode(true);
        setScreenArmed(true);
        if (captureImmediately) {
          setCapturingFrame(true);
          try {
            const captureScreen = window.gravixElectron.captureScreen;
            const dataUrl = await withHudHiddenForCapture(() => captureScreen());
            if (dataUrl) {
              setPastedPreview(dataUrl);
              await analyzeImageBase64(dataUrl, promptInputRef.current.trim() || undefined);
            } else {
              showToast('Silent screen capture returned empty frame.', 'error');
            }
          } finally {
            setCapturingFrame(false);
          }
        } else {
          showToast('Silent screen capture ready — press Alt+S or click Snap anytime.');
        }
        return true;
      }

      // Already armed in browser memory
      if (
        armedScreenStreamRef.current &&
        armedScreenStreamRef.current.getVideoTracks().some((t) => t.readyState === 'live')
      ) {
        setLiveMode(true);
        setScreenArmed(true);
        if (captureImmediately) {
          setCapturingFrame(true);
          try {
            const dataUrl = await grabFrameFromArmedStream();
            setPastedPreview(dataUrl);
            await analyzeImageBase64(dataUrl, promptInputRef.current.trim() || undefined);
          } catch {
            disarmScreenCapture();
            openSnapDropzoneModal();
          } finally {
            setCapturingFrame(false);
          }
        }
        return true;
      }

      setCapturingFrame(true);
      let stream: MediaStream | null = null;
      try {
        if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
          throw new Error('Display capture unavailable');
        }

        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });

        const videoEl = document.createElement('video');
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.srcObject = stream;

        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('Screen frame timed out')), 4000);
          videoEl.onloadeddata = () => {
            window.clearTimeout(timer);
            resolve();
          };
          void videoEl.play().catch(() => {});
        });

        stream.getVideoTracks().forEach((track) => {
          track.onended = () => {
            disarmScreenCapture();
          };
        });

        armedScreenStreamRef.current = stream;
        armedVideoRef.current = videoEl;
        setScreenArmed(true);
        setLiveMode(true);
        setSnapModalOpen(false);

        if (captureImmediately) {
          const dataUrl = await grabFrameFromArmedStream();
          setPastedPreview(dataUrl);
          await analyzeImageBase64(dataUrl, promptInputRef.current.trim() || undefined);
        } else {
          showToast('Screen Capture Armed — press Alt+S or click Snap anytime with zero popups.');
        }
        return true;
      } catch {
        stream?.getTracks().forEach((t) => t.stop());
        if (captureImmediately) {
          const clipboardDataUrl = await readImageFromClipboard();
          if (clipboardDataUrl) {
            setPastedPreview(clipboardDataUrl);
            await analyzeImageBase64(clipboardDataUrl, promptInputRef.current.trim() || undefined);
            return true;
          }
        }
        openSnapDropzoneModal();
        return false;
      } finally {
        setCapturingFrame(false);
      }
    },
    [
      analyzeImageBase64,
      disarmScreenCapture,
      grabFrameFromArmedStream,
      isElectron,
      openSnapDropzoneModal,
      readImageFromClipboard,
      showToast,
      withHudHiddenForCapture,
    ]
  );

  const handleCaptureScreenFrame = useCallback(
    async (options?: { allowToggleModal?: boolean }) => {
      const now = Date.now();
      if (now - lastSnapAtRef.current < 350) return;
      lastSnapAtRef.current = now;

      if (options?.allowToggleModal && snapModalOpen) {
        setSnapModalOpen(false);
        return;
      }

      // Fast path 1: Electron silent desktopCapturer (<1s, zero dialog)
      if (isElectron && window.gravixElectron?.captureScreen) {
        setToast(null);
        setCapturingFrame(true);
        try {
          const captureScreen = window.gravixElectron.captureScreen;
          const dataUrl = await withHudHiddenForCapture(() => captureScreen());
          if (dataUrl) {
            setLiveMode(true);
            setScreenArmed(true);
            setPastedPreview(dataUrl);
            await analyzeImageBase64(dataUrl, promptInputRef.current.trim() || undefined);
            return;
          }
        } finally {
          setCapturingFrame(false);
        }
      }

      // Fast path 2: Browser armed persistent MediaStream (<1s canvas draw, zero popups)
      if (
        armedScreenStreamRef.current &&
        armedScreenStreamRef.current.getVideoTracks().some((t) => t.readyState === 'live')
      ) {
        setToast(null);
        setCapturingFrame(true);
        try {
          const dataUrl = await grabFrameFromArmedStream();
          setPastedPreview(dataUrl);
          await analyzeImageBase64(dataUrl, promptInputRef.current.trim() || undefined);
          return;
        } catch {
          disarmScreenCapture();
        } finally {
          setCapturingFrame(false);
        }
      }

      // Initial arm + capture (or clipboard / dropzone fallback if blocked/cancelled)
      await armScreenCapture({ captureImmediately: true });
    },
    [
      analyzeImageBase64,
      armScreenCapture,
      disarmScreenCapture,
      grabFrameFromArmedStream,
      isElectron,
      snapModalOpen,
      withHudHiddenForCapture,
    ]
  );

  triggerInstantSnapRef.current = handleCaptureScreenFrame;

  const handleAnswerLast = useCallback(() => {
    const pendingPhrase = autoTriggerBufferRef.current.trim();
    const interviewerLines = transcriptRef.current.filter((t) => t.speaker === 'interviewer');
    const targetPhrase =
      pendingPhrase ||
      interviewerLines[interviewerLines.length - 1]?.text ||
      transcriptRef.current[transcriptRef.current.length - 1]?.text;
    if (!targetPhrase) {
      setAskBarOpen(true);
      setTimeout(() => askInputRef.current?.focus(), 40);
      return;
    }
    autoTriggerBufferRef.current = '';
    void triggerAnswer(targetPhrase);
  }, [triggerAnswer]);

  // Register remote companion / mini-HUD commands
  useEffect(() => {
    registerCommandHandler((cmd, customText) => {
      if (cmd === 'answer_last') {
        handleAnswerLast();
      } else if (cmd === 'snap_screen') {
        if (pastedPreview) {
          void analyzeImageBase64(pastedPreview, promptInput.trim() || undefined);
        } else {
          void handleCaptureScreenFrame();
        }
      } else if (
        cmd === 'shorter' ||
        cmd === 'code_only' ||
        cmd === 'edge_cases' ||
        cmd === 'step_by_step'
      ) {
        const latestPrompt = answersRef.current[0]?.prompt || 'Last interview question';
        void triggerAnswer(
          latestPrompt,
          cmd === 'code_only' ? 'coding' : undefined,
          cmd as FollowUpAction
        );
      } else if (cmd === 'custom_prompt' && customText) {
        void triggerAnswer(customText);
      }
    });
  }, [
    analyzeImageBase64,
    handleAnswerLast,
    handleCaptureScreenFrame,
    pastedPreview,
    promptInput,
    registerCommandHandler,
    triggerAnswer,
  ]);

  const commitTranscriptLine = useCallback(
    (text: string, speaker: 'interviewer' | 'candidate', source: 'mic' | 'tab-audio' | 'manual') => {
      const cleaned = text.trim();
      if (!cleaned) return;

      // Speaker separation: when Tab Audio is active, treat Mic speech as the candidate's own voice
      const effectiveSpeaker: 'interviewer' | 'candidate' =
        source === 'tab-audio'
          ? 'interviewer'
          : source === 'mic' && tabAudioActiveRef.current
            ? 'candidate'
            : speaker;

      const entry: TranscriptEntry = {
        id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        speaker: effectiveSpeaker,
        text: cleaned,
        timestamp: nowTimeLabel(),
        source,
      };
      onAddTranscript(entry);

      if (!autoTriggerEnabledRef.current) return;

      // If Tab Audio (remote speaker voice) is active, ignore Mic speech for auto-triggering
      if (tabAudioActiveRef.current && source !== 'tab-audio') {
        return;
      }

      if (effectiveSpeaker !== 'interviewer') {
        return;
      }

      const currentBuffer = autoTriggerBufferRef.current.trim();
      if (
        currentBuffer.toLowerCase() === cleaned.toLowerCase() ||
        currentBuffer.toLowerCase().endsWith(cleaned.toLowerCase()) ||
        lastDispatchedAutoTextRef.current.toLowerCase() === cleaned.toLowerCase()
      ) {
        return;
      }

      autoTriggerBufferRef.current = currentBuffer ? `${currentBuffer} ${cleaned}` : cleaned;
      scheduleSilenceAutoTrigger(1500);
    },
    [onAddTranscript, scheduleSilenceAutoTrigger]
  );

  const shouldPrioritizeGeminiMic = useCallback((spoken: CopilotProfile['spokenLanguage']): boolean => {
    return spoken === 'auto' || spoken === 'mr-IN' || spoken === 'hi-IN';
  }, []);

  const pickSupportedAudioMimeType = useCallback((): string => {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
      'audio/ogg',
    ];
    return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? '';
  }, []);

  const createStandaloneClipLoop = useCallback(
    (params: {
      stream: MediaStream;
      sourceLabel: 'mic' | 'tab-audio';
      clipDurationMs?: number;
      minRmsThreshold?: number;
      getPeakRms: () => number;
      getSampleCount: () => number;
      resetPeakRms: () => void;
      isAudioMeterActive: () => boolean;
      onTranscriptText: (text: string) => void;
    }): (() => void) => {
      const {
        stream,
        clipDurationMs = 3500,
        minRmsThreshold = 0.004,
        getPeakRms,
        getSampleCount,
        resetPeakRms,
        isAudioMeterActive,
        onTranscriptText,
      } = params;

      const preferredMime = pickSupportedAudioMimeType();
      let cancelled = false;
      let activeRecorder: MediaRecorder | null = null;
      let stopTimeoutId: number | null = null;

      const recordNextClip = () => {
        if (cancelled) return;
        const liveTracks = stream.getAudioTracks().filter((t) => t.readyState === 'live');
        if (liveTracks.length === 0) return;

        resetPeakRms();

        let recorder: MediaRecorder;
        try {
          recorder = preferredMime
            ? new MediaRecorder(stream, { mimeType: preferredMime })
            : new MediaRecorder(stream);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to start MediaRecorder for audio capture.';
          setTranscribeError(msg);
          showToast(msg, 'error');
          return;
        }

        activeRecorder = recorder;
        const chunks: Blob[] = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunks.push(ev.data);
          }
        };

        recorder.onstop = () => {
          if (stopTimeoutId !== null) {
            window.clearTimeout(stopTimeoutId);
            stopTimeoutId = null;
          }

          const observedPeak = getPeakRms();
          const sampleCount = getSampleCount();
          const meterRunning = isAudioMeterActive();

          if (cancelled) {
            return;
          }

          // Start the next standalone 3.5s clip immediately so every blob has a fresh container header
          recordNextClip();

          if (chunks.length === 0) return;
          const effectiveMime = recorder.mimeType || preferredMime || 'audio/webm';
          const blob = new Blob(chunks, { type: effectiveMime });
          if (blob.size < 1200) return;

          // Only skip silent chunks when the RMS meter actually sampled live audio during this clip
          if (meterRunning && sampleCount >= 2 && observedPeak < minRmsThreshold) {
            return;
          }

          const reader = new FileReader();
          reader.onloadend = async () => {
            if (cancelled) return;
            const base64 = typeof reader.result === 'string' ? reader.result : '';
            if (!base64) return;
            try {
              const text = await transcribeAudioChunk(
                base64,
                effectiveMime,
                spokenLanguageRef.current
              );
              setTranscribeError(null);
              if (text && !cancelled) {
                onTranscriptText(text);
              }
            } catch (err) {
              const msg =
                err instanceof Error ? err.message : 'Audio transcription failed.';
              setTranscribeError(msg);
              showToast(msg, 'error');
            }
          };
          reader.readAsDataURL(blob);
        };

        // Never pass a timeslice to start(); stopping after 3.5s guarantees a valid WebM/MP4 header on every clip
        recorder.start();
        stopTimeoutId = window.setTimeout(() => {
          if (recorder.state === 'recording') {
            recorder.stop();
          }
        }, clipDurationMs);
      };

      recordNextClip();

      return () => {
        cancelled = true;
        if (stopTimeoutId !== null) {
          window.clearTimeout(stopTimeoutId);
          stopTimeoutId = null;
        }
        if (activeRecorder && activeRecorder.state !== 'inactive') {
          try {
            activeRecorder.stop();
          } catch {
            // Ignore stop errors during teardown
          }
        }
        activeRecorder = null;
      };
    },
    [pickSupportedAudioMimeType, showToast]
  );

  const micPeakRmsRef = useRef(0);
  const micRmsSampleCountRef = useRef(0);
  const tabPeakRmsRef = useRef(0);
  const tabRmsSampleCountRef = useRef(0);

  const startGeminiMicChunkLoop = useCallback(
    (stream: MediaStream) => {
      micClipLoopStopRef.current?.();
      micClipLoopStopRef.current = createStandaloneClipLoop({
        stream,
        sourceLabel: 'mic',
        clipDurationMs: 3500,
        minRmsThreshold: 0.004,
        getPeakRms: () => micPeakRmsRef.current,
        getSampleCount: () => micRmsSampleCountRef.current,
        resetPeakRms: () => {
          micPeakRmsRef.current = 0;
          micRmsSampleCountRef.current = 0;
        },
        isAudioMeterActive: () => audioCtxRef.current?.state === 'running',
        onTranscriptText: (text) => {
          setMicInterim('');
          commitTranscriptLine(text, speakerModeRef.current, 'mic');
        },
      });
    },
    [commitTranscriptLine, createStandaloneClipLoop]
  );

  const stopMic = useCallback(() => {
    setMicActive(false);
    setMicInterim('');
    setMicLevel(0);
    micPeakRmsRef.current = 0;
    micRmsSampleCountRef.current = 0;
    if (!tabAudioActiveRef.current) {
      setTranscribeError(null);
      clearSilenceAutoTrigger(true);
    }
    if (micMeterIntervalRef.current !== null) {
      window.clearInterval(micMeterIntervalRef.current);
      micMeterIntervalRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    micClipLoopStopRef.current?.();
    micClipLoopStopRef.current = null;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
  }, [clearSilenceAutoTrigger]);

  const resolveSpeechRecognitionLang = useCallback((spoken: CopilotProfile['spokenLanguage']): string => {
    if (spoken === 'hi-IN' || spoken === 'mr-IN' || spoken === 'en-IN') {
      return spoken;
    }
    return 'en-IN';
  }, []);

  useEffect(() => {
    if (!micActive || !micStreamRef.current) return;
    const stream = micStreamRef.current;
    const prioritizeGemini = shouldPrioritizeGeminiMic(profile.spokenLanguage);

    if (prioritizeGemini && !micClipLoopStopRef.current) {
      startGeminiMicChunkLoop(stream);
    } else if (!prioritizeGemini && micClipLoopStopRef.current && recognitionRef.current) {
      micClipLoopStopRef.current();
      micClipLoopStopRef.current = null;
    }

    const rec = recognitionRef.current;
    const nextLang = resolveSpeechRecognitionLang(profile.spokenLanguage);
    if (rec && rec.lang !== nextLang) {
      rec.lang = nextLang;
      try {
        rec.stop();
      } catch {
        // Ignore if already stopped
      }
    }
  }, [
    micActive,
    profile.spokenLanguage,
    resolveSpeechRecognitionLang,
    shouldPrioritizeGeminiMic,
    startGeminiMicChunkLoop,
  ]);

  const startMicListening = useCallback(async (): Promise<boolean> => {
    if (micStreamRef.current) {
      setMicActive(true);
      return true;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      setMicActive(true);
      setTranscribeError(null);

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const audioCtx = new AudioCtx();
        void audioCtx.resume().catch(() => {});
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        try {
          const silentGain = audioCtx.createGain();
          silentGain.gain.value = 0;
          analyser.connect(silentGain);
          silentGain.connect(audioCtx.destination);
        } catch {
          // Ignore silent sink failure
        }
        const timeDomainData = new Uint8Array(analyser.fftSize);

        const sampleMicRms = () => {
          if (!micStreamRef.current) return;
          if (audioCtx.state === 'suspended') {
            void audioCtx.resume().catch(() => {});
          }
          analyser.getByteTimeDomainData(timeDomainData);
          let sumSq = 0;
          for (let i = 0; i < timeDomainData.length; i += 1) {
            const sample = (timeDomainData[i] - 128) / 128;
            sumSq += sample * sample;
          }
          const rms = Math.sqrt(sumSq / timeDomainData.length);
          micRmsSampleCountRef.current += 1;
          if (rms > micPeakRmsRef.current) {
            micPeakRmsRef.current = rms;
          }
          setMicLevel(Math.min(100, Math.round(rms * 450)));
        };

        // Interval guarantees RMS sampling continues even when main tab is backgrounded
        micMeterIntervalRef.current = window.setInterval(sampleMicRms, 120);

        const updateMeter = () => {
          if (!micStreamRef.current) return;
          sampleMicRms();
          animFrameRef.current = requestAnimationFrame(updateMeter);
        };
        updateMeter();
      }

      const SpeechRecConstructor =
        (window as unknown as { SpeechRecognition?: new () => BrowserSpeechRecognition })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => BrowserSpeechRecognition })
          .webkitSpeechRecognition;

      const prioritizeGemini = shouldPrioritizeGeminiMic(spokenLanguageRef.current);

      if (prioritizeGemini || !SpeechRecConstructor) {
        startGeminiMicChunkLoop(stream);
      }

      if (SpeechRecConstructor) {
        const rec = new SpeechRecConstructor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = resolveSpeechRecognitionLang(spokenLanguageRef.current);
        recognitionRef.current = rec;

        rec.onresult = (event) => {
          let interim = '';
          const geminiPrimary = shouldPrioritizeGeminiMic(spokenLanguageRef.current);
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const phrase = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              if (!geminiPrimary) {
                commitTranscriptLine(phrase, speakerModeRef.current, 'mic');
              }
            } else {
              interim += phrase;
            }
          }
          // Ignore mic interim for auto-trigger timing when Tab Audio is handling interviewer speech
          if (
            interim.trim() &&
            !tabAudioActiveRef.current &&
            speakerModeRef.current === 'interviewer' &&
            autoTriggerBufferRef.current
          ) {
            scheduleSilenceAutoTrigger(1500);
          }
          setMicInterim(tabAudioActiveRef.current ? '' : interim);
        };

        rec.onerror = (err) => {
          if (err.error === 'not-allowed') {
            showToast('Microphone access denied. Allow mic permission in browser settings.', 'error');
            stopMic();
          } else if (
            (err.error === 'network' || err.error === 'language-not-supported') &&
            !micClipLoopStopRef.current &&
            micStreamRef.current
          ) {
            startGeminiMicChunkLoop(micStreamRef.current);
          }
        };

        rec.onend = () => {
          if (micStreamRef.current && recognitionRef.current === rec) {
            try {
              rec.start();
            } catch {
              // Ignore restart error
            }
          }
        };

        try {
          rec.start();
        } catch {
          if (!micClipLoopStopRef.current) {
            startGeminiMicChunkLoop(stream);
          }
        }
      }

      return true;
    } catch {
      showToast('Could not access microphone. Check browser permissions and try again.', 'error');
      stopMic();
      return false;
    }
  }, [
    commitTranscriptLine,
    resolveSpeechRecognitionLang,
    scheduleSilenceAutoTrigger,
    shouldPrioritizeGeminiMic,
    showToast,
    startGeminiMicChunkLoop,
    stopMic,
  ]);

  const toggleMic = async () => {
    if (micActive) {
      stopMic();
      return;
    }
    setToast(null);
    await startMicListening();
  };

  const stopTabAudio = useCallback(() => {
    setTabAudioActive(false);
    setTabAudioLevel(0);
    tabPeakRmsRef.current = 0;
    tabRmsSampleCountRef.current = 0;
    clearSilenceAutoTrigger(true);
    setSpeakerMode('interviewer');
    if (!micStreamRef.current) {
      setTranscribeError(null);
    }
    if (tabMeterIntervalRef.current !== null) {
      window.clearInterval(tabMeterIntervalRef.current);
      tabMeterIntervalRef.current = null;
    }
    if (tabAnimFrameRef.current) {
      cancelAnimationFrame(tabAnimFrameRef.current);
      tabAnimFrameRef.current = null;
    }
    tabClipLoopStopRef.current?.();
    tabClipLoopStopRef.current = null;
    tabAudioStreamRef.current?.getTracks().forEach((t) => t.stop());
    tabAudioStreamRef.current = null;
    tabAudioCtxRef.current?.close().catch(() => {});
    tabAudioCtxRef.current = null;
  }, [clearSilenceAutoTrigger]);

  const fallbackToMicOnly = useCallback(async () => {
    stopTabAudio();
    setSpeakerMode('interviewer');
    const started = await startMicListening();
    if (started) {
      showToast(
        "Mic Mode Active (Open in new browser tab & check 'Share tab audio' for direct tab capture)",
        'info'
      );
    }
  }, [showToast, startMicListening, stopTabAudio]);

  const toggleTabAudio = async () => {
    if (tabAudioActive) {
      stopTabAudio();
      return;
    }

    setToast(null);
    setTranscribeError(null);

    if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
      await fallbackToMicOnly();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      stream.getVideoTracks().forEach((t) => t.stop());

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        await fallbackToMicOnly();
        return;
      }

      const audioOnlyStream = new MediaStream(audioTracks);
      tabAudioStreamRef.current = audioOnlyStream;
      clearSilenceAutoTrigger(true);
      setSpeakerMode('candidate');
      setTabAudioActive(true);
      setToast(null);

      audioTracks.forEach((track) => {
        track.onended = () => stopTabAudio();
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const audioCtx = new AudioCtx();
        void audioCtx.resume().catch(() => {});
        tabAudioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(audioOnlyStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        try {
          const silentGain = audioCtx.createGain();
          silentGain.gain.value = 0;
          analyser.connect(silentGain);
          silentGain.connect(audioCtx.destination);
        } catch {
          // Ignore silent sink failure
        }
        const timeDomainData = new Uint8Array(analyser.fftSize);

        const sampleTabRms = () => {
          if (!tabAudioStreamRef.current) return;
          if (audioCtx.state === 'suspended') {
            void audioCtx.resume().catch(() => {});
          }
          analyser.getByteTimeDomainData(timeDomainData);
          let sumSq = 0;
          for (let i = 0; i < timeDomainData.length; i += 1) {
            const sample = (timeDomainData[i] - 128) / 128;
            sumSq += sample * sample;
          }
          const rms = Math.sqrt(sumSq / timeDomainData.length);
          tabRmsSampleCountRef.current += 1;
          if (rms > tabPeakRmsRef.current) {
            tabPeakRmsRef.current = rms;
          }
          setTabAudioLevel(Math.min(100, Math.round(rms * 450)));
        };

        // Interval guarantees Tab Audio RMS & waveform keep running when browser switches focus to Meet/YouTube
        tabMeterIntervalRef.current = window.setInterval(sampleTabRms, 120);

        const updateTabMeter = () => {
          if (!tabAudioStreamRef.current) return;
          sampleTabRms();
          tabAnimFrameRef.current = requestAnimationFrame(updateTabMeter);
        };
        updateTabMeter();
      }

      tabClipLoopStopRef.current = createStandaloneClipLoop({
        stream: audioOnlyStream,
        sourceLabel: 'tab-audio',
        clipDurationMs: 3500,
        minRmsThreshold: 0.004,
        getPeakRms: () => tabPeakRmsRef.current,
        getSampleCount: () => tabRmsSampleCountRef.current,
        resetPeakRms: () => {
          tabPeakRmsRef.current = 0;
          tabRmsSampleCountRef.current = 0;
        },
        isAudioMeterActive: () => tabAudioCtxRef.current?.state === 'running',
        onTranscriptText: (text) => {
          commitTranscriptLine(text, 'interviewer', 'tab-audio');
        },
      });

      // Automatically launch Always-On-Top Document PiP overlay so user sees HUD above their Meeting/YouTube tab
      if (!isElectron && onAutoOpenPopOutRef.current) {
        const popResult = await onAutoOpenPopOutRef.current();
        if (!popResult.opened && popResult.mode === 'blocked') {
          showToast(
            'Tab Audio active — click Pop-Out Overlay (⧉) in the HUD bar to float above your meeting tab.',
            'info'
          );
        }
      }
    } catch {
      await fallbackToMicOnly();
    }
  };

  // Sync Live Mode state with Electron main process (dynamically registers/unregisters global Alt+S)
  useEffect(() => {
    window.gravixElectron?.setLiveMode?.(isLiveSession);
  }, [isLiveSession]);

  // Listen for silent Alt+S screen captures triggered in Electron main process
  useEffect(() => {
    if (!isElectron || !window.gravixElectron?.onScreenCaptured) return;
    return window.gravixElectron.onScreenCaptured((dataUrl) => {
      if (!dataUrl) return;
      const now = Date.now();
      if (now - lastSnapAtRef.current < 350) return;
      lastSnapAtRef.current = now;
      setPastedPreview(dataUrl);
      void analyzeImageBase64(dataUrl, promptInputRef.current.trim() || undefined);
    });
  }, [analyzeImageBase64, isElectron]);

  // Robust global hotkeys with { capture: true }
  useEffect(() => {
    const handleGlobalHotkeys = (e: KeyboardEvent) => {
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      // Ctrl+Shift+H for Focus Notes view
      if (isCtrlOrCmd && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        if (window.gravixElectron?.isElectron) {
          window.gravixElectron.hideWindow();
        }
        return;
      }

      // Alt+S for instant screen capture
      if (e.altKey && !isCtrlOrCmd && !e.shiftKey && e.code === 'KeyS') {
        e.preventDefault();
        void handleCaptureScreenFrame();
        return;
      }

      // Ctrl + Enter or Alt + A for immediate answer generation
      if ((isCtrlOrCmd && e.key === 'Enter') || (e.altKey && !isCtrlOrCmd && e.code === 'KeyA')) {
        e.preventDefault();
        const pendingAccumulated = autoTriggerBufferRef.current.trim();
        const interviewerLines = transcriptRef.current.filter((t) => t.speaker === 'interviewer');
        const targetText =
          promptInputRef.current.trim() ||
          pendingAccumulated ||
          interviewerLines[interviewerLines.length - 1]?.text ||
          transcriptRef.current[transcriptRef.current.length - 1]?.text ||
          'Answer the interviewer’s latest question.';
        if (promptInputRef.current.trim()) {
          setPromptInput('');
        }
        autoTriggerBufferRef.current = '';
        void triggerAnswer(targetText);
        return;
      }
    };

    window.addEventListener('keydown', handleGlobalHotkeys, { capture: true });
    const activePipWin = pipWindow && pipWindow !== window && !pipWindow.closed ? pipWindow : null;
    activePipWin?.addEventListener('keydown', handleGlobalHotkeys, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleGlobalHotkeys, { capture: true });
      activePipWin?.removeEventListener('keydown', handleGlobalHotkeys, { capture: true });
    };
  }, [handleCaptureScreenFrame, pipWindow, triggerAnswer]);

  // Bind Alt+S instant screen capture ONLY when Live Mode / active session is ON
  useEffect(() => {
    if (!isLiveSession) return;
    const handleAltS = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyS') {
        e.preventDefault();
        void triggerInstantSnapRef.current?.();
      }
    };
    window.addEventListener('keydown', handleAltS, true);
    return () => window.removeEventListener('keydown', handleAltS, true);
  }, [isLiveSession]);

  const toggleLiveMode = useCallback(() => {
    if (isLiveSession) {
      setLiveMode(false);
      disarmScreenCapture();
      stopMic();
      stopTabAudio();
      showToast('Live Mode ended — Alt+S shortcut deactivated.');
      return;
    }
    setLiveMode(true);
    showToast(
      isElectron
        ? 'Live Mode ON — press Alt+S anywhere for silent instant screen grab.'
        : 'Live Mode ON — click Arm Screen once for zero-popup Alt+S capture.'
    );
  }, [disarmScreenCapture, isElectron, isLiveSession, showToast, stopMic, stopTabAudio]);

  useEffect(() => {
    if (!pendingPastedImage) return;
    setPastedPreview(pendingPastedImage);
    void analyzeImageBase64(pendingPastedImage, promptInputRef.current.trim() || undefined);
    onClearPendingPastedImage();
  }, [analyzeImageBase64, onClearPendingPastedImage, pendingPastedImage]);

  useEffect(() => {
    return () => {
      window.gravixElectron?.setLiveMode?.(false);
      clearSilenceAutoTrigger(true);
      disarmScreenCapture();
      stopMic();
      stopTabAudio();
      abortControllerRef.current?.abort();
    };
  }, [clearSilenceAutoTrigger, disarmScreenCapture, stopMic, stopTabAudio]);

  const handleUploadImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void handleImageFile(file);
    e.target.value = '';
  };

  const handleCopyAnswer = async (card: AnswerCard) => {
    try {
      await navigator.clipboard.writeText(card.markdownContent);
      setCopiedId(card.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore
    }
  };

  const handlePromptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = promptInput.trim();
    const pendingAccumulated = autoTriggerBufferRef.current.trim();
    const latestLine =
      pendingAccumulated ||
      transcriptRef.current.filter((t) => t.speaker === 'interviewer').slice(-1)[0]?.text ||
      transcriptRef.current[transcriptRef.current.length - 1]?.text ||
      '';
    const targetQuestion = typed || latestLine;
    if (!targetQuestion) return;
    if (typed) setPromptInput('');
    autoTriggerBufferRef.current = '';
    void triggerAnswer(targetQuestion);
  };

  const handleAskButtonClick = () => {
    onCloseSettings();
    onCloseHelp();
    setRoleQuickOpen(false);
    setRatingPopoverOpen(false);
    setSnapModalOpen(false);
    const pendingAccumulated = autoTriggerBufferRef.current.trim();
    if (!askBarOpen && (micActive || tabAudioActive) && countWords(pendingAccumulated) >= 2) {
      autoTriggerBufferRef.current = '';
      void triggerAnswer(pendingAccumulated);
      return;
    }
    const nextOpen = !askBarOpen;
    setAskBarOpen(nextOpen);
    if (nextOpen) {
      setTimeout(() => askInputRef.current?.focus(), 40);
    }
  };

  const handleRolePillClick = () => {
    onCloseSettings();
    onCloseHelp();
    setAskBarOpen(false);
    setRatingPopoverOpen(false);
    setSnapModalOpen(false);
    setRoleQuickOpen((prev) => !prev);
  };

  const handleRatingPillClick = () => {
    onCloseSettings();
    onCloseHelp();
    setAskBarOpen(false);
    setRoleQuickOpen(false);
    setSnapModalOpen(false);
    setRatingPopoverOpen((prev) => !prev);
  };

  const roleBadge =
    QUICK_ROLE_OPTIONS.find((r) => r.value === profile.targetRoleCategory)?.short ?? 'SDE';
  const replyBadge =
    QUICK_REPLY_OPTIONS.find((r) => r.value === profile.responseLanguage)?.short ?? 'EN';
  const spokenBadge =
    QUICK_SPOKEN_OPTIONS.find((s) => s.value === profile.spokenLanguage)?.short ?? 'Auto';

  const activeCard = answers[activeAnswerIndex] ?? answers[0];
  const activeCardId = activeCard?.id ?? null;

  const toggleTeleprompter = () => {
    setTeleprompterEnabled((prev) => {
      const next = !prev;
      saveTeleprompterEnabled(next);
      setTeleprompterPaused(false);
      scrollCarryRef.current = 0;
      return next;
    });
  };

  const handleSelectTeleprompterSpeed = (speed: TeleprompterSpeed) => {
    setTeleprompterSpeed(speed);
    saveTeleprompterSpeed(speed);
  };

  // Reset scroll to top when switching to a newly generated or selected answer
  useEffect(() => {
    scrollCarryRef.current = 0;
    if (answerScrollRef.current) {
      answerScrollRef.current.scrollTop = 0;
    }
    setTeleprompterPaused(false);
  }, [activeCardId]);

  // Smooth Teleprompter Auto-Scroll Engine (pauses automatically on hover or manual Pause)
  useEffect(() => {
    if (
      !answerDrawerOpen ||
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
    answerDrawerOpen,
    pipWindow,
    teleprompterEnabled,
    teleprompterHoverPaused,
    teleprompterPaused,
    teleprompterSpeed,
  ]);
  const liveTranscriptVisible =
    (micActive || tabAudioActive || Boolean(transcribeError)) && !askBarOpen;
  const liveArmPromptVisible =
    isLiveSession &&
    !isElectron &&
    !screenArmed &&
    !answerDrawerOpen &&
    !askBarOpen &&
    !snapModalOpen &&
    !roleQuickOpen &&
    !liveTranscriptVisible;
  const anyDrawerOpen =
    answerDrawerOpen ||
    askBarOpen ||
    roleQuickOpen ||
    ratingPopoverOpen ||
    settingsOpen ||
    helpOpen ||
    liveTranscriptVisible ||
    snapModalOpen ||
    liveArmPromptVisible;

  const defaultRatingRoleTag: RatingRoleTag =
    profile.targetRoleCategory === 'data-analyst' || profile.targetRoleCategory === 'data-scientist'
      ? 'Data Analyst'
      : profile.targetRoleCategory === 'python-fullstack'
        ? 'Full-Stack'
        : 'SDE';

  const frostedSurfaceStyle = {
    backgroundColor: `rgba(12, 16, 24, ${stealthConfig.hudOpacity})`,
    backdropFilter: stealthConfig.blurEnabled ? 'blur(16px)' : 'none',
    WebkitBackdropFilter: stealthConfig.blurEnabled ? 'blur(16px)' : 'none',
  };

  const statusDotColor =
    isLiveSession
      ? 'bg-emerald-400'
      : presence.connected
        ? 'bg-indigo-400'
        : 'bg-slate-500';

  const hudMaxWidthCss = isElectron ? 'min(680px, 95vw)' : 'min(820px, 95vw)';

  const hudPositionStyle: CSSProperties = isPoppedOut
    ? {
        width: '100%',
      }
    : !isElectron && hudPos
      ? {
          position: 'fixed',
          top: `${hudPos.y}px`,
          left: `${hudPos.x}px`,
          transform: 'none',
          zIndex: 9999,
          width: hudMaxWidthCss,
        }
      : {
          position: 'fixed',
          top: '4px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 9999,
          width: hudMaxWidthCss,
        };

  return (
    <div
      ref={hudRef}
      style={{ ...frostedSurfaceStyle, ...hudPositionStyle }}
      onMouseEnter={() => window.gravixElectron?.setIgnoreMouseEvents(false)}
      onMouseLeave={() => {
        if (!settingsOpen && !helpOpen && !anyDrawerOpen) {
          window.gravixElectron?.setIgnoreMouseEvents(true, { forward: true });
        }
      }}
      className={`${
        isPoppedOut
          ? 'w-full rounded-none border-b border-white/10 shadow-none'
          : `w-[95vw] ${isElectron ? 'max-w-[680px]' : 'max-w-[820px]'} rounded-[16px] border shadow-[0_14px_44px_rgba(0,0,0,0.58)] ${
              isDraggingHud ? 'border-indigo-400/40 select-none' : 'border-white/10'
            }`
      } overflow-hidden transition-[box-shadow,border-color] duration-200`}
    >
      {/* Top Control Bar — 2 clean rows on mobile & 680px PiP (<768px), single sleek horizontal bar on desktop (>=768px) */}
      <div
        className={`px-2.5 ${
          isElectron ? 'md:px-2' : 'md:px-2.5'
        } py-2 md:py-1.5 flex flex-wrap md:flex-nowrap items-center justify-between gap-1.5 md:gap-1 select-none`}
      >
        {/* Row 1 Left (order-1): Drag Handle + Gravix-Pulse Status Badge */}
        <div
          onPointerDown={handleGripPointerDown}
          onDoubleClick={handleGripDoubleClick}
          title={
            isPoppedOut
              ? 'Floating Always-On-Top Overlay'
              : isElectron
                ? 'Drag to move overlay window'
                : hudPos
                  ? 'Drag anywhere to move · Double-click to pin back to top-center'
                  : 'Drag anywhere to move · Pinned at top-center'
          }
          className={`${
            isElectron ? 'app-drag' : isPoppedOut ? '' : 'touch-none'
          } order-1 flex items-center gap-1.5 pr-1 text-slate-300 hover:text-white ${
            isPoppedOut ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
          } shrink-0 select-none`}
        >
          <GripVertical className="w-3.5 h-3.5 text-slate-500" />
          <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotColor}`} />
          <span className="text-xs font-semibold tracking-tight text-white whitespace-nowrap">
            Gravix-Pulse
          </span>
        </div>

        {/* Row 2 on Mobile/PiP / Center on Desktop (order-3 md:order-2): ALL Action Controls */}
        <div className="app-no-drag order-3 md:order-2 w-full md:w-auto flex flex-wrap md:flex-nowrap items-center gap-1.5 md:gap-1 pt-1.5 md:pt-0 border-t border-white/10 md:border-t-0">
          {/* Live Session Toggle */}
          <button
            type="button"
            onClick={toggleLiveMode}
            title={
              isLiveSession
                ? 'Live Mode ON (Alt+S instant screen capture active · Click to end session)'
                : 'Turn Live Mode ON to enable Alt+S instant screen capture'
            }
            className={`inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isLiveSession
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border-white/10'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isLiveSession ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            <span>Live</span>
          </button>

          {/* Live Mic Toggle */}
          <button
            type="button"
            onClick={toggleMic}
            title={micActive ? 'Stop Live Mic' : 'Start Live Mic'}
            className={`inline-flex items-center gap-1 h-7 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              micActive
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
                : 'bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10'
            }`}
          >
            {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5 text-slate-400" />}
            <span>{micActive ? 'Live Mic' : 'Mic'}</span>
            {micActive && (
              <span className="inline-flex items-end gap-[2px] h-3" aria-label={`Mic level ${micLevel}%`}>
                {[0.35, 0.65, 1, 0.7, 0.4].map((weight, idx) => (
                  <span
                    key={idx}
                    className="w-[2px] rounded-full bg-emerald-400 transition-[height] duration-75"
                    style={{
                      height: `${Math.max(20, Math.min(100, Math.round(micLevel * weight + 15)))}%`,
                    }}
                  />
                ))}
              </span>
            )}
          </button>

          {/* + Tab Audio Toggle */}
          <button
            type="button"
            onClick={toggleTabAudio}
            aria-label={tabAudioActive ? 'Stop tab audio' : 'Enable tab audio'}
            title={
              tabAudioActive
                ? 'Direct tab / system audio active (click to stop)'
                : 'Optional: capture interviewer tab audio directly (falls back to Mic Mode if blocked)'
            }
            className={`inline-flex items-center gap-1 h-7 ${
              isElectron ? 'px-1.5' : 'px-2'
            } text-[11px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
              tabAudioActive
                ? 'bg-indigo-500/25 text-indigo-300 border-indigo-400/40'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border-white/10'
            }`}
          >
            {tabAudioActive ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3 text-slate-400" />}
            <span>{tabAudioActive ? 'Tab Audio' : '+ Tab Audio'}</span>
            {tabAudioActive && (
              <span className="inline-flex items-end gap-[2px] h-3" aria-label={`Tab audio level ${tabAudioLevel}%`}>
                {[0.35, 0.7, 1, 0.65, 0.4].map((weight, idx) => (
                  <span
                    key={idx}
                    className="w-[2px] rounded-full bg-indigo-300 transition-[height] duration-75"
                    style={{
                      height: `${Math.max(20, Math.min(100, Math.round(tabAudioLevel * weight + 15)))}%`,
                    }}
                  />
                ))}
              </span>
            )}
          </button>

          {/* Instant Snap Screen Button */}
          <button
            type="button"
            onClick={() => void handleCaptureScreenFrame({ allowToggleModal: true })}
            disabled={capturingFrame}
            title={
              screenArmed
                ? 'Instant Capture Armed — click or press Alt+S for <1s capture with zero popups'
                : 'Capture screen frame (or arm zero-popup Alt+S capture)'
            }
            className={`inline-flex items-center gap-1 h-7 px-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
              screenArmed
                ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35'
                : snapModalOpen
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40'
                  : 'text-slate-200 bg-white/5 hover:bg-white/10 border-white/10'
            }`}
          >
            <Camera className={`w-3.5 h-3.5 ${screenArmed ? 'text-emerald-300' : 'text-indigo-300'}`} />
            <span>{capturingFrame ? 'Snap...' : 'Snap'}</span>
            {screenArmed && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
          </button>

          {/* Ask Button */}
          <button
            type="button"
            onClick={handleAskButtonClick}
            title="Ask AI or answer transcript question"
            className={`inline-flex items-center gap-1 h-7 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              askBarOpen
                ? 'bg-indigo-600 text-white border border-indigo-400/40'
                : 'bg-indigo-600/90 hover:bg-indigo-500 text-white border border-indigo-400/30'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Ask</span>
          </button>

          {/* Teleprompter Toggle */}
          <button
            type="button"
            onClick={toggleTeleprompter}
            aria-label="Toggle Smooth Teleprompter Mode"
            aria-pressed={teleprompterEnabled}
            title={
              teleprompterEnabled
                ? 'Teleprompter Mode ON (18px centered eye-contact auto-scroll · Click to disable)'
                : 'Enable Smooth Teleprompter Mode (18px centered auto-scroll)'
            }
            className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              teleprompterEnabled
                ? 'bg-indigo-600/90 text-white border-indigo-400/60 shadow-[0_0_12px_rgba(99,102,241,0.35)]'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border-white/10'
            }`}
          >
            <span aria-hidden="true">📜</span>
          </button>

          {/* Pop-Out Always-On-Top Overlay (Document PiP / Popup) */}
          {!isElectron && onTogglePopOut && (
            <button
              type="button"
              onClick={() => void onTogglePopOut()}
              aria-label={isPoppedOut ? 'Dock overlay back to tab' : 'Pop-Out Overlay'}
              aria-pressed={isPoppedOut}
              title={
                isPoppedOut
                  ? 'Overlay popped out (always-on-top) · Click to dock back into main tab'
                  : 'Pop-Out Always-On-Top Overlay (⧉) so HUD stays visible over Google Meet / YouTube'
              }
              className={`inline-flex items-center justify-center gap-1 h-7 px-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isPoppedOut
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/45 shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                  : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border-white/10'
              }`}
            >
              <span aria-hidden="true" className="text-[13px] leading-none">
                ⧉
              </span>
              <span className="hidden xl:inline text-[11px]">
                {isPoppedOut ? 'Dock' : 'Pop-Out'}
              </span>
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleUploadImage}
            className="hidden"
          />
        </div>

        {/* Row 1 Right on Mobile/PiP / Right on Desktop (order-2 md:order-3): Role/Lang Pill + Rating Pill + Settings (⚙️) + Help (?) */}
        <div className="app-no-drag order-2 md:order-3 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleRolePillClick}
            title="Switch Role Preset, Spoken Language & Reply Language"
            className={`inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              roleQuickOpen
                ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 border-white/10'
            }`}
          >
            <span className="md:hidden">
              {roleBadge} · {replyBadge}
            </span>
            <span className="hidden md:inline">
              {roleBadge} · {spokenBadge}→{replyBadge}
            </span>
          </button>

          <RatingPillButton
            summary={ratingsSummary}
            active={ratingPopoverOpen}
            onClick={handleRatingPillClick}
          />

          <button
            type="button"
            onClick={() => {
              setRoleQuickOpen(false);
              setRatingPopoverOpen(false);
              setSnapModalOpen(false);
              onCloseHelp();
              onToggleSettings();
            }}
            aria-label="Open Settings and Diagnostics"
            title="Context Setup, Phone Sync, Diagnostics & Privacy Guide"
            className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border transition-colors shrink-0 cursor-pointer ${
              settingsOpen
                ? 'bg-indigo-600 text-white border-indigo-400/50'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border-white/10'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setRoleQuickOpen(false);
              setRatingPopoverOpen(false);
              setSnapModalOpen(false);
              onCloseSettings();
              onToggleHelp();
            }}
            aria-label="Quick Start and FAQ"
            title="Quick Start & FAQ"
            className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border text-xs font-semibold transition-colors shrink-0 cursor-pointer ${
              helpOpen
                ? 'bg-indigo-600 text-white border-indigo-400/50'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border-white/10'
            }`}
          >
            <span>?</span>
          </button>
        </div>
      </div>

      {/* Rate Gravix-Pulse & Community Feedback Popover */}
      {ratingPopoverOpen && (
        <div className="app-no-drag border-t border-white/10 p-2.5 bg-black/20">
          <RatingsFeedbackPopover
            summary={ratingsSummary}
            defaultRoleTag={defaultRatingRoleTag}
            onUpdatedSummary={onUpdateRatingsSummary}
            onClose={() => setRatingPopoverOpen(false)}
          />
        </div>
      )}

      {/* Single Auto-Dismissing Toast (Clears after 3s, never stacks) */}
      {toast && (
        <div
          className={`app-no-drag border-t px-3 py-1.5 flex items-center justify-between gap-3 text-[11px] ${
            toast.kind === 'error'
              ? 'border-red-500/25 bg-red-950/50 text-red-200'
              : 'border-white/10 bg-slate-900/70 text-slate-300'
          }`}
        >
          <span className="truncate">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Auto-Expanded Live Subtitle & Audio Waveform Strip */}
      {liveTranscriptVisible && (
        <div className="app-no-drag border-t border-white/10 bg-black/30 px-3.5 py-2 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              {/* Live Audio Waveform / Volume Meter */}
              <span
                className="inline-flex items-end gap-[2px] h-3.5 shrink-0"
                title={`Audio input level: ${tabAudioActive ? tabAudioLevel : micLevel}%`}
              >
                {[0.3, 0.65, 1, 0.8, 0.45].map((weight, idx) => {
                  const activeLevel = tabAudioActive ? tabAudioLevel : micLevel;
                  const heightPct = Math.max(18, Math.min(100, Math.round(activeLevel * weight + 14)));
                  return (
                    <span
                      key={idx}
                      className={`w-[2.5px] rounded-full transition-[height] duration-75 ${
                        tabAudioActive ? 'bg-indigo-400' : 'bg-emerald-400'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  );
                })}
              </span>

              <span
                className={`font-mono text-[11px] shrink-0 ${
                  tabAudioActive ? 'text-indigo-300' : 'text-emerald-300'
                }`}
              >
                {micInterim
                  ? 'Live'
                  : stealthConfig.autoTriggerQuestions
                    ? tabAudioActive
                      ? 'Tab · Auto 1.5s'
                      : 'Mic · Auto 1.5s'
                    : tabAudioActive
                      ? 'Tab Audio'
                      : 'Mic Heard'}
              </span>

              <span className="text-slate-100 truncate">
                {micInterim ||
                  transcript[transcript.length - 1]?.text ||
                  (tabAudioActive
                    ? 'Listening to YouTube / Meet tab audio (3.5s clips)...'
                    : 'Listening for speech...')}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void triggerAskBack()}
                title="Generate 2 sharp questions to ask the interviewer"
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-200 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/30 rounded cursor-pointer whitespace-nowrap"
              >
                <HelpCircle className="w-3 h-3" />
                <span>Ask Back</span>
              </button>
              {transcript.length > 0 && (
                <button
                  type="button"
                  onClick={handleAnswerLast}
                  title="Send latest transcript to AI immediately (Ctrl+Enter)"
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded cursor-pointer whitespace-nowrap"
                >
                  <Zap className="w-3 h-3" />
                  <span>Answer</span>
                </button>
              )}
              {transcript.length > 0 && (
                <button
                  type="button"
                  onClick={onClearTranscript}
                  title="Clear transcript"
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {transcribeError && (
            <div className="rounded-md border border-red-500/35 bg-red-950/50 px-2.5 py-1 flex items-center justify-between gap-2 text-[11px] text-red-200">
              <span className="truncate">Transcription error: {transcribeError}</span>
              <button
                type="button"
                onClick={() => setTranscribeError(null)}
                className="text-red-300 hover:text-white cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Live Session Screen-Arm Prompt (1-click zero-popup Alt+S arming in browser) */}
      {liveArmPromptVisible && (
        <div className="app-no-drag border-t border-white/10 bg-black/25 px-3.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-300 truncate">
            Live Mode ON · Press <kbd className="px-1 py-0.5 rounded bg-white/10 text-white">Alt+S</kbd> or arm screen once for zero-popup grabs
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void armScreenCapture({ captureImmediately: false })}
              className="inline-flex items-center gap-1 px-2 py-0.5 font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-3 h-3" />
              <span>Arm Screen Capture</span>
            </button>
          </div>
        </div>
      )}

      {/* Instant Screenshot Dropzone / Paste Modal (Fallback when screen share is blocked or cancelled) */}
      {snapModalOpen && (
        <div className="app-no-drag border-t border-white/10 px-3 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-white">Instant Screenshot Dropzone</span>
            <button
              type="button"
              onClick={() => setSnapModalOpen(false)}
              aria-label="Close screenshot dropzone"
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            ref={snapDropzoneRef}
            tabIndex={0}
            onDragOver={(e) => {
              e.preventDefault();
              setSnapDragOver(true);
            }}
            onDragLeave={() => setSnapDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setSnapDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleImageFile(file);
            }}
            className={`rounded-xl border border-dashed px-3 py-3 text-center transition-colors outline-none focus:border-indigo-400 ${
              snapDragOver
                ? 'border-indigo-400 bg-indigo-500/15'
                : 'border-white/15 bg-black/30 hover:border-white/25'
            }`}
          >
            <p className="text-xs text-slate-200">
              Press <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-white text-[11px]">Ctrl+V</kbd> to
              paste a screenshot (<span className="text-slate-400">Win+Shift+S</span> /{' '}
              <span className="text-slate-400">Cmd+Shift+4</span>), or drop an image here
            </p>
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
              {!isElectron && (
                <button
                  type="button"
                  onClick={() => void armScreenCapture({ captureImmediately: false })}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium text-emerald-200 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 rounded-lg cursor-pointer"
                >
                  <Camera className="w-3 h-3" />
                  <span>Arm Screen Capture</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleManualClipboardRead()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>Read Clipboard</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg cursor-pointer"
              >
                <ImagePlus className="w-3 h-3" />
                <span>Upload Image</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Role & Language Switcher Drawer */}
      {roleQuickOpen && (
        <div className="app-no-drag border-t border-white/10 px-3 py-2.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400 mr-1">Role:</span>
            {QUICK_ROLE_OPTIONS.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() =>
                  onUpdateProfile({
                    ...profile,
                    targetRoleCategory: item.value,
                    targetRole: item.defaultRole,
                    preferredLanguage: item.defaultLang,
                  })
                }
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  profile.targetRoleCategory === item.value
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400 mr-1">Stack:</span>
            {QUICK_CODE_LANGUAGES.map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => onUpdateProfile({ ...profile, preferredLanguage: lang })}
                className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  profile.preferredLanguage === lang
                    ? 'bg-indigo-600/80 text-white'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {lang}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400">Mic:</span>
              {QUICK_SPOKEN_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateProfile({ ...profile, spokenLanguage: opt.value })}
                  className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    profile.spokenLanguage === opt.value
                      ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-400/30'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-400">Reply:</span>
              {QUICK_REPLY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateProfile({ ...profile, responseLanguage: opt.value })}
                  className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    profile.responseLanguage === opt.value
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Compact Inline Ask & Live Transcript Drawer */}
      {askBarOpen && (
        <div className="app-no-drag border-t border-white/10 px-3 py-2 space-y-2">
          {(transcript.length > 0 || micInterim || pastedPreview) && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex items-center rounded bg-black/40 border border-white/10 p-0.5">
                  <button
                    type="button"
                    onClick={() => setSpeakerMode('interviewer')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      speakerMode === 'interviewer' ? 'bg-white/15 text-white' : 'text-slate-400'
                    }`}
                  >
                    Interviewer
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpeakerMode('candidate')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      speakerMode === 'candidate' ? 'bg-white/15 text-white' : 'text-slate-400'
                    }`}
                  >
                    You
                  </button>
                </div>
                <span className="font-mono tabular-nums truncate">
                  {micInterim
                    ? `Live: ${micInterim}`
                    : transcript[transcript.length - 1]?.text || 'Screen frame attached'}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {pastedPreview && (
                  <button
                    type="button"
                    onClick={() => void analyzeImageBase64(pastedPreview, promptInput.trim() || undefined)}
                    className="text-indigo-300 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    Analyze Frame
                  </button>
                )}
                {transcript.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearTranscript}
                    title="Clear transcript"
                    className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handlePromptSubmit} className="flex items-center gap-1.5">
            <input
              ref={askInputRef}
              type="text"
              value={promptInput}
              onChange={(e) => {
                lastUserTypingAtRef.current = Date.now();
                setPromptInput(e.target.value);
              }}
              onKeyDown={() => {
                lastUserTypingAtRef.current = Date.now();
              }}
              placeholder="Ask anything, paste coding screen (Ctrl+V), or press Enter..."
              className="flex-1 h-8 px-2.5 text-xs rounded-lg bg-black/40 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
            />

            <div className="flex items-center rounded-lg bg-black/40 border border-white/10 p-0.5 text-[11px] shrink-0">
              <button
                type="button"
                onClick={() => setAnswerMode('coding')}
                title="Coding / SQL / Excel mode"
                className={`p-1 rounded cursor-pointer ${
                  answerMode === 'coding' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setAnswerMode('qa')}
                title="Behavioral / Q&A mode"
                className={`p-1 rounded cursor-pointer ${
                  answerMode === 'qa' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Upload screenshot image"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white cursor-pointer shrink-0"
            >
              <ImagePlus className="w-3.5 h-3.5" />
            </button>

            {transcript.length > 0 && (
              <button
                type="button"
                onClick={handleAnswerLast}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-indigo-200 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/30 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <Zap className="w-3 h-3" />
                <span>Last</span>
              </button>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              <Send className="w-3 h-3" />
              <span>Send</span>
            </button>
          </form>

          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={stealthConfig.autoTriggerQuestions}
                onChange={(e) => onUpdateStealth({ autoTriggerQuestions: e.target.checked })}
                className="accent-indigo-500 cursor-pointer"
              />
              <span>Hands-free auto-answer (1.5s pause on questions or 6+ words)</span>
            </label>
            <span className="font-mono tabular-nums flex items-center gap-2">
              <button
                type="button"
                onClick={() => void triggerAskBack()}
                title="Generate 2 sharp questions to ask the interviewer"
                className="inline-flex items-center gap-1 text-indigo-300 hover:text-white cursor-pointer"
              >
                <HelpCircle className="w-3 h-3" />
                <span>Ask Back</span>
              </button>
              {answers.length > 0 && !answerDrawerOpen && (
                <button
                  type="button"
                  onClick={() => {
                    setAskBarOpen(false);
                    setAnswerDrawerOpen(true);
                  }}
                  className="text-indigo-300 hover:text-white cursor-pointer"
                >
                  Last Answer ({answers.length})
                </button>
              )}
              <span>
                Room {stealthConfig.sessionRoomCode} · {presence.companionCount} phone
              </span>
            </span>
          </div>
        </div>
      )}

      {/* Expandable Answer Drawer (Collapsed when idle; max-height 260px when open) */}
      {answerDrawerOpen && activeCard && (
        <div className="app-no-drag border-t border-white/10 transition-all duration-200 ease-out">
          <div className="px-3.5 py-2 border-b border-white/10 flex items-center justify-between gap-2 bg-black/25">
            <div className="min-w-0 flex items-center gap-2">
              <span className="text-xs font-medium text-white truncate">
                {activeCard.prompt}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                {activeCard.status === 'streaming'
                  ? 'Streaming...'
                  : activeCard.status === 'cancelled'
                    ? 'Cancelled'
                    : activeCard.status === 'error'
                      ? 'Failed'
                      : activeCard.createdAt}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {activeCard.status === 'streaming' && (
                <button
                  type="button"
                  onClick={() => abortControllerRef.current?.abort()}
                  title="Stop streaming response"
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-rose-200 hover:text-white bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/35 rounded cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3 h-3" />
                  <span>Stop</span>
                </button>
              )}

              {answers.length > 1 && (
                <div className="flex items-center gap-0.5 text-[11px] font-mono tabular-nums text-slate-300 mr-1">
                  <button
                    type="button"
                    onClick={() =>
                      setActiveAnswerIndex((prev) => Math.min(answers.length - 1, prev + 1))
                    }
                    disabled={activeAnswerIndex >= answers.length - 1}
                    aria-label="Older answer"
                    className="p-0.5 hover:text-white disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>
                    {activeAnswerIndex + 1}/{answers.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveAnswerIndex((prev) => Math.max(0, prev - 1))}
                    disabled={activeAnswerIndex <= 0}
                    aria-label="Newer answer"
                    className="p-0.5 hover:text-white disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => void triggerAskBack()}
                title="Generate 2 thoughtful follow-up questions to ask"
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-200 hover:text-white bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/30 rounded cursor-pointer whitespace-nowrap"
              >
                <HelpCircle className="w-3 h-3" />
                <span>Ask Back</span>
              </button>

              {activeCard.markdownContent && (
                <button
                  type="button"
                  onClick={() => void handleCopyAnswer(activeCard)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 rounded cursor-pointer"
                >
                  {copiedId === activeCard.id ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedId === activeCard.id ? 'Copied' : 'Copy'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setAnswerDrawerOpen(false)}
                aria-label="Collapse answer drawer"
                title="Collapse drawer"
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 rounded cursor-pointer"
              >
                <ChevronUp className="w-3 h-3" />
                <span>Collapse</span>
              </button>
            </div>
          </div>

          {teleprompterEnabled && (
            <div className="px-3.5 py-1.5 border-b border-white/10 bg-indigo-950/35 flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 text-indigo-200">
                <span className="font-medium">📜 Teleprompter</span>
                {teleprompterHoverPaused && !teleprompterPaused && (
                  <span className="text-amber-300 text-[10px]">· Paused on hover</span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div
                  role="group"
                  aria-label="Teleprompter scroll speed"
                  className="inline-flex items-center rounded-md bg-black/40 border border-white/10 p-0.5"
                >
                  {([1, 1.5, 2] as TeleprompterSpeed[]).map((speed) => (
                    <button
                      key={speed}
                      type="button"
                      onClick={() => handleSelectTeleprompterSpeed(speed)}
                      className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                        teleprompterSpeed === speed
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {speed}x
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setTeleprompterPaused((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    teleprompterPaused
                      ? 'bg-emerald-600/25 text-emerald-200 border-emerald-400/35 hover:bg-emerald-600/35'
                      : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/10'
                  }`}
                >
                  {teleprompterPaused ? (
                    <>
                      <Play className="w-3 h-3" />
                      <span>Resume</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3 h-3" />
                      <span>Pause</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          <div
            ref={answerScrollRef}
            onMouseEnter={() => {
              if (teleprompterEnabled) setTeleprompterHoverPaused(true);
            }}
            onMouseLeave={() => {
              if (teleprompterHoverPaused) setTeleprompterHoverPaused(false);
            }}
            className={`${
              isPoppedOut
                ? teleprompterEnabled
                  ? 'max-h-[175px] py-3 px-4'
                  : 'max-h-[195px] px-3.5 py-2.5'
                : teleprompterEnabled
                  ? 'max-h-[320px] py-4 px-5'
                  : 'max-h-[260px] px-3.5 py-2.5'
            } overflow-y-auto space-y-2.5`}
          >
            {activeCard.status === 'streaming' && !activeCard.markdownContent && (
              <div className="space-y-2 py-1" role="status" aria-live="polite">
                <div className="flex items-center gap-2 text-xs text-indigo-300">
                  <span className="inline-block w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                  <span>Generating response...</span>
                </div>
                <div className="h-3 w-3/4 rounded bg-slate-800/70" />
                <div className="h-3 w-1/2 rounded bg-slate-800/50" />
              </div>
            )}

            {activeCard.status === 'cancelled' && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
                Cancelled — streaming stopped.
              </div>
            )}

            {activeCard.status === 'error' && activeCard.errorMessage && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/35 bg-red-950/45 px-3 py-2 text-xs text-red-200"
              >
                {activeCard.errorMessage}
              </div>
            )}

            <MarkdownRenderer
              content={activeCard.markdownContent}
              compact={!teleprompterEnabled}
              teleprompter={teleprompterEnabled}
            />

            {activeCard.status === 'complete' && (
              <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void triggerAnswer(activeCard.prompt, 'qa', 'shorter')}
                  className="px-2 py-0.5 text-[11px] text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 rounded cursor-pointer"
                >
                  Shorter
                </button>
                <button
                  type="button"
                  onClick={() => void triggerAnswer(activeCard.prompt, 'coding', 'step_by_step')}
                  className="px-2 py-0.5 text-[11px] text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 rounded cursor-pointer"
                >
                  Step-by-Step
                </button>
                <button
                  type="button"
                  onClick={() => void triggerAnswer(activeCard.prompt, 'coding', 'edge_cases')}
                  className="px-2 py-0.5 text-[11px] text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 rounded cursor-pointer"
                >
                  Edge Cases
                </button>
                <button
                  type="button"
                  onClick={() => void triggerAnswer(activeCard.prompt, 'coding', 'code_only')}
                  className="px-2 py-0.5 text-[11px] text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 rounded cursor-pointer"
                >
                  Code Only
                </button>
                <button
                  type="button"
                  onClick={() => void triggerAskBack()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-200 hover:text-white bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/30 rounded cursor-pointer"
                >
                  <HelpCircle className="w-3 h-3" />
                  <span>Ask Back</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
