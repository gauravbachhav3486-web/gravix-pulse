import type {
  AnswerCard,
  CopilotProfile,
  FitAnalysisResult,
  FollowUpAction,
  TranscriptEntry,
} from '../types/copilot';
import { buildFitAnalysisPrompts, buildInterviewSystemInstruction } from './promptBuilder';
import { loadCustomApiKey, loadProfile } from './storage';

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const DEFAULT_OLLAMA_MODEL = 'qwen2.5-coder:7b';

function parseSafeClientOllamaUrl(rawUrl?: string): string {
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

function buildApiHeaders(profileOverride?: Partial<CopilotProfile>): Record<string, string> {
  const saved = loadProfile();
  const aiProvider = profileOverride?.aiProvider ?? saved.aiProvider ?? 'gemini';
  const ollamaModel = (profileOverride?.ollamaModel ?? saved.ollamaModel ?? DEFAULT_OLLAMA_MODEL).trim();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-ai-provider': aiProvider === 'ollama' ? 'ollama' : 'gemini',
    'x-ollama-model': ollamaModel || DEFAULT_OLLAMA_MODEL,
  };
  const customKey = loadCustomApiKey().trim();
  if (customKey) {
    headers['x-gemini-api-key'] = customKey;
  }
  return headers;
}

export interface StreamCallbacks {
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
  onCancel?: () => void;
}

