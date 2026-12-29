export {
  createAudioPipeline,
  createZeroQuotaSpeechPipeline,
  GEMINI_KEY_REQUIRED_MESSAGE,
  hasGeminiTranscriptionKey,
  isSpeechRecognitionSupported,
  resolveEffectiveTranscriptionEngine,
  resolveWebSpeechLang,
  type AudioPipelineHandle,
  type AudioPipelineOptions,
  type AudioSegmentPayload,
  type ZeroQuotaSpeechHandle,
  type ZeroQuotaSpeechOptions,
} from './audioPipeline';
export {
  formatWhisperLangBadge,
  getLocalWhisperState,
  isLocalWhisperSupported,
  preloadLocalWhisper,
  resolveWhisperLanguageHint,
  subscribeLocalWhisperState,
  transcribeAudioBlobWithWhisper,
  useLocalWhisperState,
  type LocalWhisperState,
  type LocalWhisperStatus,
} from './localWhisper';
export { platformBridge, type RuntimeEnvironment } from './platformBridge';
export {
  sessionStore,
  useSessionState,
  type ActiveOperation,
  type ManagedOperationHandle,
  type SessionSnapshot,
  type SessionStatus,
} from './sessionStore';
export {
  applyTechnicalGlossaryCorrections,
  buildTechnicalGlossaryTerms,
  sanitizeWhisperRawText,
} from './technicalGlossary';
export { useCopilotController } from './useCopilotController';
