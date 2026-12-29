export type ActiveTab = 'hud' | 'context' | 'sync' | 'stealth' | 'diagnostics';

export type PreferredLanguage =
  | 'Python'
  | 'SQL'
  | 'Excel Formulas / DAX'
  | 'JavaScript / TypeScript'
  | 'Java'
  | 'C++'
  | 'C'
  | 'Go'
  | 'R';

export type RoleCategory =
  | 'python-fullstack'
  | 'sde-dsa'
  | 'data-analyst'
  | 'data-scientist'
  | 'custom';

export type ResponseStyle = 'concise-bullets' | 'star-behavioral' | 'deep-technical';

export type SpokenLanguage = 'auto' | 'en-IN' | 'hi-IN' | 'mr-IN';

export type ResponseLanguage = 'English' | 'Hinglish' | 'Marathi';

export type FollowUpAction = 'shorter' | 'step_by_step' | 'edge_cases' | 'code_only';

export type AiProvider = 'gemini' | 'groq' | 'openrouter' | 'ollama' | 'hybrid';

export type TranscriptionEngine = 'local-whisper' | 'browser-speech' | 'cloud-gemini';

export type DetectedSpokenLanguage = 'English' | 'Hindi' | 'Marathi' | 'Hinglish' | 'Menglish';

export type InterviewRound = 'hr' | 'tech' | 'managerial';

export interface ResumeHighlights {
  fullName: string;
  coreTechStack: string[];
  topProjects: string[];
  educationAndCerts: string[];
}

export interface CopilotProfile {
  targetRoleCategory: RoleCategory;
  targetRole: string;
  company: string;
  preferredLanguage: PreferredLanguage;
  responseStyle: ResponseStyle;
  spokenLanguage: SpokenLanguage;
  responseLanguage: ResponseLanguage;
  resumeSummary: string;
  resumeFullText?: string;
  resumeFileName?: string;
  resumeHighlights?: ResumeHighlights;
  interviewRound?: InterviewRound;
  jobDescription: string;
  referenceDocs: string;
  aiProvider: AiProvider;
  transcriptionEngine?: TranscriptionEngine;
  ollamaBaseUrl: string;
  ollamaModel: string;
  groqModel?: string;
  openRouterModel?: string;
  useLocalOllamaWhenAvailable?: boolean;
  geminiAnswerFallback?: boolean;
}

export interface FitAnalysisGap {
  area: string;
  probeReason: string;
}

export interface FitPredictedQuestion {
  question: string;
  readyAnswer: string;
}

export interface FitAnalysisResult {
  matchScore: number;
  scoreSummary: string;
  verifiedStrengths?: string[];
  skillGaps: FitAnalysisGap[];
  predictedQuestions: FitPredictedQuestion[];
}

export interface TranscriptEntry {
  id: string;
  speaker: 'interviewer' | 'candidate';
  text: string;
  timestamp: string;
  source: 'mic' | 'tab-audio' | 'manual';
  detectedLanguage?: string;
  technicalIntent?: string;
}

export interface AnswerCard {
  id: string;
  prompt: string;
  mode: 'qa' | 'coding' | 'screen-vision';
  markdownContent: string;
  status: 'streaming' | 'complete' | 'cancelled' | 'error';
  createdAt: string;
  hasImage?: boolean;
  errorMessage?: string;
}

export interface StealthConfig {
  hudOpacity: number;
  blurEnabled: boolean;
  autoTriggerQuestions: boolean;
  sessionRoomCode: string;
  sessionRoomToken: string;
}

export interface RoomPresence {
  desktopCount: number;
  companionCount: number;
  connected: boolean;
}

export type SettingsSection = 'profile' | 'context' | 'history' | 'sync' | 'diagnostics' | 'stealth';

export type RatingRoleTag = 'SDE' | 'Data Analyst' | 'Full-Stack' | 'Student';

export interface CommunityRating {
  id: string;
  stars: number;
  roleTag: RatingRoleTag;
  comment: string;
  createdAt: string;
}

export interface RatingsSummary {
  averageRating: number;
  totalCount: number;
  reviews: CommunityRating[];
}

export interface GravixElectronBridge {
  isElectron: boolean;
  setIgnoreMouseEvents: (ignore: boolean, options?: { forward?: boolean }) => void;
  hideWindow: () => void;
  showWindow: () => void;
  toggleCaptureProtection?: (enabled?: boolean) => Promise<boolean>;
}

export interface GravixElectronOllamaChunk {
  requestId: string;
  delta?: string;
  done?: boolean;
  error?: string;
}

export interface GravixElectronOllamaApi {
  ollamaListModels: (
    baseUrl?: string,
    timeoutMs?: number
  ) => Promise<{ ok: boolean; models: string[]; error?: string }>;
  ollamaAbort: (requestId: string) => void;
  ollamaChat: (
    params: {
      requestId?: string;
      baseUrl?: string;
      model: string;
      messages: Array<{ role: string; content: string }>;
      stream?: boolean;
      format?: 'json';
    },
    onChunk?: (chunk: GravixElectronOllamaChunk) => void
  ) => Promise<{ ok: boolean; content?: string; error?: string; aborted?: boolean }>;
}

declare global {
  interface Window {
    gravixElectron?: GravixElectronBridge;
    electronAPI?: GravixElectronOllamaApi;
  }
}