async function consumeSseStream(
  response: Response,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  if (!response.ok || !response.body) {
    let errText = `Request failed (${response.status})`;
    try {
      const json = (await response.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // Keep default status error
    }
    callbacks.onError(errText);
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
            callbacks.onError(payload.error);
            return;
          }
          if (payload.text) {
            callbacks.onChunk(payload.text);
          }
          if (payload.done) {
            callbacks.onDone();
            return;
          }
        } catch {
          // Skip malformed SSE line
        }
      }
    }
    callbacks.onDone();
  } catch (err) {
    if (isAbortException(err, signal)) {
      callbacks.onCancel?.();
      return;
    }
    callbacks.onError(err instanceof Error ? err.message : 'Stream interrupted');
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
      // ignore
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

export async function streamAnswer(
  params: {
    question: string;
    transcriptContext: string;
    profile: CopilotProfile;
    mode: 'qa' | 'coding';
    followUpAction?: FollowUpAction;
    signal?: AbortSignal;
  },
  callbacks: StreamCallbacks
): Promise<void> {
  if (params.profile.aiProvider === 'ollama') {
    let safeOllamaUrl: string;
    try {
      safeOllamaUrl = parseSafeClientOllamaUrl(params.profile.ollamaBaseUrl);
    } catch (err) {
      callbacks.onError(err instanceof Error ? err.message : 'Invalid Ollama URL.');
      return;
    }

    const model = params.profile.ollamaModel?.trim() || DEFAULT_OLLAMA_MODEL;
    const systemInstruction = buildInterviewSystemInstruction(
      params.profile,
      params.mode,
      params.followUpAction
    );
    const userPrompt = [
      params.transcriptContext ? `Recent live transcript:\n${params.transcriptContext}` : '',
      params.question
        ? `Target question / prompt to answer:\n${params.question}`
        : 'Answer the latest question from the transcript.',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const response = await fetch(`${safeOllamaUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: true,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: params.signal,
      });
      await consumeDirectOllamaStream(response, safeOllamaUrl, model, callbacks, params.signal);
    } catch (err) {
      if (isAbortException(err, params.signal)) {
        callbacks.onCancel?.();
        return;
      }
      const msg = err instanceof Error ? err.message : 'Network error';
      callbacks.onError(
        `Could not reach local Ollama at ${safeOllamaUrl}: ${msg}. Ensure "ollama serve" is running.`
      );
    }
    return;
  }

  try {
    const response = await fetch('/api/ai/answer', {
      method: 'POST',
      headers: buildApiHeaders(params.profile),
      body: JSON.stringify({
        question: params.question,
        transcriptContext: params.transcriptContext,
        profile: params.profile,
        mode: params.mode,
        followUpAction: params.followUpAction,
      }),
      signal: params.signal,
    });

    await consumeSseStream(response, callbacks, params.signal);
  } catch (err) {
    if (isAbortException(err, params.signal)) {
      callbacks.onCancel?.();
      return;
    }
    callbacks.onError(err instanceof Error ? err.message : 'Failed to connect to AI service.');
  }
}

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
  try {
    const response = await fetch('/api/ai/analyze-screen', {
      method: 'POST',
      headers: buildApiHeaders(params.profile),
      body: JSON.stringify({
        imageBase64: params.imageBase64,
        mimeType: params.mimeType,
        transcriptContext: params.transcriptContext,
        profile: params.profile,
        prompt: params.prompt,
      }),
      signal: params.signal,
    });

    await consumeSseStream(response, callbacks, params.signal);
  } catch (err) {
    if (isAbortException(err, params.signal)) {
      callbacks.onCancel?.();
      return;
    }
    callbacks.onError(err instanceof Error ? err.message : 'Failed to analyze screen capture.');
  }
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
  try {
    const response = await fetch('/api/ai/ask-back', {
      method: 'POST',
      headers: buildApiHeaders(params.profile),
      body: JSON.stringify({
        transcriptContext: params.transcriptContext,
        recentTopics: params.recentTopics,
        profile: params.profile,
      }),
      signal: params.signal,
    });

    await consumeSseStream(response, callbacks, params.signal);
  } catch (err) {
    if (isAbortException(err, params.signal)) {
      callbacks.onCancel?.();
      return;
    }
    callbacks.onError(err instanceof Error ? err.message : 'Failed to generate follow-up questions.');
  }
}

export async function transcribeAudioChunk(
  audioBase64: string,
  mimeType: string,
  spokenLanguage?: string
): Promise<string> {
  const response = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: buildApiHeaders(),
    body: JSON.stringify({ audioBase64, mimeType, spokenLanguage }),
  });

  const data = (await response.json()) as { text?: string; error?: string };
  if (!response.ok) {
    throw new Error(data.error || 'Transcription failed');
  }
  return data.text || '';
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
}): Promise<FitAnalysisResult> {
  if (params.aiProvider === 'ollama') {
    const safeOllamaUrl = parseSafeClientOllamaUrl(params.ollamaBaseUrl);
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
      '{"matchScore": 0-100 integer, "scoreSummary": "1 concise sentence", "skillGaps": [{"area": "string", "probeReason": "string"}], "predictedQuestions": [{"question": "string", "readyAnswer": "string"}]}',
      'Provide exactly 3 items in skillGaps and exactly 3 items in predictedQuestions.',
    ].join('\n');

    const response = await fetch(`${safeOllamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        messages: [
          { role: 'system', content: `${systemInstruction}\n\n${jsonSchemaReminder}` },
          { role: 'user', content: prompt },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`Local Ollama error (${response.status}) at ${safeOllamaUrl} for model "${model}".`);
    }

    const payload = (await response.json()) as { message?: { content?: string }; response?: string };
    const rawText = (payload.message?.content ?? payload.response ?? '').trim();
    const sanitizedJson = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(sanitizedJson) as Partial<FitAnalysisResult>;
    return {
      matchScore: Math.max(0, Math.min(100, Math.round(Number(parsed.matchScore) || 0))),
      scoreSummary: (parsed.scoreSummary ?? '').trim() || 'Fit analysis complete.',
      skillGaps: Array.isArray(parsed.skillGaps) ? parsed.skillGaps.slice(0, 3) : [],
      predictedQuestions: Array.isArray(parsed.predictedQuestions)
        ? parsed.predictedQuestions.slice(0, 3)
        : [],
    };
  }

  const response = await fetch('/api/ai/analyze-fit', {
    method: 'POST',
    headers: buildApiHeaders(params),
    body: JSON.stringify(params),
  });

  const data = (await response.json()) as {
    ok?: boolean;
    analysis?: FitAnalysisResult;
    error?: string;
  };

  if (!response.ok || !data.analysis) {
    throw new Error(data.error || 'Could not analyze Resume vs. Job Description fit.');
  }

  return data.analysis;
}

export async function fetchOllamaInstalledModels(baseUrl: string): Promise<string[]> {
  const safeUrl = parseSafeClientOllamaUrl(baseUrl);

  let directRes: Response;
  try {
    directRes = await fetch(`${safeUrl}/api/tags`, { method: 'GET' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new Error(
      `Could not connect to local Ollama at ${safeUrl} (${msg}). Ensure Ollama is running ("ollama serve") and allow browser origin if needed.`
    );
  }

  if (!directRes.ok) {
    throw new Error(`Local Ollama returned HTTP ${directRes.status} at ${safeUrl}/api/tags.`);
  }

  const json = (await directRes.json()) as { models?: Array<{ name?: string; model?: string }> };
  if (!Array.isArray(json.models)) return [];
  const names = json.models.map((m) => (m.name || m.model || '').trim()).filter(Boolean);
  return Array.from(new Set(names));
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
  const matched = candidates.filter((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(corpus));
  if (matched.length === 0) {
    return '- Review the core concepts, edge cases, and complexity trade-offs from the Q&A log below.';
  }
  return matched.map((term) => `- **${term}**: Review implementation details and interview talking points covered in this session.`).join('\n');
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
          .map((entry) => `- **[${entry.timestamp}] ${entry.speaker === 'interviewer' ? 'Interviewer' : 'Candidate'}** (${entry.source}): ${entry.text}`)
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

