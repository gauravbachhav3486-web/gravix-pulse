import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  Square,
  XCircle,
} from 'lucide-react';
import type { CopilotProfile, RoomPresence } from '../types/copilot';
import { getActiveProviderKey, streamAnswer, transcribeAudioChunk } from '../utils/aiStream';
import { DEFAULT_GROQ_MODEL, DEFAULT_OPENROUTER_MODEL } from '../utils/storage';
import { MarkdownRenderer } from './MarkdownRenderer';

interface DiagnosticsViewProps {
  profile: CopilotProfile;
  presence: RoomPresence;
}

interface GeminiHealthState {
  status: 'checking' | 'ok' | 'error';
  model: string;
  keySource: 'custom-header' | 'server-env' | 'unknown';
  latencyMs: number | null;
  errorMessage?: string;
}

interface BenchmarkCase {
  id: string;
  categoryLabel: string;
  question: string;
  mode: 'qa' | 'coding';
  profileOverride: Partial<CopilotProfile>;
  expectCodeBlock: boolean;
  expectLanguage: 'English' | 'Hinglish' | 'Marathi';
}

interface BenchmarkResult {
  id: string;
  categoryLabel: string;
  question: string;
  status: 'pending' | 'running' | 'passed' | 'failed';
  firstTokenMs: number | null;
  totalMs: number | null;
  checks: {
    codeCheck: boolean | null;
    conciseBullets: boolean;
    languageMatch: boolean;
  };
  output: string;
  error?: string;
}

