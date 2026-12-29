import { useSyncExternalStore } from 'react';
import type { CopilotProfile } from '../types/copilot';
import { applyTechnicalGlossaryCorrections } from './technicalGlossary';

export type LocalWhisperStatus =
  | 'idle'
  | 'downloading'
  | 'loading'
  | 'ready'
  | 'transcribing'
  | 'error';

export interface LocalWhisperState {
  status: LocalWhisperStatus;
  progress: number;
  loadedBytes: number;
  totalBytes: number;
  backend: 'webgpu' | 'wasm' | null;
  errorMessage: string | null;
}

const INITIAL_STATE: LocalWhisperState = {
  status: 'idle',
  progress: 0,
  loadedBytes: 0,
  totalBytes: 0,
  backend: null,
  errorMessage: null,
};

let currentState: LocalWhisperState = { ...INITIAL_STATE };
const listeners = new Set<() => void>();

function updateState(patch: Partial<LocalWhisperState>) {
  currentState = { ...currentState, ...patch };
  for (const listener of listeners) {
    listener();
  }
}

export function getLocalWhisperState(): LocalWhisperState {
  return currentState;
}

export function subscribeLocalWhisperState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocalWhisperState(): LocalWhisperState {
  return useSyncExternalStore(
    subscribeLocalWhisperState,
    getLocalWhisperState,
    getLocalWhisperState
  );
}

export function isLocalWhisperSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined'
  );
}

export function resolveWhisperLanguageHint(spokenLanguage?: string): string | null {
  if (spokenLanguage === 'mr-IN') return 'marathi';
  if (spokenLanguage === 'hi-IN') return 'hindi';
  if (spokenLanguage === 'en-IN') return 'english';
  return null;
}

export function formatWhisperLangBadge(spokenLanguage?: string): string {
  if (spokenLanguage === 'mr-IN') return 'Marathi';
  if (spokenLanguage === 'hi-IN') return 'Hindi';
  if (spokenLanguage === 'en-IN') return 'English';
  return 'Auto';
}

interface PendingRequest {
  resolve: (value: { text: string; backend: 'webgpu' | 'wasm' }) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let decodeAudioCtx: AudioContext | null = null;
let reqSeq = 0;
const pendingRequests = new Map<string, PendingRequest>();
let preloadPromise: Promise<void> | null = null;

function getOrCreateWorker(): Worker {
  if (workerInstance) return workerInstance;
  if (!isLocalWhisperSupported()) {
    throw new Error('On-device Whisper requires WebAssembly and Web Workers in this browser.');
  }

  const worker = new Worker(new URL('./localWhisper.worker.ts', import.meta.url), {
    type: 'module',
  });

  worker.onmessage = (event: MessageEvent) => {
    const msg = event.data as {
      type: string;
      requestId?: string;
      status?: 'downloading' | 'loading';
      progress?: number;
      loadedBytes?: number;
      totalBytes?: number;
      backend?: 'webgpu' | 'wasm';
      text?: string;
      error?: string;
    };

    if (msg.type === 'progress') {
      updateState({
        status: msg.status || 'downloading',
        progress: typeof msg.progress === 'number' ? msg.progress : currentState.progress,
        loadedBytes: typeof msg.loadedBytes === 'number' ? msg.loadedBytes : currentState.loadedBytes,
        totalBytes: typeof msg.totalBytes === 'number' ? msg.totalBytes : currentState.totalBytes,
        backend: msg.backend ?? currentState.backend,
        errorMessage: null,
      });
      return;
    }

    if (msg.type === 'ready') {
      updateState({
        status: 'ready',
        progress: 100,
        backend: msg.backend ?? currentState.backend,
        errorMessage: null,
      });
      return;
    }

    if (msg.type === 'preloaded') {
      updateState({
        status: 'ready',
        progress: 100,
        backend: msg.backend ?? currentState.backend,
        errorMessage: null,
      });
      if (msg.requestId) {
        const pending = pendingRequests.get(msg.requestId);
        if (pending) {
          pendingRequests.delete(msg.requestId);
          pending.resolve({ text: '', backend: msg.backend ?? 'wasm' });
        }
      }
      return;
    }

    if (msg.type === 'result' && msg.requestId) {
      const pending = pendingRequests.get(msg.requestId);
      if (pending) {
        pendingRequests.delete(msg.requestId);
        pending.resolve({
          text: msg.text ?? '',
          backend: msg.backend ?? 'wasm',
        });
      }
      updateState({
        status: 'ready',
        backend: msg.backend ?? currentState.backend,
        errorMessage: null,
      });
      return;
    }

    if (msg.type === 'error') {
      const errMsg = msg.error || 'On-device Whisper failed.';
      updateState({ status: 'error', errorMessage: errMsg });
      if (msg.requestId) {
        const pending = pendingRequests.get(msg.requestId);
        if (pending) {
          pendingRequests.delete(msg.requestId);
          pending.reject(new Error(errMsg));
        }
      }
    }
  };

  worker.onerror = (ev) => {
    const errMsg = ev.message || 'Offline Whisper worker encountered an error.';
    updateState({ status: 'error', errorMessage: errMsg });
    for (const [id, pending] of pendingRequests.entries()) {
      pendingRequests.delete(id);
      pending.reject(new Error(errMsg));
    }
  };

  workerInstance = worker;
  return worker;
}

/**
 * Decodes an encoded audio Blob (webm/mp4/ogg) into a mono 16,000 Hz Float32Array for Whisper.
 */
async function decodeBlobTo16kMonoPcm(blob: Blob): Promise<Float32Array> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable for local Whisper decoding.');
  }
  if (!decodeAudioCtx || decodeAudioCtx.state === 'closed') {
    decodeAudioCtx = new AudioCtx();
  }

  const rawBuffer = await blob.arrayBuffer();
  const decoded = await decodeAudioCtx.decodeAudioData(rawBuffer.slice(0));

  const targetSampleRate = 16000;
  const targetLength = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));

  if (typeof OfflineAudioContext !== 'undefined') {
    const offline = new OfflineAudioContext(1, targetLength, targetSampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  }

  // Fallback linear resampler if OfflineAudioContext is absent
  const channel = decoded.getChannelData(0);
  const ratio = decoded.sampleRate / targetSampleRate;
  const out = new Float32Array(Math.max(1, Math.floor(channel.length / ratio)));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = channel[Math.min(channel.length - 1, Math.floor(i * ratio))];
  }
  return out;
}

