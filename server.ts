import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const ACTIVE_GEMINI_MODEL = 'gemini-3.5-flash-lite';

// Shared default Gemini client initialized at module scope
const defaultAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function getGeminiClient(req: express.Request): GoogleGenAI {
  const customKey = req.header('x-gemini-api-key')?.trim();
  if (customKey) {
    return new GoogleGenAI({
      apiKey: customKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return defaultAi;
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
  status: 'streaming' | 'complete' | 'error';
  createdAt: string;
  hasImage?: boolean;
}

interface RoomClient {
  ws: WebSocket;
  role: 'desktop' | 'companion';
}

interface RoomState {
  id: string;
  transcript: TranscriptItem[];
  answers: AnswerItem[];
  clients: Set<RoomClient>;
  updatedAt: number;
}

const rooms = new Map<string, RoomState>();

function getOrCreateRoom(roomId: string): RoomState {
  const cleanId = roomId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'DEFAULT';
  let room = rooms.get(cleanId);
  if (!room) {
    room = {
      id: cleanId,
      transcript: [],
      answers: [],
      clients: new Set(),
      updatedAt: Date.now(),
    };
    rooms.set(cleanId, room);
  }
  room.updatedAt = Date.now();
  return room;
}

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

interface ProfilePayload {
  targetRoleCategory?: string;
  targetRole?: string;
  company?: string;
  resumeSummary?: string;
  referenceDocs?: string;
  preferredLanguage?: string;
  responseStyle?: string;
  spokenLanguage?: string;
  responseLanguage?: string;
}

function buildRoleFormattingDirective(
  category: string,
  lang: string,
  mode: string
): string {
  if (category === 'data-analyst') {
    return [
      'ROLE SPECIALIZATION (Data Analyst — Excel, SQL, BI):',
      '- Output exact, ready-to-paste Excel formulas (XLOOKUP, INDEX/MATCH, SUMIFS, Pivot logic), SQL queries (window functions like ROW_NUMBER/RANK/LAG, CTEs, joins), or Power BI DAX measures matching the question.',
      '- Explain the formula or query logic in exactly 2 short, crisp bullet points.',
      '- Explicitly highlight critical data edge cases (NULL handling/COALESCE, duplicate rows, many-to-many join inflation, division-by-zero / IFERROR).',
      '- Mention relevant business KPI impact concisely.',
    ].join('\n');
  }

  if (category === 'data-scientist') {
    return [
      'ROLE SPECIALIZATION (Data Scientist / ML Engineer):',
      `- Provide clean, runnable ${lang === 'R' ? 'R' : 'Python (Pandas / NumPy / Scikit-Learn)'} code snippets for data manipulation, feature engineering, or model training.`,
      '- Include clear statistical reasoning (assumptions, distributions, bias-variance trade-off, cross-validation, and metric choice such as ROC-AUC, PR-AUC, F1, or RMSE).',
      '- Highlight practical ML edge cases (data leakage, class imbalance, multicollinearity) and concrete business impact.',
    ].join('\n');
  }

  if (category === 'python-fullstack') {
    return [
      'ROLE SPECIALIZATION (Python Full-Stack Developer):',
      `- Provide clean, runnable ${lang} code (or Python Django/FastAPI + React/JS/SQL as appropriate for the prompt).`,
      '- Include Big-O time/space complexity for algorithmic steps or query/API latency considerations.',
      '- Summarize concise architectural trade-offs (async vs sync I/O, N+1 query prevention, REST schema validation, caching, frontend state sync) and key edge cases.',
    ].join('\n');
  }

  if (category === 'sde-dsa') {
    return [
      'ROLE SPECIALIZATION (Software Engineer — SDE / DSA):',
      mode === 'coding' || mode === 'screen-vision'
        ? `Organize your response cleanly with:\n1. **Core Approach** (2-3 crisp bullets you can say aloud)\n2. **Complexity** (Time and Space Big-O)\n3. **Optimal ${lang} Solution** (clean, modular, bug-free fenced code block)\n4. **Edge Cases & Trade-Offs** (brief bullets covering boundary inputs and scaling)`
        : `- Provide clean, modular code in ${lang}, explicit Big-O complexity, and concise system design / architectural trade-offs.`,
    ].join('\n');
  }

  return [
    'ROLE SPECIALIZATION (General / Custom Role):',
    `- Dynamically tailor every talking point, code/query snippet (in ${lang} when technical), and trade-off directly to the candidate's target role and pasted job description/resume context.`,
    mode === 'coding' || mode === 'screen-vision'
      ? `For technical or analytical screen captures, provide:\n1. **Core Approach** (2-3 crisp bullets)\n2. **Optimal Solution / Formula** (in ${lang})\n3. **Edge Cases & Impact** (brief bullets)`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildInterviewSystemInstruction(
  profile: ProfilePayload | undefined,
  mode: string,
  followUpAction?: string
): string {
  const category = profile?.targetRoleCategory?.trim() || 'sde-dsa';
  const role = profile?.targetRole?.trim() || 'Software Engineer';
  const company = profile?.company?.trim() || 'Tech Company';
  const lang = profile?.preferredLanguage?.trim() || 'JavaScript / TypeScript';
  const style = profile?.responseStyle?.trim() || 'concise-bullets';
  const resume = profile?.resumeSummary?.trim() || '';
  const referenceDocs = profile?.referenceDocs?.trim() || '';
  const spokenLanguage = profile?.spokenLanguage?.trim() || 'auto';
  const responseLanguage =
    profile?.responseLanguage === 'Marathi'
      ? 'Marathi'
      : profile?.responseLanguage === 'Hinglish'
        ? 'Hinglish'
        : 'English';

  const styleGuide =
    style === 'star-behavioral'
      ? 'Structure behavioral proof using Situation, Task, Action, and Measurable Result in natural first-person speaking points.'
      : style === 'deep-technical'
        ? 'Include sharp technical depth, Big-O/architecture trade-offs, and production edge cases.'
        : 'Keep every sentence crisp, scannable, and immediately speakable in a live interview without filler intros.';

  const languageGuide =
    responseLanguage === 'Marathi'
      ? 'RESPONSE LANGUAGE (Marathi - मराठी): Write all conversational explanations, transitions, and crisp bullet points in natural Marathi (Devanagari मराठी script). STRICT TECHNICAL TERMS RULE: ALWAYS keep all programming keywords (e.g. def, class, async, await, return, SELECT, FROM, JOIN, DENSE_RANK), SQL queries, Excel/DAX formulas (=XLOOKUP, INDEX/MATCH, SUMIFS), tool/library names (Python, SQL, Django, FastAPI, Tableau, Power BI, Excel, Pandas, NumPy, React, Docker), Big-O notation (O(n log n)), and technical terms (API, REST, ORM, caching, latency, NULL, schema, endpoint, pipeline) in crisp English ASCII spelling—NEVER translate or transliterate technical terms into Marathi or Devanagari (never write पायथन, एसक्यूएल, टॅब्लो, एक्सेल). Keep code blocks and formulas in exact runnable syntax.'
      : responseLanguage === 'Hinglish'
        ? 'RESPONSE LANGUAGE (Hinglish): Write all conversational explanations and bullet points in natural, fluent Hinglish (conversational Hindi written in Roman script). STRICT TECHNICAL TERMS RULE: ALWAYS keep all programming keywords (e.g. def, class, async, return, SELECT, JOIN, GROUP BY), SQL queries, Excel/DAX formulas (=XLOOKUP, INDEX/MATCH, SUMIFS), tool/library names (Python, SQL, Django, FastAPI, Tableau, Power BI, Excel, Pandas, React, Docker), Big-O complexity, and technical terms (API, REST, caching, latency, NULL, schema, pipeline) in crisp English spelling. Keep code blocks and formulas in exact runnable syntax.'
        : 'RESPONSE LANGUAGE (English): Write all explanatory text and bullet points in clear, concise English.';

  const multilingualComprehensionGuide = `MULTILINGUAL INPUT UNDERSTANDING (Active spoken setting: ${spokenLanguage}): The live interview transcript or question may be spoken in Marathi (Devanagari मराठी or Romanized Marathi), Hindi, Hinglish, or Indian English, often code-switching between regional phrasing and English technical terms. Understand Marathi, Hindi, and code-mixed questions completely without confusion, and always respond in ${responseLanguage} while keeping all technical terms, SQL, Excel formulas, and code keywords in English.`;

  const groundingPriorityRule = [
    'GROUNDING & REFERENCE VAULT PRIORITY (STRICT):',
    'Always prioritize facts, numbers, and examples from the user\'s referenceDocs and resumeSummary first before generating generic answers.',
    'Whenever the interviewer asks about company-specific details, latest frameworks, recent releases, or current market salary bands, use live Google Search grounding to cross-check real-time web facts so the answer is verified and accurate.',
    referenceDocs ? `User Reference Answer Vault (referenceDocs — projects, cheat sheets, JD):\n${referenceDocs}` : '',
    resume ? `User Resume Highlights (resumeSummary):\n${resume}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const salaryStipendEstimatorDirective = [
    'SALARY & STIPEND ESTIMATOR & NEGOTIATION GUIDELINES (STRICT):',
    'When the interviewer asks about compensation, stipend, salary expectations, or budget, dynamically scale the estimate based on company scale, job description details, and role tier:',
    '- **Tier-1 / MNC / Funded Unicorn Startup:** Estimate ₹30,000 – ₹60,000+ / month for internships (and ₹8 – ₹15+ LPA for full-time SDE/Data roles).',
    '- **Mid-Size / Growth Tech Company:** Estimate ₹15,000 – ₹30,000 / month for internships (and ₹4.5 – ₹8 LPA for full-time).',
    '- **Early-Stage Startup / Local Firm:** Estimate ₹8,000 – ₹15,000 / month for internships.',
    '- **Baseline Anchoring:** If the user or interviewer mentions a specific baseline (e.g. "30k+"), anchor the negotiation slightly above the midpoint while emphasizing the candidate\'s rare dual skill set (Python Full-Stack + Data Analytics).',
    '- **Confident High-Value Negotiation Script:** Provide a 2-sentence script that avoids giving a low number first, asks for the role\'s budgeted band, and justifies top-of-band pay using Gravix Tech, BCG, and Deloitte credentials.',
  ].join('\n');

  const structuredLayoutGuide = followUpAction
    ? ''
    : [
        'STRUCTURED ANSWER LAYOUT (MANDATORY):',
        'Format every response cleanly using these exact sections so the candidate can read and speak effortlessly:',
        '- **Direct Answer:** 1–2 crisp lines to speak immediately.',
        '- **Key Proof / Example:** 2–3 short bullet points grounded in the user\'s Reference Vault (`referenceDocs` / `resumeSummary`) or verified live search facts.',
        `- **Code / Formula Block:** Include a clean, runnable fenced code block (or SQL query / Excel-DAX formula in ${lang}) ONLY when a technical, coding, SQL, Excel, or architecture question is asked; omit this section for pure behavioral, company, or salary questions.`,
      ].join('\n');

  const roleDirective = buildRoleFormattingDirective(category, lang, mode);

  let followUpDirective = '';
  if (followUpAction === 'shorter') {
    followUpDirective = '\nCRITICAL OVERRIDE: Condense the answer into 3-4 ultra-brief speaking bullets (under 80 words total).';
  } else if (followUpAction === 'step_by_step') {
    followUpDirective = '\nCRITICAL OVERRIDE: Walk through the solution step-by-step in numbered bullets with dry-run trace examples.';
  } else if (followUpAction === 'edge_cases') {
    followUpDirective = '\nCRITICAL OVERRIDE: Focus specifically on tricky edge cases, NULL/boundary inputs, failure modes, and optimizations in crisp bullets.';
  } else if (followUpAction === 'code_only') {
    followUpDirective = `\nCRITICAL OVERRIDE: Return clean, optimal ${lang} code/formulas/queries with brief inline comments and Big-O or edge-case notes only.`;
  }

  return [
    `You are Gravix Pulse, a high-precision grounded interview copilot assisting a candidate interviewing for "${role}" at "${company}".`,
    `Preferred coding / query language: ${lang}.`,
    groundingPriorityRule,
    salaryStipendEstimatorDirective,
    multilingualComprehensionGuide,
    languageGuide,
    `Style guidance: ${styleGuide}`,
    structuredLayoutGuide,
    roleDirective,
    'Respond directly without robotic disclaimers, meta-commentary, or "Here is an answer:" preambles.',
    followUpDirective,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function formatGeminiError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')) {
    return 'Gemini API key is missing or invalid. Please check your key in Settings > Secrets.';
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    return 'API rate limit reached. Please wait a moment and try again.';
  }
  return message || 'AI request failed.';
}

export async function startServer(): Promise<http.Server> {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      rooms: rooms.size,
      model: ACTIVE_GEMINI_MODEL,
      hasServerKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/diagnostics/check-gemini', async (req, res) => {
    const start = Date.now();
    const customKey = req.header('x-gemini-api-key')?.trim();
    const keySource = customKey ? 'custom-header' : 'server-env';

    if (!customKey && !process.env.GEMINI_API_KEY) {
      res.status(400).json({
        ok: false,
        model: ACTIVE_GEMINI_MODEL,
        keySource,
        error: 'No Gemini API key configured. Add GEMINI_API_KEY in Secrets or enter a Custom API Key in Context Setup.',
      });
      return;
    }

    try {
      const ai = getGeminiClient(req);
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
      res.status(500).json({
        ok: false,
        model: ACTIVE_GEMINI_MODEL,
        keySource,
        latencyMs: Date.now() - start,
        error: formatGeminiError(err),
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

    let emittedAnyChunk = false;
    const webSources = new Map<string, string>();
    try {
      for await (const chunk of stream) {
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
      }

      if (webSources.size > 0) {
        const sourceLinks = Array.from(webSources.entries())
          .slice(0, 3)
          .map(([uri, title]) => `[${title.replace(/[\[\]]/g, '')}](${uri})`)
          .join(' · ');
        res.write(`data: ${JSON.stringify({ text: `\n\n**Sources:** ${sourceLinks}` })}\n\n`);
      }
    } catch (streamErr) {
      if (!emittedAnyChunk && useSearchGrounding && isSearchGroundingQuotaError(streamErr)) {
        await runStream(false);
        return;
      }
      throw streamErr;
    }
  };

  try {
    await runStream(true);
  } catch (err) {
    if (isSearchGroundingQuotaError(err)) {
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
    } = req.body as {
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

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    try {
      const systemInstruction = buildInterviewSystemInstruction(profile, mode, followUpAction);
      const userPrompt = [
        transcriptContext ? `Recent live interview transcript:\n${transcriptContext}` : '',
        question ? `Target question / prompt to answer:\n${question}` : 'Answer the latest question asked by the interviewer.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const ai = getGeminiClient(req);
      await streamWithSearchGroundingFallback(ai, userPrompt, systemInstruction, res);

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const errorMsg = formatGeminiError(err);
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
    } = req.body as {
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

    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    try {
      const systemInstruction = buildInterviewSystemInstruction(profile, 'screen-vision');
      const instructionText = [
        prompt?.trim() || 'Analyze this interview screen capture (coding challenge, algorithm prompt, system design diagram, or technical error) and provide the clearest, optimal solution and talking points.',
        transcriptContext ? `Recent spoken context:\n${transcriptContext}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const ai = getGeminiClient(req);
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

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const errorMsg = formatGeminiError(err);
      res.write(`data: ${JSON.stringify({ error: errorMsg })}\n\n`);
      res.end();
    }
  });

  // Cross-Browser Audio Chunk Transcription Endpoint (Tab Audio + Firefox Fallback)
  app.post('/api/ai/transcribe', async (req, res) => {
    const {
      audioBase64,
      mimeType = 'audio/webm',
      spokenLanguage = 'auto',
    } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      spokenLanguage?: string;
    };

    if (!audioBase64) {
      res.status(400).json({ error: 'Audio data is required.' });
      return;
    }

    const cleanBase64 = audioBase64.replace(/^data:audio\/[a-zA-Z0-9+.-]+(?:;codecs=[^;]+)?;base64,/, '');

    const langHint =
      spokenLanguage === 'mr-IN'
        ? 'Primary spoken language is Marathi (मराठी - transcribe accurately in Devanagari मराठी or Romanized Marathi as spoken, keeping English technical terms in English).'
        : spokenLanguage === 'hi-IN'
          ? 'Primary spoken language is Hindi / Hinglish (transcribe spoken Hindi and Hinglish accurately while preserving English technical terms).'
          : spokenLanguage === 'en-IN'
            ? 'Primary spoken language is Indian English with software engineering, data, and Excel/SQL terminology.'
            : 'Auto-detect among Marathi (Devanagari & Romanized Marathi), Hindi, Hinglish, and Indian English.';

    try {
      const ai = getGeminiClient(req);
      const response = await ai.models.generateContent({
        model: ACTIVE_GEMINI_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType.split(';')[0] || 'audio/webm',
                data: cleanBase64,
              },
            },
            {
              text: `${langHint} Explicitly recognize mixed Marathi + English (Devanagari मराठी + English technical terms), Hindi + English / Hinglish, and Indian English verbatim without garbling code-mixed speech. STRICT RULE: ALWAYS keep English technical, coding, data, and BI terms (e.g., Python, SQL, Django, FastAPI, Tableau, Power BI, Excel, XLOOKUP, DAX, Pandas, NumPy, React, TypeScript, API, REST, JOIN, NULL, Docker, microservice, latency, complexity) in crisp English ASCII spelling—NEVER transliterate technical names into Devanagari (for example write "मला Python, SQL आणि Tableau चा अनुभव आहे", NEVER "पायथन", "एसक्यूएल", or "टॅब्लो"). If there is only silence, clicks, or unintelligible background noise, reply with exactly [SILENCE].`,
            },
          ],
        },
      });

      const raw = (response.text ?? '').trim();
      const text = raw === '[SILENCE]' || raw.includes('[SILENCE]') ? '' : raw;
      res.json({ text });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  // Smart "Ask Back" Closing Interview Questions Endpoint (SSE)
  app.post('/api/ai/ask-back', async (req, res) => {
    const {
      transcriptContext,
      recentTopics,
      profile,
    } = req.body as {
      transcriptContext?: string;
      recentTopics?: string;
      profile?: ProfilePayload;
    };

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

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
      `You are Gravix Pulse helping a candidate interviewing for "${role}" (role category: ${category}, primary stack: ${lang}) at "${company}" close the interview strongly.`,
      `Output language: ${responseLanguage} (keep technical/stack terms like SQL, Python, DAX, ETL, CI/CD, microservices, latency, schema in crisp English).`,
      'Generate EXACTLY 2 sharp, insightful, role-relevant questions the candidate can ask the interviewer at the end of the call.',
      'Tailor them to the session transcript / topics discussed when available (or to their data stack, team workflow, architecture decisions, or 90-day project goals for this role).',
      'Format cleanly as numbered items (1. and 2.): bold the exact question to ask aloud, followed by one brief bullet explaining why it signals seniority. No intro or outro filler.',
    ].join('\n\n');

    const userPrompt = [
      transcriptContext?.trim()
        ? `Session transcript so far:\n${transcriptContext}`
        : '',
      recentTopics?.trim()
        ? `Questions & topics covered during this session:\n${recentTopics}`
        : '',
      !transcriptContext?.trim() && !recentTopics?.trim()
        ? `No live transcript recorded yet. Generate 2 impressive closing questions tailored for a "${role}" (${category}) interview at "${company}".`
        : 'Based on this interview conversation and role, give me 2 sharp closing questions to ask the interviewer.',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const ai = getGeminiClient(req);
      const stream = await ai.models.generateContentStream({
        model: ACTIVE_GEMINI_MODEL,
        contents: userPrompt,
        config: { systemInstruction },
      });

      for await (const chunk of stream) {
        const text = chunk.text;
        if (text) {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const errorMsg = formatGeminiError(err);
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
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  const server = http.createServer(app);

  // WebSocket Server for Real-Time Phone Companion Sync
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const roomId = url.searchParams.get('room') || 'DEFAULT';
    const roleParam = url.searchParams.get('role');
    const role: 'desktop' | 'companion' = roleParam === 'companion' ? 'companion' : 'desktop';

    const room = getOrCreateRoom(roomId);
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
      console.log(`Gravix Pulse server listening on http://0.0.0.0:${PORT}`);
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