interface VoiceSample {
  id: 'mr-IN' | 'hi-IN' | 'en-IN';
  label: string;
  langCode: 'mr-IN' | 'hi-IN' | 'en-IN';
  sentence: string;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const BENCHMARK_CASES: BenchmarkCase[] = [
  {
    id: 'py_django',
    categoryLabel: 'Python Full-Stack · Django REST API',
    question:
      'Write a Django REST Framework ModelViewSet for Orders with pagination and owner-only permission checking.',
    mode: 'coding',
    profileOverride: {
      targetRoleCategory: 'python-fullstack',
      targetRole: 'Python Full-Stack Developer',
      preferredLanguage: 'Python',
      responseLanguage: 'English',
    },
    expectCodeBlock: true,
    expectLanguage: 'English',
  },
  {
    id: 'py_fastapi_n1',
    categoryLabel: 'Python Full-Stack · FastAPI & React',
    question:
      'How do you eliminate N+1 queries in async SQLAlchemy and sync paginated state cleanly in React?',
    mode: 'coding',
    profileOverride: {
      targetRoleCategory: 'python-fullstack',
      targetRole: 'Python Full-Stack Developer',
      preferredLanguage: 'Python',
      responseLanguage: 'English',
    },
    expectCodeBlock: true,
    expectLanguage: 'English',
  },
  {
    id: 'da_sql_window',
    categoryLabel: 'Data Analytics · SQL Window Function',
    question:
      'Write a SQL query using DENSE_RANK() window function to get the top 2 products by revenue in each region, handling NULLs.',
    mode: 'coding',
    profileOverride: {
      targetRoleCategory: 'data-analyst',
      targetRole: 'Senior Data Analyst',
      preferredLanguage: 'SQL',
      responseLanguage: 'English',
    },
    expectCodeBlock: true,
    expectLanguage: 'English',
  },
  {
    id: 'da_excel_xlookup',
    categoryLabel: 'Data Analytics · Excel XLOOKUP',
    question:
      'Write a multi-criteria Excel XLOOKUP formula that returns "Not Found" on missing rows and avoids blank-cell errors.',
    mode: 'coding',
    profileOverride: {
      targetRoleCategory: 'data-analyst',
      targetRole: 'Senior Data Analyst',
      preferredLanguage: 'Excel Formulas / DAX',
      responseLanguage: 'English',
    },
    expectCodeBlock: true,
    expectLanguage: 'English',
  },
  {
    id: 'ds_pandas',
    categoryLabel: 'Data Science · Pandas Data Cleaning',
    question:
      'Write a Python Pandas snippet to deduplicate customer rows and impute missing numeric ages by group median.',
    mode: 'coding',
    profileOverride: {
      targetRoleCategory: 'data-scientist',
      targetRole: 'Data Scientist / ML Engineer',
      preferredLanguage: 'Python',
      responseLanguage: 'English',
    },
    expectCodeBlock: true,
    expectLanguage: 'English',
  },
  {
    id: 'ds_metrics',
    categoryLabel: 'Data Science · Imbalanced Classification',
    question:
      'When training a fraud classifier with 1% positive class, why prefer PR-AUC and F1 score over accuracy?',
    mode: 'qa',
    profileOverride: {
      targetRoleCategory: 'data-scientist',
      targetRole: 'Data Scientist / ML Engineer',
      preferredLanguage: 'Python',
      responseLanguage: 'English',
    },
    expectCodeBlock: false,
    expectLanguage: 'English',
  },
  {
    id: 'hr_marathi',
    categoryLabel: 'Marathi HR · Project Walkthrough',
    question: 'तुमच्या प्रोजेक्टबद्दल थोडक्यात माहिती सांगा आणि त्यातील तुमची भूमिका स्पष्ट करा.',
    mode: 'qa',
    profileOverride: {
      targetRoleCategory: 'custom',
      targetRole: 'Software & Data Engineer',
      spokenLanguage: 'mr-IN',
      responseLanguage: 'Marathi',
    },
    expectCodeBlock: false,
    expectLanguage: 'Marathi',
  },
  {
    id: 'hr_hinglish',
    categoryLabel: 'Hinglish HR · Simulation Impact',
    question: 'Tumne Deloitte simulation mein kya kiya aur uska business impact kya raha?',
    mode: 'qa',
    profileOverride: {
      targetRoleCategory: 'data-analyst',
      targetRole: 'Data Analyst',
      spokenLanguage: 'hi-IN',
      responseLanguage: 'Hinglish',
    },
    expectCodeBlock: false,
    expectLanguage: 'Hinglish',
  },
];

const VOICE_SAMPLES: VoiceSample[] = [
  {
    id: 'mr-IN',
    label: 'Marathi (mr-IN)',
    langCode: 'mr-IN',
    sentence: 'मला डेटा अॅनालिटिक्स आणि पायथन डेव्हलपमेंटचा अनुभव आहे',
  },
  {
    id: 'hi-IN',
    label: 'Hindi (hi-IN)',
    langCode: 'hi-IN',
    sentence: 'मैंने पाइथन और एसक्यूएल का उपयोग करके डेटा पाइपलाइन बनाई है',
  },
  {
    id: 'en-IN',
    label: 'Indian English (en-IN)',
    langCode: 'en-IN',
    sentence: 'I built scalable REST APIs using Python FastAPI and optimized SQL window queries',
  },
];

function evaluateBenchmarkChecks(
  testCase: BenchmarkCase,
  output: string
): {
  passed: boolean;
  checks: BenchmarkResult['checks'];
} {
  const trimmed = output.trim();
  const hasCodeBlock = /```[\s\S]*?```/.test(trimmed) || /=XLOOKUP\(|SELECT\s+/i.test(trimmed);
  const codeCheck = testCase.expectCodeBlock ? hasCodeBlock : null;

  const bulletCount = trimmed
    .split('\n')
    .filter((l) => /^\s*([-*]|\d+\.)\s+/.test(l)).length;
  const conciseBullets = bulletCount >= 2 || trimmed.split('\n').length >= 3;

  let languageMatch = true;
  if (testCase.expectLanguage === 'Marathi') {
    // Must contain Devanagari characters
    languageMatch = /[\u0900-\u097F]/.test(trimmed);
  } else if (testCase.expectLanguage === 'Hinglish') {
    // Must be Roman script with Hindi/Hinglish conversational markers
    const hasDevanagari = /[\u0900-\u097F]/.test(trimmed);
    const hasHinglishCue = /\b(maine|humne|hum|mera|meri|aur|mein|me|kiya|kar|ke|ko|se|hai|tha|thi|pe|par|liye|wala|saath)\b/i.test(
      trimmed
    );
    languageMatch = !hasDevanagari && hasHinglishCue;
  } else {
    languageMatch = trimmed.length > 30 && !/[\u0900-\u097F]/.test(trimmed);
  }

  const passed =
    trimmed.length > 20 &&
    (codeCheck === null || codeCheck) &&
    conciseBullets &&
    languageMatch;

  return {
    passed,
    checks: {
      codeCheck,
      conciseBullets,
      languageMatch,
    },
  };
}

function tokenizeNormalized(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function levenshteinDistance(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

function computeWordAccuracy(expected: string, actual: string): {
  accuracyPct: number;
  matchedWords: number;
  totalExpected: number;
} {
  const expTokens = tokenizeNormalized(expected);
  const actTokens = tokenizeNormalized(actual);
  if (expTokens.length === 0 || actTokens.length === 0) {
    return { accuracyPct: 0, matchedWords: 0, totalExpected: expTokens.length };
  }

  const levDist = levenshteinDistance(expTokens, actTokens);
  const maxLen = Math.max(expTokens.length, actTokens.length);
  const levSimilarity = Math.max(0, 1 - levDist / maxLen);

  const actSet = new Set(actTokens);
  let overlapCount = 0;
  for (const w of expTokens) {
    if (actSet.has(w)) overlapCount += 1;
  }
  const overlapRatio = overlapCount / expTokens.length;

  // Blend strict word-order Levenshtein and token overlap (60/40)
  const blended = Math.round((levSimilarity * 0.6 + overlapRatio * 0.4) * 100);
  return {
    accuracyPct: Math.min(100, Math.max(0, blended)),
    matchedWords: overlapCount,
    totalExpected: expTokens.length,
  };
}

export function DiagnosticsView({ profile, presence }: DiagnosticsViewProps) {
  const [health, setHealth] = useState<GeminiHealthState>({
    status: 'checking',
    model: 'gemini-3.5-flash-lite',
    keySource: 'unknown',
    latencyMs: null,
  });

  const [benchmarkResults, setBenchmarkResults] = useState<BenchmarkResult[]>(() =>
    BENCHMARK_CASES.map((c) => ({
      id: c.id,
      categoryLabel: c.categoryLabel,
      question: c.question,
      status: 'pending',
      firstTokenMs: null,
      totalMs: null,
      checks: { codeCheck: c.expectCodeBlock ? false : null, conciseBullets: false, languageMatch: false },
      output: '',
    }))
  );
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const benchmarkAbortRef = useRef<AbortController | null>(null);
  const benchmarkStoppedRef = useRef(false);

  // Voice accuracy tester state (prioritize Gemini Audio Transcribe for mr-IN / hi-IN)
  const [selectedSampleId, setSelectedSampleId] = useState<'mr-IN' | 'hi-IN' | 'en-IN'>('mr-IN');
  const [captureEngine, setCaptureEngine] = useState<'speech-api' | 'gemini-transcribe'>('gemini-transcribe');
  const [isRecordingTest, setIsRecordingTest] = useState(false);
  const [capturedTranscript, setCapturedTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const testStreamRef = useRef<MediaStream | null>(null);
  const testRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const testMediaRecRef = useRef<MediaRecorder | null>(null);

  const speechApiAvailable =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
    );

  const runHealthCheck = useCallback(async () => {
    setHealth((prev) => ({ ...prev, status: 'checking', errorMessage: undefined }));
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const customKey = getActiveProviderKey('gemini').trim();
    if (customKey) headers['x-gemini-api-key'] = customKey;

    try {
      const res = await fetch('/api/diagnostics/check-gemini', {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as {
        ok: boolean;
        model: string;
        keySource: 'custom-header' | 'server-env';
        latencyMs?: number;
        error?: string;
      };
      if (data.ok) {
        setHealth({
          status: 'ok',
          model: data.model || 'gemini-3.5-flash-lite',
          keySource: data.keySource,
          latencyMs: data.latencyMs ?? null,
        });
      } else {
        setHealth({
          status: 'error',
          model: data.model || 'gemini-3.5-flash-lite',
          keySource: data.keySource || 'unknown',
          latencyMs: data.latencyMs ?? null,
          errorMessage: data.error || 'Gemini API check failed.',
        });
      }
    } catch (err) {
      setHealth({
        status: 'error',
        model: 'gemini-3.5-flash-lite',
        keySource: customKey ? 'custom-header' : 'server-env',
        latencyMs: null,
        errorMessage: err instanceof Error ? err.message : 'Unable to reach backend server.',
      });
    }
  }, []);

  useEffect(() => {
    void runHealthCheck();
  }, [runHealthCheck]);

  const stopBenchmark = () => {
    benchmarkStoppedRef.current = true;
    benchmarkAbortRef.current?.abort();
    setRunningBenchmark(false);
  };

  const runBenchmark = async () => {
    benchmarkStoppedRef.current = false;
    setRunningBenchmark(true);
    setExpandedRow(null);

    setBenchmarkResults(
      BENCHMARK_CASES.map((c) => ({
        id: c.id,
        categoryLabel: c.categoryLabel,
        question: c.question,
        status: 'pending',
        firstTokenMs: null,
        totalMs: null,
        checks: { codeCheck: c.expectCodeBlock ? false : null, conciseBullets: false, languageMatch: false },
        output: '',
      }))
    );

    for (const testCase of BENCHMARK_CASES) {
      if (benchmarkStoppedRef.current) break;

      const controller = new AbortController();
      benchmarkAbortRef.current = controller;

      setBenchmarkResults((prev) =>
        prev.map((r) => (r.id === testCase.id ? { ...r, status: 'running', output: '', error: undefined } : r))
      );

      const startTime = performance.now();
      let firstTokenMs: number | null = null;
      let accumulated = '';
      let streamErr: string | undefined;

      await streamAnswer(
        {
          question: testCase.question,
          transcriptContext: '',
          profile: {
            ...profile,
            ...testCase.profileOverride,
          },
          mode: testCase.mode,
          signal: controller.signal,
        },
        {
          onChunk: (chunk) => {
            if (firstTokenMs === null) {
              firstTokenMs = Math.round(performance.now() - startTime);
            }
            accumulated += chunk;
            setBenchmarkResults((prev) =>
              prev.map((r) =>
                r.id === testCase.id
                  ? { ...r, firstTokenMs, output: accumulated }
                  : r
              )
            );
          },
          onDone: () => {},
          onError: (msg) => {
            streamErr = msg;
          },
        }
      );

      if (benchmarkStoppedRef.current) {
        setBenchmarkResults((prev) =>
          prev.map((r) =>
            r.id === testCase.id ? { ...r, status: 'failed', error: 'Cancelled' } : r
          )
        );
        break;
      }

      const totalMs = Math.round(performance.now() - startTime);
      const evaluation = streamErr
        ? {
            passed: false,
            checks: {
              codeCheck: testCase.expectCodeBlock ? false : null,
              conciseBullets: false,
              languageMatch: false,
            },
          }
        : evaluateBenchmarkChecks(testCase, accumulated);

      setBenchmarkResults((prev) =>
        prev.map((r) =>
          r.id === testCase.id
            ? {
                ...r,
                status: evaluation.passed ? 'passed' : 'failed',
                firstTokenMs,
                totalMs,
                checks: evaluation.checks,
                output: accumulated,
                error: streamErr,
              }
            : r
        )
      );
    }

    setRunningBenchmark(false);
  };

  const stopVoiceTest = useCallback(() => {
    setIsRecordingTest(false);
    testRecRef.current?.stop();
    testRecRef.current = null;
    if (testMediaRecRef.current && testMediaRecRef.current.state !== 'inactive') {
      testMediaRecRef.current.stop();
    }
    testMediaRecRef.current = null;
    testStreamRef.current?.getTracks().forEach((t) => t.stop());
    testStreamRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      benchmarkAbortRef.current?.abort();
      stopVoiceTest();
    };
  }, [stopVoiceTest]);

  const activeSample = VOICE_SAMPLES.find((s) => s.id === selectedSampleId) ?? VOICE_SAMPLES[0];

  const toggleVoiceTest = async () => {
    if (isRecordingTest) {
      stopVoiceTest();
      return;
    }

    setVoiceError(null);
    setCapturedTranscript('');

    const useSpeechApi = captureEngine === 'speech-api' && speechApiAvailable;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      testStreamRef.current = stream;
      setIsRecordingTest(true);

      if (useSpeechApi) {
        const SpeechRecConstructor =
          (window as unknown as { SpeechRecognition?: new () => BrowserSpeechRecognition }).SpeechRecognition ||
          (window as unknown as { webkitSpeechRecognition?: new () => BrowserSpeechRecognition }).webkitSpeechRecognition;

        if (!SpeechRecConstructor) {
          throw new Error('SpeechRecognition unavailable');
        }

        const rec = new SpeechRecConstructor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = activeSample.langCode;
        testRecRef.current = rec;

        let finalized = '';
        rec.onresult = (ev) => {
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
            const txt = ev.results[i][0].transcript;
            if (ev.results[i].isFinal) {
              finalized = `${finalized} ${txt}`.trim();
            } else {
              interim += txt;
            }
          }
          setCapturedTranscript(`${finalized} ${interim}`.trim());
        };

        rec.onerror = (err) => {
          if (err.error === 'not-allowed') {
            setVoiceError('Microphone access denied.');
            stopVoiceTest();
          } else if (err.error === 'language-not-supported') {
            setVoiceError(`Browser SpeechRecognition does not support ${activeSample.langCode}. Switch to "Gemini Audio Transcribe" mode.`);
            stopVoiceTest();
          }
        };

        rec.start();
      } else {
        const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
        const recorder = new MediaRecorder(stream, { mimeType });
        testMediaRecRef.current = recorder;
        const chunks: Blob[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = async () => {
          if (chunks.length === 0) return;
          const blob = new Blob(chunks, { type: mimeType });
          const reader = new FileReader();
          reader.onloadend = async () => {
            try {
              const result = await transcribeAudioChunk(
                reader.result as string,
                mimeType,
                activeSample.langCode
              );
              setCapturedTranscript(result.text || '(No speech detected)');
            } catch (err) {
              setVoiceError(err instanceof Error ? err.message : 'Transcription failed');
            }
          };
          reader.readAsDataURL(blob);
        };
        recorder.start();
      }
    } catch {
      setVoiceError('Could not access microphone. Check browser permissions and try again.');
      stopVoiceTest();
    }
  };

  const completedBenchmarks = benchmarkResults.filter((r) => r.status === 'passed' || r.status === 'failed');
  const passedCount = benchmarkResults.filter((r) => r.status === 'passed').length;
  const avgFirstTokenMs =
    completedBenchmarks.length > 0
      ? Math.round(
          completedBenchmarks.reduce((acc, r) => acc + (r.firstTokenMs ?? 0), 0) /
            completedBenchmarks.length
        )
      : null;
  const avgTotalMs =
    completedBenchmarks.length > 0
      ? Math.round(
          completedBenchmarks.reduce((acc, r) => acc + (r.totalMs ?? 0), 0) /
            completedBenchmarks.length
        )
      : null;

  const accuracyStats = computeWordAccuracy(activeSample.sentence, capturedTranscript);

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-8">
      <div className="border-b border-slate-800/80 pb-6 space-y-1">
        <h1 className="text-2xl font-semibold text-white">Diagnostics & Accuracy Audit</h1>
        <p className="text-sm text-slate-400">
          Measure live Gemini latency, validate multi-role response quality, and test microphone transcription accuracy before your interview.
        </p>
      </div>

      {/* 1. System Health & Error Audit */}
      <section className="rounded-xl border border-slate-800 bg-[#111620] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-white">1. System Health & Error Audit</h2>
            <p className="text-xs text-slate-400">Live diagnostics across Gemini API, speech engines, and companion WebSocket.</p>
          </div>
          <button
            type="button"
            onClick={() => void runHealthCheck()}
            disabled={health.status === 'checking'}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${health.status === 'checking' ? 'animate-spin' : ''}`} />
            <span>Re-run Health Audit</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Gemini API Status */}
          <div className="rounded-lg border border-slate-800 bg-[#0A0D12] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">Gemini API Connection</span>
              {health.status === 'ok' ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-400 tabular-nums">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Connected · {health.latencyMs} ms</span>
                </span>
              ) : health.status === 'checking' ? (
                <span className="text-xs font-mono text-amber-400">Checking...</span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-red-400">
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Disconnected</span>
                </span>
              )}
            </div>
            <div className="text-xs text-slate-400 font-mono">
              Mode:{' '}
              <span className="text-slate-200">
                {profile.aiProvider === 'groq'
                  ? `Groq Cloud (${profile.groqModel || DEFAULT_GROQ_MODEL})`
                  : profile.aiProvider === 'openrouter'
                    ? `OpenRouter Free (${profile.openRouterModel || DEFAULT_OPENROUTER_MODEL})`
                    : profile.useLocalOllamaWhenAvailable ||
                        profile.aiProvider === 'hybrid' ||
                        profile.aiProvider === 'ollama'
                      ? `Gemini Cloud + Optional Local Ollama (${profile.ollamaModel})`
                      : `Gemini Cloud Streaming (${health.model})`}
              </span>{' '}
              · Key:{' '}
              <span className="text-slate-200">
                {health.keySource === 'custom-header' ? 'Custom Header Override' : 'Server Default'}
              </span>
            </div>
            {health.errorMessage && (
              <div className="text-xs text-red-300 pt-1 leading-relaxed">
                {health.errorMessage} — Open <strong>Context Setup</strong> to test a Custom Gemini API Key or verify Secrets.
              </div>
            )}
          </div>

          {/* Web Speech API Support */}
          <div className="rounded-lg border border-slate-800 bg-[#0A0D12] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">Browser SpeechRecognition</span>
              {speechApiAvailable ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Supported</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Fallback Active</span>
                </span>
              )}
            </div>
            <div className="text-xs text-slate-400">
              Configured locales: <span className="font-mono text-slate-200">mr-IN · hi-IN · en-IN</span>
            </div>
            <div className="text-xs text-slate-500 leading-relaxed">
              {speechApiAvailable
                ? 'Zero-latency browser speech captions enabled. Tab audio uses Gemini multimodal transcription.'
                : 'This browser lacks Web Speech API; Gravix-Pulse automatically routes mic audio chunks to Gemini transcription.'}
            </div>
          </div>

          {/* WebSocket Companion Sync */}
          <div className="rounded-lg border border-slate-800 bg-[#0A0D12] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">WebSocket Phone Sync</span>
              {presence.connected ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-400 tabular-nums">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Online · {presence.companionCount} Phone</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-mono text-red-400">
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Disconnected</span>
                </span>
              )}
            </div>
            <div className="text-xs text-slate-400 font-mono tabular-nums">
              Desktop Sessions: {presence.desktopCount} · Paired Phones: {presence.companionCount}
            </div>
            {!presence.connected && (
              <div className="text-xs text-amber-300 leading-relaxed">
                Check that the Express server on port 3000 is running and not blocked by a strict proxy/VPN.
              </div>
            )}
          </div>

          {/* Active Profile Summary */}
          <div className="rounded-lg border border-slate-800 bg-[#0A0D12] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">Active Copilot Profile</span>
              <span className="text-xs font-mono text-indigo-300">{profile.targetRoleCategory}</span>
            </div>
            <div className="text-xs text-slate-300">
              {profile.targetRole} · {profile.preferredLanguage}
            </div>
            <div className="text-xs text-slate-500">
              Spoken: <span className="font-mono text-slate-300">{profile.spokenLanguage}</span> · Answer:{' '}
              <span className="font-mono text-slate-300">{profile.responseLanguage}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Automated Multi-Role Benchmark Runner */}
      <section className="rounded-xl border border-slate-800 bg-[#111620] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-white">2. Automated Multi-Role Benchmark Runner</h2>
            <p className="text-xs text-slate-400">
              Executes 8 live prompts against <code className="text-indigo-300">/api/ai/answer</code> measuring first-token latency, total time, and formatting checks.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {runningBenchmark ? (
              <button
                type="button"
                onClick={stopBenchmark}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Stop Benchmark</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runBenchmark()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Run 8-Question Benchmark</span>
              </button>
            )}
          </div>
        </div>

        {/* Measured Summary Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-b border-slate-800/80 pb-4">
          <div className="space-y-0.5">
            <div className="text-xs text-slate-400">Benchmark Pass Rate</div>
            <div className="text-xl font-mono font-semibold text-white tabular-nums">
              {completedBenchmarks.length > 0 ? `${passedCount} / ${BENCHMARK_CASES.length}` : '—'}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-400">Avg First-Token Latency</div>
            <div className="text-xl font-mono font-semibold text-indigo-300 tabular-nums">
              {avgFirstTokenMs !== null ? `${avgFirstTokenMs} ms` : '—'}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-400">Avg Total Response Time</div>
            <div className="text-xl font-mono font-semibold text-slate-200 tabular-nums">
              {avgTotalMs !== null ? `${avgTotalMs} ms` : '—'}
            </div>
          </div>
        </div>

        {/* Results Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-2.5 pr-4 font-medium">Role & Prompt</th>
                <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">First Token</th>
                <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Total Time</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">Quality Checks</th>
                <th className="py-2.5 pl-3 font-medium text-right whitespace-nowrap">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {benchmarkResults.map((row) => {
                const isExpanded = expandedRow === row.id;
                return (
                  <FragmentRow
                    key={row.id}
                    row={row}
                    isExpanded={isExpanded}
                    onToggle={() => setExpandedRow(isExpanded ? null : row.id)}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Live Voice Transcription Accuracy Tester */}
      <section className="rounded-xl border border-slate-800 bg-[#111620] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-white">3. Live Voice Transcription Accuracy Tester</h2>
            <p className="text-xs text-slate-400">
              Read the reference sentence aloud into your microphone to measure real word-match recognition accuracy.
            </p>
          </div>

          <div className="flex items-center p-0.5 rounded-lg bg-[#0A0D12] border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setCaptureEngine('speech-api')}
              disabled={!speechApiAvailable}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                captureEngine === 'speech-api' && speechApiAvailable
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Web Speech API
            </button>
            <button
              type="button"
              onClick={() => setCaptureEngine('gemini-transcribe')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                captureEngine === 'gemini-transcribe' || !speechApiAvailable
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Gemini Audio Transcribe
            </button>
          </div>
        </div>

        {/* Sample Language Selector */}
        <div className="flex flex-wrap gap-2">
          {VOICE_SAMPLES.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => {
                if (isRecordingTest) stopVoiceTest();
                setSelectedSampleId(sample.id);
                setCaptureEngine(
                  sample.id === 'mr-IN' || sample.id === 'hi-IN'
                    ? 'gemini-transcribe'
                    : speechApiAvailable
                      ? 'speech-api'
                      : 'gemini-transcribe'
                );
                setCapturedTranscript('');
                setVoiceError(null);
              }}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                selectedSampleId === sample.id
                  ? 'border-indigo-500 bg-indigo-950/30 text-white'
                  : 'border-slate-800 bg-[#0A0D12] text-slate-400 hover:text-slate-200'
              }`}
            >
              {sample.label}
            </button>
          ))}
        </div>

