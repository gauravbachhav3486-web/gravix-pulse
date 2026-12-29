import { useCallback, useEffect, useRef, useState } from 'react';
import type { DrawerTab } from '../components/ControlDrawer';
import {
  exportSessionNotesMarkdown,
  streamAnswer,
  streamAskBackQuestions,
  streamScreenAnalysis,
  transcribeAudioChunk,
} from '../services/aiRouter';
import { classifyQuestionBucket } from '../utils/promptBuilder';
import type {
  AnswerCard,
  CopilotProfile,
  FollowUpAction,
  InterviewRound,
  RatingsSummary,
  RoomPresence,
  StealthConfig,
  TranscriptEntry,
} from '../types/copilot';
import { DEFAULT_RATINGS_SUMMARY, fetchRatings } from '../utils/ratingsApi';
import {
  GEMINI_KEY_CHANGED_EVENT,
  generateRoomCode,
  generateRoomToken,
  loadAnswerHistory,
  loadProfile,
  loadStealthConfig,
  saveAnswerHistory,
  saveProfile,
  saveStealthConfig,
} from '../utils/storage';
import {
  createAudioPipeline,
  createZeroQuotaSpeechPipeline,
  GEMINI_KEY_REQUIRED_MESSAGE,
  hasGeminiTranscriptionKey,
  isSpeechRecognitionSupported,
  resolveEffectiveTranscriptionEngine,
  type AudioPipelineHandle,
  type AudioSegmentPayload,
  type ZeroQuotaSpeechHandle,
} from './audioPipeline';
import {
  isLocalWhisperSupported,
  preloadLocalWhisper,
  transcribeAudioBlobWithWhisper,
} from './localWhisper';
import { applyTechnicalGlossaryCorrections } from './technicalGlossary';
import { platformBridge } from './platformBridge';
import { sessionStore } from './sessionStore';

interface DocumentPipApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
}

const BLANK_FAVICON_DATA_URI =
  'data:image/svg+xml,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"></svg>');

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

function isQualifiedAutoQuestion(phrase: string, technicalIntent?: string): boolean {
  const trimmed = phrase.trim();
  if (!trimmed) return false;
  if (trimmed.includes('?')) return true;
  if (/^(what|why|how|explain|write|difference|kay|kya|kasa|tell|describe|can you|could you)\b/i.test(trimmed)) {
    return true;
  }
  if (technicalIntent?.trim() && countWords(trimmed) >= 3) return true;
  return countWords(trimmed) >= 6;
}

