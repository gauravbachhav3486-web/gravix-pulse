import type { Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONTENT_SECURITY_POLICY,
  MISSING_API_KEY_ERROR,
  parseSafeOllamaBaseUrl,
  requireGeminiApiKey,
  resolveGeminiApiKey,
} from '../server/middleware/security';

describe('security middleware — Ollama SSRF allowlist', () => {
  it('allows only http://localhost:11434 and http://127.0.0.1:11434', () => {
    expect(parseSafeOllamaBaseUrl()).toBe('http://localhost:11434');
    expect(parseSafeOllamaBaseUrl('http://localhost:11434')).toBe('http://localhost:11434');
    expect(parseSafeOllamaBaseUrl('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434');
  });

  it.each([
    'http://169.254.169.254/latest/meta-data',
    'http://evil.example.com:11434',
    'https://localhost:11434',
    'http://localhost:8080',
    'http://user:pass@localhost:11434',
    'http://localhost:11434/api/chat',
    'http://localhost:11434?redirect=evil',
    'http://localhost:11434#fragment',
    'file:///etc/passwd',
    'not-a-valid-url',
  ])('blocks disallowed or SSRF URL: %s', (badUrl) => {
    expect(() => parseSafeOllamaBaseUrl(badUrl)).toThrow(/Ollama|Disallowed|Invalid/i);
  });
});

describe('security middleware — requireGeminiApiKey', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalApiKey = process.env.API_KEY;

  afterEach(() => {
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    if (originalApiKey === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = originalApiKey;
  });

  function createMockRes() {
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    return {
      res: { status, json } as unknown as Response,
      status,
      json,
    };
  }

  it('returns HTTP 401 JSON when neither header nor env API key is set', () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.API_KEY;

    const req = { headers: {} } as Request;
    const { res, status, json } = createMockRes();
    const next = vi.fn();

    requireGeminiApiKey(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith({ error: MISSING_API_KEY_ERROR });
  });

  it('calls next() when x-gemini-api-key header is provided', () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.API_KEY;

    const req = { headers: { 'x-gemini-api-key': 'test-key-123' } } as unknown as Request;
    const { res, status } = createMockRes();
    const next = vi.fn();

    requireGeminiApiKey(req, res, next);

    expect(status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('extracts first non-empty key when comma-separated keys are passed', () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.API_KEY;

    const resolved = resolveGeminiApiKey({
      headers: { 'x-gemini-api-key': ' , key-alpha , key-beta ' },
    });
    expect(resolved).toEqual({ apiKey: 'key-alpha', keySource: 'custom-header' });
  });

  it('calls next() when GEMINI_API_KEY env var is set', () => {
    process.env.GEMINI_API_KEY = 'env-key-456';
    delete process.env.API_KEY;

    const req = { headers: {} } as Request;
    const { res, status } = createMockRes();
    const next = vi.fn();

    requireGeminiApiKey(req, res, next);

    expect(status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('security middleware — preview iframe & zero-quota cloud CSP', () => {
  it('allows framing from AI Studio, *.run.app, and Chrome extension side panel', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain('https://aistudio.google.com');
    expect(CONTENT_SECURITY_POLICY).toContain('https://*.run.app');
    expect(CONTENT_SECURITY_POLICY).toContain('chrome-extension:');
  });

  it('allows client-side SSE connections to Groq Cloud and OpenRouter', () => {
    expect(CONTENT_SECURITY_POLICY).toContain('https://api.groq.com');
    expect(CONTENT_SECURITY_POLICY).toContain('https://openrouter.ai');
  });

  it('allows on-device Whisper WebGPU/WASM workers and Hugging Face model caching', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("'wasm-unsafe-eval'");
    expect(CONTENT_SECURITY_POLICY).toContain("worker-src 'self' blob:");
    expect(CONTENT_SECURITY_POLICY).toContain('https://huggingface.co');
    expect(CONTENT_SECURITY_POLICY).toContain('https://cdn.jsdelivr.net');
  });
});