        {/* Reference Sentence & Controls */}
        <div className="rounded-lg border border-slate-800 bg-[#0A0D12] p-4 space-y-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-400">Read This Reference Sentence ({activeSample.langCode}):</div>
            <div className="text-base font-medium text-white leading-relaxed">{activeSample.sentence}</div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void toggleVoiceTest()}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isRecordingTest
                  ? 'bg-red-600 hover:bg-red-500 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              {isRecordingTest ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              <span>
                {isRecordingTest
                  ? captureEngine === 'gemini-transcribe' || !speechApiAvailable
                    ? 'Stop & Transcribe'
                    : 'Stop Recording'
                  : 'Start Mic Accuracy Test'}
              </span>
            </button>

            {capturedTranscript && (
              <button
                type="button"
                onClick={() => setCapturedTranscript('')}
                className="px-3 py-2 text-xs text-slate-400 hover:text-white border border-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                Reset Output
              </button>
            )}
          </div>

          {voiceError && <div className="text-xs text-red-300">{voiceError}</div>}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-2 border-t border-slate-800/80">
            <div className="md:col-span-8 space-y-1.5">
              <label htmlFor="captured-test-output" className="block text-xs text-slate-400">
                Captured Transcript (editable for manual verification)
              </label>
              <textarea
                id="captured-test-output"
                rows={2}
                value={capturedTranscript}
                onChange={(e) => setCapturedTranscript(e.target.value)}
                placeholder="Your spoken transcription will appear here..."
                className="w-full rounded-lg bg-[#111620] border border-slate-800 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="md:col-span-4 rounded-lg border border-slate-800 bg-[#111620] p-3.5 flex flex-col justify-center space-y-1">
              <div className="text-xs text-slate-400">Word-Match Accuracy</div>
              <div
                className={`text-2xl font-mono font-semibold tabular-nums ${
                  !capturedTranscript
                    ? 'text-slate-500'
                    : accuracyStats.accuracyPct >= 80
                      ? 'text-emerald-400'
                      : accuracyStats.accuracyPct >= 55
                        ? 'text-amber-400'
                        : 'text-red-400'
                }`}
              >
                {capturedTranscript ? `${accuracyStats.accuracyPct}%` : '—'}
              </div>
              <div className="text-xs text-slate-400 font-mono tabular-nums">
                {capturedTranscript
                  ? `${accuracyStats.matchedWords} / ${accuracyStats.totalExpected} words matched`
                  : 'Waiting for speech input'}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function FragmentRow({
  row,
  isExpanded,
  onToggle,
}: {
  row: BenchmarkResult;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="hover:bg-slate-900/40 transition-colors">
        <td className="py-3 pr-4 align-top">
          <div className="font-medium text-slate-200">{row.categoryLabel}</div>
          <div className="text-slate-400 mt-0.5 line-clamp-1">{row.question}</div>
        </td>
        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300 align-top whitespace-nowrap">
          {row.firstTokenMs !== null ? `${row.firstTokenMs} ms` : '—'}
        </td>
        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300 align-top whitespace-nowrap">
          {row.totalMs !== null ? `${row.totalMs} ms` : '—'}
        </td>
        <td className="py-3 px-3 align-top">
          {row.status === 'pending' ? (
            <span className="text-slate-500">Queued</span>
          ) : row.status === 'running' ? (
            <span className="text-indigo-300">Streaming...</span>
          ) : (
            <div className="text-slate-300 font-mono whitespace-nowrap">
              {row.checks.codeCheck !== null && (
                <span>{row.checks.codeCheck ? 'Code ✓' : 'Code ✗'} · </span>
              )}
              <span>{row.checks.conciseBullets ? 'Bullets ✓' : 'Bullets ✗'} · </span>
              <span>{row.checks.languageMatch ? 'Lang ✓' : 'Lang ✗'}</span>
            </div>
          )}
        </td>
        <td className="py-3 pl-3 text-right align-top whitespace-nowrap">
          <div className="inline-flex items-center gap-2">
            {row.status === 'passed' && <span className="text-emerald-400 font-mono">PASS</span>}
            {row.status === 'failed' && <span className="text-red-400 font-mono">FAIL</span>}
            {row.status === 'running' && <span className="text-indigo-400 font-mono">RUN</span>}
            {row.status === 'pending' && <span className="text-slate-500 font-mono">WAIT</span>}
            {(row.output || row.error) && (
              <button
                type="button"
                onClick={onToggle}
                aria-label="Toggle benchmark output"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </td>
      </tr>
      {isExpanded && (
        <tr>
          <td colSpan={5} className="pb-4 pt-1">
            <div className="rounded-lg border border-slate-800 bg-[#0A0D12] p-4 space-y-2">
              {row.error && <div className="text-xs text-red-300">{row.error}</div>}
              {row.output && <MarkdownRenderer content={row.output} compact />}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
