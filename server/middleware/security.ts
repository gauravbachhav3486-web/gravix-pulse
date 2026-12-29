import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
export const DEFAULT_OLLAMA_MODEL = 'qwen2.5-coder:7b';

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' blob: ws: wss: https://generativelanguage.googleapis.com https://api.groq.com https://openrouter.ai https://huggingface.co https://*.huggingface.co https://hf.co https://*.hf.co https://cas-bridge.xethub.hf.co https://cdn.jsdelivr.net http://localhost:11434 http://127.0.0.1:11434",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self' https://aistudio.google.com https://makersuite.google.com https://*.run.app chrome-extension:",
].join('; ');

export const MISSING_API_KEY_ERROR =
  'Missing Gemini API Key. Please open Settings (⚙️) and paste your free Google AI Studio API key.';

export class MissingApiKeyError extends Error {
  constructor() {
    super(MISSING_API_KEY_ERROR);
    this.name = 'MissingApiKeyError';
  }
}

export function resolveGeminiApiKey(req: Pick<Request, 'headers'>): {
  apiKey: string;
  keySource: 'custom-header' | 'server-env' | 'none';
} {
  const headerVal = req.headers['x-gemini-api-key'];
  const rawCustom = (Array.isArray(headerVal) ? headerVal[0] : headerVal)?.trim();
  const customKey = rawCustom
    ?.split(',')
    .map((k) => k.trim())
    .find(Boolean);
  if (customKey) {
    return { apiKey: customKey, keySource: 'custom-header' };
  }
  const rawEnv = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  const envKey = rawEnv
    .split(',')
    .map((k) => k.trim())
    .find(Boolean);
  if (envKey) {
    return { apiKey: envKey, keySource: 'server-env' };
  }
  return { apiKey: '', keySource: 'none' };
}

/**
 * Express middleware enforcing a valid Gemini API key header or server environment variable.
 * Responds with HTTP 401 JSON when missing.
 */
export function requireGeminiApiKey(req: Request, res: Response, next: NextFunction): void {
  const { apiKey } = resolveGeminiApiKey(req);
  if (!apiKey) {
    res.status(401).json({ error: MISSING_API_KEY_ERROR });
    return;
  }
  next();
}

/**
 * Strict SSRF allowlist for Local Ollama endpoints.
 * Permits ONLY http://localhost:11434 or http://127.0.0.1:11434 with no credentials, path, query, or hash.
 */
export function parseSafeOllamaBaseUrl(rawUrl?: string): string {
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
    parsed.protocol !== 'http:' ||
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