/**
 * Downloads (40MB on first run, then cached in IndexedDB) and warms up the singleton Whisper worker.
 */
export function preloadLocalWhisper(): Promise<void> {
  if (preloadPromise && currentState.status !== 'error') {
    return preloadPromise;
  }

  preloadPromise = (async () => {
    const worker = getOrCreateWorker();
    if (currentState.status === 'ready' || currentState.status === 'transcribing') {
      return;
    }

    updateState({ status: 'downloading', progress: 0, errorMessage: null });
    const requestId = `preload_${++reqSeq}`;
    await new Promise<void>((resolve, reject) => {
      pendingRequests.set(requestId, {
        resolve: () => resolve(),
        reject,
      });
      worker.postMessage({ type: 'preload', requestId });
    });
  })().catch((err) => {
    preloadPromise = null;
    throw err;
  });

  return preloadPromise;
}

/**
 * Transcribes a VAD-captured audio Blob completely on-device via WebGPU/WASM
 * and runs Wispr-style Technical Glossary auto-correction using the candidate's resume/role.
 */
export async function transcribeAudioBlobWithWhisper(
  blob: Blob,
  profile?: Partial<CopilotProfile> | null
): Promise<{
  text: string;
  detectedLanguage: string;
  backend: 'webgpu' | 'wasm';
}> {
  const worker = getOrCreateWorker();
  const pcm16k = await decodeBlobTo16kMonoPcm(blob);
  const requestId = `whisper_${++reqSeq}`;
  const languageHint = resolveWhisperLanguageHint(profile?.spokenLanguage);

  if (currentState.status === 'ready') {
    updateState({ status: 'transcribing' });
  }

  const rawResult = await new Promise<{ text: string; backend: 'webgpu' | 'wasm' }>(
    (resolve, reject) => {
      pendingRequests.set(requestId, { resolve, reject });
      worker.postMessage(
        {
          type: 'transcribe',
          requestId,
          audio: pcm16k,
          language: languageHint,
        },
        [pcm16k.buffer]
      );
    }
  );

  const corrected = applyTechnicalGlossaryCorrections(rawResult.text, profile);
  return {
    text: corrected,
    detectedLanguage: formatWhisperLangBadge(profile?.spokenLanguage),
    backend: rawResult.backend,
  };
}
