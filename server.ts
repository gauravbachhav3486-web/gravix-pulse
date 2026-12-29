import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  buildFitAnalysisPrompts,
  buildInterviewSystemInstruction,
  classifyQuestionBucket,
  createStreamingAntiRoboticFilter,
  type PromptProfileInput,
  type QuestionIntentBucket,
} from './src/utils/promptBuilder.ts';
import {
  CONTENT_SECURITY_POLICY,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_OLLAMA_URL,
  MISSING_API_KEY_ERROR,
  MissingApiKeyError,
  parseSafeOllamaBaseUrl,
  resolveGeminiApiKey,
} from './server/middleware/security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseCliFlag(name: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === `--${name}` && args[i + 1]) {
      return args[i + 1];
    }
    if (arg.startsWith(`--${name}=`)) {
      return arg.slice(name.length + 3);
    }
  }
  return undefined;
}

const PORT = Number(parseCliFlag('port') || process.env.PORT) || 3000;
const HOST = parseCliFlag('host') || process.env.HOST || '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';
const ACTIVE_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_GEMINI_MODEL = 'gemini-3.8-flash';

function isRateLimitOrOverloadError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand')
  );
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

  const provider: 'gemini' | 'ollama' =
    rawProvider === 'ollama' || rawProvider === 'hybrid' ? 'ollama' : 'gemini';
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
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.socket?.setNoDelay(true);
  res.flushHeaders();
}

