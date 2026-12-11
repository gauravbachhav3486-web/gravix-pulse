import type { AnswerCard, CopilotProfile, FollowUpAction, TranscriptEntry } from '../types/copilot';
import { loadCustomApiKey } from './storage';

function buildApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const customKey = loadCustomApiKey().trim();
  if (customKey) {
    headers['x-gemini-api-key'] = customKey;
  }
  return headers;
}

interface StreamCallbacks {
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

async function consumeSseStream(response: Response, callbacks: StreamCallbacks): Promise<void> {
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
    callbacks.onError(err instanceof Error ? err.message : 'Stream interrupted');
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
  const response = await fetch('/api/ai/answer', {
    method: 'POST',
    headers: buildApiHeaders(),
    body: JSON.stringify({
      question: params.question,
      transcriptContext: params.transcriptContext,
      profile: params.profile,
      mode: params.mode,
      followUpAction: params.followUpAction,
    }),
    signal: params.signal,
  });

  await consumeSseStream(response, callbacks);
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
  const response = await fetch('/api/ai/analyze-screen', {
    method: 'POST',
    headers: buildApiHeaders(),
    body: JSON.stringify({
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      transcriptContext: params.transcriptContext,
      profile: params.profile,
      prompt: params.prompt,
    }),
    signal: params.signal,
  });

  await consumeSseStream(response, callbacks);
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
  const response = await fetch('/api/ai/ask-back', {
    method: 'POST',
    headers: buildApiHeaders(),
    body: JSON.stringify({
      transcriptContext: params.transcriptContext,
      recentTopics: params.recentTopics,
      profile: params.profile,
    }),
    signal: params.signal,
  });

  await consumeSseStream(response, callbacks);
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
    '# Gravix Pulse — Interview Session Notes',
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