export function useCopilotController() {
  const isElectron = platformBridge.isDesktop();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('profile');
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [hasGeminiKey, setHasGeminiKey] = useState<boolean>(() => hasGeminiTranscriptionKey());
  const [isCamouflaged, setIsCamouflaged] = useState(false);

  const [profile, setProfile] = useState<CopilotProfile>(() => loadProfile());
  const [stealthConfig, setStealthConfig] = useState<StealthConfig>(() => loadStealthConfig());
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [answers, setAnswers] = useState<AnswerCard[]>(() => loadAnswerHistory());
  const [ratingsSummary, setRatingsSummary] = useState<RatingsSummary>(DEFAULT_RATINGS_SUMMARY);
  const [presence, setPresence] = useState<RoomPresence>({
    desktopCount: 1,
    companionCount: 0,
    connected: false,
  });

  const [micActive, setMicActive] = useState(false);
  const [micInterim, setMicInterim] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [systemAudioActive, setSystemAudioActive] = useState(false);
  const [systemAudioLevel, setSystemAudioLevel] = useState(0);
  const [answerExpanded, setAnswerExpanded] = useState(false);
  const [activeAnswerIndex, setActiveAnswerIndex] = useState(0);
  const [askBarOpen, setAskBarOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ kind: 'info' | 'error'; message: string } | null>(null);
  const [exportingNotes, setExportingNotes] = useState(false);
  const [floatingHudOpen, setFloatingHudOpen] = useState(false);
  const [hudUrlCopied, setHudUrlCopied] = useState(false);
  const [pipMountNode, setPipMountNode] = useState<HTMLElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const lastEscTimeRef = useRef(0);
  const pipWindowRef = useRef<Window | null>(null);
  const originalIconsRef = useRef<Map<HTMLLinkElement, string>>(new Map());
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSpeechRef = useRef<ZeroQuotaSpeechHandle | null>(null);
  const micPipelineRef = useRef<AudioPipelineHandle | null>(null);
  const sysAudioStreamRef = useRef<MediaStream | null>(null);
  const sysPipelineRef = useRef<AudioPipelineHandle | null>(null);
  const pastedPreviewRef = useRef<string | null>(null);
  const promptDraftRef = useRef('');

  const profileRef = useRef(profile);
  profileRef.current = profile;
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const systemAudioActiveRef = useRef(systemAudioActive);
  systemAudioActiveRef.current = systemAudioActive;
  const autoTriggerEnabledRef = useRef(stealthConfig.autoTriggerQuestions);
  autoTriggerEnabledRef.current = stealthConfig.autoTriggerQuestions;
  const autoTriggerBufferRef = useRef('');
  const silenceTimerRef = useRef<number | null>(null);
  const lastAutoTriggeredTextRef = useRef('');
  const lastDispatchedAutoTextRef = useRef('');
  const lastUserTypingAtRef = useRef(0);

  const showToast = useCallback((message: string, kind: 'info' | 'error' = 'info') => {
    setToastMessage({ kind, message });
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  useEffect(() => {
    let cancelled = false;
    fetchRatings()
      .then((data) => {
        if (!cancelled) setRatingsSummary(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    saveAnswerHistory(answers);
  }, [answers]);

  useEffect(() => {
    sessionStore.setAudioActive(micActive || systemAudioActive);
  }, [micActive, systemAudioActive]);

  // Disguise background browser tab while Document PiP overlay is open
  const isTabDisguised = !isElectron && Boolean(pipMountNode);
  useEffect(() => {
    const iconLinks = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
      )
    );
    iconLinks.forEach((link) => {
      if (!originalIconsRef.current.has(link)) {
        originalIconsRef.current.set(link, link.getAttribute('href') || '/favicon.svg');
      }
    });

    if (isTabDisguised) {
      document.title = 'New Tab';
      iconLinks.forEach((link) => link.setAttribute('href', BLANK_FAVICON_DATA_URI));
    } else {
      document.title = isCamouflaged
        ? 'Focus Notes — Gravix-Pulse'
        : 'Gravix-Pulse — Real-Time AI Copilot';
      iconLinks.forEach((link) => {
        link.setAttribute('href', originalIconsRef.current.get(link) || '/favicon.svg');
      });
    }
    return () => {
      document.title = 'Gravix-Pulse — Real-Time AI Copilot';
      originalIconsRef.current.forEach((href, link) => link.setAttribute('href', href));
    };
  }, [isCamouflaged, isTabDisguised]);

  const sendWs = useCallback((payload: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const addTranscriptEntry = useCallback(
    (entry: TranscriptEntry) => {
      setTranscript((prev) => [...prev, entry].slice(-100));
      sendWs({ type: 'transcript:add', entry });
    },
    [sendWs]
  );

  const startAnswerCard = useCallback(
    (card: AnswerCard) => {
      setAnswers((prev) => [card, ...prev].slice(0, 25));
      sendWs({ type: 'answer:start', answer: card });
    },
    [sendWs]
  );

  const appendAnswerChunk = useCallback(
    (answerId: string, delta: string) => {
      setAnswers((prev) =>
        prev.map((a) => (a.id === answerId ? { ...a, markdownContent: a.markdownContent + delta } : a))
      );
      sendWs({ type: 'answer:chunk', answerId, delta });
    },
    [sendWs]
  );

  const completeAnswerCard = useCallback(
    (answerId: string, status: AnswerCard['status'], errorMsg?: string) => {
      setAnswers((prev) =>
        prev.map((a) => (a.id === answerId ? { ...a, status, errorMessage: errorMsg } : a))
      );
      sendWs({ type: 'answer:done', answerId, status });
    },
    [sendWs]
  );

  const buildTranscriptContext = useCallback((): string => {
    return transcriptRef.current
      .slice(-12)
      .map((t) => `[${t.speaker === 'interviewer' ? 'Interviewer' : 'You'}]: ${t.text}`)
      .join('\n');
  }, []);

  const clearSilenceAutoTrigger = useCallback((clearBuffer = false) => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (clearBuffer) autoTriggerBufferRef.current = '';
  }, []);

  const isUserCurrentlyTyping = useCallback((): boolean => {
    if (Date.now() - lastUserTypingAtRef.current < 2500) return true;
    const checkWin = (win: Window | null | undefined): boolean => {
      try {
        const el = win?.document?.activeElement as HTMLElement | null | undefined;
        if (!el) return false;
        return (
          el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || Boolean(el.isContentEditable)
        );
      } catch {
        return false;
      }
    };
    return checkWin(window) || checkWin(pipWindowRef.current);
  }, []);

  const triggerAnswer = useCallback(
    async (
      questionText: string,
      modeOverride?: 'qa' | 'coding',
      followUpAction?: FollowUpAction,
      overrideMeta?: { detectedLanguage?: string; technicalIntent?: string }
    ) => {
      const cleanQuestion = questionText.trim();
      const context = buildTranscriptContext();
      if (!cleanQuestion && !context) {
        setAskBarOpen(true);
        return;
      }

      clearSilenceAutoTrigger(true);
      setToastMessage(null);
      setDrawerOpen(false);
      setAskBarOpen(false);
      setActiveAnswerIndex(0);
      setAnswerExpanded(true);

      const managed = sessionStore.beginAnswerStream('answer');
      const snap = sessionStore.getSnapshot();
      const intentHint = overrideMeta?.technicalIntent ?? snap.technicalIntent ?? undefined;
      const bucket = classifyQuestionBucket(
        cleanQuestion,
        intentHint,
        modeOverride,
        followUpAction,
        profileRef.current.interviewRound
      );
      const effectiveMode: 'qa' | 'coding' =
        modeOverride ?? (bucket === 'EXPLICIT_CODING' ? 'coding' : 'qa');
      const cardId = `ans_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const displayPrompt =
        followUpAction && cleanQuestion
          ? `${cleanQuestion} (${followUpAction.replace('_', ' ')})`
          : cleanQuestion || 'Answer latest question';

      startAnswerCard({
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
          profile: profileRef.current,
          mode: effectiveMode,
          followUpAction,
          detectedSpokenLanguage:
            overrideMeta?.detectedLanguage ?? snap.detectedLanguage ?? undefined,
          technicalIntent: overrideMeta?.technicalIntent ?? snap.technicalIntent ?? undefined,
          signal: managed.signal,
        },
        {
          onChunk: (delta) => {
            if (managed.isCurrent()) appendAnswerChunk(cardId, delta);
          },
          onDone: () => {
            sessionStore.finishAnswerStream(managed.id);
            completeAnswerCard(cardId, 'complete');
          },
          onCancel: () => {
            sessionStore.finishAnswerStream(managed.id);
            completeAnswerCard(cardId, 'cancelled', 'Cancelled');
          },
          onError: (msg) => {
            sessionStore.failAnswerStream(managed.id, msg);
            completeAnswerCard(cardId, 'error', msg);
            showToast(msg, 'error');
          },
        }
      );
    },
    [
      appendAnswerChunk,
      buildTranscriptContext,
      clearSilenceAutoTrigger,
      completeAnswerCard,
      showToast,
      startAnswerCard,
    ]
  );

  const triggerAnswerRef = useRef(triggerAnswer);
  triggerAnswerRef.current = triggerAnswer;

  const scheduleSilenceAutoTriggerRef = useRef<(delayMs?: number, allowSame?: boolean) => void>(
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
      scheduleSilenceAutoTriggerRef.current(1200, true);
      return;
    }
    if (!isQualifiedAutoQuestion(phrase)) return;
    if (phrase.toLowerCase() === lastDispatchedAutoTextRef.current.toLowerCase()) {
      autoTriggerBufferRef.current = '';
      return;
    }
    autoTriggerBufferRef.current = '';
    lastAutoTriggeredTextRef.current = phrase;
    lastDispatchedAutoTextRef.current = phrase;
    void triggerAnswerRef.current(phrase);
  }, [isUserCurrentlyTyping]);

  const scheduleSilenceAutoTrigger = useCallback(
    (delayMs = 1200, allowSame = false) => {
      if (!autoTriggerEnabledRef.current) return;
      const candidate = autoTriggerBufferRef.current.trim();
      if (!isQualifiedAutoQuestion(candidate)) return;
      const norm = candidate.toLowerCase();
      if (
        !allowSame &&
        (norm === lastAutoTriggeredTextRef.current.toLowerCase() ||
          norm === lastDispatchedAutoTextRef.current.toLowerCase())
      ) {
        return;
      }
      lastAutoTriggeredTextRef.current = candidate;
      if (silenceTimerRef.current !== null) window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = window.setTimeout(flushAutoTriggerBuffer, delayMs);
    },
    [flushAutoTriggerBuffer]
  );
  scheduleSilenceAutoTriggerRef.current = scheduleSilenceAutoTrigger;

  const triggerAskBack = useCallback(async () => {
    clearSilenceAutoTrigger(true);
    setToastMessage(null);
    setDrawerOpen(false);
    setAskBarOpen(false);
    setActiveAnswerIndex(0);
    setAnswerExpanded(true);

    const managed = sessionStore.beginAnswerStream('ask-back');
    const cardId = `askback_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const recentTopics = answersRef.current.slice(0, 6).map((a) => a.prompt).join('\n');

    startAnswerCard({
      id: cardId,
      prompt: 'Smart Follow-Up Questions to Ask',
      mode: 'qa',
      markdownContent: '',
      status: 'streaming',
      createdAt: nowTimeLabel(),
    });

    await streamAskBackQuestions(
      {
        transcriptContext: buildTranscriptContext(),
        recentTopics,
        profile: profileRef.current,
        signal: managed.signal,
      },
      {
        onChunk: (delta) => {
          if (managed.isCurrent()) appendAnswerChunk(cardId, delta);
        },
        onDone: () => {
          sessionStore.finishAnswerStream(managed.id);
          completeAnswerCard(cardId, 'complete');
        },
        onCancel: () => {
          sessionStore.finishAnswerStream(managed.id);
          completeAnswerCard(cardId, 'cancelled', 'Cancelled');
        },
        onError: (msg) => {
          sessionStore.failAnswerStream(managed.id, msg);
          completeAnswerCard(cardId, 'error', msg);
          showToast(msg, 'error');
        },
      }
    );
  }, [
    appendAnswerChunk,
    buildTranscriptContext,
    clearSilenceAutoTrigger,
    completeAnswerCard,
    showToast,
    startAnswerCard,
  ]);

  const analyzeImageBase64 = useCallback(
    async (dataUrl: string, customPrompt?: string) => {
      pastedPreviewRef.current = dataUrl;
      setToastMessage(null);
      setDrawerOpen(false);
      setAskBarOpen(false);
      setIsCamouflaged(false);
      setActiveAnswerIndex(0);
      setAnswerExpanded(true);

      const managed = sessionStore.beginAnswerStream('vision');
      const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const cardId = `vis_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      startAnswerCard({
        id: cardId,
        prompt: customPrompt?.trim() || 'Pasted Image / Problem Solution',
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
          profile: profileRef.current,
          prompt: customPrompt,
          signal: managed.signal,
        },
        {
          onChunk: (delta) => {
            if (managed.isCurrent()) appendAnswerChunk(cardId, delta);
          },
          onDone: () => {
            sessionStore.finishAnswerStream(managed.id);
            completeAnswerCard(cardId, 'complete');
          },
          onCancel: () => {
            sessionStore.finishAnswerStream(managed.id);
            completeAnswerCard(cardId, 'cancelled', 'Cancelled');
          },
          onError: (msg) => {
            sessionStore.failAnswerStream(managed.id, msg);
            completeAnswerCard(cardId, 'error', msg);
            showToast(msg, 'error');
          },
        }
      );
    },
    [appendAnswerChunk, buildTranscriptContext, completeAnswerCard, showToast, startAnswerCard]
  );

  const handleImageFile = useCallback(
    (file: File) => {
      if (!file.type.startsWith('image/')) {
        showToast('Drop a valid image (PNG, JPG, WebP) or paste with Ctrl+V.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (dataUrl) void analyzeImageBase64(dataUrl, promptDraftRef.current.trim() || undefined);
      };
      reader.readAsDataURL(file);
    },
    [analyzeImageBase64, showToast]
  );

  const commitTranscriptLine = useCallback(
    (
      text: string,
      speaker: 'interviewer' | 'candidate',
      source: 'mic' | 'tab-audio' | 'manual',
      detectedLanguage?: string,
      technicalIntent?: string
    ) => {
      const corrected =
        source === 'manual'
          ? text.trim()
          : applyTechnicalGlossaryCorrections(text, profileRef.current);
      const cleaned = corrected.trim();
      if (!cleaned) return;
      const cleanLang = detectedLanguage?.trim() || undefined;
      const cleanIntent = technicalIntent?.trim() || undefined;

      const effectiveSpeaker: 'interviewer' | 'candidate' =
        source === 'tab-audio'
          ? 'interviewer'
          : source === 'mic' && systemAudioActiveRef.current
            ? 'candidate'
            : speaker;

      addTranscriptEntry({
        id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        speaker: effectiveSpeaker,
        text: cleaned,
        timestamp: nowTimeLabel(),
        source,
        ...(cleanLang ? { detectedLanguage: cleanLang } : {}),
        ...(cleanIntent ? { technicalIntent: cleanIntent } : {}),
      });

      if (!autoTriggerEnabledRef.current) return;
      if (systemAudioActiveRef.current && source !== 'tab-audio') return;
      if (effectiveSpeaker !== 'interviewer') return;

      const currentBuffer = autoTriggerBufferRef.current.trim();
      if (
        currentBuffer.toLowerCase() === cleaned.toLowerCase() ||
        currentBuffer.toLowerCase().endsWith(cleaned.toLowerCase()) ||
        lastDispatchedAutoTextRef.current.toLowerCase() === cleaned.toLowerCase()
      ) {
        return;
      }

      if (
        profileRef.current.aiProvider !== 'ollama' &&
        source !== 'manual' &&
        isQualifiedAutoQuestion(cleaned, cleanIntent) &&
        !isUserCurrentlyTyping()
      ) {
        clearSilenceAutoTrigger(true);
        lastAutoTriggeredTextRef.current = cleaned;
        lastDispatchedAutoTextRef.current = cleaned;
        void triggerAnswerRef.current(cleaned, undefined, undefined, {
          detectedLanguage: cleanLang,
          technicalIntent: cleanIntent,
        });
        return;
      }

      autoTriggerBufferRef.current = currentBuffer ? `${currentBuffer} ${cleaned}` : cleaned;
      scheduleSilenceAutoTrigger(1200);
    },
    [addTranscriptEntry, clearSilenceAutoTrigger, isUserCurrentlyTyping, scheduleSilenceAutoTrigger]
  );

  const handleAudioSegment = useCallback(
    async (segment: AudioSegmentPayload, source: 'mic' | 'tab-audio') => {
      const managed = sessionStore.beginTranscription();
      try {
        const result = await transcribeAudioChunk(
          segment.base64,
          segment.mimeType,
          profileRef.current.spokenLanguage,
          managed.signal
        );
        if (!managed.isCurrent()) return;

        sessionStore.finishTranscription(managed.id, {
          detectedLanguage: result.detectedLanguage || undefined,
          technicalIntent: result.technicalIntent || undefined,
        });

        if (result.cleanQuestion) {
          if (source === 'mic') setMicInterim('');
          commitTranscriptLine(
            result.cleanQuestion,
            'interviewer',
            source,
            result.detectedLanguage,
            result.technicalIntent
          );
        }
      } catch (err) {
        if (!managed.isCurrent()) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          sessionStore.finishTranscription(managed.id);
          return;
        }
        const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
        sessionStore.failTranscription(managed.id, msg);
        showToast(msg, 'error');
      }
    },
    [commitTranscriptLine, showToast]
  );

  const handleLocalWhisperSegment = useCallback(
    async (segment: AudioSegmentPayload, source: 'mic' | 'tab-audio') => {
      if (!segment.blob) return;
      const managed = sessionStore.beginTranscription();
      try {
        const result = await transcribeAudioBlobWithWhisper(segment.blob, profileRef.current);
        if (!managed.isCurrent()) return;

        sessionStore.finishTranscription(managed.id, {
          detectedLanguage: result.detectedLanguage || undefined,
        });

        if (result.text) {
          if (source === 'mic') setMicInterim('');
          commitTranscriptLine(result.text, 'interviewer', source, result.detectedLanguage);
        }
      } catch (err) {
        if (!managed.isCurrent()) return;
        const msg = err instanceof Error ? err.message : 'On-device Whisper transcription failed.';
        sessionStore.failTranscription(managed.id, msg);
        showToast(msg, 'error');
      }
    },
    [commitTranscriptLine, showToast]
  );

  const stopMic = useCallback(() => {
    setMicActive(false);
    setMicInterim('');
    setMicLevel(0);
    micSpeechRef.current?.stop();
    micSpeechRef.current = null;
    micPipelineRef.current?.stop();
    micPipelineRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    if (!systemAudioActiveRef.current) {
      sessionStore.setAudioActive(false);
      sessionStore.clearError();
      clearSilenceAutoTrigger(true);
    }
  }, [clearSilenceAutoTrigger]);

  useEffect(() => {
    micSpeechRef.current?.setLanguage(profile.spokenLanguage);
  }, [profile.spokenLanguage]);

  useEffect(() => {
    const syncGeminiKey = () => {
      setHasGeminiKey(hasGeminiTranscriptionKey());
    };
    window.addEventListener(GEMINI_KEY_CHANGED_EVENT, syncGeminiKey);
    window.addEventListener('storage', syncGeminiKey);
    return () => {
      window.removeEventListener(GEMINI_KEY_CHANGED_EVENT, syncGeminiKey);
      window.removeEventListener('storage', syncGeminiKey);
    };
  }, []);

  const openSettingsForGeminiKey = useCallback(() => {
    if (pipMountNode) {
      try {
        pipWindowRef.current?.close();
      } catch {
        // Ignore close error
      }
      pipWindowRef.current = null;
      setPipMountNode(null);
    }
    setSettingsNotice(GEMINI_KEY_REQUIRED_MESSAGE);
    setDrawerTab('context');
    setDrawerOpen(true);
    showToast(GEMINI_KEY_REQUIRED_MESSAGE, 'info');
  }, [pipMountNode, showToast]);

  const startMicCloudGeminiPipeline = useCallback(
    (stream: MediaStream) => {
      if (!hasGeminiTranscriptionKey()) {
        stopMic();
        openSettingsForGeminiKey();
        return false;
      }

      micPipelineRef.current?.stop();
      micPipelineRef.current = createAudioPipeline({
        stream,
        requireGeminiKey: true,
        emitBase64: true,
        silenceDurationMs: 1200,
        onLevel: (levelPct, _rms, isSpeaking) => {
          setMicLevel(levelPct);
          if (!systemAudioActiveRef.current) sessionStore.setSpeaking(isSpeaking);
        },
        onSegmentReady: (segment) => {
          void handleAudioSegment(segment, 'mic');
        },
        onError: (msg) => {
          if (msg === GEMINI_KEY_REQUIRED_MESSAGE) {
            stopMic();
            openSettingsForGeminiKey();
            return;
          }
          showToast(msg, 'error');
        },
      });
      return true;
    },
    [handleAudioSegment, openSettingsForGeminiKey, showToast, stopMic]
  );

  const startMicLocalWhisperPipeline = useCallback(
    (stream: MediaStream) => {
      void preloadLocalWhisper().catch((err) => {
        const msg =
          err instanceof Error ? err.message : 'Could not initialize offline Whisper model.';
        showToast(msg, 'error');
      });

      micPipelineRef.current?.stop();
      micPipelineRef.current = createAudioPipeline({
        stream,
        requireGeminiKey: false,
        emitBase64: false,
        silenceDurationMs: 1200,
        onLevel: (levelPct, _rms, isSpeaking) => {
          setMicLevel(levelPct);
          if (!systemAudioActiveRef.current) sessionStore.setSpeaking(isSpeaking);
        },
        onSegmentReady: (segment) => {
          void handleLocalWhisperSegment(segment, 'mic');
        },
        onError: (msg) => {
          showToast(msg, 'error');
        },
      });
      return true;
    },
    [handleLocalWhisperSegment, showToast]
  );

  const startMicListening = useCallback(async (): Promise<boolean> => {
    const effectiveEngine = resolveEffectiveTranscriptionEngine(profileRef.current.transcriptionEngine);
    if (effectiveEngine === 'cloud-gemini' && !hasGeminiTranscriptionKey()) {
      openSettingsForGeminiKey();
      return false;
    }
    if (micStreamRef.current) {
      setMicActive(true);
      return true;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      setMicActive(true);
      sessionStore.setAudioActive(true);
      sessionStore.clearError();

      if (effectiveEngine === 'local-whisper') {
        return startMicLocalWhisperPipeline(stream);
      }

      if (effectiveEngine === 'browser-speech' && isSpeechRecognitionSupported()) {
        micSpeechRef.current?.stop();
        micSpeechRef.current = createZeroQuotaSpeechPipeline({
          stream,
          spokenLanguage: profileRef.current.spokenLanguage,
          onLevel: (levelPct, _rms, isSpeaking) => {
            setMicLevel(levelPct);
            if (!systemAudioActiveRef.current) sessionStore.setSpeaking(isSpeaking);
          },
          onInterim: (interim) => {
            setMicInterim(interim);
          },
          onTranscript: (finalText, detectedLanguage) => {
            setMicInterim('');
            commitTranscriptLine(finalText, 'interviewer', 'mic', detectedLanguage);
          },
          onFallbackNeeded: (reason) => {
            micSpeechRef.current = null;
            if (!micStreamRef.current) return;
            if (isLocalWhisperSupported()) {
              showToast(`Browser Speech unavailable (${reason}) — using On-Device Whisper.`, 'info');
              startMicLocalWhisperPipeline(micStreamRef.current);
              return;
            }
            if (!hasGeminiTranscriptionKey()) {
              showToast(
                `Browser Speech unavailable (${reason}). Enter a Gemini key for cloud fallback.`,
                'info'
              );
              stopMic();
              openSettingsForGeminiKey();
              return;
            }
            showToast(`Switching mic to Gemini audio fallback (${reason}).`, 'info');
            startMicCloudGeminiPipeline(micStreamRef.current);
          },
        });
        if (micSpeechRef.current) {
          return true;
        }
      }

      return startMicCloudGeminiPipeline(stream);
    } catch {
      showToast('Could not access microphone. Check permissions.', 'error');
      stopMic();
      return false;
    }
  }, [
    commitTranscriptLine,
    openSettingsForGeminiKey,
    showToast,
    startMicCloudGeminiPipeline,
    startMicLocalWhisperPipeline,
    stopMic,
  ]);

  const toggleMic = useCallback(async () => {
    if (micActive) {
      stopMic();
      return;
    }
    const effectiveEngine = resolveEffectiveTranscriptionEngine(profileRef.current.transcriptionEngine);
    if (effectiveEngine === 'cloud-gemini' && !hasGeminiTranscriptionKey()) {
      openSettingsForGeminiKey();
      return;
    }
    setToastMessage(null);
    await startMicListening();
  }, [micActive, openSettingsForGeminiKey, startMicListening, stopMic]);

  const prevEngineRef = useRef(profile.transcriptionEngine ?? 'local-whisper');
  useEffect(() => {
    const currentEngine = profile.transcriptionEngine ?? 'local-whisper';
    if (prevEngineRef.current !== currentEngine) {
      prevEngineRef.current = currentEngine;
      if (micActive) {
        stopMic();
        window.setTimeout(() => {
          void startMicListening();
        }, 60);
      }
    }
  }, [micActive, profile.transcriptionEngine, startMicListening, stopMic]);

  const stopSystemAudio = useCallback(() => {
    setSystemAudioActive(false);
    setSystemAudioLevel(0);
    sysPipelineRef.current?.stop();
    sysPipelineRef.current = null;
    sysAudioStreamRef.current?.getTracks().forEach((t) => t.stop());
    sysAudioStreamRef.current = null;
    clearSilenceAutoTrigger(true);
    if (!micStreamRef.current) {
      sessionStore.setAudioActive(false);
      sessionStore.clearError();
    }
  }, [clearSilenceAutoTrigger]);

  const toggleSystemAudio = useCallback(async () => {
    if (!isElectron) return;
    if (systemAudioActive) {
      stopSystemAudio();
      return;
    }
    const useLocalWhisperForLoopback =
      resolveEffectiveTranscriptionEngine(profileRef.current.transcriptionEngine) === 'local-whisper';
    if (!useLocalWhisperForLoopback && !hasGeminiTranscriptionKey()) {
      openSettingsForGeminiKey();
      return;
    }
    setToastMessage(null);
    sessionStore.clearError();
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true });
      stream.getVideoTracks().forEach((t) => t.stop());
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        const started = await startMicListening();
        if (started) showToast('System audio unavailable — using Live Mic.', 'info');
        return;
      }
      const audioOnlyStream = new MediaStream(audioTracks);
      sysAudioStreamRef.current = audioOnlyStream;
      clearSilenceAutoTrigger(true);
      setSystemAudioActive(true);
      sessionStore.setAudioActive(true);
      audioTracks.forEach((track) => {
        track.onended = () => stopSystemAudio();
      });
      if (useLocalWhisperForLoopback) {
        void preloadLocalWhisper().catch(() => {});
      }
      sysPipelineRef.current = createAudioPipeline({
        stream: audioOnlyStream,
        requireGeminiKey: !useLocalWhisperForLoopback,
        emitBase64: !useLocalWhisperForLoopback,
        silenceDurationMs: 1200,
        onLevel: (levelPct, _rms, isSpeaking) => {
          setSystemAudioLevel(levelPct);
          sessionStore.setSpeaking(isSpeaking);
        },
        onSegmentReady: (segment) => {
          if (useLocalWhisperForLoopback) {
            void handleLocalWhisperSegment(segment, 'tab-audio');
          } else {
            void handleAudioSegment(segment, 'tab-audio');
          }
        },
        onError: (msg) => {
          if (msg === GEMINI_KEY_REQUIRED_MESSAGE) {
            stopSystemAudio();
            openSettingsForGeminiKey();
            return;
          }
          showToast(msg, 'error');
        },
      });
    } catch {
      const started = await startMicListening();
      if (started) showToast('System audio unavailable — using Live Mic.', 'info');
    }
  }, [
    clearSilenceAutoTrigger,
    handleAudioSegment,
    handleLocalWhisperSegment,
    isElectron,
    openSettingsForGeminiKey,
    showToast,
    startMicListening,
    stopSystemAudio,
    systemAudioActive,
  ]);

  // Global keyboard shortcuts (Ctrl+Shift+H, double-Esc, Ctrl+Enter, Alt+A)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      if (isCtrlOrCmd && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        if (platformBridge.isDesktop()) platformBridge.hideWindow();
        else setIsCamouflaged((prev) => !prev);
        return;
      }
      if (e.key === 'Escape') {
        const now = Date.now();
        if (now - lastEscTimeRef.current < 380) {
          if (platformBridge.isDesktop()) platformBridge.hideWindow();
          else setIsCamouflaged((prev) => !prev);
          lastEscTimeRef.current = 0;
        } else {
          lastEscTimeRef.current = now;
        }
        return;
      }
      if ((isCtrlOrCmd && e.key === 'Enter') || (e.altKey && !isCtrlOrCmd && e.code === 'KeyA')) {
        e.preventDefault();
        const latestInterviewer = transcriptRef.current.filter((t) => t.speaker === 'interviewer');
        const target =
          promptDraftRef.current.trim() ||
          autoTriggerBufferRef.current.trim() ||
          latestInterviewer[latestInterviewer.length - 1]?.text ||
          transcriptRef.current[transcriptRef.current.length - 1]?.text ||
          'Answer the latest question.';
        autoTriggerBufferRef.current = '';
        void triggerAnswer(target);
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    const pipWin = pipWindowRef.current && !pipWindowRef.current.closed ? pipWindowRef.current : null;
    pipWin?.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      pipWin?.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, [pipMountNode, triggerAnswer]);

  // Global Ctrl+V clipboard image paste
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextField =
        Boolean(target) &&
        (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || Boolean(target?.isContentEditable));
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
      if (!isTextField) e.preventDefault();
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          void analyzeImageBase64(reader.result, promptDraftRef.current.trim() || undefined);
        }
      };
      reader.readAsDataURL(imageFile);
    };
    document.addEventListener('paste', handleGlobalPaste, true);
    return () => document.removeEventListener('paste', handleGlobalPaste, true);
  }, [analyzeImageBase64]);

  // WebSocket room for Phone Sync & Detached Mini-HUD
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
      ws.onopen = () => setPresence((prev) => ({ ...prev, connected: true }));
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
            if (msg.command === 'answer_last') {
              const interviewerLines = transcriptRef.current.filter((t) => t.speaker === 'interviewer');
              const target =
                autoTriggerBufferRef.current.trim() ||
                interviewerLines[interviewerLines.length - 1]?.text ||
                transcriptRef.current[transcriptRef.current.length - 1]?.text;
              if (target) {
                autoTriggerBufferRef.current = '';
                void triggerAnswerRef.current(target);
              } else {
                setAskBarOpen(true);
              }
            } else if (msg.command === 'snap_screen' && pastedPreviewRef.current) {
              void analyzeImageBase64(pastedPreviewRef.current);
            } else if (
              msg.command === 'shorter' ||
              msg.command === 'code_only' ||
              msg.command === 'edge_cases' ||
              msg.command === 'step_by_step'
            ) {
              const latestPrompt = answersRef.current[0]?.prompt || 'Last interview question';
              void triggerAnswerRef.current(
                latestPrompt,
                msg.command === 'code_only' ? 'coding' : undefined,
                msg.command as FollowUpAction
              );
            } else if (msg.command === 'custom_prompt' && msg.customPrompt) {
              void triggerAnswerRef.current(msg.customPrompt);
            }
          }
        } catch {
          // Ignore malformed WS message
        }
      };
      ws.onclose = (ev) => {
        setPresence((prev) => ({ ...prev, connected: false }));
        if (ev.code === 4401 || ev.code === 4403) {
          const nextRoom = generateRoomCode();
          const nextToken = generateRoomToken();
          setStealthConfig((prev) => {
            const next = { ...prev, sessionRoomCode: nextRoom, sessionRoomToken: nextToken };
            saveStealthConfig(next);
            return next;
          });
          return;
        }
        if (!unmounted) reconnectTimer = window.setTimeout(connect, 2200);
      };
    };
    connect();
    return () => {
      unmounted = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [analyzeImageBase64, stealthConfig.sessionRoomCode, stealthConfig.sessionRoomToken]);

  useEffect(() => {
    return () => {
      clearSilenceAutoTrigger(true);
      stopMic();
      stopSystemAudio();
      sessionStore.cancelActive();
      try {
        pipWindowRef.current?.close();
      } catch {
        // Ignore teardown error
      }
    };
  }, [clearSilenceAutoTrigger, stopMic, stopSystemAudio]);

  const closePipOverlay = useCallback(() => {
    try {
      pipWindowRef.current?.close();
    } catch {
      // Ignore close error
    }
    pipWindowRef.current = null;
    setPipMountNode(null);
  }, []);

  const openPopOutOverlay = useCallback(async () => {
    if (pipWindowRef.current && !pipWindowRef.current.closed && pipMountNode) {
      closePipOverlay();
      return;
    }
    const hudUrl = `${window.location.origin}/?hud=1&room=${encodeURIComponent(
      stealthConfig.sessionRoomCode
    )}&token=${encodeURIComponent(stealthConfig.sessionRoomToken)}`;
    const docPip = (window as unknown as { documentPictureInPicture?: DocumentPipApi })
      .documentPictureInPicture;
    if (docPip) {
      try {
        const pipWin = await docPip.requestWindow({ width: 640, height: 300 });
        pipWin.document.title = 'Live Notes';
        pipWin.document.documentElement.className = document.documentElement.className;
        const blankIcon = pipWin.document.createElement('link');
        blankIcon.rel = 'icon';
        blankIcon.href = BLANK_FAVICON_DATA_URI;
        pipWin.document.head.appendChild(blankIcon);
        Array.from(document.head.querySelectorAll('style, link[rel="stylesheet"]')).forEach((node) => {
          pipWin.document.head.appendChild(node.cloneNode(true));
        });
        pipWin.document.body.style.margin = '0';
        pipWin.document.body.style.padding = '0';
        pipWin.document.body.style.background = '#07090D';
        pipWin.document.body.style.color = '#e2e8f0';
        const mountEl = pipWin.document.createElement('div');
        mountEl.id = 'gravix-pip-root';
        mountEl.style.width = '100%';
        pipWin.document.body.appendChild(mountEl);
        pipWindowRef.current = pipWin;
        setPipMountNode(mountEl);
        setDrawerOpen(false);
        pipWin.addEventListener(
          'pagehide',
          () => {
            pipWindowRef.current = null;
            setPipMountNode(null);
          },
          { once: true }
        );
        return;
      } catch {
        // Fall through to popup fallback
      }
    }
    try {
      const left = Math.max(0, Math.round((window.screen.availWidth - 640) / 2));
      const popup = window.open(
        hudUrl,
        'gravix_pulse_overlay',
        `popup=yes,width=640,height=300,left=${left},top=16,resizable=yes,scrollbars=yes`
      );
      if (popup) {
        popup.focus();
        return;
      }
    } catch {
      // Fall through to inline drawer
    }
    setFloatingHudOpen((prev) => !prev);
  }, [closePipOverlay, pipMountNode, stealthConfig.sessionRoomCode, stealthConfig.sessionRoomToken]);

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

  const handleExportSessionNotes = async () => {
    if (exportingNotes) return;
    setExportingNotes(true);
    try {
      await exportSessionNotesMarkdown({ profile, transcript, answers });
    } finally {
      setExportingNotes(false);
    }
  };

  const handleCopyMiniHudUrl = async () => {
    const hudUrl = `${window.location.origin}/?hud=1&room=${encodeURIComponent(
      stealthConfig.sessionRoomCode
    )}&token=${encodeURIComponent(stealthConfig.sessionRoomToken)}`;
    if (await platformBridge.copyToClipboard(hudUrl)) {
      setHudUrlCopied(true);
      setTimeout(() => setHudUrlCopied(false), 1800);
    }
  };

  const handleCancelActive = () => {
    sessionStore.cancelActive();
    clearSilenceAutoTrigger(true);
    setToastMessage(null);
  };

  const handleClearAll = () => {
    sessionStore.cancelActive();
    sessionStore.clearMetadata();
    pastedPreviewRef.current = null;
    setAnswers([]);
    setTranscript([]);
    sendWs({ type: 'transcript:clear' });
    setMicInterim('');
    setAnswerExpanded(false);
    setActiveAnswerIndex(0);
    setAskBarOpen(false);
  };

  const hudProps = {
    isElectron,
    isPoppedOut: Boolean(pipMountNode),
    pipWindow: pipWindowRef.current,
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
    onToggleMic: () => void toggleMic(),
    onToggleSystemAudio: () => void toggleSystemAudio(),
    onToggleDrawer: () => {
      if (pipMountNode) closePipOverlay();
      setDrawerOpen((prev) => !prev);
    },
    onToggleAnswerExpanded: () => setAnswerExpanded((prev) => !prev),
    onCloseAnswer: () => setAnswerExpanded(false),
    onChangeAnswerIndex: setActiveAnswerIndex,
    onToggleAskBar: setAskBarOpen,
    onSubmitQuestion: (q: string) => void triggerAnswer(q),
    onAskBack: () => void triggerAskBack(),
    onCancelActive: handleCancelActive,
    onClearAll: handleClearAll,
    onDropImageFile: handleImageFile,
    onUserTyping: (draft: string) => {
      lastUserTypingAtRef.current = Date.now();
      promptDraftRef.current = draft;
    },
    onClearToast: () => setToastMessage(null),
    hasGeminiKey,
    speechRecognitionSupported: isSpeechRecognitionSupported(),
    onRequireGeminiKey: openSettingsForGeminiKey,
    onChangeRound: (round: InterviewRound) =>
      handleUpdateProfile({ ...profileRef.current, interviewRound: round }),
    onOpenProfileTab: () => {
      if (pipMountNode) closePipOverlay();
      setDrawerTab('profile');
      setDrawerOpen(true);
    },
  };

  const drawerProps = {
    isElectron,
    activeTab: drawerTab,
    onChangeTab: setDrawerTab,
    onClose: () => setDrawerOpen(false),
    profile,
    onUpdateProfile: handleUpdateProfile,
    stealthConfig,
    onUpdateStealth: handleUpdateStealth,
    presence,
    answers,
    transcript,
    onClearAnswers: () => setAnswers([]),
    onRegenerateRoom: handleRegenerateRoom,
    onExportNotes: () => void handleExportSessionNotes(),
    exportingNotes,
    onDetachHud: () => void openPopOutOverlay(),
    onEnterFocusNotes: () => setIsCamouflaged(true),
    onOpenAskPaste: () => {
      setDrawerOpen(false);
      setAskBarOpen(true);
    },
    systemAudioActive,
    onToggleSystemAudio: isElectron ? () => void toggleSystemAudio() : undefined,
    ratingsSummary,
    onUpdateRatingsSummary: setRatingsSummary,
    settingsNotice,
    onClearSettingsNotice: () => setSettingsNotice(null),
  };

  const fallbackProps = {
    stealthConfig,
    hudUrlCopied,
    onCopyUrl: () => void handleCopyMiniHudUrl(),
    onClose: () => setFloatingHudOpen(false),
  };

  return {
    isElectron,
    drawerOpen,
    isCamouflaged,
    setIsCamouflaged,
    floatingHudOpen,
    pipMountNode,
    closePipOverlay,
    openDrawerAt: (tab: DrawerTab) => {
      setDrawerTab(tab);
      setDrawerOpen(true);
    },
    hudProps,
    drawerProps,
    fallbackProps,
  };
}
