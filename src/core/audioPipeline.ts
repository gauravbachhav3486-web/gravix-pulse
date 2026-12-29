import type { TranscriptionEngine } from '../types/copilot';
import { hasGeminiApiKey } from '../utils/storage';
import { isLocalWhisperSupported } from './localWhisper';

export const GEMINI_KEY_REQUIRED_MESSAGE =
  'Enter your free Google Gemini API key to enable Cloud Gemini audio transcription.';

export function hasGeminiTranscriptionKey(): boolean {
  return hasGeminiApiKey();
}

export function resolveEffectiveTranscriptionEngine(
  preferred?: TranscriptionEngine
): TranscriptionEngine {
  const chosen: TranscriptionEngine = preferred ?? 'local-whisper';
  if (chosen === 'local-whisper') {
    if (isLocalWhisperSupported()) return 'local-whisper';
    if (isSpeechRecognitionSupported()) return 'browser-speech';
    return 'cloud-gemini';
  }
  if (chosen === 'browser-speech') {
    if (isSpeechRecognitionSupported()) return 'browser-speech';
    if (isLocalWhisperSupported()) return 'local-whisper';
    return 'cloud-gemini';
  }
  return 'cloud-gemini';
}

export interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

export interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

export interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

export interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function resolveWebSpeechLang(spokenLanguage?: string): 'en-IN' | 'hi-IN' | 'mr-IN' {
  if (spokenLanguage === 'hi-IN') return 'hi-IN';
  if (spokenLanguage === 'mr-IN') return 'mr-IN';
  return 'en-IN';
}

function webSpeechLangDisplayLabel(langCode: string): string {
  if (langCode === 'mr-IN') return 'Marathi';
  if (langCode === 'hi-IN') return 'Hindi';
  return 'English';
}

export interface ZeroQuotaSpeechOptions {
  /** Optional active microphone stream used only for local RMS waveform metering (never uploaded). */
  stream?: MediaStream | null;
  spokenLanguage?: string;
  onLevel?: (levelPercent: number, rms: number, isSpeaking: boolean) => void;
  onInterim?: (text: string) => void;
  onTranscript: (text: string, detectedLanguage: string) => void;
  /** Called if Web Speech fails or cannot start so the controller can fall back to /api/ai/transcribe. */
  onFallbackNeeded?: (reason: string) => void;
}

export interface ZeroQuotaSpeechHandle {
  setLanguage: (spokenLanguage?: string) => void;
  stop: () => void;
}

/**
 * Zero-Quota Live Speech-to-Text:
 * Uses the browser's built-in Web Speech API (continuous = true, interimResults = true)
 * with zero Gemini/API calls for English (en-IN), Hindi (hi-IN), and Marathi (mr-IN).
 */
