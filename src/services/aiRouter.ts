import type {
  AnswerCard,
  CopilotProfile,
  FitAnalysisResult,
  FollowUpAction,
  TranscriptEntry,
} from '../types/copilot';
import {
  buildFitAnalysisPrompts,
  buildInterviewSystemInstruction,
  classifyQuestionBucket,
  createStreamingAntiRoboticFilter,
} from '../utils/promptBuilder';
import {
  DEFAULT_GROQ_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  getGeminiApiKeys,
  getGroqApiKeys,
  getOpenRouterApiKeys,
  loadProfile,
} from '../utils/storage';

const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_OLLAMA_MODEL = 'qwen2.5-coder:7b';
export const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const OPENROUTER_CHAT_COMPLETIONS_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const OLLAMA_FAST_PROBE_TIMEOUT_MS = 600;

export type RotatableProvider = 'gemini' | 'groq' | 'openrouter';

const providerKeyIndices: Record<RotatableProvider, number> = {
  gemini: 0,
  groq: 0,
  openrouter: 0,
};

export function resetProviderKeyRotation(): void {
  providerKeyIndices.gemini = 0;
  providerKeyIndices.groq = 0;
  providerKeyIndices.openrouter = 0;
}

function getKeysForProvider(provider: RotatableProvider): string[] {
  if (provider === 'groq') return getGroqApiKeys();
  if (provider === 'openrouter') return getOpenRouterApiKeys();
  return getGeminiApiKeys();
}

export function getActiveProviderKey(provider: RotatableProvider): string {
  const keys = getKeysForProvider(provider);
  if (keys.length === 0) return '';
  const idx = providerKeyIndices[provider] % keys.length;
  return keys[idx];
}

export function rotateProviderKey(provider: RotatableProvider): string | null {
  const keys = getKeysForProvider(provider);
  if (keys.length <= 1) return null;
  providerKeyIndices[provider] = (providerKeyIndices[provider] + 1) % keys.length;
  return keys[providerKeyIndices[provider]];
}

export function isRateLimitFailure(status: number, message?: string): boolean {
  if (status === 429) return true;
  if (!message) return false;
  return /\b429\b|too many requests|rate[- ]?limit|quota|resource_exhausted/i.test(message);
}

export const OLLAMA_FALLBACK_STATUS_MESSAGE =
  'Local Ollama unavailable — streaming via Cloud AI';

export interface OllamaProbeResult {
  reachable: boolean;
  models: string[];
  preferredModel: string | null;
  via: 'desktop-ipc' | 'direct-web' | 'cloud-fallback';
  message: string;
}

export function pickPreferredOllamaModel(models: string[]): string | null {
  if (!Array.isArray(models) || models.length === 0) return null;
  const preferredMatchers = [
    /qwen2\.5-coder/i,
    /deepseek-coder/i,
    /codellama/i,
    /qwen/i,
    /llama/i,
  ];
  for (const matcher of preferredMatchers) {
    const found = models.find((name) => matcher.test(name));
    if (found) return found;
  }
  return models[0];
}

function isHttpsMixedContentContext(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'https:' && !window.electronAPI?.ollamaListModels;
}

