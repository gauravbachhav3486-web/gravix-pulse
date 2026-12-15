import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Type } from '@google/genai';
import {
  buildFitAnalysisPrompts,
  buildInterviewSystemInstruction,
  type PromptProfileInput,
} from './src/utils/promptBuilder.ts';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const ACTIVE_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const MISSING_API_KEY_ERROR =
  'Missing Gemini API Key. Please open Settings (⚙️) and paste your free Google AI Studio API key.';

class MissingApiKeyError extends Error {
  constructor() {
    super(MISSING_API_KEY_ERROR);
    this.name = 'MissingApiKeyError';
  }
}

function resolveGeminiApiKey(req: express.Request): {
  apiKey: string;
  keySource: 'custom-header' | 'server-env' | 'none';
} {
  const headerVal = req.headers['x-gemini-api-key'];
  const customKey = (Array.isArray(headerVal) ? headerVal[0] : headerVal)?.trim();
  if (customKey) {
    return { apiKey: customKey, keySource: 'custom-header' };
  }
  const envKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (envKey) {
    return { apiKey: envKey, keySource: 'server-env' };
  }
  return { apiKey: '', keySource: 'none' };
}

function getGeminiClient(req: express.Request): GoogleGenAI {
  const { apiKey } = resolveGeminiApiKey(req);
  if (!apiKey) {
    throw new MissingApiKeyError();
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const DEFAULT_OLLAMA_MODEL = 'qwen2.5-coder:7b';

function parseSafeOllamaBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl ?? '').trim() || DEFAULT_OLLAMA_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Invalid Ollama Base URL. Only http://localhost:11434 or http://127.0.0.1:11434 is allowed.');
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '')
  ) {
    throw new Error('Invalid Ollama Base URL. Only http://localhost:11434 or http://127.0.0.1:11434 is allowed.');
  }
  const origin = parsed.origin.toLowerCase();
  if (origin !== 'http://localhost:11434' && origin !== 'http://127.0.0.1:11434') {
    throw new Error('Disallowed Ollama host. Only http://localhost:11434 or http://127.0.0.1:11434 is allowed.');
  }
  return origin;
}

function getHeaderString(req: express.Request, name: string): string {
  const val = req.headers[name.toLowerCase()];
  return (Array.isArray(val) ? val[0] : val ?? '').trim();
}

function resolveAiProviderConfig(
  req: express.Request,
  bodyProfile?: ProfilePayload,
  bodyFallback?: { aiProvider?: string; ollamaBaseUrl?: string; ollamaModel?: string }
): {
  provider: 'gemini' | 'ollama';
  ollamaUrl: string;
  ollamaModel: string;
} {
  const headerProvider = getHeaderString(req, 'x-ai-provider').toLowerCase();
  const rawProvider = (
    headerProvider ||
    bodyFallback?.aiProvider ||
    bodyProfile?.aiProvider ||
    'gemini'
  )
    .trim()
    .toLowerCase();

  const provider: 'gemini' | 'ollama' = rawProvider === 'ollama' ? 'ollama' : 'gemini';
  const rawOllamaUrl =
    getHeaderString(req, 'x-ollama-url') ||
    bodyFallback?.ollamaBaseUrl ||
    bodyProfile?.ollamaBaseUrl ||
    DEFAULT_OLLAMA_URL;
  const rawOllamaModel =
    getHeaderString(req, 'x-ollama-model') ||
    bodyFallback?.ollamaModel ||
    bodyProfile?.ollamaModel ||
    DEFAULT_OLLAMA_MODEL;

  return {
    provider,
    ollamaUrl: provider === 'ollama' ? parseSafeOllamaBaseUrl(rawOllamaUrl) : DEFAULT_OLLAMA_URL,
    ollamaModel: rawOllamaModel.trim() || DEFAULT_OLLAMA_MODEL,
  };
}

