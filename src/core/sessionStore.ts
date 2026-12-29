import { useSyncExternalStore } from 'react';

export type SessionStatus =
  | 'IDLE'
  | 'LISTENING'
  | 'DETECTING_INTENT'
  | 'STREAMING_ANSWER'
  | 'ERROR';

export type ActiveOperation = 'transcription' | 'answer' | 'vision' | 'ask-back' | null;

export interface SessionSnapshot {
  status: SessionStatus;
  errorMessage: string | null;
  activeOperation: ActiveOperation;
  activeStreamId: number;
  audioActive: boolean;
  isSpeaking: boolean;
  detectedLanguage: string | null;
  technicalIntent: string | null;
  updatedAt: number;
}

export interface ManagedOperationHandle {
  id: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
}

type SessionListener = () => void;

const INITIAL_SNAPSHOT: SessionSnapshot = {
  status: 'IDLE',
  errorMessage: null,
  activeOperation: null,
  activeStreamId: 0,
  audioActive: false,
  isSpeaking: false,
  detectedLanguage: null,
  technicalIntent: null,
  updatedAt: Date.now(),
};

class SessionStore {
  private snapshot: SessionSnapshot = { ...INITIAL_SNAPSHOT };
  private listeners = new Set<SessionListener>();
  private transcriptionController: AbortController | null = null;
  private transcriptionSeq = 0;
  private streamController: AbortController | null = null;
  private streamSeq = 0;

  private emit(patch: Partial<SessionSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      updatedAt: Date.now(),
    };
    this.listeners.forEach((listener) => listener());
  }

  private restStatus(): SessionStatus {
    return this.snapshot.audioActive ? 'LISTENING' : 'IDLE';
  }

  private abortTranscriptionOnly(): void {
    if (this.transcriptionController) {
      try {
        this.transcriptionController.abort();
      } catch {
        // Ignore abort errors
      }
      this.transcriptionController = null;
    }
  }

  private abortStreamOnly(): void {
    if (this.streamController) {
      try {
        this.streamController.abort();
      } catch {
        // Ignore abort errors
      }
      this.streamController = null;
    }
  }

  public getSnapshot = (): SessionSnapshot => this.snapshot;

  public subscribe = (listener: SessionListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public setAudioActive(active: boolean): void {
    if (this.snapshot.audioActive === active) return;
    const isBusy =
      this.snapshot.status === 'DETECTING_INTENT' ||
      this.snapshot.status === 'STREAMING_ANSWER';
    this.emit({
      audioActive: active,
      ...(active ? {} : { isSpeaking: false }),
      ...(isBusy ? {} : { status: active ? 'LISTENING' : 'IDLE', errorMessage: null }),
    });
  }

  public setSpeaking(speaking: boolean): void {
    if (this.snapshot.isSpeaking === speaking) return;
    this.emit({ isSpeaking: speaking });
  }

  public beginTranscription(): ManagedOperationHandle {
    this.abortTranscriptionOnly();
    const controller = new AbortController();
    this.transcriptionController = controller;
    this.transcriptionSeq += 1;
    const id = this.transcriptionSeq;

    // Preserve STREAMING_ANSWER status if an answer stream is already active
    const nextStatus: SessionStatus =
      this.snapshot.status === 'STREAMING_ANSWER' ? 'STREAMING_ANSWER' : 'DETECTING_INTENT';

    this.emit({
      status: nextStatus,
      errorMessage: null,
      ...(nextStatus === 'DETECTING_INTENT' ? { activeOperation: 'transcription' } : {}),
    });

    return {
      id,
      signal: controller.signal,
      isCurrent: () => id === this.transcriptionSeq && this.transcriptionController === controller,
    };
  }

  public finishTranscription(
    id: number,
    meta?: { detectedLanguage?: string | null; technicalIntent?: string | null }
  ): void {
    if (id !== this.transcriptionSeq) return;
    this.transcriptionController = null;

    const metaPatch: Partial<SessionSnapshot> = {};
    if (meta?.detectedLanguage) metaPatch.detectedLanguage = meta.detectedLanguage;
    if (meta?.technicalIntent) metaPatch.technicalIntent = meta.technicalIntent;

    if (this.snapshot.status === 'STREAMING_ANSWER') {
      if (Object.keys(metaPatch).length > 0) this.emit(metaPatch);
      return;
    }

    this.emit({
      ...metaPatch,
      status: this.restStatus(),
      activeOperation: null,
      errorMessage: null,
    });
  }

  public failTranscription(id: number, message: string): void {
    if (id !== this.transcriptionSeq) return;
    this.transcriptionController = null;
    if (this.snapshot.status === 'STREAMING_ANSWER') return;

    this.emit({
      status: 'ERROR',
      activeOperation: null,
      errorMessage: message,
    });
  }

  public beginAnswerStream(
    operation: Exclude<ActiveOperation, 'transcription' | null> = 'answer'
  ): ManagedOperationHandle {
    // Immediately abort any prior in-flight transcription or answer stream so answers never overlap or freeze
    this.abortTranscriptionOnly();
    this.abortStreamOnly();

    const controller = new AbortController();
    this.streamController = controller;
    this.streamSeq += 1;
    const id = this.streamSeq;

    this.emit({
      status: 'STREAMING_ANSWER',
      activeOperation: operation,
      activeStreamId: id,
      errorMessage: null,
    });

    return {
      id,
      signal: controller.signal,
      isCurrent: () => id === this.streamSeq && this.streamController === controller,
    };
  }

  public finishAnswerStream(id: number): void {
    if (id !== this.streamSeq) return;
    this.streamController = null;

    this.emit({
      status: this.restStatus(),
      activeOperation: null,
      errorMessage: null,
    });
  }

  public failAnswerStream(id: number, message: string): void {
    if (id !== this.streamSeq) return;
    this.streamController = null;

    this.emit({
      status: 'ERROR',
      activeOperation: null,
      errorMessage: message,
    });
  }

  public cancelActive(): void {
    this.transcriptionSeq += 1;
    this.streamSeq += 1;
    this.abortTranscriptionOnly();
    this.abortStreamOnly();

    this.emit({
      status: this.restStatus(),
      activeOperation: null,
      errorMessage: null,
    });
  }

  public clearError(): void {
    if (this.snapshot.status !== 'ERROR' && !this.snapshot.errorMessage) return;
    this.emit({
      status: this.restStatus(),
      errorMessage: null,
    });
  }

  public clearMetadata(): void {
    this.emit({
      detectedLanguage: null,
      technicalIntent: null,
    });
  }

  public reset(): void {
    this.transcriptionSeq += 1;
    this.streamSeq += 1;
    this.abortTranscriptionOnly();
    this.abortStreamOnly();
    this.emit({
      status: 'IDLE',
      errorMessage: null,
      activeOperation: null,
      isSpeaking: false,
      audioActive: false,
      detectedLanguage: null,
      technicalIntent: null,
    });
  }
}

export const sessionStore = new SessionStore();

export function useSessionState(): SessionSnapshot {
  return useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getSnapshot
  );
}