export function createZeroQuotaSpeechPipeline(
  options: ZeroQuotaSpeechOptions
): ZeroQuotaSpeechHandle | null {
  const RecognitionCtor = getSpeechRecognitionCtor();
  if (!RecognitionCtor) return null;

  let stopped = false;
  let activeLang = resolveWebSpeechLang(options.spokenLanguage);
  let recognition: BrowserSpeechRecognition | null = null;
  let restartTimer: number | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let timeDomain: Uint8Array<ArrayBuffer> | null = null;
  let animFrameId: number | null = null;
  let intervalId: number | null = null;

  const startLocalRmsMeter = () => {
    if (!options.stream || !options.onLevel) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      audioCtx = new AudioCtx();
      void audioCtx.resume().catch(() => {});
      const source = audioCtx.createMediaStreamSource(options.stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.25;
      source.connect(analyser);
      timeDomain = new Uint8Array(new ArrayBuffer(analyser.fftSize));

      const sampleLevel = () => {
        if (stopped || !analyser || !timeDomain || !audioCtx) return;
        if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
        analyser.getByteTimeDomainData(timeDomain);
        let sumSq = 0;
        for (let i = 0; i < timeDomain.length; i += 1) {
          const sample = (timeDomain[i] - 128) / 128;
          sumSq += sample * sample;
        }
        const rms = Math.sqrt(sumSq / timeDomain.length);
        const pct = Math.min(100, Math.round(rms * 460));
        options.onLevel?.(pct, rms, rms >= 0.012);
      };

      intervalId = window.setInterval(sampleLevel, 80);
      const tick = () => {
        if (stopped) return;
        sampleLevel();
        animFrameId = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Waveform metering is purely visual; Web Speech still runs
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {
        // Ignore stop race
      }
      recognition = null;
    }
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
    timeDomain = null;
    options.onInterim?.('');
    options.onLevel?.(0, 0, false);
  };

  const spawnRecognition = () => {
    if (stopped) return;
    const rec = new RecognitionCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = activeLang;

    rec.onresult = (event) => {
      if (stopped) return;
      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const phrase = res?.[0]?.transcript ?? '';
        if (!phrase) continue;
        if (res.isFinal) {
          finalChunk += (finalChunk ? ' ' : '') + phrase.trim();
        } else {
          interim += (interim ? ' ' : '') + phrase.trim();
        }
      }
      options.onInterim?.(interim.trim());
      if (finalChunk.trim()) {
        options.onTranscript(finalChunk.trim(), webSpeechLangDisplayLabel(activeLang));
      }
    };

    rec.onerror = (event) => {
      if (stopped) return;
      const errCode = (event?.error || '').toLowerCase();
      // Benign timeouts when the speaker pauses -> allow onend auto-restart
      if (errCode === 'no-speech' || errCode === 'aborted') {
        return;
      }
      if (
        errCode === 'not-allowed' ||
        errCode === 'service-not-allowed' ||
        errCode === 'audio-capture' ||
        errCode === 'network' ||
        errCode === 'language-not-supported'
      ) {
        stop();
        options.onFallbackNeeded?.(errCode);
      }
    };

    rec.onend = () => {
      if (stopped) return;
      restartTimer = window.setTimeout(() => {
        if (!stopped) spawnRecognition();
      }, 150);
    };

    recognition = rec;
    try {
      rec.start();
    } catch {
      stop();
      options.onFallbackNeeded?.('start-failed');
    }
  };

  startLocalRmsMeter();
  spawnRecognition();

  return {
    setLanguage: (spokenLanguage?: string) => {
      const nextLang = resolveWebSpeechLang(spokenLanguage);
      if (nextLang === activeLang || stopped) return;
      activeLang = nextLang;
      if (recognition) {
        try {
          recognition.stop();
        } catch {
          // Will restart cleanly via onend
        }
      }
    },
    stop,
  };
}

export interface AudioSegmentPayload {
  base64: string;
  blob?: Blob;
  mimeType: string;
  durationMs: number;
  peakRms: number;
}

export interface AudioPipelineOptions {
  stream: MediaStream;
  /** Require a saved Gemini API key before capturing cloud audio segments. */
  requireGeminiKey?: boolean;
  /** Whether to base64-encode segments for cloud upload (false for local Whisper PCM). Default: true */
  emitBase64?: boolean;
  /** RMS threshold (0..1) above which speech is detected. Default: 0.012 */
  speechRmsThreshold?: number;
  /** Silence duration after speech that triggers auto-flush. Default: 1200ms */
  silenceDurationMs?: number;
  /** Minimum speech duration required before flushing. Default: 280ms */
  minSpeechDurationMs?: number;
  /** Maximum single utterance length before forced flush. Default: 15000ms */
  maxSegmentDurationMs?: number;
  /** Quiet standby segment recycle window so silence is discarded locally. Default: 4000ms */
  silentRecycleMs?: number;
  /** Minimum encoded audio blob size to flush. Default: 1200 bytes */
  minBlobBytes?: number;
  onLevel?: (levelPercent: number, rms: number, isSpeaking: boolean) => void;
  onSegmentReady: (segment: AudioSegmentPayload) => void;
  onError?: (message: string) => void;
}