async function streamOllamaViaElectronIpc(params: {
  baseUrl: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
  callbacks: StreamCallbacks;
  signal: AbortSignal;
}): Promise<{ ok: boolean; aborted?: boolean; emittedAny?: boolean }> {
  const api = window.electronAPI;
  if (!api?.ollamaChat) return { ok: false };

  const requestId = `ol_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let emittedAny = false;
  let finished = false;

  const onAbort = () => {
    try {
      api.ollamaAbort(requestId);
    } catch {
      // Ignore abort errors
    }
  };
  if (params.signal.aborted) {
    return { ok: false, aborted: true, emittedAny: false };
  }
  params.signal.addEventListener('abort', onAbort, { once: true });

  try {
    const result = await api.ollamaChat(
      {
        requestId,
        baseUrl: params.baseUrl,
        model: params.model,
        messages: params.messages,
        stream: true,
      },
      (chunk) => {
        if (finished) return;
        if (chunk.delta) {
          emittedAny = true;
          params.callbacks.onChunk(chunk.delta);
        }
        if (chunk.done && !chunk.error) {
          finished = true;
          params.callbacks.onDone();
        }
      }
    );

    if (params.signal.aborted || result?.aborted) {
      params.callbacks.onCancel?.();
      return { ok: false, aborted: true, emittedAny };
    }

    if (!result?.ok) {
      return { ok: false, emittedAny };
    }

    if (!finished) {
      finished = true;
      params.callbacks.onDone();
    }
    return { ok: true, emittedAny };
  } finally {
    params.signal.removeEventListener('abort', onAbort);
  }
}

export interface StreamCallbacks {
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
  onCancel?: () => void;
}

export interface TranscribedAudioResult {
  detectedLanguage: string;
  cleanQuestion: string;
  technicalIntent: string;
  text: string;
  model?: string;
  latencyMs?: number;
}

// Auto-cancel registry: ensures only one active answer stream runs at any time so answers never overlap or freeze
let activeStreamController: AbortController | null = null;
let activeStreamId = 0;

export function abortActiveStream(): void {
  if (activeStreamController) {
    try {
      activeStreamController.abort();
    } catch {
      // Ignore abort errors
    }
    activeStreamController = null;
  }
}

function beginManagedStream(externalSignal?: AbortSignal): {
  streamId: number;
  signal: AbortSignal;
  isStale: () => boolean;
  cleanup: () => void;
} {
  abortActiveStream();
  const controller = new AbortController();
  activeStreamController = controller;
  activeStreamId += 1;
  const streamId = activeStreamId;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    streamId,
    signal: controller.signal,
    isStale: () => streamId !== activeStreamId,
    cleanup: () => {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
      if (activeStreamController === controller) {
        activeStreamController = null;
      }
    },
  };
}

export function parseSafeClientOllamaUrl(rawUrl?: string): string {
  const candidate = (rawUrl ?? '').trim() || DEFAULT_OLLAMA_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(
      'Invalid Ollama Base URL. Only http://localhost:11434 or http://127.0.0.1:11434 is allowed.'
    );
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '')
  ) {
    throw new Error(
      'Invalid Ollama Base URL. Only http://localhost:11434 or http://127.0.0.1:11434 is allowed.'
    );
  }
  const origin = parsed.origin.toLowerCase();
  if (origin !== 'http://localhost:11434' && origin !== 'http://127.0.0.1:11434') {
    throw new Error(
      'Disallowed Ollama host. Only http://localhost:11434 or http://127.0.0.1:11434 is allowed.'
    );
  }
  return origin;
}

function isAbortException(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

export function isLocalOllamaAnswerMode(
  aiProvider?: CopilotProfile['aiProvider'],
  useLocalOllamaWhenAvailable?: boolean
): boolean {
  return (
    useLocalOllamaWhenAvailable === true ||
    aiProvider === 'ollama' ||
    aiProvider === 'hybrid'
  );
}

export function shouldTryLocalOllama(
  profile?: Pick<CopilotProfile, 'aiProvider' | 'useLocalOllamaWhenAvailable'>
): boolean {
  return isLocalOllamaAnswerMode(profile?.aiProvider, profile?.useLocalOllamaWhenAvailable);
}

function buildApiHeaders(
  profileOverride?: Partial<CopilotProfile>,
  geminiKeyOverride?: string
): Record<string, string> {
  const saved = loadProfile();
  const aiProvider = profileOverride?.aiProvider ?? saved.aiProvider ?? 'gemini';
  const ollamaModel = (profileOverride?.ollamaModel ?? saved.ollamaModel ?? DEFAULT_OLLAMA_MODEL).trim();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-ai-provider':
      aiProvider === 'ollama' || aiProvider === 'hybrid' ? aiProvider : 'gemini',
    'x-ollama-model': ollamaModel || DEFAULT_OLLAMA_MODEL,
  };
  const customKey = (geminiKeyOverride ?? getActiveProviderKey('gemini')).trim();
  if (customKey) {
    headers['x-gemini-api-key'] = customKey;
  }
  return headers;
}

async function readResponseErrorMessage(response: Response): Promise<string> {
  let errText = `Request failed (${response.status})`;
  try {
    const json = (await response.json()) as {
      error?: string | { message?: string };
      message?: string;
    };
    if (typeof json.error === 'string' && json.error.trim()) {
      errText = json.error.trim();
    } else if (json.error && typeof json.error === 'object' && json.error.message) {
      errText = json.error.message.trim();
    } else if (typeof json.message === 'string' && json.message.trim()) {
      errText = json.message.trim();
    }
  } catch {
    try {
      const txt = (await response.text()).trim();
      if (txt) errText = txt.slice(0, 240);
    } catch {
      // Keep default status error
    }
  }
  return errText;
}

async function consumeSseStream(
  response: Response,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<{ status: number; rateLimitedBeforeTokens: boolean; errorMessage?: string }> {
  if (!response.ok || !response.body) {
    const errText = await readResponseErrorMessage(response);
    return {
      status: response.status,
      rateLimitedBeforeTokens: isRateLimitFailure(response.status, errText),
      errorMessage: errText,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let emittedAny = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;

        try {
          const payload = JSON.parse(jsonStr) as {
            text?: string;
            done?: boolean;
            error?: string;
          };
          if (payload.error) {
            if (!emittedAny && isRateLimitFailure(429, payload.error)) {
              return {
                status: 429,
                rateLimitedBeforeTokens: true,
                errorMessage: payload.error,
              };
            }
            callbacks.onError(payload.error);
            return { status: response.status, rateLimitedBeforeTokens: false };
          }
          if (payload.text) {
            emittedAny = true;
            callbacks.onChunk(payload.text);
          }
          if (payload.done) {
            callbacks.onDone();
            return { status: response.status, rateLimitedBeforeTokens: false };
          }
        } catch {
          // Skip malformed SSE line
        }
      }
    }
    callbacks.onDone();
    return { status: response.status, rateLimitedBeforeTokens: false };
  } catch (err) {
    if (isAbortException(err, signal)) {
      callbacks.onCancel?.();
      return { status: response.status, rateLimitedBeforeTokens: false };
    }
    callbacks.onError(err instanceof Error ? err.message : 'Stream interrupted');
    return { status: response.status, rateLimitedBeforeTokens: false };
  }
}

async function fetchSseWithGeminiRotation(
  buildRequest: (headers: Record<string, string>) => Promise<Response>,
  callbacks: StreamCallbacks,
  profileOverride?: Partial<CopilotProfile>,
  signal?: AbortSignal
): Promise<void> {
  const keys = getKeysForProvider('gemini');
  const maxAttempts = Math.max(1, keys.length);

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const activeKey = keys.length > 0 ? getActiveProviderKey('gemini') : '';
    const response = await buildRequest(buildApiHeaders(profileOverride, activeKey));

    if (!response.ok || !response.body) {
      const errText = await readResponseErrorMessage(response);
      if (isRateLimitFailure(response.status, errText) && attempt + 1 < maxAttempts) {
        rotateProviderKey('gemini');
        continue;
      }
      callbacks.onError(errText);
      return;
    }

    const result = await consumeSseStream(response, callbacks, signal);

    if (result.rateLimitedBeforeTokens) {
      if (attempt + 1 < maxAttempts) {
        rotateProviderKey('gemini');
        continue;
      }
      callbacks.onError(result.errorMessage || `Request failed (${result.status})`);
    }
    return;
  }
}

async function consumeOpenAISseStream(
  response: Response,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<{ status: number; rateLimitedBeforeTokens: boolean; errorMessage?: string }> {
  if (!response.ok || !response.body) {
    const errText = await readResponseErrorMessage(response);
    return {
      status: response.status,
      rateLimitedBeforeTokens: isRateLimitFailure(response.status, errText),
      errorMessage: errText,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let emittedAny = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;
        if (jsonStr === '[DONE]') {
          callbacks.onDone();
          return { status: response.status, rateLimitedBeforeTokens: false };
        }

        try {
          const payload = JSON.parse(jsonStr) as {
            choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
            error?: string | { message?: string };
          };
          if (payload.error) {
            const errMsg =
              typeof payload.error === 'string'
                ? payload.error
                : payload.error.message || 'Cloud stream error';
            if (!emittedAny && isRateLimitFailure(429, errMsg)) {
              return {
                status: 429,
                rateLimitedBeforeTokens: true,
                errorMessage: errMsg,
              };
            }
            callbacks.onError(errMsg);
            return { status: response.status, rateLimitedBeforeTokens: false };
          }
          const token =
            payload.choices?.[0]?.delta?.content ?? payload.choices?.[0]?.message?.content ?? '';
          if (token) {
            emittedAny = true;
            callbacks.onChunk(token);
          }
        } catch {
          // Skip malformed SSE line
        }
      }
    }
    callbacks.onDone();
    return { status: response.status, rateLimitedBeforeTokens: false };
  } catch (err) {
    if (isAbortException(err, signal)) {
      callbacks.onCancel?.();
      return { status: response.status, rateLimitedBeforeTokens: false };
    }
    callbacks.onError(err instanceof Error ? err.message : 'Stream interrupted');
    return { status: response.status, rateLimitedBeforeTokens: false };
  }
}

async function streamOpenAICompatibleChat(params: {
  provider: 'groq' | 'openrouter';
  model: string;
  messages: Array<{ role: 'system' | 'user'; content: string }>;
  callbacks: StreamCallbacks;
  signal: AbortSignal;
}): Promise<void> {
  const keys = getKeysForProvider(params.provider);
  const providerLabel = params.provider === 'groq' ? 'Groq Cloud' : 'OpenRouter';
  if (keys.length === 0) {
    params.callbacks.onError(
      `Missing ${providerLabel} API key. Open Settings (⚙️) to paste your free ${providerLabel} key (supports comma-separated multi-keys).`
    );
    return;
  }

  const endpoint =
    params.provider === 'groq' ? GROQ_CHAT_COMPLETIONS_URL : OPENROUTER_CHAT_COMPLETIONS_URL;
  const maxAttempts = keys.length;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const apiKey = getActiveProviderKey(params.provider);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    };
    if (params.provider === 'openrouter') {
      headers['HTTP-Referer'] =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : 'https://gravix-pulse.local';
      headers['X-Title'] = 'Gravix-Pulse';
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.model,
        messages: params.messages,
        stream: true,
        temperature: 0.35,
      }),
      signal: params.signal,
    });

    const result = await consumeOpenAISseStream(response, params.callbacks, params.signal);
    if (result.rateLimitedBeforeTokens) {
      if (attempt + 1 < maxAttempts) {
        rotateProviderKey(params.provider);
        continue;
      }
      params.callbacks.onError(
        `${providerLabel} rate limit reached (429): ${result.errorMessage || 'Add more comma-separated keys in Settings (⚙️).'}`
      );
      return;
    }

    if (!response.ok && result.errorMessage) {
      params.callbacks.onError(`${providerLabel} error (${response.status}): ${result.errorMessage}`);
    }
    return;
  }
}

async function consumeDirectOllamaStream(
  response: Response,
  ollamaUrl: string,
  model: string,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  if (!response.ok || !response.body) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 220);
    } catch {
      // Ignore read failure
    }
    callbacks.onError(
      `Local Ollama error (${response.status}) at ${ollamaUrl} for model "${model}".${
        detail ? ` ${detail}` : ' Check that Ollama is running and the model is pulled.'
      }`
    );
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let parsed: { message?: { content?: string }; response?: string; error?: string };
        try {
          parsed = JSON.parse(trimmed) as {
            message?: { content?: string };
            response?: string;
            error?: string;
          };
        } catch {
          continue;
        }
        if (parsed.error) {
          callbacks.onError(`Ollama error: ${parsed.error}`);
          return;
        }
        const token = parsed.message?.content ?? parsed.response ?? '';
        if (token) {
          callbacks.onChunk(token);
        }
      }
    }

    if (buffer.trim()) {
      try {
        const parsed = JSON.parse(buffer.trim()) as {
          message?: { content?: string };
          response?: string;
          error?: string;
        };
        if (parsed.error) {
          callbacks.onError(`Ollama error: ${parsed.error}`);
          return;
        }
        const token = parsed.message?.content ?? parsed.response ?? '';
        if (token) {
          callbacks.onChunk(token);
        }
      } catch {
        // Ignore incomplete trailing fragment
      }
    }

    callbacks.onDone();
  } catch (err) {
    if (isAbortException(err, signal)) {
      callbacks.onCancel?.();
      return;
    }
    callbacks.onError(err instanceof Error ? err.message : 'Local Ollama stream interrupted.');
  }
}

/**
 * Gemini multilingual audio detection & structured question extraction (with 429 multi-key auto-rotation).
 * Used as fallback when browser Web Speech API is unavailable or for OS system audio capture.
 */
export async function transcribeAudioChunk(
  audioBase64: string,
  mimeType: string,
  spokenLanguage?: string,
  signal?: AbortSignal
): Promise<TranscribedAudioResult> {
  const keys = getKeysForProvider('gemini');
  const maxAttempts = Math.max(1, keys.length);

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const activeKey = keys.length > 0 ? getActiveProviderKey('gemini') : '';
    const response = await fetch('/api/ai/transcribe', {
      method: 'POST',
      headers: buildApiHeaders(undefined, activeKey),
      body: JSON.stringify({ audioBase64, mimeType, spokenLanguage }),
      signal,
    });

    const data = (await response.json()) as {
      detectedLanguage?: string;
      cleanQuestion?: string;
      technicalIntent?: string;
      text?: string;
      model?: string;
      latencyMs?: number;
      error?: string;
    };

    if (!response.ok) {
      if (isRateLimitFailure(response.status, data.error) && attempt + 1 < maxAttempts) {
        rotateProviderKey('gemini');
        continue;
      }
      throw new Error(data.error || 'Transcription failed');
    }

    const cleanQuestion = (data.cleanQuestion ?? data.text ?? '').trim();
    return {
      detectedLanguage: (data.detectedLanguage ?? '').trim(),
      cleanQuestion,
      technicalIntent: (data.technicalIntent ?? '').trim(),
      text: cleanQuestion,
      model: data.model,
      latencyMs: data.latencyMs,
    };
  }

  throw new Error('Transcription failed after API key rotation.');
}

function buildAnswerPromptMessages(params: {
  question: string;
  transcriptContext: string;
  profile: CopilotProfile;
  effectiveMode: 'qa' | 'coding';
  followUpAction?: FollowUpAction;
  detectedSpokenLanguage?: string;
  technicalIntent?: string;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const systemInstruction = buildInterviewSystemInstruction(
    params.profile,
    params.effectiveMode,
    params.followUpAction,
    params.detectedSpokenLanguage,
    params.technicalIntent,
    params.question
  );
  const userPrompt = [
    params.detectedSpokenLanguage
      ? `Detected Spoken Language: ${params.detectedSpokenLanguage}`
      : '',
    params.technicalIntent
      ? `Extracted Technical Intent: ${params.technicalIntent}`
      : '',
    params.transcriptContext ? `Recent live transcript:\n${params.transcriptContext}` : '',
    params.question
      ? `Clean Question / Prompt to Answer:\n${params.question}`
      : 'Answer the latest question from the transcript.',
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', content: systemInstruction },
    { role: 'user', content: userPrompt },
  ];
}

/**
 * Multi-Provider Answer Router:
 * - Optional Local Ollama probe (when enabled) -> silent fallback to selected Cloud provider
 * - Cloud providers: Groq Cloud (OpenAI SSE), OpenRouter Free Models (OpenAI SSE), or Google Gemini (SSE proxy)
 * - Automatic comma-separated multi-key rotation on HTTP 429 rate limits
 */
export async function streamAnswer(
  params: {
    question: string;
    transcriptContext: string;
    profile: CopilotProfile;
    mode: 'qa' | 'coding';
    followUpAction?: FollowUpAction;
    detectedSpokenLanguage?: string;
    technicalIntent?: string;
    signal?: AbortSignal;
  },
  callbacks: StreamCallbacks
): Promise<void> {
  const managed = beginManagedStream(params.signal);
  const bucket = classifyQuestionBucket(
    params.question,
    params.technicalIntent,
    params.mode,
    params.followUpAction,
    params.profile.interviewRound
  );
  const effectiveMode: 'qa' | 'coding' = bucket === 'EXPLICIT_CODING' ? 'coding' : 'qa';
  const rawGuardedCallbacks: StreamCallbacks = {
    onChunk: (text) => {
      if (!managed.isStale()) callbacks.onChunk(text);
    },
    onDone: () => {
      if (!managed.isStale()) callbacks.onDone();
    },
    onError: (msg) => {
      if (!managed.isStale()) callbacks.onError(msg);
    },
    onCancel: () => {
      callbacks.onCancel?.();
    },
  };

  const buildFilteredCallbacks = (): StreamCallbacks => {
    const antiRoboticFilter = createStreamingAntiRoboticFilter(bucket);
    return {
      onChunk: (text) => {
        if (managed.isStale()) return;
        const cleaned = antiRoboticFilter.push(text);
        if (cleaned) callbacks.onChunk(cleaned);
      },
      onDone: () => {
        if (managed.isStale()) return;
        const tail = antiRoboticFilter.flush();
        if (tail) callbacks.onChunk(tail);
        callbacks.onDone();
      },
      onError: (msg) => {
        if (!managed.isStale()) callbacks.onError(msg);
      },
      onCancel: () => {
        callbacks.onCancel?.();
      },
    };
  };

  try {
    if (shouldTryLocalOllama(params.profile)) {
      let safeOllamaUrl = DEFAULT_OLLAMA_URL;
      try {
        safeOllamaUrl = parseSafeClientOllamaUrl(params.profile.ollamaBaseUrl || DEFAULT_OLLAMA_URL);
      } catch {
        safeOllamaUrl = DEFAULT_OLLAMA_URL;
      }

      const probe = await probeOllamaConnection(safeOllamaUrl, OLLAMA_FAST_PROBE_TIMEOUT_MS);
      if (managed.signal.aborted) {
        rawGuardedCallbacks.onCancel?.();
        return;
      }

      if (probe.reachable) {
        const configuredModel = params.profile.ollamaModel?.trim() || DEFAULT_OLLAMA_MODEL;
        const model = probe.models.includes(configuredModel)
          ? configuredModel
          : probe.preferredModel || configuredModel;

        const messages = buildAnswerPromptMessages({
          question: params.question,
          transcriptContext: params.transcriptContext,
          profile: params.profile,
          effectiveMode,
          followUpAction: params.followUpAction,
          detectedSpokenLanguage: params.detectedSpokenLanguage,
          technicalIntent: params.technicalIntent,
        });
        const ollamaCallbacks = buildFilteredCallbacks();

        if (window.electronAPI?.ollamaChat) {
          const ipcRes = await streamOllamaViaElectronIpc({
            baseUrl: safeOllamaUrl,
            model,
            messages,
            callbacks: ollamaCallbacks,
            signal: managed.signal,
          });
          if (ipcRes.ok || ipcRes.aborted || ipcRes.emittedAny) {
            return;
          }
        } else if (!isHttpsMixedContentContext()) {
          try {
            const response = await fetch(`${safeOllamaUrl}/api/chat`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model,
                stream: true,
                messages,
              }),
              signal: managed.signal,
            });
            if (response.ok && response.body) {
              await consumeDirectOllamaStream(
                response,
                safeOllamaUrl,
                model,
                ollamaCallbacks,
                managed.signal
              );
              return;
            }
          } catch (err) {
            if (isAbortException(err, managed.signal)) {
              ollamaCallbacks.onCancel?.();
              return;
            }
          }
        }
      }

      if (
        params.profile.aiProvider === 'ollama' &&
        !params.profile.useLocalOllamaWhenAvailable &&
        params.profile.geminiAnswerFallback === false
      ) {
        rawGuardedCallbacks.onError(
          `Local Ollama is not running at ${safeOllamaUrl}. Start Ollama or switch cloud providers in Settings (⚙️).`
        );
        return;
      }
    }

    if (params.profile.aiProvider === 'groq' || params.profile.aiProvider === 'openrouter') {
      const provider = params.profile.aiProvider;
      const model =
        provider === 'groq'
          ? params.profile.groqModel?.trim() || DEFAULT_GROQ_MODEL
          : params.profile.openRouterModel?.trim() || DEFAULT_OPENROUTER_MODEL;
      const messages = buildAnswerPromptMessages({
        question: params.question,
        transcriptContext: params.transcriptContext,
        profile: params.profile,
        effectiveMode,
        followUpAction: params.followUpAction,
        detectedSpokenLanguage: params.detectedSpokenLanguage,
        technicalIntent: params.technicalIntent,
      });
      await streamOpenAICompatibleChat({
        provider,
        model,
        messages,
        callbacks: buildFilteredCallbacks(),
        signal: managed.signal,
      });
      return;
    }

    try {
      await fetchSseWithGeminiRotation(
        (headers) =>
          fetch('/api/ai/answer', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              question: params.question,
              transcriptContext: params.transcriptContext,
              profile: { ...params.profile, aiProvider: 'gemini' },
              mode: effectiveMode,
              followUpAction: params.followUpAction,
              detectedSpokenLanguage: params.detectedSpokenLanguage,
              technicalIntent: params.technicalIntent,
            }),
            signal: managed.signal,
          }),
        rawGuardedCallbacks,
        { ...params.profile, aiProvider: 'gemini' },
        managed.signal
      );
    } catch (err) {
      if (isAbortException(err, managed.signal)) {
        rawGuardedCallbacks.onCancel?.();
        return;
      }
      rawGuardedCallbacks.onError(
        err instanceof Error ? err.message : 'Failed to connect to AI service.'
      );
    }
  } catch (err) {
    if (isAbortException(err, managed.signal)) {
      rawGuardedCallbacks.onCancel?.();
      return;
    }
    rawGuardedCallbacks.onError(
      err instanceof Error ? err.message : 'Failed to connect to AI service.'
    );
  } finally {
    managed.cleanup();
  }
}

/**
 * Analyzes clipboard-pasted or uploaded images via Gemini (with 429 key auto-rotation).
 */
export async function streamScreenAnalysis(
  params: {
    imageBase64: string;
    mimeType: string;
    transcriptContext: string;
    profile: CopilotProfile;
    prompt?: string;
    signal?: AbortSignal;
  },
  callbacks: StreamCallbacks
): Promise<void> {
  const managed = beginManagedStream(params.signal);
  const guardedCallbacks: StreamCallbacks = {
    onChunk: (text) => {
      if (!managed.isStale()) callbacks.onChunk(text);
    },
    onDone: () => {
      if (!managed.isStale()) callbacks.onDone();
    },
    onError: (msg) => {
      if (!managed.isStale()) callbacks.onError(msg);
    },
    onCancel: () => {
      callbacks.onCancel?.();
    },
  };

  try {
    await fetchSseWithGeminiRotation(
      (headers) =>
        fetch('/api/ai/analyze-screen', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            imageBase64: params.imageBase64,
            mimeType: params.mimeType,
            transcriptContext: params.transcriptContext,
            profile: params.profile,
            prompt: params.prompt,
          }),
          signal: managed.signal,
        }),
      guardedCallbacks,
      params.profile,
      managed.signal
    );
  } catch (err) {
    if (isAbortException(err, managed.signal)) {
      guardedCallbacks.onCancel?.();
      return;
    }
    guardedCallbacks.onError(
      err instanceof Error ? err.message : 'Failed to analyze pasted image.'
    );
  } finally {
    managed.cleanup();
  }
}

function buildAskBackMessages(params: {
  transcriptContext: string;
  recentTopics: string;
  profile: CopilotProfile;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const category = params.profile.targetRoleCategory?.trim() || 'sde-dsa';
  const role = params.profile.targetRole?.trim() || 'Software Engineer';
  const company = params.profile.company?.trim() || 'the company';
  const lang = params.profile.preferredLanguage?.trim() || 'Python';
  const responseLanguage =
    params.profile.responseLanguage === 'Marathi'
      ? 'Marathi'
      : params.profile.responseLanguage === 'Hinglish'
        ? 'Hinglish'
        : 'English';

  const systemInstruction = [
    `You are Gravix-Pulse helping a user preparing for "${role}" (role category: ${category}, primary stack: ${lang}) at "${company}" ask thoughtful follow-up questions.`,
    `Output language: ${responseLanguage} (keep technical/stack terms like SQL, Python, DAX, ETL, CI/CD, microservices, latency, schema in crisp English).`,
    'Generate EXACTLY 2 sharp, insightful, role-relevant questions the user can ask at the end of a discussion or mock session.',
    'Tailor them to the session transcript / topics discussed when available (or to their data stack, team workflow, architecture decisions, or 90-day project goals for this role).',
    'Format cleanly as numbered items (1. and 2.): bold the exact question to ask aloud, followed by one brief bullet explaining why it demonstrates depth. No intro or outro filler.',
  ].join('\n\n');

  const userPrompt = [
    params.transcriptContext?.trim()
      ? `Session transcript so far:\n${params.transcriptContext}`
      : '',
    params.recentTopics?.trim()
      ? `Questions & topics covered during this session:\n${params.recentTopics}`
      : '',
    !params.transcriptContext?.trim() && !params.recentTopics?.trim()
      ? `No live transcript recorded yet. Generate 2 strong closing questions tailored for a "${role}" (${category}) discussion at "${company}".`
      : 'Based on this conversation and role, give me 2 sharp closing questions to ask.',
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', content: systemInstruction },
    { role: 'user', content: userPrompt },
  ];
}

export async function streamAskBackQuestions(
  params: {
    transcriptContext: string;
    recentTopics: string;
    profile: CopilotProfile;
    signal?: AbortSignal;
  },
  callbacks: StreamCallbacks
): Promise<void> {
  const managed = beginManagedStream(params.signal);
  const guardedCallbacks: StreamCallbacks = {
    onChunk: (text) => {
      if (!managed.isStale()) callbacks.onChunk(text);
    },
    onDone: () => {
      if (!managed.isStale()) callbacks.onDone();
    },
    onError: (msg) => {
      if (!managed.isStale()) callbacks.onError(msg);
    },
    onCancel: () => {
      callbacks.onCancel?.();
    },
  };

  try {
    if (shouldTryLocalOllama(params.profile)) {
      let safeOllamaUrl = DEFAULT_OLLAMA_URL;
      try {
        safeOllamaUrl = parseSafeClientOllamaUrl(params.profile.ollamaBaseUrl || DEFAULT_OLLAMA_URL);
      } catch {
        safeOllamaUrl = DEFAULT_OLLAMA_URL;
      }

      const probe = await probeOllamaConnection(safeOllamaUrl, OLLAMA_FAST_PROBE_TIMEOUT_MS);
      if (managed.signal.aborted) {
        guardedCallbacks.onCancel?.();
        return;
      }

      if (probe.reachable) {
        const configuredModel = params.profile.ollamaModel?.trim() || DEFAULT_OLLAMA_MODEL;
        const model = probe.models.includes(configuredModel)
          ? configuredModel
          : probe.preferredModel || configuredModel;
        const messages = buildAskBackMessages(params);

        if (window.electronAPI?.ollamaChat) {
          const ipcRes = await streamOllamaViaElectronIpc({
            baseUrl: safeOllamaUrl,
            model,
            messages,
            callbacks: guardedCallbacks,
            signal: managed.signal,
          });
          if (ipcRes.ok || ipcRes.aborted || ipcRes.emittedAny) {
            return;
          }
        } else if (!isHttpsMixedContentContext()) {
          try {
            const response = await fetch(`${safeOllamaUrl}/api/chat`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ model, stream: true, messages }),
              signal: managed.signal,
            });
            if (response.ok && response.body) {
              await consumeDirectOllamaStream(
                response,
                safeOllamaUrl,
                model,
                guardedCallbacks,
                managed.signal
              );
              return;
            }
          } catch (err) {
            if (isAbortException(err, managed.signal)) {
              guardedCallbacks.onCancel?.();
              return;
            }
          }
        }
      }
      if (
        params.profile.aiProvider === 'ollama' &&
        !params.profile.useLocalOllamaWhenAvailable &&
        params.profile.geminiAnswerFallback === false
      ) {
        guardedCallbacks.onError(
          `Local Ollama is not running at ${safeOllamaUrl}. Start Ollama or switch cloud providers in Settings (⚙️).`
        );
        return;
      }
    }

    if (params.profile.aiProvider === 'groq' || params.profile.aiProvider === 'openrouter') {
      const provider = params.profile.aiProvider;
      const model =
        provider === 'groq'
          ? params.profile.groqModel?.trim() || DEFAULT_GROQ_MODEL
          : params.profile.openRouterModel?.trim() || DEFAULT_OPENROUTER_MODEL;
      await streamOpenAICompatibleChat({
        provider,
        model,
        messages: buildAskBackMessages(params),
        callbacks: guardedCallbacks,
        signal: managed.signal,
      });
      return;
    }

    try {
      await fetchSseWithGeminiRotation(
        (headers) =>
          fetch('/api/ai/ask-back', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              transcriptContext: params.transcriptContext,
              recentTopics: params.recentTopics,
              profile: { ...params.profile, aiProvider: 'gemini' },
            }),
            signal: managed.signal,
          }),
        guardedCallbacks,
        { ...params.profile, aiProvider: 'gemini' },
        managed.signal
      );
    } catch (err) {
      if (isAbortException(err, managed.signal)) {
        guardedCallbacks.onCancel?.();
        return;
      }
      guardedCallbacks.onError(
        err instanceof Error ? err.message : 'Failed to generate follow-up questions.'
      );
    }
  } catch (err) {
    if (isAbortException(err, managed.signal)) {
      guardedCallbacks.onCancel?.();
      return;
    }
    guardedCallbacks.onError(
      err instanceof Error ? err.message : 'Failed to generate follow-up questions.'
    );
  } finally {
    managed.cleanup();
  }
}

export async function analyzeResumeVsJdFit(params: {
  resumeSummary: string;
  jobDescription: string;
  targetRoleCategory: CopilotProfile['targetRoleCategory'];
  targetRole?: string;
  company?: string;
  preferredLanguage?: CopilotProfile['preferredLanguage'];
  responseLanguage?: CopilotProfile['responseLanguage'];
  aiProvider?: CopilotProfile['aiProvider'];
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  groqModel?: string;
  openRouterModel?: string;
}): Promise<FitAnalysisResult> {
  const parseRawFitJson = (rawText: string): FitAnalysisResult => {
    const sanitizedJson = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(sanitizedJson) as Partial<FitAnalysisResult>;
    return {
      matchScore: Math.max(0, Math.min(100, Math.round(Number(parsed.matchScore) || 0))),
      scoreSummary: (parsed.scoreSummary ?? '').trim() || 'Fit analysis complete.',
      verifiedStrengths: Array.isArray(parsed.verifiedStrengths)
        ? parsed.verifiedStrengths.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 3)
        : [],
      skillGaps: Array.isArray(parsed.skillGaps) ? parsed.skillGaps.slice(0, 3) : [],
      predictedQuestions: Array.isArray(parsed.predictedQuestions)
        ? parsed.predictedQuestions.slice(0, 3)
        : [],
    };
  };

  if (isLocalOllamaAnswerMode(params.aiProvider)) {
    let safeOllamaUrl = DEFAULT_OLLAMA_URL;
    try {
      safeOllamaUrl = parseSafeClientOllamaUrl(params.ollamaBaseUrl || DEFAULT_OLLAMA_URL);
    } catch {
      safeOllamaUrl = DEFAULT_OLLAMA_URL;
    }
    const model = params.ollamaModel?.trim() || DEFAULT_OLLAMA_MODEL;
    const { systemInstruction, prompt } = buildFitAnalysisPrompts({
      resumeSummary: params.resumeSummary,
      jobDescription: params.jobDescription,
      targetRoleCategory: params.targetRoleCategory,
      targetRole: params.targetRole || 'Software Engineer',
      company: params.company || 'Target Company',
      preferredLanguage: params.preferredLanguage || 'Python',
      responseLanguage: params.responseLanguage || 'English',
    });

    const jsonSchemaReminder = [
      'Return ONLY valid JSON with this exact structure (no markdown fences, no commentary):',
      '{"matchScore": 0-100 integer, "scoreSummary": "1 concise sentence", "verifiedStrengths": ["string", "string", "string"], "skillGaps": [{"area": "string", "probeReason": "string"}], "predictedQuestions": [{"question": "string", "readyAnswer": "string"}]}',
      'Provide exactly 3 items in verifiedStrengths, 3 items in skillGaps, and 3 items in predictedQuestions.',
    ].join('\n');

    const messages = [
      { role: 'system', content: `${systemInstruction}\n\n${jsonSchemaReminder}` },
      { role: 'user', content: prompt },
    ];

    if (window.electronAPI?.ollamaChat) {
      const ipcRes = await window.electronAPI.ollamaChat({
        baseUrl: safeOllamaUrl,
        model,
        messages,
        stream: false,
        format: 'json',
      });
      if (ipcRes.ok && ipcRes.content) {
        try {
          return parseRawFitJson(ipcRes.content);
        } catch {
          // Fall through silently to cloud analysis
        }
      }
    } else if (!isHttpsMixedContentContext()) {
      try {
        const response = await fetch(`${safeOllamaUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, stream: false, format: 'json', messages }),
        });
        if (response.ok) {
          const payload = (await response.json()) as {
            message?: { content?: string };
            response?: string;
          };
          const rawText = (payload.message?.content ?? payload.response ?? '').trim();
          if (rawText) {
            return parseRawFitJson(rawText);
          }
        }
      } catch {
        // Fall through silently to cloud analysis
      }
    }
  }

  if (params.aiProvider === 'groq' || params.aiProvider === 'openrouter') {
    const provider = params.aiProvider;
    const keys = getKeysForProvider(provider);
    if (keys.length > 0) {
      const endpoint =
        provider === 'groq' ? GROQ_CHAT_COMPLETIONS_URL : OPENROUTER_CHAT_COMPLETIONS_URL;
      const model =
        provider === 'groq'
          ? params.groqModel?.trim() || DEFAULT_GROQ_MODEL
          : params.openRouterModel?.trim() || DEFAULT_OPENROUTER_MODEL;
      const { systemInstruction, prompt } = buildFitAnalysisPrompts({
        resumeSummary: params.resumeSummary,
        jobDescription: params.jobDescription,
        targetRoleCategory: params.targetRoleCategory,
        targetRole: params.targetRole || 'Software Engineer',
        company: params.company || 'Target Company',
        preferredLanguage: params.preferredLanguage || 'Python',
        responseLanguage: params.responseLanguage || 'English',
      });
      const jsonSchemaReminder =
        'Return ONLY valid JSON with keys: matchScore (0-100), scoreSummary, verifiedStrengths (3), skillGaps (3 of {area, probeReason}), predictedQuestions (3 of {question, readyAnswer}).';
      const messages = [
        { role: 'system', content: `${systemInstruction}\n\n${jsonSchemaReminder}` },
        { role: 'user', content: prompt },
      ];

      for (let attempt = 0; attempt < keys.length; attempt += 1) {
        const apiKey = getActiveProviderKey(provider);
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        };
        if (provider === 'openrouter') {
          headers['HTTP-Referer'] =
            typeof window !== 'undefined' && window.location?.origin
              ? window.location.origin
              : 'https://gravix-pulse.local';
          headers['X-Title'] = 'Gravix-Pulse';
        }
        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model, messages, stream: false, temperature: 0.2 }),
        });
        if (!response.ok) {
          const errMsg = await readResponseErrorMessage(response);
          if (isRateLimitFailure(response.status, errMsg) && attempt + 1 < keys.length) {
            rotateProviderKey(provider);
            continue;
          }
          throw new Error(errMsg);
        }
        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawText = payload.choices?.[0]?.message?.content?.trim() || '';
        if (!rawText) throw new Error('Empty response from Fit Analyzer.');
        return parseRawFitJson(rawText);
      }
    }
  }

  const geminiKeys = getKeysForProvider('gemini');
  const maxAttempts = Math.max(1, geminiKeys.length);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const activeKey = geminiKeys.length > 0 ? getActiveProviderKey('gemini') : '';
    const response = await fetch('/api/ai/analyze-fit', {
      method: 'POST',
      headers: buildApiHeaders({ ...params, aiProvider: 'gemini' }, activeKey),
      body: JSON.stringify({ ...params, aiProvider: 'gemini' }),
    });

    const data = (await response.json()) as {
      ok?: boolean;
      analysis?: FitAnalysisResult;
      error?: string;
    };

    if (!response.ok || !data.analysis) {
      if (isRateLimitFailure(response.status, data.error) && attempt + 1 < maxAttempts) {
        rotateProviderKey('gemini');
        continue;
      }
      throw new Error(data.error || 'Could not analyze Resume vs. Job Description fit.');
    }

    return data.analysis;
  }

  throw new Error('Could not analyze Resume vs. Job Description fit.');
}