export async function startServer(): Promise<http.Server> {
  const app = express();
  app.disable('x-powered-by');

  // Security headers on all HTTP responses (allows AI Studio preview iframe, *.run.app, and Chrome Side Panel)
  app.use((_req, res, next) => {
    res.removeHeader('X-Frame-Options');
    res.setHeader('X-Content-Type-Options', 'nosniff');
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
      comment: 'Ctrl+V paste + Teleprompter mode helped me master a live DSA mock round.',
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
      comment: 'Desktop system audio loopback and Hinglish support work smoothly on Google Meet.',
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
      let usedModel = ACTIVE_GEMINI_MODEL;
      let ping;
      try {
        ping = await ai.models.generateContent({
          model: ACTIVE_GEMINI_MODEL,
          contents: 'Reply with exactly: OK',
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          },
        });
      } catch (firstErr) {
        if (!isRateLimitOrOverloadError(firstErr)) throw firstErr;
        usedModel = FALLBACK_GEMINI_MODEL;
        ping = await ai.models.generateContent({
          model: FALLBACK_GEMINI_MODEL,
          contents: 'Reply with exactly: OK',
        });
      }
      const latencyMs = Date.now() - start;
      res.json({
        ok: true,
        model: usedModel,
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

function shouldUseSearchGroundingForPrompt(contents: unknown): boolean {
  const text = typeof contents === 'string' ? contents : JSON.stringify(contents ?? '');
  return /\b(salary|stipend|ctc|lpa|compensation|latest|recent|release|2025|2026|benchmark|glassdoor|funding|valuation|news)\b/i.test(
    text
  );
}

async function streamWithSearchGroundingFallback(
  ai: GoogleGenAI,
  contents: Parameters<GoogleGenAI['models']['generateContentStream']>[0]['contents'],
  systemInstruction: string,
  res: express.Response,
  bucket?: QuestionIntentBucket
): Promise<void> {
  const runStream = async (
    modelName: string,
    useSearchGrounding: boolean,
    useMinimalThinking: boolean
  ) => {
    const config: Record<string, unknown> = {
      systemInstruction,
      ...(useMinimalThinking && modelName === ACTIVE_GEMINI_MODEL
        ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
        : {}),
      ...(useSearchGrounding ? { tools: [{ googleSearch: {} }] } : {}),
    };

    const stream = await ai.models.generateContentStream({
      model: modelName,
      contents,
      config,
    });

    const iterator = stream[Symbol.asyncIterator]();
    let emittedAnyChunk = false;
    const webSources = new Map<string, string>();
    const filter = bucket ? createStreamingAntiRoboticFilter(bucket) : null;

    try {
      // Await first chunk BEFORE committing HTTP 200 SSE headers so invalid API keys return HTTP 401 JSON
      let step = await iterator.next();
      startSseStream(res);

      while (!step.done) {
        const chunk = step.value;
        const text = chunk.text;
        if (text) {
          emittedAnyChunk = true;
          const cleaned = filter ? filter.push(text) : text;
          if (cleaned) {
            res.write(`data: ${JSON.stringify({ text: cleaned })}\n\n`);
          }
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

      if (filter) {
        const tail = filter.flush();
        if (tail) {
          res.write(`data: ${JSON.stringify({ text: tail })}\n\n`);
        }
      }

      if (webSources.size > 0) {
        const sourceLinks = Array.from(webSources.entries())
          .slice(0, 3)
          .map(([uri, title]) => `[${title.replace(/[\[\]]/g, '')}](${uri})`)
          .join(' · ');
        res.write(`data: ${JSON.stringify({ text: `\n\n**Sources:** ${sourceLinks}` })}\n\n`);
      }
    } catch (streamErr) {
      if (!emittedAnyChunk && !res.headersSent) {
        const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
        if (useMinimalThinking && /thinking|invalid argument/i.test(msg)) {
          await runStream(modelName, useSearchGrounding, false);
          return;
        }
        if (useSearchGrounding && isSearchGroundingQuotaError(streamErr)) {
          await runStream(modelName, false, useMinimalThinking);
          return;
        }
      }
      throw streamErr;
    }
  };

  const wantSearch = shouldUseSearchGroundingForPrompt(contents);
  try {
    await runStream(ACTIVE_GEMINI_MODEL, wantSearch, true);
  } catch (err) {
    if (!res.headersSent) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/thinking|invalid argument/i.test(msg)) {
        try {
          await runStream(ACTIVE_GEMINI_MODEL, wantSearch, false);
          return;
        } catch (retryErr) {
          if (isRateLimitOrOverloadError(retryErr) && !res.headersSent) {
            await runStream(FALLBACK_GEMINI_MODEL, wantSearch, false);
            return;
          }
          throw retryErr;
        }
      }
      if (isRateLimitOrOverloadError(err)) {
        await runStream(FALLBACK_GEMINI_MODEL, wantSearch, false);
        return;
      }
      if (wantSearch && isSearchGroundingQuotaError(err)) {
        await runStream(ACTIVE_GEMINI_MODEL, false, true);
        return;
      }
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
      detectedSpokenLanguage,
      technicalIntent,
    } = (req.body ?? {}) as {
      question?: string;
      transcriptContext?: string;
      profile?: ProfilePayload;
      mode?: 'qa' | 'coding';
      followUpAction?: string;
      detectedSpokenLanguage?: string;
      technicalIntent?: string;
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
      const bucket = classifyQuestionBucket(
        question,
        technicalIntent,
        mode,
        followUpAction,
        profile?.interviewRound
      );
      const effectiveMode: 'qa' | 'coding' = bucket === 'EXPLICIT_CODING' ? 'coding' : 'qa';
      const systemInstruction = buildInterviewSystemInstruction(
        profile,
        effectiveMode,
        followUpAction,
        detectedSpokenLanguage,
        technicalIntent,
        question
      );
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
        const filter = createStreamingAntiRoboticFilter(bucket);
        startSseStream(res);
        await consumeOllamaChatReader(reader, (text) => {
          const cleaned = filter.push(text);
          if (cleaned) res.write(`data: ${JSON.stringify({ text: cleaned })}\n\n`);
        });
        const tail = filter.flush();
        if (tail) res.write(`data: ${JSON.stringify({ text: tail })}\n\n`);
      } else {
        await streamWithSearchGroundingFallback(ai!, userPrompt, systemInstruction, res, bucket);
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
        ? 'The speaker may use English, Hindi, Marathi, Hinglish (Hindi+English), or Menglish (Marathi+English).'
        : spokenLanguage === 'hi-IN'
          ? 'Primary spoken language is Hindi / Hinglish.'
          : 'Primary spoken language is Indian English with technical terminology.';

    const promptText = [
      `Analyze this audio clip from a live meeting or technical interview. ${langHint}`,
      '1. Detect the spoken language as exactly one of: English, Hindi, Marathi, Hinglish, or Menglish.',
      '2. Extract cleanQuestion: remove filler words ("uh", "um", "like", "basically", "actually", "na", "matlab", hesitations) and normalize accent artifacts into a clear, crisp question or statement.',
      'STRICT TECHNICAL RULE: ALWAYS keep all English technical, coding, data, and BI terms (e.g., Python, SQL, Django, FastAPI, Tableau, Power BI, Excel, XLOOKUP, DAX, Pandas, NumPy, React, TypeScript, API, REST, JOIN, NULL, Docker, microservice, latency, complexity) verbatim in crisp English ASCII spelling—NEVER transliterate technical names into Devanagari or Hindi script.',
      '3. Extract technicalIntent: a concise 3-10 word summary of the core technical/interview topic or question intent (e.g., "SQL DENSE_RANK window function top-N", "React useEffect cleanup & re-renders", "STAR behavioral conflict handling").',
      '4. If there is only silence, clicks, music without speech, or unintelligible background noise, return cleanQuestion as "" and technicalIntent as "".',
    ].join('\n');

    const normalizeDetectedLang = (candidate: string | undefined, text: string): string => {
      const val = (candidate ?? '').trim().toLowerCase();
      if (val === 'menglish') return 'Menglish';
      if (val === 'hinglish') return 'Hinglish';
      if (val === 'marathi') return 'Marathi';
      if (val === 'hindi') return 'Hindi';
      if (val === 'english') return 'English';
      if (/[\u0900-\u097F]/.test(text)) {
        const hasLatin = /[A-Za-z]{2,}/.test(text);
        if (spokenLanguage === 'mr-IN') return hasLatin ? 'Menglish' : 'Marathi';
        if (spokenLanguage === 'hi-IN') return hasLatin ? 'Hinglish' : 'Hindi';
        return hasLatin ? 'Hinglish' : 'Hindi';
      }
      if (spokenLanguage === 'mr-IN') return 'Menglish';
      if (spokenLanguage === 'hi-IN') return 'Hinglish';
      return 'English';
    };

    const parseTranscribeJson = (
      raw: string
    ): { detectedLanguage: string; cleanQuestion: string; technicalIntent: string } => {
      const trimmed = raw.trim();
      if (!trimmed || trimmed === '[SILENCE]') {
        return { detectedLanguage: 'English', cleanQuestion: '', technicalIntent: '' };
      }

      const sanitized = trimmed
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      try {
        const parsed = JSON.parse(sanitized) as {
          detectedLanguage?: string;
          cleanQuestion?: string;
          technicalIntent?: string;
        };
        const cleanQuestion = (parsed.cleanQuestion ?? '').trim();
        if (!cleanQuestion || cleanQuestion === '[SILENCE]' || cleanQuestion.includes('[SILENCE]')) {
          return { detectedLanguage: 'English', cleanQuestion: '', technicalIntent: '' };
        }
        return {
          detectedLanguage: normalizeDetectedLang(parsed.detectedLanguage, cleanQuestion),
          cleanQuestion,
          technicalIntent: (parsed.technicalIntent ?? '').trim(),
        };
      } catch {
        const cleanFallback = trimmed.includes('[SILENCE]') ? '' : trimmed;
        return {
          detectedLanguage: cleanFallback ? normalizeDetectedLang(undefined, cleanFallback) : 'English',
          cleanQuestion: cleanFallback,
          technicalIntent: '',
        };
      }
    };

    const transcribeStartMs = Date.now();
    // Use gemini-3.5-flash-lite with ThinkingLevel.MINIMAL; automatically fall back to gemini-3.8-flash on rate limit / overload
    const transcribeModels = [ACTIVE_GEMINI_MODEL, FALLBACK_GEMINI_MODEL];
    let lastError: unknown = null;

    for (const modelName of transcribeModels) {
      const useMinimalDefault = modelName === ACTIVE_GEMINI_MODEL;
      const attempt = async (useMinimalThinking: boolean) =>
        ai.models.generateContent({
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
          config: {
            ...(useMinimalThinking
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedLanguage: {
                  type: Type.STRING,
                  description:
                    'Spoken language detected: English, Hindi, Marathi, Hinglish, or Menglish.',
                },
                cleanQuestion: {
                  type: Type.STRING,
                  description:
                    'Cleaned spoken transcript/question with filler words removed and technical terms kept in English. Empty string if silence.',
                },
                technicalIntent: {
                  type: Type.STRING,
                  description:
                    'Short 3-10 word summary of the technical or behavioral intent. Empty string if silence.',
                },
              },
              required: ['detectedLanguage', 'cleanQuestion', 'technicalIntent'],
            },
          },
        });

      try {
        let response;
        try {
          response = await attempt(useMinimalDefault);
        } catch (firstErr) {
          const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          if (useMinimalDefault && /thinking|invalid argument/i.test(firstMsg)) {
            response = await attempt(false);
          } else {
            throw firstErr;
          }
        }

        const parsed = parseTranscribeJson(response.text ?? '');
        res.json({
          detectedLanguage: parsed.detectedLanguage,
          cleanQuestion: parsed.cleanQuestion,
          technicalIntent: parsed.technicalIntent,
          text: parsed.cleanQuestion,
          model: modelName,
          latencyMs: Date.now() - transcribeStartMs,
        });
        return;
      } catch (err) {
        lastError = err;
        if (isInvalidGeminiKeyError(err)) {
          res.status(getGeminiErrorHttpStatus(err)).json({ error: formatGeminiError(err) });
          return;
        }
        // On rate limit (429/RESOURCE_EXHAUSTED), temporary overload (503), or model error, continue to FALLBACK_GEMINI_MODEL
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
      const openAskBackStream = async (modelName: string, useMinimalThinking: boolean) =>
        ai.models.generateContentStream({
          model: modelName,
          contents: userPrompt,
          config: {
            systemInstruction,
            ...(useMinimalThinking && modelName === ACTIVE_GEMINI_MODEL
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
              : {}),
          },
        });

      let stream;
      try {
        stream = await openAskBackStream(ACTIVE_GEMINI_MODEL, true);
      } catch (firstErr) {
        const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        if (/thinking|invalid argument/i.test(firstMsg)) {
          try {
            stream = await openAskBackStream(ACTIVE_GEMINI_MODEL, false);
          } catch (retryErr) {
            if (isRateLimitOrOverloadError(retryErr)) {
              stream = await openAskBackStream(FALLBACK_GEMINI_MODEL, false);
            } else {
              throw retryErr;
            }
          }
        } else if (isRateLimitOrOverloadError(firstErr)) {
          stream = await openAskBackStream(FALLBACK_GEMINI_MODEL, false);
        } else {
          throw firstErr;
        }
      }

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
      const summaryContents = [
        `Role: ${role} (${category}) at ${company}`,
        qaDigest ? `Session Q&A:\n${qaDigest}` : '',
        transcriptDigest ? `Transcript:\n${transcriptDigest}` : '',
        'Return TWO clean Markdown sections separated strictly by the exact marker "---KEY_TERMS---":\n1. Before "---KEY_TERMS---": 3-4 concise bullet points summarizing the main themes, difficulty areas, and strengths covered in this interview session.\n2. After "---KEY_TERMS---": 5-8 bullet points listing the most important technical terms, formulas, algorithms, SQL/BI concepts, or tools from this session with a crisp 1-line review takeaway for each (format: `- **Term**: 1-line review note`).\nDo not include top-level headings.',
      ]
        .filter(Boolean)
        .join('\n\n');

      let response;
      try {
        response = await ai.models.generateContent({
          model: ACTIVE_GEMINI_MODEL,
          contents: summaryContents,
          config: { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
        });
      } catch (firstErr) {
        if (!isRateLimitOrOverloadError(firstErr)) throw firstErr;
        response = await ai.models.generateContent({
          model: FALLBACK_GEMINI_MODEL,
          contents: summaryContents,
        });
      }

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
          '{"matchScore": 0-100 integer, "scoreSummary": "1 concise sentence", "verifiedStrengths": ["string", "string", "string"], "skillGaps": [{"area": "string", "probeReason": "string"}], "predictedQuestions": [{"question": "string", "readyAnswer": "string"}]}',
          'Provide exactly 3 items in verifiedStrengths, 3 items in skillGaps, and 3 items in predictedQuestions.',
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
        const fitSchema = {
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
            verifiedStrengths: {
              type: Type.ARRAY,
              description: 'Top 3 concrete, verified strengths matching both the resume and target JD.',
              items: { type: Type.STRING },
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
          required: [
            'matchScore',
            'scoreSummary',
            'verifiedStrengths',
            'skillGaps',
            'predictedQuestions',
          ],
        };

        let response;
        try {
          response = await ai!.models.generateContent({
            model: ACTIVE_GEMINI_MODEL,
            contents: prompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              responseMimeType: 'application/json',
              responseSchema: fitSchema,
            },
          });
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          if (/thinking|invalid argument/i.test(msg)) {
            response = await ai!.models.generateContent({
              model: ACTIVE_GEMINI_MODEL,
              contents: prompt,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema: fitSchema,
              },
            });
          } else if (isRateLimitOrOverloadError(firstErr)) {
            response = await ai!.models.generateContent({
              model: FALLBACK_GEMINI_MODEL,
              contents: prompt,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema: fitSchema,
              },
            });
          } else {
            throw firstErr;
          }
        }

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
        verifiedStrengths?: string[];
        skillGaps?: Array<{ area?: string; probeReason?: string }>;
        predictedQuestions?: Array<{ question?: string; readyAnswer?: string }>;
      };

      const matchScore = Math.max(0, Math.min(100, Math.round(Number(parsed.matchScore) || 0)));
      const scoreSummary = (parsed.scoreSummary ?? '').trim() || 'Fit analysis complete.';
      const verifiedStrengths = Array.isArray(parsed.verifiedStrengths)
        ? parsed.verifiedStrengths
            .map((s) => (typeof s === 'string' ? s.trim() : ''))
            .filter(Boolean)
            .slice(0, 3)
        : [];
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
          verifiedStrengths,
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

  return await new Promise<http.Server>((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once('error', onError);
    server.listen(PORT, HOST, () => {
      server.off('error', onError);
      console.log(`Gravix-Pulse server listening on http://${HOST}:${PORT}`);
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
