import type { AnswerCard, CopilotProfile, FitAnalysisResult, StealthConfig } from '../types/copilot';
import { EMPTY_RESUME_HIGHLIGHTS } from './resumeParser';

const PROFILE_KEY = 'gravix-pulse_profile_v1';
const STEALTH_KEY = 'gravix-pulse_stealth_v1';
const HISTORY_KEY = 'gravix-pulse_history_v1';
const CUSTOM_API_KEY_STORAGE = 'gravix-pulse_custom_gemini_key_v1';
const GROQ_API_KEY_STORAGE = 'gravix-pulse_groq_key_v1';
const OPENROUTER_API_KEY_STORAGE = 'gravix-pulse_openrouter_key_v1';
const AUTO_TRIGGER_MIGRATION_KEY = 'gravix-pulse_autotrigger_default_v2';
const HYBRID_DEFAULT_MIGRATION_KEY = 'gravix-pulse_hybrid_default_v1';
const CLOUD_FIRST_MIGRATION_KEY = 'gravix-pulse_cloud_first_v1';

export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';
export const DEFAULT_OPENROUTER_MODEL = 'meta-llama/llama-3.3-70b-instruct:free';

function generateCryptoString(length: number, alphabet: string): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error('Secure random generator is unavailable in this environment.');
  }
  const charsLen = alphabet.length;
  const maxUnbiased = Math.floor(0x100000000 / charsLen) * charsLen;
  let out = '';
  const buf = new Uint32Array(1);
  while (out.length < length) {
    cryptoObj.getRandomValues(buf);
    if (buf[0] < maxUnbiased) {
      out += alphabet[buf[0] % charsLen];
    }
  }
  return out;
}