export async function probeOllamaConnection(
  baseUrl?: string,
  timeoutMs = 1500
): Promise<OllamaProbeResult> {
  let safeUrl = DEFAULT_OLLAMA_URL;
  try {
    safeUrl = parseSafeClientOllamaUrl(baseUrl || DEFAULT_OLLAMA_URL);
  } catch {
    safeUrl = DEFAULT_OLLAMA_URL;
  }

  // 1) Native Electron IPC bridge (zero CORS / Mixed Content)
  if (window.electronAPI?.ollamaListModels) {
    try {
      const result = await window.electronAPI.ollamaListModels(safeUrl, timeoutMs);
      if (result.ok && Array.isArray(result.models) && result.models.length > 0) {
        return {
          reachable: true,
          models: result.models,
          preferredModel: pickPreferredOllamaModel(result.models),
          via: 'desktop-ipc',
          message: 'Ollama Connected (0ms Local)',
        };
      }
      if (result.ok) {
        return {
          reachable: false,
          models: [],
          preferredModel: null,
          via: 'desktop-ipc',
          message: OLLAMA_FALLBACK_STATUS_MESSAGE,
        };
      }
    } catch {
      // Fall through to cloud fallback status
    }
    return {
      reachable: false,
      models: [],
      preferredModel: null,
      via: 'cloud-fallback',
      message: OLLAMA_FALLBACK_STATUS_MESSAGE,
    };
  }

  // 2) HTTPS web deployments block http://127.0.0.1 (Mixed Content) — skip gracefully
  if (isHttpsMixedContentContext()) {
    return {
      reachable: false,
      models: [],
      preferredModel: null,
      via: 'cloud-fallback',
      message: OLLAMA_FALLBACK_STATUS_MESSAGE,
    };
  }

  // 3) Direct browser probe with strict 1500ms timeout
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${safeUrl}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        reachable: false,
        models: [],
        preferredModel: null,
        via: 'cloud-fallback',
        message: OLLAMA_FALLBACK_STATUS_MESSAGE,
      };
    }
    const json = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
    const names = Array.isArray(json.models)
      ? Array.from(
          new Set(json.models.map((m) => (m.name || m.model || '').trim()).filter(Boolean))
        )
      : [];
    if (names.length === 0) {
      return {
        reachable: false,
        models: [],
        preferredModel: null,
        via: 'direct-web',
        message: OLLAMA_FALLBACK_STATUS_MESSAGE,
      };
    }
    return {
      reachable: true,
      models: names,
      preferredModel: pickPreferredOllamaModel(names),
      via: 'direct-web',
      message: 'Ollama Connected (0ms Local)',
    };
  } catch {
    return {
      reachable: false,
      models: [],
      preferredModel: null,
      via: 'cloud-fallback',
      message: OLLAMA_FALLBACK_STATUS_MESSAGE,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchOllamaInstalledModels(baseUrl: string): Promise<string[]> {
  const probe = await probeOllamaConnection(baseUrl, 1500);
  if (!probe.reachable) {
    throw new Error(probe.message);
  }
  return probe.models;
}

function extractFallbackTechnicalTerms(answers: AnswerCard[], transcript: TranscriptEntry[]): string {
  const corpus = [
    ...answers.map((a) => `${a.prompt} ${a.markdownContent}`),
    ...transcript.map((t) => t.text),
  ].join(' ');
  const candidates = [
    'Python', 'Django', 'FastAPI', 'SQL', 'JOIN', 'ROW_NUMBER', 'DENSE_RANK', 'CTE',
    'XLOOKUP', 'INDEX/MATCH', 'DAX', 'Power BI', 'Tableau', 'Pandas', 'NumPy',
    'Scikit-Learn', 'React', 'TypeScript', 'REST API', 'Big-O', 'Caching', 'Indexing',
    'Docker', 'Microservices', 'ROC-AUC', 'Cross-Validation', 'Async/Await', 'NULL Handling',
  ];
  const matched = candidates.filter((term) =>
    new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(corpus)
  );
  if (matched.length === 0) {
    return '- Review the core concepts, edge cases, and complexity trade-offs from the Q&A log below.';
  }
  return matched
    .map((term) => `- **${term}**: Review implementation details and interview talking points covered in this session.`)
    .join('\n');
}

export async function exportSessionNotesMarkdown(params: {
  profile: CopilotProfile;
  transcript: TranscriptEntry[];
  answers: AnswerCard[];
}): Promise<{ filename: string; usedAiSummary: boolean }> {
  const { profile, transcript, answers } = params;
  const completedAnswers = [...answers].reverse();

  let summaryBullets = `- Session recorded for **${profile.targetRole}** (${profile.targetRoleCategory}) at **${profile.company}**.`;
  let keyTermsMarkdown = extractFallbackTechnicalTerms(completedAnswers, transcript);
  let usedAiSummary = false;

  try {
    const response = await fetch('/api/ai/session-summary', {
      method: 'POST',
      headers: buildApiHeaders(),
      body: JSON.stringify({
        profile,
        transcript: transcript.slice(-40),
        answers: completedAnswers.map((a) => ({
          prompt: a.prompt,
          markdownContent: a.markdownContent,
          createdAt: a.createdAt,
        })),
      }),
    });
    if (response.ok) {
      const data = (await response.json()) as {
        ok?: boolean;
        summaryBullets?: string;
        keyTermsMarkdown?: string;
      };
      if (data.ok && data.summaryBullets) {
        summaryBullets = data.summaryBullets;
      }
      if (data.ok && data.keyTermsMarkdown) {
        keyTermsMarkdown = data.keyTermsMarkdown;
      }
      usedAiSummary = Boolean(data.ok);
    }
  } catch {
    // Fallback to local structured summary when offline/no key
  }

  const now = new Date();
  const dateStamp = now.toISOString().slice(0, 10);
  const qaSection =
    completedAnswers.length > 0
      ? completedAnswers
          .map((card, idx) => {
            const body = card.markdownContent?.trim() || '_No answer content recorded._';
            return `### ${idx + 1}. ${card.prompt}\n_Captured at ${card.createdAt} · Mode: ${card.mode}_\n\n${body}`;
          })
          .join('\n\n---\n\n')
      : '_No AI answers were triggered in this session yet._';

  const transcriptSection =
    transcript.length > 0
      ? transcript
          .map(
            (entry) =>
              `- **[${entry.timestamp}] ${entry.speaker === 'interviewer' ? 'Interviewer' : 'Candidate'}** (${entry.source}): ${entry.text}`
          )
          .join('\n')
      : '_No live audio transcript lines recorded in this session._';

  const markdown = [
    '# Gravix-Pulse — Interview Session Notes',
    '',
    `- **Date:** ${now.toLocaleString()}`,
    `- **Target Role:** ${profile.targetRole} (\`${profile.targetRoleCategory}\`)`,
    `- **Company:** ${profile.company}`,
    `- **Primary Stack:** ${profile.preferredLanguage}`,
    `- **Questions Answered:** ${completedAnswers.length}`,
    '',
    '## Session Summary',
    summaryBullets,
    '',
    '## Key Technical Terms to Review',
    keyTermsMarkdown,
    '',
    '## Questions Asked & AI Answers',
    qaSection,
    '',
    '## Live Transcript Log',
    transcriptSection,
    '',
  ].join('\n');

  const safeRole = profile.targetRoleCategory.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  const filename = `gravix-session-${safeRole}-${dateStamp}.md`;

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { filename, usedAiSummary };
}