export interface AudioPipelineHandle {
  /** Immediately flush any buffered speech segment (no-op if silent). */
  flushNow: () => void;
  /** Stop monitoring, recording, and release AudioContext resources. */
  stop: () => void;
}

function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? '';
}

/**
 * Smart silence-aware audio capture pipeline:
 * - Uses Web Audio API AnalyserNode RMS monitoring to detect voice activity.
 * - Keeps a lightweight standby MediaRecorder so opening syllables are never clipped.
 * - Silently discards pure-silence segments locally with zero network requests.
 * - Automatically flushes the spoken segment 1.2s after speech stops.
 */
export function createAudioPipeline(options: AudioPipelineOptions): AudioPipelineHandle {
  const {
    stream,
    speechRmsThreshold = 0.012,
    silenceDurationMs = 1200,
    minSpeechDurationMs = 280,
    maxSegmentDurationMs = 15000,
    silentRecycleMs = 4000,
    minBlobBytes = 1200,
    requireGeminiKey = false,
    emitBase64 = true,
    onLevel,
    onSegmentReady,
    onError,
  } = options;

  if (requireGeminiKey && !hasGeminiTranscriptionKey()) {
    onError?.(GEMINI_KEY_REQUIRED_MESSAGE);
    return {
      flushNow: () => {},
      stop: () => {},
    };
  }

  const preferredMime = pickSupportedAudioMimeType();
  let stopped = false;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let timeDomain: Uint8Array<ArrayBuffer> | null = null;
  let animFrameId: number | null = null;
  let intervalId: number | null = null;

  let activeRecorder: MediaRecorder | null = null;
  let segmentChunks: Blob[] = [];
  let segmentStartedAt = 0;
  let speechDetectedInSegment = false;
  let speechStartedAt = 0;
  let lastSpeechAt = 0;
  let peakRmsInSegment = 0;
  let isCurrentlySpeaking = false;
  let pendingFlushReason: 'speech-end' | 'discard' | null = null;

  const resetSegmentMetrics = () => {
    segmentChunks = [];
    segmentStartedAt = Date.now();
    speechDetectedInSegment = false;
    speechStartedAt = 0;
    lastSpeechAt = 0;
    peakRmsInSegment = 0;
    pendingFlushReason = null;
  };

  const emitSpeaking = (speaking: boolean, levelPct = 0, rms = 0) => {
    isCurrentlySpeaking = speaking;
    onLevel?.(levelPct, rms, speaking);
  };

  const stopRecorderWithReason = (reason: 'speech-end' | 'discard') => {
    if (!activeRecorder || activeRecorder.state !== 'recording') return;
    pendingFlushReason = reason;
    try {
      activeRecorder.stop();
    } catch {
      pendingFlushReason = null;
    }
  };

  const startNextSegment = () => {
    if (stopped) return;
    const liveTracks = stream.getAudioTracks().filter((t) => t.readyState === 'live');
    if (liveTracks.length === 0) return;

    if (typeof MediaRecorder === 'undefined') {
      onError?.('Audio recording is not supported in this browser.');
      return;
    }

    resetSegmentMetrics();

    let recorder: MediaRecorder;
    try {
      recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start audio recorder.';
      onError?.(msg);
      return;
    }

    activeRecorder = recorder;
    const localChunks = segmentChunks;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        localChunks.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const reason = pendingFlushReason ?? (speechDetectedInSegment ? 'speech-end' : 'discard');
      const capturedPeak = peakRmsInSegment;
      const capturedSpeechDuration = speechStartedAt ? Date.now() - speechStartedAt : 0;
      const effectiveMime = recorder.mimeType || preferredMime || 'audio/webm';
      const shouldUpload =
        !stopped &&
        reason === 'speech-end' &&
        localChunks.length > 0 &&
        capturedSpeechDuration >= minSpeechDurationMs;

      if (!stopped) {
        startNextSegment();
      }

      if (!shouldUpload) return;

      const blob = new Blob(localChunks, { type: effectiveMime });
      if (blob.size < minBlobBytes) return;

      if (!emitBase64) {
        onSegmentReady({
          base64: '',
          blob,
          mimeType: effectiveMime,
          durationMs: capturedSpeechDuration,
          peakRms: capturedPeak,
        });
        return;
      }

      const reader = new FileReader();
      reader.onloadend = () => {
        if (stopped) return;
        const base64 = typeof reader.result === 'string' ? reader.result : '';
        if (!base64) return;
        onSegmentReady({
          base64,
          blob,
          mimeType: effectiveMime,
          durationMs: capturedSpeechDuration,
          peakRms: capturedPeak,
        });
      };
      reader.readAsDataURL(blob);
    };

    try {
      recorder.start();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to begin audio capture.';
      onError?.(msg);
    }
  };

  const evaluateRms = () => {
    if (stopped || !analyser || !timeDomain || !audioCtx) return;
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }

    analyser.getByteTimeDomainData(timeDomain);
    let sumSq = 0;
    for (let i = 0; i < timeDomain.length; i += 1) {
      const sample = (timeDomain[i] - 128) / 128;
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / timeDomain.length);
    const levelPct = Math.min(100, Math.round(rms * 460));
    const now = Date.now();

    if (rms > peakRmsInSegment) peakRmsInSegment = rms;

    if (rms >= speechRmsThreshold) {
      if (!speechDetectedInSegment) {
        speechDetectedInSegment = true;
        speechStartedAt = now;
      }
      lastSpeechAt = now;
      emitSpeaking(true, levelPct, rms);
    } else {
      const silentForMs = speechDetectedInSegment ? now - lastSpeechAt : 0;
      const speakingNow = speechDetectedInSegment && silentForMs < silenceDurationMs;
      emitSpeaking(speakingNow, levelPct, rms);

      // Auto-flush spoken utterance after 1.2s of silence
      if (speechDetectedInSegment && silentForMs >= silenceDurationMs) {
        stopRecorderWithReason('speech-end');
        return;
      }

      // Silently recycle empty standby buffer with zero API calls
      if (!speechDetectedInSegment && now - segmentStartedAt >= silentRecycleMs) {
        stopRecorderWithReason('discard');
        return;
      }
    }

    // Cap overly long monologues to keep latency low
    if (speechDetectedInSegment && now - speechStartedAt >= maxSegmentDurationMs) {
      stopRecorderWithReason('speech-end');
    }
  };

  // Initialize Web Audio API AnalyserNode for RMS voice-activity monitoring
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (AudioCtx) {
    try {
      audioCtx = new AudioCtx();
      void audioCtx.resume().catch(() => {});
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.25;
      source.connect(analyser);

      // Connect through muted gain so Chromium keeps processing audio graph frames
      try {
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        analyser.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      } catch {
        // Safe to ignore sink failures on headless audio environments
      }

      timeDomain = new Uint8Array(new ArrayBuffer(analyser.fftSize));

      // Combine 80ms interval (works when unfocused/minimized) with rAF for fluid waveform rendering
      intervalId = window.setInterval(evaluateRms, 80);
      const loop = () => {
        if (stopped) return;
        evaluateRms();
        animFrameId = requestAnimationFrame(loop);
      };
      loop();
    } catch {
      onError?.('Could not initialize Web Audio voice activity monitor.');
    }
  }

  startNextSegment();

  return {
    flushNow: () => {
      if (stopped) return;
      if (speechDetectedInSegment || isCurrentlySpeaking) {
        stopRecorderWithReason('speech-end');
      }
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      pendingFlushReason = 'discard';
      emitSpeaking(false, 0, 0);

      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
      if (animFrameId !== null) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
      if (activeRecorder && activeRecorder.state !== 'inactive') {
        try {
          activeRecorder.stop();
        } catch {
          // Ignore stop race
        }
      }
      activeRecorder = null;
      if (audioCtx) {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      analyser = null;
      timeDomain = null;
    },
  };
}