async function openOllamaChatStream(params: {
  ollamaUrl: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  formatJson?: boolean;
}): Promise<ReadableStreamDefaultReader<Uint8Array>> {
  const response = await fetch(`${params.ollamaUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: params.model,
      stream: true,
      ...(params.formatJson ? { format: 'json' } : {}),
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.userPrompt },
      ],
    }),
  });

  if (!response.ok || !response.body) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 220);
    } catch {
      // ignore
    }
    throw new Error(
      `Local Ollama error (${response.status}) at ${params.ollamaUrl} for model "${params.model}".${detail ? ` ${detail}` : ' Check that Ollama is running and the model is pulled.'}`
    );
  }

  return response.body.getReader();
}

async function consumeOllamaChatReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onToken: (text: string) => void
): Promise<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: {
        message?: { content?: string };
        response?: string;
        error?: string;
      };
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
        throw new Error(`Ollama error: ${parsed.error}`);
      }
      const token = parsed.message?.content ?? parsed.response ?? '';
      if (token) {
        fullText += token;
        onToken(token);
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
        throw new Error(`Ollama error: ${parsed.error}`);
      }
      const token = parsed.message?.content ?? parsed.response ?? '';
      if (token) {
        fullText += token;
        onToken(token);
      }
    } catch {
      // Ignore incomplete trailing fragment
    }
  }

  return fullText;
}

async function callOllamaChatStream(params: {
  ollamaUrl: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  formatJson?: boolean;
  onToken: (text: string) => void;
}): Promise<string> {
  const reader = await openOllamaChatStream(params);
  return await consumeOllamaChatReader(reader, params.onToken);
}

interface TranscriptItem {
  id: string;
  speaker: 'interviewer' | 'candidate';
  text: string;
  timestamp: string;
  source: 'mic' | 'tab-audio' | 'manual';
}

interface AnswerItem {
  id: string;
  prompt: string;
  mode: 'qa' | 'coding' | 'screen-vision';
  markdownContent: string;
  status: 'streaming' | 'complete' | 'error' | 'cancelled';
  createdAt: string;
  hasImage?: boolean;
}

interface RoomClient {
  ws: WebSocket;
  role: 'desktop' | 'companion';
}

interface RoomState {
  id: string;
  tokenHash: Buffer;
  transcript: TranscriptItem[];
  answers: AnswerItem[];
  clients: Set<RoomClient>;
  updatedAt: number;
}

const rooms = new Map<string, RoomState>();

function getRoomCounts(room: RoomState): { desktopCount: number; companionCount: number } {
  let desktopCount = 0;
  let companionCount = 0;
  for (const client of room.clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      if (client.role === 'desktop') desktopCount += 1;
      else companionCount += 1;
    }
  }
  return { desktopCount, companionCount };
}

function broadcastToRoom(room: RoomState, payload: unknown, excludeWs?: WebSocket): void {
  const serialized = JSON.stringify(payload);
  for (const client of room.clients) {
    if (client.ws !== excludeWs && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

// Cleanup stale rooms every 30 minutes
setInterval(() => {
  const cutoff = Date.now() - 4 * 60 * 60 * 1000;
  for (const [id, room] of rooms.entries()) {
    if (room.clients.size === 0 && room.updatedAt < cutoff) {
      rooms.delete(id);
    }
  }
}, 30 * 60 * 1000);

type ProfilePayload = PromptProfileInput;

function isInvalidGeminiKeyError(err: unknown): boolean {
  if (err instanceof MissingApiKeyError) return true;
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    message.includes('could not load the default credentials') ||
    message.includes('default credentials') ||
    message.includes('api_key_invalid') ||
    message.includes('api key not valid') ||
    message.includes('invalid api key') ||
    message.includes('permission_denied') ||
    message.includes('unauthenticated') ||
    message.includes('401') ||
    message.includes('403')
  );
}

function getGeminiErrorHttpStatus(err: unknown): number {
  if (isInvalidGeminiKeyError(err)) return 401;
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (message.includes('resource_exhausted') || message.includes('429')) {
    return 429;
  }
  return 500;
}

function formatGeminiError(err: unknown): string {
  if (err instanceof MissingApiKeyError) {
    return MISSING_API_KEY_ERROR;
  }
  const message = err instanceof Error ? err.message : String(err);
  if (
    message.includes('Could not load the default credentials') ||
    message.includes('default credentials')
  ) {
    return MISSING_API_KEY_ERROR;
  }
  if (isInvalidGeminiKeyError(err)) {
    return 'Invalid Gemini API Key. Please check your key in Settings (⚙️).';
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    return 'API rate limit reached. Please wait a moment and try again.';
  }
  return message || 'AI request failed.';
}

function startSseStream(res: express.Response): void {
  if (res.headersSent) return;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' ws: wss: https://generativelanguage.googleapis.com http://localhost:11434 http://127.0.0.1:11434",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

export async function startServer(): Promise<http.Server> {
  const app = express();
  app.disable('x-powered-by');

  // Security headers on all HTTP responses
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    next();
  });

  app.use(express.json({ limit: '16mb' }));

  // Clean JSON error handling for malformed JSON or oversized payloads
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err instanceof SyntaxError && 'body' in err) {
        const syntaxStatus = (err as SyntaxError & { status?: unknown }).status;
        if (syntaxStatus === 400) {
          res.status(400).json({ error: 'Invalid JSON payload' });
          return;
        }
      }
      if (
        err &&
        typeof err === 'object' &&
        (err as { type?: string }).type === 'entity.too.large'
      ) {
        res.status(413).json({ error: 'Payload too large (max 16MB).' });
        return;
      }
      next(err);
    }
  );

  const VALID_RATING_ROLES = ['SDE', 'Data Analyst', 'Full-Stack', 'Student'] as const;
  type RatingRoleTag = (typeof VALID_RATING_ROLES)[number];

  interface StoredRatingReview {
    id: string;
    stars: number;
    roleTag: RatingRoleTag;
    comment: string;
    createdAt: string;
  }

  const SEEDED_INITIAL_REVIEWS: StoredRatingReview[] = [
    {
      id: 'seed-sde-1',
      stars: 5,
      roleTag: 'SDE',
      comment: 'Alt+S snap + Teleprompter mode helped me master a live DSA mock round.',
      createdAt: '2026-12-10T10:15:00.000Z',
    },
    {
      id: 'seed-da-2',
      stars: 5,
      roleTag: 'Data Analyst',
      comment: 'Nail-sharp SQL window functions and Excel XLOOKUP formulas in real time.',
      createdAt: '2026-12-12T14:30:00.000Z',
    },
    {
      id: 'seed-fs-3',
      stars: 4,
      roleTag: 'Full-Stack',
      comment: 'Tab audio with earphones and Hinglish support work smoothly on Google Meet.',
      createdAt: '2026-12-14T09:45:00.000Z',
    },
  ];

  function resolveRatingsFilePath(): string {
    const baseDir = process.env.GRAVIX_DATA_DIR
      ? path.resolve(process.env.GRAVIX_DATA_DIR)
      : path.resolve(__dirname, 'data');
    try {
      fs.mkdirSync(baseDir, { recursive: true });
      fs.accessSync(baseDir, fs.constants.W_OK);
      return path.join(baseDir, 'ratings.json');
    } catch {
      const fallbackDir = path.join(os.tmpdir(), 'gravix-pulse-data');
      fs.mkdirSync(fallbackDir, { recursive: true });
      return path.join(fallbackDir, 'ratings.json');
    }
  }

  const RATINGS_FILE_PATH = resolveRatingsFilePath();
  let ratingsCache: StoredRatingReview[] = [];

  function sanitizeLoadedReviews(raw: unknown): StoredRatingReview[] {
    if (!Array.isArray(raw)) return [];
    const cleaned: StoredRatingReview[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const stars = Math.round(Number(obj.stars));
      const roleTag = VALID_RATING_ROLES.includes(obj.roleTag as RatingRoleTag)
        ? (obj.roleTag as RatingRoleTag)
        : 'SDE';
      const comment = typeof obj.comment === 'string' ? obj.comment.trim().slice(0, 240) : '';
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `rev_${cleaned.length}`;
      const createdAt =
        typeof obj.createdAt === 'string' && obj.createdAt.trim()
          ? obj.createdAt.trim()
          : new Date().toISOString();
      if (stars >= 1 && stars <= 5 && comment) {
        cleaned.push({ id, stars, roleTag, comment, createdAt });
      }
    }
    return cleaned.slice(0, 500);
  }

  function persistRatingsToDisk(reviews: StoredRatingReview[]): void {
    try {
      fs.writeFileSync(RATINGS_FILE_PATH, JSON.stringify(reviews, null, 2), 'utf8');
    } catch {
      // Keep in-memory cache intact if disk write fails
    }
  }

  function loadInitialRatings(): StoredRatingReview[] {
    try {
      if (fs.existsSync(RATINGS_FILE_PATH)) {
        const raw = fs.readFileSync(RATINGS_FILE_PATH, 'utf8');
        const parsed = sanitizeLoadedReviews(JSON.parse(raw));
        if (parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Fallback to seeded initial reviews
    }
    const seeded = [...SEEDED_INITIAL_REVIEWS];
    persistRatingsToDisk(seeded);
    return seeded;
  }

  ratingsCache = loadInitialRatings();

  function buildRatingsSummary() {
    const totalCount = ratingsCache.length;
    const sum = ratingsCache.reduce((acc, r) => acc + r.stars, 0);
    const averageRating = totalCount > 0 ? Number((sum / totalCount).toFixed(1)) : 5.0;
    return {
      averageRating,
      totalCount,
      reviews: ratingsCache.slice(0, 50),
    };
  }

  app.get('/api/ratings', (_req, res) => {
    res.json({
      ok: true,
      ...buildRatingsSummary(),
    });
  });

  app.post('/api/ratings', (req, res) => {
    const body = (req.body ?? {}) as {
      stars?: unknown;
      roleTag?: unknown;
      comment?: unknown;
    };

    const parsedStars = Number(body.stars);
    if (!Number.isInteger(parsedStars) || parsedStars < 1 || parsedStars > 5) {
      res.status(400).json({ error: 'Please select a star rating between 1 and 5.' });
      return;
    }

    const rawRole = typeof body.roleTag === 'string' ? body.roleTag.trim() : '';
    if (!VALID_RATING_ROLES.includes(rawRole as RatingRoleTag)) {
      res.status(400).json({
        error: 'Please select a valid role tag (SDE, Data Analyst, Full-Stack, or Student).',
      });
      return;
    }

    const rawComment = typeof body.comment === 'string' ? body.comment : '';
    const cleanedComment = rawComment.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleanedComment.length < 2) {
      res.status(400).json({ error: 'Please write a brief 1-line review (at least 2 characters).' });
      return;
    }
    if (cleanedComment.length > 240) {
      res.status(400).json({ error: 'Review must be 240 characters or fewer.' });
      return;
    }

    const newReview: StoredRatingReview = {
      id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      stars: parsedStars,
      roleTag: rawRole as RatingRoleTag,
      comment: cleanedComment,
      createdAt: new Date().toISOString(),
    };

    ratingsCache = [newReview, ...ratingsCache].slice(0, 500);
    persistRatingsToDisk(ratingsCache);

    res.status(201).json({
      ok: true,
      review: newReview,
      ...buildRatingsSummary(),
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      rooms: rooms.size,
      model: ACTIVE_GEMINI_MODEL,
      hasServerKey: Boolean((process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim()),
    });
  });

  app.post('/api/diagnostics/check-gemini', async (req, res) => {
    const start = Date.now();
    const { keySource } = resolveGeminiApiKey(req);

    let ai: GoogleGenAI;
    try {
      ai = getGeminiClient(req);
    } catch {
      res.status(401).json({
        ok: false,
        model: ACTIVE_GEMINI_MODEL,
        keySource: 'none',
        error: MISSING_API_KEY_ERROR,
      });
      return;
    }

    try {
      const ping = await ai.models.generateContent({
        model: ACTIVE_GEMINI_MODEL,
        contents: 'Reply with exactly: OK',
      });
      const latencyMs = Date.now() - start;
      res.json({
        ok: true,
        model: ACTIVE_GEMINI_MODEL,
        keySource,
        latencyMs,
        reply: (ping.text ?? '').trim().slice(0, 24),
      });
    } catch (err) {
      res.status(getGeminiErrorHttpStatus(err)).json({
        ok: false,
        model: ACTIVE_GEMINI_MODEL,
        keySource,
        latencyMs: Date.now() - start,
        error: formatGeminiError(err),
      });
    }
  });

  // Strictly allowlisted Ollama tag check (only localhost:11434 or 127.0.0.1:11434)
  app.get('/api/ollama/tags', async (req, res) => {
    let ollamaUrl: string;
    try {
      const baseUrlParam = typeof req.query.baseUrl === 'string' ? req.query.baseUrl : DEFAULT_OLLAMA_URL;
      ollamaUrl = parseSafeOllamaBaseUrl(baseUrlParam);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Only http://localhost:11434 or http://127.0.0.1:11434 is allowed.',
      });
      return;
    }

    try {
      const response = await fetch(`${ollamaUrl}/api/tags`, { method: 'GET' });
      if (!response.ok) {
        res.status(502).json({
          error: `Ollama returned HTTP ${response.status} at ${ollamaUrl}/api/tags.`,
        });
        return;
      }
      const data = (await response.json()) as {
        models?: Array<{ name?: string; model?: string }>;
      };
      const models = Array.isArray(data.models)
        ? Array.from(
            new Set(
              data.models.map((m) => (m.name || m.model || '').trim()).filter(Boolean)
            )
          )
        : [];
      res.json({ ok: true, models });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({
        error: `Could not reach local Ollama server (${msg}). Make sure Ollama is running ("ollama serve").`,
      });
    }
  });

function isSearchGroundingQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('429') ||
    msg.includes('FAILED_PRECONDITION') ||
    msg.toLowerCase().includes('search')
  );
}

async function streamWithSearchGroundingFallback(
  ai: GoogleGenAI,
  contents: Parameters<GoogleGenAI['models']['generateContentStream']>[0]['contents'],
  systemInstruction: string,
  res: express.Response
): Promise<void> {
  const runStream = async (useSearchGrounding: boolean) => {
    const stream = await ai.models.generateContentStream({
      model: ACTIVE_GEMINI_MODEL,
      contents,
      config: useSearchGrounding
        ? {
            systemInstruction,
            tools: [{ googleSearch: {} }],
          }
        : {
            systemInstruction,
          },
    });

    const iterator = stream[Symbol.asyncIterator]();
    let emittedAnyChunk = false;
    const webSources = new Map<string, string>();

    try {
      // Await first chunk BEFORE committing HTTP 200 SSE headers so invalid API keys return HTTP 401 JSON
      let step = await iterator.next();
      startSseStream(res);

      while (!step.done) {
        const chunk = step.value;
        const text = chunk.text;
        if (text) {
          emittedAnyChunk = true;
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
        const groundingChunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
        if (Array.isArray(groundingChunks)) {
          for (const gc of groundingChunks) {
            const uri = gc.web?.uri;
            if (uri && !webSources.has(uri)) {
              webSources.set(uri, gc.web?.title || uri);
            }
          }
        }
        step = await iterator.next();
      }

      if (webSources.size > 0) {
        const sourceLinks = Array.from(webSources.entries())
          .slice(0, 3)
          .map(([uri, title]) => `[${title.replace(/[\[\]]/g, '')}](${uri})`)
          .join(' · ');
        res.write(`data: ${JSON.stringify({ text: `\n\n**Sources:** ${sourceLinks}` })}\n\n`);
      }
    } catch (streamErr) {
      if (!emittedAnyChunk && !res.headersSent && useSearchGrounding && isSearchGroundingQuotaError(streamErr)) {
        await runStream(false);
        return;
      }
      throw streamErr;
    }
  };

  try {
    await runStream(true);
  } catch (err) {
    if (!res.headersSent && isSearchGroundingQuotaError(err)) {
      await runStream(false);
      return;
    }
    throw err;
  }
}

  // Streaming Q&A / Coding Answer Endpoint
  app.post('/api/ai/answer', async (req, res) => {
    const {
      question,
      transcriptContext,
      profile,
      mode = 'qa',
      followUpAction,
    } = (req.body ?? {}) as {
      question?: string;
      transcriptContext?: string;
      profile?: ProfilePayload;
      mode?: 'qa' | 'coding';
      followUpAction?: string;
    };

    if (!question && !transcriptContext) {
      res.status(400).json({ error: 'Provide a question or transcript context.' });
      return;
    }

    let providerConfig: ReturnType<typeof resolveAiProviderConfig>;
    try {
      providerConfig = resolveAiProviderConfig(req, profile);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Ollama URL.' });
      return;
    }

    let ai: GoogleGenAI | null = null;
    if (providerConfig.provider === 'gemini') {
      try {
        ai = getGeminiClient(req);
      } catch {
        res.status(401).json({ error: MISSING_API_KEY_ERROR });
        return;
      }
    }

    try {
      const systemInstruction = buildInterviewSystemInstruction(profile, mode, followUpAction);
      const userPrompt = [
        transcriptContext ? `Recent live transcript:\n${transcriptContext}` : '',
        question ? `Target question / prompt to answer:\n${question}` : 'Answer the latest question from the transcript.',
      ]
        .filter(Boolean)
        .join('\n\n');

      if (providerConfig.provider === 'ollama') {
        const reader = await openOllamaChatStream({
          ollamaUrl: providerConfig.ollamaUrl,
          model: providerConfig.ollamaModel,
          systemInstruction,
          userPrompt,
        });
        startSseStream(res);
        await consumeOllamaChatReader(reader, (text) => {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        });
      } else {
        await streamWithSearchGroundingFallback(ai!, userPrompt, systemInstruction, res);
      }

      startSseStream(res);
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const errorMsg =
        providerConfig.provider === 'ollama'
          ? err instanceof Error
            ? `Local Ollama failed at ${providerConfig.ollamaUrl}: ${err.message}`
            : 'Local Ollama request failed.'
          : formatGeminiError(err);
      if (!res.headersSent) {
        res
          .status(providerConfig.provider === 'ollama' ? 502 : getGeminiErrorHttpStatus(err))
          .json({ error: errorMsg });
        return;
      }
      res.write(`data: ${JSON.stringify({ error: errorMsg })}\n\n`);
      res.end();
    }
  });

  // Multimodal Screen Snapshot Coding / Problem Solver Endpoint
  app.post('/api/ai/analyze-screen', async (req, res) => {
    const {
      imageBase64,
      mimeType = 'image/jpeg',
      transcriptContext,
      profile,
      prompt,
    } = (req.body ?? {}) as {
      imageBase64?: string;
      mimeType?: string;
      transcriptContext?: string;
      profile?: ProfilePayload;
      prompt?: string;
    };

    if (!imageBase64) {
      res.status(400).json({ error: 'Screenshot image data is required.' });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getGeminiClient(req);
    } catch {
      res.status(401).json({ error: MISSING_API_KEY_ERROR });
      return;
    }

    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

    try {
      const systemInstruction = buildInterviewSystemInstruction(profile, 'screen-vision');
      const instructionText = [
        prompt?.trim() || 'Analyze this screen capture (coding problem, architecture diagram, formula, or technical error) and provide the clearest, optimal solution and talking points.',
        transcriptContext ? `Recent spoken context:\n${transcriptContext}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      await streamWithSearchGroundingFallback(
        ai,
        {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            { text: instructionText },
          ],
        },
        systemInstruction,
        res
      );

      startSseStream(res);
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const errorMsg = formatGeminiError(err);
      if (!res.headersSent) {
        res.status(getGeminiErrorHttpStatus(err)).json({ error: errorMsg });
        return;
      }
      res.write(`data: ${JSON.stringify({ error: errorMsg })}\n\n`);
      res.end();
    }
  });

  // Cross-Browser Audio Chunk Transcription Endpoint (Tab Audio + Mic Standalone Clips)
  app.post('/api/ai/transcribe', async (req, res) => {
    const {
      audioBase64,
      mimeType = 'audio/webm',
      spokenLanguage = 'auto',
    } = (req.body ?? {}) as {
      audioBase64?: string;
      mimeType?: string;
      spokenLanguage?: string;
    };

    if (!audioBase64) {
      res.status(400).json({ error: 'Audio data is required.' });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getGeminiClient(req);
    } catch {
      res.status(401).json({ error: MISSING_API_KEY_ERROR });
      return;
    }

    const cleanBase64 = audioBase64.replace(/^data:[^;]+(?:;[^;,]+)*;base64,/i, '').trim();
    if (!cleanBase64) {
      res.status(400).json({ error: 'Audio payload was empty or malformed.' });
      return;
    }

    const rawMime = (mimeType.split(';')[0] || 'audio/webm').trim().toLowerCase();
    const normalizedMime = rawMime.startsWith('video/')
      ? rawMime.replace(/^video\//, 'audio/')
      : rawMime.startsWith('audio/')
        ? rawMime
        : 'audio/webm';

    const langHint =
      spokenLanguage === 'mr-IN' || spokenLanguage === 'auto'
        ? 'Transcribe this audio accurately. The speaker may use English, Hindi, Marathi, Hinglish (Hindi+English), or Menglish (Marathi+English). Preserve all technical English words (like Python, SQL, Django, Excel, Tableau, API, React, Docker) in English, and write Hindi/Marathi words clearly.'
        : spokenLanguage === 'hi-IN'
          ? 'Primary spoken language is Hindi / Hinglish. Transcribe accurately while keeping all technical terms in English.'
          : 'Primary spoken language is Indian English with technical terminology.';

    const promptText = `${langHint} STRICT RULE: ALWAYS keep English technical, coding, data, and BI terms (e.g., Python, SQL, Django, FastAPI, Tableau, Power BI, Excel, XLOOKUP, DAX, Pandas, NumPy, React, TypeScript, API, REST, JOIN, NULL, Docker, microservice, latency, complexity) in crisp English ASCII spelling—NEVER transliterate technical names into Devanagari or Hindi script. Return ONLY the spoken transcript text with no commentary. If there is only silence, clicks, music without speech, or unintelligible noise, reply with exactly [SILENCE].`;

    const transcribeModels = ['gemini-2.5-flash', 'gemini-3.5-transcribe', ACTIVE_GEMINI_MODEL];
    let lastError: unknown = null;

    for (const modelName of transcribeModels) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: normalizedMime,
                  data: cleanBase64,
                },
              },
              {
                text: promptText,
              },
            ],
          },
        });

        const raw = (response.text ?? '').trim();
        const text = raw === '[SILENCE]' || raw.includes('[SILENCE]') ? '' : raw;
        res.json({ text, model: modelName });
        return;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (isInvalidGeminiKeyError(err) || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
          res.status(getGeminiErrorHttpStatus(err)).json({ error: formatGeminiError(err) });
          return;
        }
      }
    }

    res.status(getGeminiErrorHttpStatus(lastError)).json({ error: formatGeminiError(lastError) });
  });

  // Smart "Ask Back" Closing Questions Endpoint (SSE)
  app.post('/api/ai/ask-back', async (req, res) => {
    const {
      transcriptContext,
      recentTopics,
      profile,
    } = (req.body ?? {}) as {
      transcriptContext?: string;
      recentTopics?: string;
      profile?: ProfilePayload;
    };

    let ai: GoogleGenAI;
    try {
      ai = getGeminiClient(req);
    } catch {
      res.status(401).json({ error: MISSING_API_KEY_ERROR });
      return;
    }

    const category = profile?.targetRoleCategory?.trim() || 'sde-dsa';
    const role = profile?.targetRole?.trim() || 'Software Engineer';
    const company = profile?.company?.trim() || 'the company';
    const lang = profile?.preferredLanguage?.trim() || 'Python';
    const responseLanguage =
      profile?.responseLanguage === 'Marathi'
        ? 'Marathi'
        : profile?.responseLanguage === 'Hinglish'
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
      transcriptContext?.trim()
        ? `Session transcript so far:\n${transcriptContext}`
        : '',
      recentTopics?.trim()
        ? `Questions & topics covered during this session:\n${recentTopics}`
        : '',
      !transcriptContext?.trim() && !recentTopics?.trim()
        ? `No live transcript recorded yet. Generate 2 strong closing questions tailored for a "${role}" (${category}) discussion at "${company}".`
        : 'Based on this conversation and role, give me 2 sharp closing questions to ask.',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const stream = await ai.models.generateContentStream({
        model: ACTIVE_GEMINI_MODEL,
        contents: userPrompt,
        config: { systemInstruction },
      });

      const iterator = stream[Symbol.asyncIterator]();
      let step = await iterator.next();
      startSseStream(res);

      while (!step.done) {
        const text = step.value.text;
        if (text) {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
        step = await iterator.next();
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const errorMsg = formatGeminiError(err);
      if (!res.headersSent) {
        res.status(getGeminiErrorHttpStatus(err)).json({ error: errorMsg });
        return;
      }
      res.write(`data: ${JSON.stringify({ error: errorMsg })}\n\n`);
      res.end();
    }
  });

  // 1-Click Session Summary & Key Technical Terms Extraction Endpoint
  app.post('/api/ai/session-summary', async (req, res) => {
    const {
      profile,
      transcript = [],
      answers = [],
    } = req.body as {
      profile?: ProfilePayload;
      transcript?: Array<{ speaker: string; text: string; timestamp: string }>;
      answers?: Array<{ prompt: string; markdownContent: string; createdAt: string }>;
    };

    const role = profile?.targetRole?.trim() || 'Tech Candidate';
    const category = profile?.targetRoleCategory?.trim() || 'sde-dsa';
    const company = profile?.company?.trim() || 'Company';

    const qaDigest = answers
      .slice(0, 20)
      .map((a, idx) => `Q${idx + 1} (${a.createdAt}): ${a.prompt}\nAnswer excerpt: ${a.markdownContent.slice(0, 500)}`)
      .join('\n\n');

    const transcriptDigest = transcript
      .slice(-30)
      .map((t) => `[${t.timestamp}] ${t.speaker}: ${t.text}`)
      .join('\n');

    if (!qaDigest && !transcriptDigest) {
      res.json({
        ok: true,
        summaryBullets: `- Interview prep session initialized for **${role}** (${category}) at **${company}**.`,
        keyTermsMarkdown: '- No technical topics recorded yet — run a live session or ask questions to populate key review terms.',
      });
      return;
    }

    try {
      const ai = getGeminiClient(req);
      const response = await ai.models.generateContent({
        model: ACTIVE_GEMINI_MODEL,
        contents: [
          `Role: ${role} (${category}) at ${company}`,
          qaDigest ? `Session Q&A:\n${qaDigest}` : '',
          transcriptDigest ? `Transcript:\n${transcriptDigest}` : '',
          'Return TWO clean Markdown sections separated strictly by the exact marker "---KEY_TERMS---":\n1. Before "---KEY_TERMS---": 3-4 concise bullet points summarizing the main themes, difficulty areas, and strengths covered in this interview session.\n2. After "---KEY_TERMS---": 5-8 bullet points listing the most important technical terms, formulas, algorithms, SQL/BI concepts, or tools from this session with a crisp 1-line review takeaway for each (format: `- **Term**: 1-line review note`).\nDo not include top-level headings.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      });

      const full = (response.text ?? '').trim();
      const [rawSummary, rawTerms] = full.split('---KEY_TERMS---');
      res.json({
        ok: true,
        summaryBullets: (rawSummary ?? '').trim() || '- Session completed and notes compiled below.',
        keyTermsMarkdown: (rawTerms ?? '').trim() || '- Review the Q&A sections below for key technical concepts.',
      });
    } catch (err) {
      res.status(getGeminiErrorHttpStatus(err)).json({ error: formatGeminiError(err) });
    }
  });

  // Pre-Interview Resume vs. Job Description Gap Analyzer Endpoint
  app.post('/api/ai/analyze-fit', async (req, res) => {
    const body = (req.body ?? {}) as {
      resumeSummary?: string;
      jobDescription?: string;
      targetRoleCategory?: string;
      targetRole?: string;
      company?: string;
      preferredLanguage?: string;
      responseLanguage?: string;
      aiProvider?: string;
      ollamaBaseUrl?: string;
      ollamaModel?: string;
      profile?: ProfilePayload;
    };

    const resumeSummary = (body.resumeSummary ?? body.profile?.resumeSummary ?? '').trim();
    const jobDescription = (body.jobDescription ?? body.profile?.jobDescription ?? '').trim();
    const targetRoleCategory = (body.targetRoleCategory ?? body.profile?.targetRoleCategory ?? 'sde-dsa').trim();
    const targetRole = (body.targetRole ?? body.profile?.targetRole ?? 'Software Engineer').trim();
    const company = (body.company ?? body.profile?.company ?? 'Target Company').trim();
    const preferredLanguage = (body.preferredLanguage ?? body.profile?.preferredLanguage ?? 'Python').trim();
    const responseLanguage = (body.responseLanguage ?? body.profile?.responseLanguage ?? 'English').trim();

    if (!resumeSummary || !jobDescription) {
      res.status(400).json({
        error: 'Please enter both your Resume Highlights and the Target Job Description before analyzing fit.',
      });
      return;
    }

    let providerConfig: ReturnType<typeof resolveAiProviderConfig>;
    try {
      providerConfig = resolveAiProviderConfig(req, body.profile, body);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Ollama URL.' });
      return;
    }

    let ai: GoogleGenAI | null = null;
    if (providerConfig.provider === 'gemini') {
      try {
        ai = getGeminiClient(req);
      } catch {
        res.status(401).json({ error: MISSING_API_KEY_ERROR });
        return;
      }
    }

    const { systemInstruction, prompt } = buildFitAnalysisPrompts({
      resumeSummary,
      jobDescription,
      targetRoleCategory,
      targetRole,
      company,
      preferredLanguage,
      responseLanguage,
    });

    try {
      let rawText = '';

      if (providerConfig.provider === 'ollama') {
        const jsonSchemaReminder = [
          'Return ONLY valid JSON with this exact structure (no markdown fences, no commentary):',
          '{"matchScore": 0-100 integer, "scoreSummary": "1 concise sentence", "skillGaps": [{"area": "string", "probeReason": "string"}], "predictedQuestions": [{"question": "string", "readyAnswer": "string"}]}',
          'Provide exactly 3 items in skillGaps and exactly 3 items in predictedQuestions.',
        ].join('\n');

        rawText = await callOllamaChatStream({
          ollamaUrl: providerConfig.ollamaUrl,
          model: providerConfig.ollamaModel,
          systemInstruction: `${systemInstruction}\n\n${jsonSchemaReminder}`,
          userPrompt: prompt,
          formatJson: true,
          onToken: () => {
            // Stream tokens into full JSON buffer
          },
        });
      } else {
        const response = await ai!.models.generateContent({
          model: ACTIVE_GEMINI_MODEL,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                matchScore: {
                  type: Type.INTEGER,
                  description: 'Objective resume-to-JD match percentage between 0 and 100.',
                },
                scoreSummary: {
                  type: Type.STRING,
                  description: 'One concise sentence summarizing overall readiness and key fit drivers.',
                },
                skillGaps: {
                  type: Type.ARRAY,
                  description: 'Top 3 skill gaps or weak areas the interviewer is likely to probe.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      area: {
                        type: Type.STRING,
                        description: 'Short label of the missing or weak skill/topic.',
                      },
                      probeReason: {
                        type: Type.STRING,
                        description: 'Why the interviewer will probe this and how to bridge it concisely.',
                      },
                    },
                    required: ['area', 'probeReason'],
                  },
                },
                predictedQuestions: {
                  type: Type.ARRAY,
                  description: '3 high-probability interview questions with tailored ready answers.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      question: {
                        type: Type.STRING,
                        description: 'Likely interview question grounded in the JD and gaps.',
                      },
                      readyAnswer: {
                        type: Type.STRING,
                        description: 'Concise, speakable, high-impact answer tailored to the candidate resume.',
                      },
                    },
                    required: ['question', 'readyAnswer'],
                  },
                },
              },
              required: ['matchScore', 'scoreSummary', 'skillGaps', 'predictedQuestions'],
            },
          },
        });

        rawText = (response.text ?? '').trim();
      }

      const sanitizedJson = rawText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      const parsed = JSON.parse(sanitizedJson) as {
        matchScore?: number;
        scoreSummary?: string;
        skillGaps?: Array<{ area?: string; probeReason?: string }>;
        predictedQuestions?: Array<{ question?: string; readyAnswer?: string }>;
      };

      const matchScore = Math.max(0, Math.min(100, Math.round(Number(parsed.matchScore) || 0)));
      const scoreSummary = (parsed.scoreSummary ?? '').trim() || 'Fit analysis complete.';
      const skillGaps = Array.isArray(parsed.skillGaps)
        ? parsed.skillGaps
            .filter((g) => g && (g.area || g.probeReason))
            .slice(0, 3)
            .map((g) => ({
              area: (g.area ?? 'Gap Area').trim(),
              probeReason: (g.probeReason ?? '').trim(),
            }))
        : [];
      const predictedQuestions = Array.isArray(parsed.predictedQuestions)
        ? parsed.predictedQuestions
            .filter((q) => q && (q.question || q.readyAnswer))
            .slice(0, 3)
            .map((q) => ({
              question: (q.question ?? 'Predicted Question').trim(),
              readyAnswer: (q.readyAnswer ?? '').trim(),
            }))
        : [];

      res.json({
        ok: true,
        analysis: {
          matchScore,
          scoreSummary,
          skillGaps,
          predictedQuestions,
        },
      });
    } catch (err) {
      if (providerConfig.provider === 'ollama') {
        const msg = err instanceof Error ? err.message : String(err);
        res.status(502).json({
          error: `Local Ollama failed at ${providerConfig.ollamaUrl}: ${msg}`,
        });
        return;
      }
      res.status(getGeminiErrorHttpStatus(err)).json({ error: formatGeminiError(err) });
    }
  });

  const server = http.createServer(app);

  // WebSocket Server for Real-Time Companion Sync (Requires ?room=12+chars&token=secret)
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const roomId = (url.searchParams.get('room') || '').trim();
    const token = (url.searchParams.get('token') || '').trim();
    const roleParam = url.searchParams.get('role');
    const role: 'desktop' | 'companion' = roleParam === 'companion' ? 'companion' : 'desktop';

    if (!/^[A-Za-z0-9_-]{12,64}$/.test(roomId) || token.length < 16 || token.length > 128) {
      ws.close(4401, 'Valid room ID and session token required.');
      return;
    }

    const providedTokenHash = crypto.createHash('sha256').update(token).digest();
    let room = rooms.get(roomId);
    if (!room) {
      room = {
        id: roomId,
        tokenHash: providedTokenHash,
        transcript: [],
        answers: [],
        clients: new Set(),
        updatedAt: Date.now(),
      };
      rooms.set(roomId, room);
    } else if (!crypto.timingSafeEqual(room.tokenHash, providedTokenHash)) {
      ws.close(4403, 'Invalid room session token.');
      return;
    }
    room.updatedAt = Date.now();

    const client: RoomClient = { ws, role };
    room.clients.add(client);

    // Send full initial state to joining client
    const counts = getRoomCounts(room);
    ws.send(
      JSON.stringify({
        type: 'room:init',
        roomId: room.id,
        transcript: room.transcript,
        answers: room.answers,
        ...counts,
      })
    );

    broadcastToRoom(room, { type: 'presence:update', ...counts }, ws);

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type: string;
          entry?: TranscriptItem;
          answer?: AnswerItem;
          answerId?: string;
          delta?: string;
          status?: AnswerItem['status'];
          command?: string;
          customPrompt?: string;
        };
        room.updatedAt = Date.now();

        switch (msg.type) {
          case 'transcript:add': {
            if (msg.entry && !room.transcript.some((t) => t.id === msg.entry!.id)) {
              room.transcript = [...room.transcript, msg.entry].slice(-100);
              broadcastToRoom(room, { type: 'transcript:add', entry: msg.entry }, ws);
            }
            break;
          }
          case 'transcript:clear': {
            room.transcript = [];
            broadcastToRoom(room, { type: 'transcript:clear' }, ws);
            break;
          }
          case 'answer:start': {
            if (msg.answer && !room.answers.some((a) => a.id === msg.answer!.id)) {
              room.answers = [msg.answer, ...room.answers].slice(0, 30);
              broadcastToRoom(room, { type: 'answer:start', answer: msg.answer }, ws);
            }
            break;
          }
          case 'answer:chunk': {
            if (msg.answerId && typeof msg.delta === 'string') {
              const target = room.answers.find((a) => a.id === msg.answerId);
              if (target) {
                target.markdownContent += msg.delta;
              }
              broadcastToRoom(
                room,
                { type: 'answer:chunk', answerId: msg.answerId, delta: msg.delta },
                ws
              );
            }
            break;
          }
          case 'answer:done': {
            if (msg.answerId) {
              const target = room.answers.find((a) => a.id === msg.answerId);
              if (target) {
                target.status = msg.status || 'complete';
              }
              broadcastToRoom(
                room,
                { type: 'answer:done', answerId: msg.answerId, status: msg.status || 'complete' },
                ws
              );
            }
            break;
          }
          case 'companion:command': {
            broadcastToRoom(
              room,
              {
                type: 'companion:command',
                command: msg.command,
                customPrompt: msg.customPrompt,
              },
              ws
            );
            break;
          }
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      room.clients.delete(client);
      const nextCounts = getRoomCounts(room);
      broadcastToRoom(room, { type: 'presence:update', ...nextCounts });
    });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distCandidates = [
      process.env.GRAVIX_DIST_DIR,
      path.resolve(__dirname, 'dist'),
      path.resolve(__dirname, '..', 'dist'),
    ].filter((p): p is string => Boolean(p));
    const distDir = distCandidates.find((p) => fs.existsSync(p)) ?? path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  return await new Promise<http.Server>((resolve) => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Gravix-Pulse server listening on http://0.0.0.0:${PORT}`);
      resolve(server);
    });
  });
}

if (!process.env.GRAVIX_ELECTRON_MANAGED) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
