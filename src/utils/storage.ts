import type { AnswerCard, CopilotProfile, StealthConfig } from '../types/copilot';

const PROFILE_KEY = 'veilcue_profile_v1';
const STEALTH_KEY = 'veilcue_stealth_v1';
const HISTORY_KEY = 'veilcue_history_v1';
const CUSTOM_API_KEY_STORAGE = 'gravix_pulse_custom_gemini_key_v1';
const AUTO_TRIGGER_MIGRATION_KEY = 'gravix_autotrigger_default_v2';

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export const DEFAULT_PROFILE: CopilotProfile = {
  targetRoleCategory: 'sde-dsa',
  targetRole: 'Software Engineer (SDE / DSA)',
  company: 'Tech Enterprise',
  preferredLanguage: 'JavaScript / TypeScript',
  responseStyle: 'concise-bullets',
  spokenLanguage: 'auto',
  responseLanguage: 'English',
  resumeSummary:
    '5+ years building distributed web applications and algorithmic systems with React, TypeScript, Python, Node.js, PostgreSQL, and Redis. Led latency optimization cutting p95 API latency by 42%.',
  referenceDocs: '',
};

export const DEFAULT_STEALTH_CONFIG: StealthConfig = {
  hudOpacity: 0.82,
  blurEnabled: true,
  autoTriggerQuestions: true,
  sessionRoomCode: '',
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
    return {
      ...DEFAULT_PROFILE,
      ...parsed,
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
    const roomCode = parsed.sessionRoomCode && parsed.sessionRoomCode.length >= 4
      ? parsed.sessionRoomCode
      : generateRoomCode();
    const migrated = localStorage.getItem(AUTO_TRIGGER_MIGRATION_KEY) === '1';
    const config: StealthConfig = {
      ...DEFAULT_STEALTH_CONFIG,
      ...parsed,
      autoTriggerQuestions: migrated
        ? (parsed.autoTriggerQuestions ?? DEFAULT_STEALTH_CONFIG.autoTriggerQuestions)
        : true,
      sessionRoomCode: roomCode,
    };
    if (!raw || !parsed.sessionRoomCode || !migrated) {
      saveStealthConfig(config);
      localStorage.setItem(AUTO_TRIGGER_MIGRATION_KEY, '1');
    }
    return config;
  } catch {
    return { ...DEFAULT_STEALTH_CONFIG, sessionRoomCode: generateRoomCode() };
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

export function loadCustomApiKey(): string {
  try {
    return localStorage.getItem(CUSTOM_API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveCustomApiKey(apiKey: string): void {
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      localStorage.setItem(CUSTOM_API_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(CUSTOM_API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota errors
  }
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

