import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveWebSpeechLang } from '../src/core/audioPipeline';
import {
  getActiveProviderKey,
  GROQ_CHAT_COMPLETIONS_URL,
  OPENROUTER_CHAT_COMPLETIONS_URL,
  resetProviderKeyRotation,
  streamAnswer,
} from '../src/services/aiRouter';
import {
  DEFAULT_PROFILE,
  parseApiKeyList,
  saveCustomApiKey,
  saveGroqApiKey,
  saveOpenRouterApiKey,
} from '../src/utils/storage';

function createStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

function makeSseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('zero-quota SpeechRecognition language mapping', () => {
  it('maps Marathi, Hindi, and English locales cleanly', () => {
    expect(resolveWebSpeechLang('mr-IN')).toBe('mr-IN');
    expect(resolveWebSpeechLang('hi-IN')).toBe('hi-IN');
    expect(resolveWebSpeechLang('en-IN')).toBe('en-IN');
    expect(resolveWebSpeechLang('auto')).toBe('en-IN');
  });
});

describe('multi-key parsing & 429 auto-rotation across Groq, OpenRouter, and Gemini', () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const storage = createStorageMock();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
    });
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        value: {
          location: { protocol: 'https:', origin: 'https://gravix-pulse.local' },
          dispatchEvent: vi.fn(),
        },
        configurable: true,
      });
    }
    resetProviderKeyRotation();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
    });
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
      });
    }
    vi.restoreAllMocks();
  });

  it('parses comma and newline separated API keys and deduplicates entries', () => {
    expect(parseApiKeyList(' key1 , key2,\nkey1, , key3 ')).toEqual(['key1', 'key2', 'key3']);
    expect(parseApiKeyList('')).toEqual([]);
  });

  it('streams Groq OpenAI-compatible SSE directly and auto-rotates on 429', async () => {
    saveGroqApiKey('gsk_first_quota_hit, gsk_second_healthy');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"• Built REST APIs "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"with FastAPI."}}]}\n\n',
          'data: [DONE]\n\n',
        ])
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    let output = '';
    let doneCalled = false;
    let errMessage = '';

    await streamAnswer(
      {
        question: 'Tell me about your backend architecture.',
        transcriptContext: '',
        profile: { ...DEFAULT_PROFILE, aiProvider: 'groq', groqModel: 'llama-3.3-70b-versatile' },
        mode: 'qa',
      },
      {
        onChunk: (c) => {
          output += c;
        },
        onDone: () => {
          doneCalled = true;
        },
        onError: (e) => {
          errMessage = e;
        },
      }
    );

    expect(errMessage).toBe('');
    expect(doneCalled).toBe(true);
    expect(output).toContain('Built REST APIs with FastAPI.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(GROQ_CHAT_COMPLETIONS_URL);
    expect(
      (fetchMock.mock.calls[0][1]?.headers as Record<string, string>).Authorization
    ).toBe('Bearer gsk_first_quota_hit');
    expect(
      (fetchMock.mock.calls[1][1]?.headers as Record<string, string>).Authorization
    ).toBe('Bearer gsk_second_healthy');
    expect(getActiveProviderKey('groq')).toBe('gsk_second_healthy');
  });

  it('streams OpenRouter free model SSE directly with required headers and rotates on 429', async () => {
    saveOpenRouterApiKey('sk-or-key1, sk-or-key2');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: '429 Too Many Requests' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"• Use indexed joins."}}]}\n\n',
          'data: [DONE]\n\n',
        ])
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    let output = '';
    let doneCalled = false;

    await streamAnswer(
      {
        question: 'How do you optimize SQL joins?',
        transcriptContext: '',
        profile: {
          ...DEFAULT_PROFILE,
          aiProvider: 'openrouter',
          openRouterModel: 'meta-llama/llama-3.3-70b-instruct:free',
        },
        mode: 'qa',
      },
      {
        onChunk: (c) => {
          output += c;
        },
        onDone: () => {
          doneCalled = true;
        },
        onError: vi.fn(),
      }
    );

    expect(doneCalled).toBe(true);
    expect(output).toContain('Use indexed joins.');
    expect(fetchMock.mock.calls[0][0]).toBe(OPENROUTER_CHAT_COMPLETIONS_URL);
    const secondHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(secondHeaders.Authorization).toBe('Bearer sk-or-key2');
    expect(secondHeaders['X-Title']).toBe('Gravix-Pulse');
  });

  it('rotates Gemini API keys automatically when /api/ai/answer returns HTTP 429', async () => {
    saveCustomApiKey('AIza_first_exhausted, AIza_second_fresh');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Quota exceeded (429)' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        makeSseResponse([
          'data: {"text":"• Explain indexing trade-offs."}\n\n',
          'data: {"done":true}\n\n',
        ])
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    let output = '';
    let doneCalled = false;

    await streamAnswer(
      {
        question: 'Explain database indexing.',
        transcriptContext: '',
        profile: { ...DEFAULT_PROFILE, aiProvider: 'gemini' },
        mode: 'qa',
      },
      {
        onChunk: (c) => {
          output += c;
        },
        onDone: () => {
          doneCalled = true;
        },
        onError: vi.fn(),
      }
    );

    expect(doneCalled).toBe(true);
    expect(output).toContain('Explain indexing trade-offs.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      (fetchMock.mock.calls[0][1]?.headers as Record<string, string>)['x-gemini-api-key']
    ).toBe('AIza_first_exhausted');
    expect(
      (fetchMock.mock.calls[1][1]?.headers as Record<string, string>)['x-gemini-api-key']
    ).toBe('AIza_second_fresh');
  });
});