export function generateRoomCode(): string {
  // 12+ alphanumeric characters generated via crypto.getRandomValues
  return generateCryptoString(12, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789');
}

export function generateRoomToken(): string {
  // 32-character secret session token for ?room=...&token=... verification
  return generateCryptoString(32, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_');
}

export const DEFAULT_PROFILE: CopilotProfile = {
  targetRoleCategory: 'sde-dsa',
  targetRole: 'Software Engineer (SDE / DSA)',
  company: '',
  preferredLanguage: 'JavaScript / TypeScript',
  responseStyle: 'concise-bullets',
  spokenLanguage: 'auto',
  responseLanguage: 'English',
  resumeSummary: '',
  resumeFullText: '',
  resumeFileName: '',
  resumeHighlights: { ...EMPTY_RESUME_HIGHLIGHTS },
  interviewRound: 'tech',
  jobDescription: '',
  referenceDocs: '',
  aiProvider: 'gemini',
  transcriptionEngine: 'local-whisper',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5-coder:7b',
  groqModel: DEFAULT_GROQ_MODEL,
  openRouterModel: DEFAULT_OPENROUTER_MODEL,
  useLocalOllamaWhenAvailable: false,
  geminiAnswerFallback: true,
};

export const DEFAULT_STEALTH_CONFIG: StealthConfig = {
  hudOpacity: 0.82,
  blurEnabled: true,
  autoTriggerQuestions: true,
  sessionRoomCode: '',
  sessionRoomToken: '',
};

export function loadProfile(): CopilotProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return DEFAULT_PROFILE;
    const parsed = JSON.parse(raw) as Omit<Partial<CopilotProfile>, 'preferredLanguage'> & {
      preferredLanguage?: string;
    };
    const normalizedLang =
      parsed.preferredLanguage === 'TypeScript'
        ? 'JavaScript / TypeScript'
        : parsed.preferredLanguage;
    const round =
      parsed.interviewRound === 'hr' ||
      parsed.interviewRound === 'managerial' ||
      parsed.interviewRound === 'tech'
        ? parsed.interviewRound
        : 'tech';
    const rawHighlights = parsed.resumeHighlights;
    const safeHighlights = {
      fullName: typeof rawHighlights?.fullName === 'string' ? rawHighlights.fullName : '',
      coreTechStack: Array.isArray(rawHighlights?.coreTechStack)
        ? rawHighlights.coreTechStack.filter((s): s is string => typeof s === 'string')
        : [],
      topProjects: Array.isArray(rawHighlights?.topProjects)
        ? rawHighlights.topProjects.filter((s): s is string => typeof s === 'string')
        : [],
      educationAndCerts: Array.isArray(rawHighlights?.educationAndCerts)
        ? rawHighlights.educationAndCerts.filter((s): s is string => typeof s === 'string')
        : [],
    };
    const migratedCloudFirst = localStorage.getItem(CLOUD_FIRST_MIGRATION_KEY) === '1';
    let resolvedProvider: CopilotProfile['aiProvider'] =
      parsed.aiProvider === 'ollama' ||
      parsed.aiProvider === 'hybrid' ||
      parsed.aiProvider === 'groq' ||
      parsed.aiProvider === 'openrouter' ||
      parsed.aiProvider === 'gemini'
        ? parsed.aiProvider
        : 'gemini';
    let resolvedUseLocalOllama = parsed.useLocalOllamaWhenAvailable === true;

    if (!migratedCloudFirst) {
      // One-time switch to Cloud-First Gemini default for mobile/laptop instant streaming
      if (parsed.aiProvider === 'ollama') {
        resolvedProvider = 'gemini';
        resolvedUseLocalOllama = true;
      } else {
        resolvedProvider = 'gemini';
        resolvedUseLocalOllama = false;
      }
      try {
        localStorage.setItem(HYBRID_DEFAULT_MIGRATION_KEY, '1');
        localStorage.setItem(CLOUD_FIRST_MIGRATION_KEY, '1');
      } catch {
        // Ignore storage quota errors
      }
    }
    const resolvedTranscriptionEngine: CopilotProfile['transcriptionEngine'] =
      parsed.transcriptionEngine === 'local-whisper' ||
      parsed.transcriptionEngine === 'browser-speech' ||
      parsed.transcriptionEngine === 'cloud-gemini'
        ? parsed.transcriptionEngine
        : 'local-whisper';

    return {
      ...DEFAULT_PROFILE,
      ...parsed,
      interviewRound: round,
      resumeFullText: typeof parsed.resumeFullText === 'string' ? parsed.resumeFullText : '',
      resumeFileName: typeof parsed.resumeFileName === 'string' ? parsed.resumeFileName : '',
      resumeHighlights: safeHighlights,
      aiProvider: resolvedProvider,
      transcriptionEngine: resolvedTranscriptionEngine,
      groqModel: parsed.groqModel?.trim() || DEFAULT_GROQ_MODEL,
      openRouterModel: parsed.openRouterModel?.trim() || DEFAULT_OPENROUTER_MODEL,
      useLocalOllamaWhenAvailable: resolvedUseLocalOllama,
      geminiAnswerFallback: parsed.geminiAnswerFallback !== false,
      ollamaBaseUrl: parsed.ollamaBaseUrl?.trim() || DEFAULT_PROFILE.ollamaBaseUrl,
      ollamaModel: parsed.ollamaModel?.trim() || DEFAULT_PROFILE.ollamaModel,
      preferredLanguage:
        (normalizedLang as CopilotProfile['preferredLanguage']) || DEFAULT_PROFILE.preferredLanguage,
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveProfile(profile: CopilotProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadStealthConfig(): StealthConfig {
  try {
    const raw = localStorage.getItem(STEALTH_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<StealthConfig>) : {};
    const hasStrongRoom =
      typeof parsed.sessionRoomCode === 'string' &&
      /^[A-Za-z0-9_-]{12,}$/.test(parsed.sessionRoomCode);
    const hasStrongToken =
      typeof parsed.sessionRoomToken === 'string' &&
      /^[A-Za-z0-9_-]{24,}$/.test(parsed.sessionRoomToken);
    const roomCode = hasStrongRoom ? parsed.sessionRoomCode! : generateRoomCode();
    const roomToken = hasStrongToken ? parsed.sessionRoomToken! : generateRoomToken();
    const migrated = localStorage.getItem(AUTO_TRIGGER_MIGRATION_KEY) === '1';
    const config: StealthConfig = {
      ...DEFAULT_STEALTH_CONFIG,
      ...parsed,
      autoTriggerQuestions: migrated
        ? (parsed.autoTriggerQuestions ?? DEFAULT_STEALTH_CONFIG.autoTriggerQuestions)
        : true,
      sessionRoomCode: roomCode,
      sessionRoomToken: roomToken,
    };
    if (!raw || !hasStrongRoom || !hasStrongToken || !migrated) {
      saveStealthConfig(config);
      localStorage.setItem(AUTO_TRIGGER_MIGRATION_KEY, '1');
    }
    return config;
  } catch {
    return {
      ...DEFAULT_STEALTH_CONFIG,
      sessionRoomCode: generateRoomCode(),
      sessionRoomToken: generateRoomToken(),
    };
  }
}

export function saveStealthConfig(config: StealthConfig): void {
  try {
    localStorage.setItem(STEALTH_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAnswerHistory(): AnswerCard[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AnswerCard[];
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveAnswerHistory(cards: AnswerCard[]): void {
  try {
    const completed = cards.filter((c) => c.status === 'complete').slice(0, 20);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(completed));
  } catch {
    // Ignore storage quota errors
  }
}

export function parseApiKeyList(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      keys.push(trimmed);
    }
  }
  return keys;
}

export function loadCustomApiKey(): string {
  try {
    return localStorage.getItem(CUSTOM_API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export const GEMINI_KEY_CHANGED_EVENT = 'gravix-pulse:gemini-key-changed';

export function saveCustomApiKey(apiKey: string): void {
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      localStorage.setItem(CUSTOM_API_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(CUSTOM_API_KEY_STORAGE);
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(GEMINI_KEY_CHANGED_EVENT));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function hasGeminiApiKey(): boolean {
  return parseApiKeyList(loadCustomApiKey()).length > 0;
}

export function getGeminiApiKeys(): string[] {
  return parseApiKeyList(loadCustomApiKey());
}

export function loadGroqApiKey(): string {
  try {
    return localStorage.getItem(GROQ_API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveGroqApiKey(apiKey: string): void {
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      localStorage.setItem(GROQ_API_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(GROQ_API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getGroqApiKeys(): string[] {
  return parseApiKeyList(loadGroqApiKey());
}

export function loadOpenRouterApiKey(): string {
  try {
    return localStorage.getItem(OPENROUTER_API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveOpenRouterApiKey(apiKey: string): void {
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      localStorage.setItem(OPENROUTER_API_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(OPENROUTER_API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getOpenRouterApiKeys(): string[] {
  return parseApiKeyList(loadOpenRouterApiKey());
}

export interface HudPosition {
  x: number;
  y: number;
}

const HUD_POSITION_STORAGE = 'gravix_hud_position_v1';

export function loadHudPosition(): HudPosition | null {
  try {
    const raw = localStorage.getItem(HUD_POSITION_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HudPosition>;
    if (
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y)
    ) {
      return { x: parsed.x, y: parsed.y };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveHudPosition(pos: HudPosition): void {
  try {
    localStorage.setItem(
      HUD_POSITION_STORAGE,
      JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearHudPosition(): void {
  try {
    localStorage.removeItem(HUD_POSITION_STORAGE);
  } catch {
    // Ignore storage quota errors
  }
}

const FIT_ANALYSIS_STORAGE = 'gravix-pulse_fit_analysis_v1';

export function loadLastFitAnalysis(): FitAnalysisResult | null {
  try {
    const raw = localStorage.getItem(FIT_ANALYSIS_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FitAnalysisResult>;
    if (
      typeof parsed.matchScore === 'number' &&
      Array.isArray(parsed.skillGaps) &&
      Array.isArray(parsed.predictedQuestions)
    ) {
      return {
        matchScore: parsed.matchScore,
        scoreSummary: typeof parsed.scoreSummary === 'string' ? parsed.scoreSummary : '',
        skillGaps: parsed.skillGaps,
        predictedQuestions: parsed.predictedQuestions,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLastFitAnalysis(result: FitAnalysisResult | null): void {
  try {
    if (!result) {
      localStorage.removeItem(FIT_ANALYSIS_STORAGE);
      return;
    }
    localStorage.setItem(FIT_ANALYSIS_STORAGE, JSON.stringify(result));
  } catch {
    // Ignore storage quota errors
  }
}

export type TeleprompterSpeed = 1 | 1.5 | 2;

const TELEPROMPTER_ENABLED_KEY = 'gravix-pulse_teleprompter_enabled_v1';
const TELEPROMPTER_SPEED_KEY = 'gravix-pulse_teleprompter_speed_v1';

export function loadTeleprompterEnabled(): boolean {
  try {
    return localStorage.getItem(TELEPROMPTER_ENABLED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveTeleprompterEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(TELEPROMPTER_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function loadTeleprompterSpeed(): TeleprompterSpeed {
  try {
    const raw = Number(localStorage.getItem(TELEPROMPTER_SPEED_KEY));
    if (raw === 1 || raw === 1.5 || raw === 2) return raw;
    return 1;
  } catch {
    return 1;
  }
}

export function saveTeleprompterSpeed(speed: TeleprompterSpeed): void {
  try {
    localStorage.setItem(TELEPROMPTER_SPEED_KEY, String(speed));
  } catch {
    // Ignore storage quota errors
  }
}

