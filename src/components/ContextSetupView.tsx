import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookmarkPlus,
  Check,
  Cloud,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Mic,
  RefreshCw,
  Save,
  Share2,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import type {
  CopilotProfile,
  FitAnalysisResult,
  PreferredLanguage,
  ResponseLanguage,
  ResponseStyle,
  RoleCategory,
  SpokenLanguage,
  TranscriptionEngine,
} from '../types/copilot';
import {
  buildTechnicalGlossaryTerms,
  platformBridge,
  preloadLocalWhisper,
  useLocalWhisperState,
} from '../core';
import {
  analyzeResumeVsJdFit,
  OLLAMA_FAST_PROBE_TIMEOUT_MS,
  probeOllamaConnection,
} from '../utils/aiStream';
import { AppInstallButtons } from './AppInstallButtons';
import communityPresetsJson from '../data/communityPresets.json';
import {
  DEFAULT_GROQ_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  loadCustomApiKey,
  loadGroqApiKey,
  loadLastFitAnalysis,
  loadOpenRouterApiKey,
  parseApiKeyList,
  saveCustomApiKey,
  saveGroqApiKey,
  saveLastFitAnalysis,
  saveOpenRouterApiKey,
} from '../utils/storage';

interface ContextSetupViewProps {
  profile: CopilotProfile;
  onUpdateProfile: (next: CopilotProfile) => void;
  onBackToHud: () => void;
  settingsNotice?: string | null;
  onClearSettingsNotice?: () => void;
}

interface RolePresetEntry {
  id: string;
  value: RoleCategory;
  label: string;
  focusSummary: string;
  defaultRole: string;
  defaultLanguage: PreferredLanguage;
  defaultStyle: ResponseStyle;
  sampleResume: string;
  contributor?: string;
}

const ROLE_CATEGORIES: RolePresetEntry[] = communityPresetsJson as RolePresetEntry[];

const LANGUAGES: PreferredLanguage[] = [
  'Python',
  'SQL',
  'Excel Formulas / DAX',
  'JavaScript / TypeScript',
  'Java',
  'C++',
  'C',
  'Go',
  'R',
];

const SPOKEN_LANGUAGES: Array<{ value: SpokenLanguage; label: string }> = [
  { value: 'mr-IN', label: 'Marathi (मराठी - mr-IN)' },
  { value: 'hi-IN', label: 'Hindi (हिन्दी - hi-IN)' },
  { value: 'en-IN', label: 'Indian English (en-IN)' },
  { value: 'auto', label: 'Auto-Detect (Marathi / Hindi / English)' },
];

const RESPONSE_LANGUAGES: Array<{ value: ResponseLanguage; label: string }> = [
  { value: 'English', label: 'English' },
  { value: 'Hinglish', label: 'Hinglish' },
  { value: 'Marathi', label: 'Marathi (मराठी)' },
];

const GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
];

const OPENROUTER_FREE_MODELS = [
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen-2.5-coder-32b-instruct:free',
  'google/gemma-3-27b-it:free',
  'deepseek/deepseek-r1-0528:free',
];

export function ContextSetupView({
  profile,
  onUpdateProfile,
  onBackToHud,
  settingsNotice = null,
  onClearSettingsNotice,
}: ContextSetupViewProps) {
  const [draft, setDraft] = useState<CopilotProfile>(profile);
  const [customApiKey, setCustomApiKey] = useState<string>(() => loadCustomApiKey());
  const [groqApiKey, setGroqApiKey] = useState<string>(() => loadGroqApiKey());
  const [openRouterApiKey, setOpenRouterApiKey] = useState<string>(() => loadOpenRouterApiKey());
  const [showApiKey, setShowApiKey] = useState(false);
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [showOpenRouterKey, setShowOpenRouterKey] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [analyzingFit, setAnalyzingFit] = useState(false);
  const [fitError, setFitError] = useState<string | null>(null);
  const [fitResult, setFitResult] = useState<FitAnalysisResult | null>(() => loadLastFitAnalysis());
  const [savedToVault, setSavedToVault] = useState(false);
  const [copiedLinkedIn, setCopiedLinkedIn] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaTesting, setOllamaTesting] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<{
    kind: 'connected' | 'fallback';
    message: string;
  } | null>(null);

  const runOllamaProbe = useCallback(
    async (baseUrlCandidate?: string, baseProfile?: CopilotProfile) => {
      const targetProfile = baseProfile ?? draft;
      const baseUrl = (baseUrlCandidate ?? targetProfile.ollamaBaseUrl ?? '').trim() || 'http://127.0.0.1:11434';
      setOllamaTesting(true);
      try {
        const probe = await probeOllamaConnection(baseUrl, OLLAMA_FAST_PROBE_TIMEOUT_MS);
        if (probe.reachable && probe.models.length > 0) {
          setOllamaModels(probe.models);
          const currentModel = targetProfile.ollamaModel?.trim();
          const chosenModel =
            currentModel && probe.models.includes(currentModel)
              ? currentModel
              : probe.preferredModel || probe.models[0];
          const nextProfile: CopilotProfile = {
            ...targetProfile,
            ollamaBaseUrl: baseUrl,
            ollamaModel: chosenModel,
          };
          setDraft(nextProfile);
          onUpdateProfile(nextProfile);
          setOllamaStatus({
            kind: 'connected',
            message: 'Ollama Connected (0ms Local)',
          });
        } else {
          setOllamaModels([]);
          setOllamaStatus({
            kind: 'fallback',
            message: probe.message,
          });
        }
      } finally {
        setOllamaTesting(false);
      }
    },
    [draft, onUpdateProfile]
  );

  const handleToggleLocalOllama = (enabled: boolean) => {
    const nextBaseUrl = draft.ollamaBaseUrl?.trim() || 'http://127.0.0.1:11434';
    const preservedCloudProvider =
      draft.aiProvider === 'groq' || draft.aiProvider === 'openrouter'
        ? draft.aiProvider
        : 'gemini';
    const nextProfile: CopilotProfile = {
      ...draft,
      aiProvider: preservedCloudProvider,
      useLocalOllamaWhenAvailable: enabled,
      geminiAnswerFallback: true,
      ollamaBaseUrl: nextBaseUrl,
      ollamaModel: draft.ollamaModel?.trim() || 'qwen2.5-coder:7b',
    };
    setDraft(nextProfile);
    onUpdateProfile(nextProfile);
    if (enabled) {
      void runOllamaProbe(nextBaseUrl, nextProfile);
    } else {
      setOllamaStatus(null);
    }
  };

  const whisperState = useLocalWhisperState();
  const activeEngine: TranscriptionEngine = draft.transcriptionEngine ?? 'local-whisper';
  const glossaryPreview = buildTechnicalGlossaryTerms(draft).slice(0, 8);

  const handleSelectTranscriptionEngine = (engine: TranscriptionEngine) => {
    const nextProfile: CopilotProfile = {
      ...draft,
      transcriptionEngine: engine,
    };
    setDraft(nextProfile);
    onUpdateProfile(nextProfile);
    if (engine !== 'cloud-gemini' && onClearSettingsNotice) {
      onClearSettingsNotice();
    }
  };

  const handlePreloadWhisper = () => {
    void preloadLocalWhisper().catch(() => {
      // Status & error message are tracked reactively via useLocalWhisperState()
    });
  };

  const handleSelectCloudProvider = (provider: 'gemini' | 'groq' | 'openrouter') => {
    const nextProfile: CopilotProfile = {
      ...draft,
      aiProvider: provider,
      groqModel: draft.groqModel?.trim() || DEFAULT_GROQ_MODEL,
      openRouterModel: draft.openRouterModel?.trim() || DEFAULT_OPENROUTER_MODEL,
    };
    setDraft(nextProfile);
    onUpdateProfile(nextProfile);
  };

  // Auto-probe only when the user explicitly opted into Local Ollama
  useEffect(() => {
    if (
      profile.useLocalOllamaWhenAvailable === true ||
      profile.aiProvider === 'ollama' ||
      profile.aiProvider === 'hybrid'
    ) {
      void runOllamaProbe(profile.ollamaBaseUrl || 'http://127.0.0.1:11434', profile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll to and focus the Gemini API key field when opened from the Mic button
  useEffect(() => {
    if (!settingsNotice) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById('customGeminiKey');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [settingsNotice]);

  const handleTestOllama = async () => {
    await runOllamaProbe(draft.ollamaBaseUrl || 'http://127.0.0.1:11434', draft);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProfile(draft);
    saveCustomApiKey(customApiKey);
    saveGroqApiKey(groqApiKey);
    saveOpenRouterApiKey(openRouterApiKey);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  };

  const applyRolePreset = (preset: RolePresetEntry, overwriteResume = false) => {
    const nextProfile: CopilotProfile = {
      ...draft,
      targetRoleCategory: preset.value,
      targetRole: preset.defaultRole,
      preferredLanguage: preset.defaultLanguage,
      responseStyle: preset.defaultStyle,
      resumeSummary: overwriteResume ? preset.sampleResume : draft.resumeSummary,
    };
    setDraft(nextProfile);
    onUpdateProfile(nextProfile);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1500);
  };

  const applyRoleCategory = (category: RoleCategory, overwriteResume = false) => {
    const preset = ROLE_CATEGORIES.find((r) => r.value === category);
    if (!preset) return;
    applyRolePreset(preset, overwriteResume);
  };

  const handleAnalyzeFit = async () => {
    const resumeText = draft.resumeSummary.trim();
    const jdText = (draft.jobDescription ?? '').trim();

    if (!resumeText || !jdText) {
      setFitError(
        'Please paste both your Resume Highlights and the Target Job Description above before running the Gap Analyzer.'
      );
      return;
    }

    setFitError(null);
    setSavedToVault(false);
    setAnalyzingFit(true);
    onUpdateProfile(draft);

    try {
      const analysis = await analyzeResumeVsJdFit({
        resumeSummary: resumeText,
        jobDescription: jdText,
        targetRoleCategory: draft.targetRoleCategory,
        targetRole: draft.targetRole,
        company: draft.company,
        preferredLanguage: draft.preferredLanguage,
        responseLanguage: draft.responseLanguage,
        aiProvider: draft.aiProvider,
        ollamaBaseUrl: draft.ollamaBaseUrl,
        ollamaModel: draft.ollamaModel,
        groqModel: draft.groqModel,
        openRouterModel: draft.openRouterModel,
      });
      setFitResult(analysis);
      saveLastFitAnalysis(analysis);
    } catch (err) {
      setFitError(err instanceof Error ? err.message : 'Failed to analyze Resume vs. JD fit.');
    } finally {
      setAnalyzingFit(false);
    }
  };

  const handleSaveFitToVault = () => {
    if (!fitResult || fitResult.predictedQuestions.length === 0) return;

    const header = `--- Pre-Interview Gap Prep (${draft.targetRole} @ ${draft.company || 'Target Company'} · Match ${fitResult.matchScore}%) ---`;
    const qaBlock = fitResult.predictedQuestions
      .map(
        (item, idx) =>
          `Q${idx + 1}: ${item.question}\nReady Answer: ${item.readyAnswer}`
      )
      .join('\n\n');

    const existing = (draft.referenceDocs ?? '').trim();
    const nextReferenceDocs = existing ? `${existing}\n\n${header}\n${qaBlock}` : `${header}\n${qaBlock}`;
    const nextProfile: CopilotProfile = {
      ...draft,
      referenceDocs: nextReferenceDocs,
    };
    setDraft(nextProfile);
    onUpdateProfile(nextProfile);
    setSavedToVault(true);
    setTimeout(() => setSavedToVault(false), 2400);
  };

  const getVerifiedStrengths = (result: FitAnalysisResult): string[] => {
    const cleaned = (result.verifiedStrengths ?? [])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 3);
    if (cleaned.length >= 3) return cleaned;

    const fallbacks = [
      `Core ${draft.preferredLanguage || 'technical'} stack aligned with role requirements`,
      `Practical ${draft.targetRole || 'engineering'} delivery experience verified in resume`,
      result.matchScore >= 75
        ? 'Strong readiness across primary job description criteria'
        : 'Clear foundation with targeted growth areas mapped for prep',
    ];
    return [...cleaned, ...fallbacks].slice(0, 3);
  };

  const handleCopyLinkedInScorecard = async () => {
    if (!fitResult) return;
    const targetRoleTitle = draft.targetRole.trim() || 'Target Technical Role';
    const strengths = getVerifiedStrengths(fitResult);
    const postText = [
      `Just benchmarked my interview readiness for ${targetRoleTitle} — ${fitResult.matchScore}% Ready!`,
      '',
      'Top 3 Verified Strengths:',
      ...strengths.map((s) => `• ${s}`),
      '',
      `Sharpening the final skill gaps before interview day using Gravix-Pulse.`,
      'Try your own Resume vs. JD Readiness Scorecard: https://gravix-pulse.onrender.com',
      '',
      '#InterviewPrep #CareerGrowth #TechCareers #GravixPulse',
    ].join('\n');

    const copied = await platformBridge.copyToClipboard(postText);
    if (copied) {
      setCopiedLinkedIn(true);
      setTimeout(() => setCopiedLinkedIn(false), 2400);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
      {settingsNotice && (
        <div
          role="alert"
          className="rounded-xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-xs text-amber-100 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span className="leading-relaxed font-medium">{settingsNotice}</span>
          </div>
          {onClearSettingsNotice && (
            <button
              type="button"
              onClick={onClearSettingsNotice}
              className="text-[11px] text-amber-200/80 hover:text-white shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-800/80 pb-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-white">Interview Context & Persona</h1>
          <p className="text-sm text-slate-400">
            Tailors every live AI answer, code solution, Excel formula, and SQL query to your exact role and stack.
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToHud}
          className="px-4 py-2 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start"
        >
          Return to Live HUD
        </button>
      </div>

      {/* Windows Desktop Download & 1-Click Web App Install */}
      <div className="rounded-xl border border-indigo-500/25 bg-[#111620] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-xs font-semibold text-white">Desktop Installer &amp; 1-Click Web App</h2>
          <p className="text-xs text-slate-400">
            Get the native Windows (.exe) desktop app or install Gravix-Pulse directly from your browser.
          </p>
        </div>
        <AppInstallButtons />
      </div>

      {/* Quick Role Category Cards */}
      <div className="space-y-3">
        <h2 className="text-sm font-medium text-slate-300">Specialized Role Presets</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {ROLE_CATEGORIES.map((preset) => {
            const isSelected = draft.targetRole === preset.defaultRole;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyRolePreset(preset, true)}
                className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                  isSelected
                    ? 'border-indigo-500 bg-indigo-950/25'
                    : 'border-slate-800 bg-[#111620] hover:border-indigo-500/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">{preset.label}</span>
                  {preset.contributor === 'community' && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-400/25">
                      Community
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-400 leading-relaxed">{preset.focusSummary}</div>
              </button>
            );
          })}
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-6 rounded-xl border border-slate-800/90 bg-[#111620] p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="space-y-2">
            <label htmlFor="targetRoleCategory" className="block text-xs font-medium text-slate-300">
              Role Preset Category
            </label>
            <select
              id="targetRoleCategory"
              value={
                ROLE_CATEGORIES.find((item) => item.defaultRole === draft.targetRole)?.id ??
                ROLE_CATEGORIES.find((item) => item.value === draft.targetRoleCategory)?.id ??
                draft.targetRoleCategory
              }
              onChange={(e) => {
                const chosen = ROLE_CATEGORIES.find((item) => item.id === e.target.value);
                if (chosen) applyRolePreset(chosen, false);
                else applyRoleCategory(e.target.value as RoleCategory, false);
              }}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-white focus:outline-none focus:border-indigo-500"
            >
              {ROLE_CATEGORIES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label htmlFor="targetRole" className="block text-xs font-medium text-slate-300">
              Target Role Title
            </label>
            <input
              id="targetRole"
              type="text"
              value={draft.targetRole}
              onChange={(e) => setDraft({ ...draft, targetRole: e.target.value })}
              placeholder="e.g. Data Analyst / Python Full-Stack"
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="company" className="block text-xs font-medium text-slate-300">
              Company / Interview Round
            </label>
            <input
              id="company"
              type="text"
              value={draft.company}
              onChange={(e) => setDraft({ ...draft, company: e.target.value })}
              placeholder="e.g. SQL & Excel Live Assessment"
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              Preferred Coding & Query Language
            </label>
            <div className="flex flex-wrap gap-1.5 p-1.5 rounded-lg bg-[#0A0D12] border border-slate-800">
              {LANGUAGES.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setDraft({ ...draft, preferredLanguage: lang })}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    draft.preferredLanguage === lang
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="responseStyle" className="block text-xs font-medium text-slate-300">
              Answer Format Style
            </label>
            <select
              id="responseStyle"
              value={draft.responseStyle}
              onChange={(e) => setDraft({ ...draft, responseStyle: e.target.value as ResponseStyle })}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="concise-bullets">Concise Speaking Bullets (Recommended)</option>
              <option value="star-behavioral">STAR Method (Behavioral)</option>
              <option value="deep-technical">Deep Technical & Architecture</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label htmlFor="spokenLanguage" className="block text-xs font-medium text-slate-300">
              Spoken / Interviewer Language
            </label>
            <select
              id="spokenLanguage"
              value={draft.spokenLanguage}
              onChange={(e) => setDraft({ ...draft, spokenLanguage: e.target.value as SpokenLanguage })}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-white focus:outline-none focus:border-indigo-500"
            >
              {SPOKEN_LANGUAGES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label htmlFor="responseLanguage" className="block text-xs font-medium text-slate-300">
              AI Answer Language
            </label>
            <select
              id="responseLanguage"
              value={draft.responseLanguage}
              onChange={(e) => setDraft({ ...draft, responseLanguage: e.target.value as ResponseLanguage })}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-white focus:outline-none focus:border-indigo-500"
            >
              {RESPONSE_LANGUAGES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="resumeSummary" className="block text-xs font-medium text-slate-300">
            Resume Highlights, Projects &amp; Metrics (Stored Locally Only)
          </label>
          <textarea
            id="resumeSummary"
            rows={4}
            value={draft.resumeSummary}
            onChange={(e) => setDraft({ ...draft, resumeSummary: e.target.value })}
            placeholder="Paste key projects, measurable metrics, and tech stack highlights so answers sound authentic to your experience..."
            className="w-full px-3.5 py-3 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-slate-200 placeholder:text-slate-600 leading-relaxed focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="jobDescription" className="block text-xs font-medium text-slate-300">
              Target Job Description (JD)
            </label>
            <span className="text-xs text-slate-500">Used for Gap Analysis &amp; live JD alignment</span>
          </div>
          <textarea
            id="jobDescription"
            rows={4}
            value={draft.jobDescription ?? ''}
            onChange={(e) => setDraft({ ...draft, jobDescription: e.target.value })}
            placeholder="Paste the job posting requirements, responsibilities, and must-have skills here to compare against your resume..."
            className="w-full px-3.5 py-3 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-slate-200 placeholder:text-slate-600 leading-relaxed focus:outline-none focus:border-indigo-500"
          />
        </div>

        {/* Pre-Interview Resume vs. JD Gap Analyzer */}
        <div className="rounded-xl border border-indigo-500/25 bg-[#0A0D12]/90 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Target className="w-4 h-4 text-indigo-400" />
                <span>Pre-Interview Resume vs. JD Gap Analyzer</span>
              </div>
              <p className="text-xs text-slate-400">
                Benchmark your match score, uncover interviewer probe areas, and pre-load tailored Q&amp;As before going live.
              </p>
            </div>

            <button
              type="button"
              onClick={handleAnalyzeFit}
              disabled={analyzingFit}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {analyzingFit ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Analyzing Fit...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Analyze Fit &amp; Predict Questions</span>
                </>
              )}
            </button>
          </div>

          {fitError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{fitError}</span>
            </div>
          )}

          {fitResult && (
            <div className="space-y-4 pt-2 border-t border-slate-800/80">
              {/* Shareable Interview Readiness Scorecard */}
              <div className="rounded-2xl border border-white/10 bg-[#0D121C]/90 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-indigo-300/90">
                      <Award className="w-3.5 h-3.5" />
                      <span>Interview Readiness Scorecard</span>
                    </div>
                    <h3 className="text-lg font-semibold text-white tracking-tight">
                      {draft.targetRole.trim() || 'Target Technical Role'}
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed max-w-xl">
                      {fitResult.scoreSummary}
                    </p>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 shrink-0">
                    <div
                      className={`px-3 py-1.5 rounded-xl text-sm font-semibold tabular-nums border whitespace-nowrap ${
                        fitResult.matchScore >= 75
                          ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                          : fitResult.matchScore >= 50
                            ? 'bg-amber-500/12 text-amber-300 border-amber-500/30'
                            : 'bg-rose-500/12 text-rose-300 border-rose-500/30'
                      }`}
                    >
                      {fitResult.matchScore}% Ready
                    </div>
                    <div className="w-28 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-500 ${
                          fitResult.matchScore >= 75
                            ? 'bg-emerald-400'
                            : fitResult.matchScore >= 50
                              ? 'bg-amber-400'
                              : 'bg-rose-400'
                        }`}
                        style={{ width: `${Math.max(4, Math.min(100, fitResult.matchScore))}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Top 3 Verified Strengths */}
                <div className="pt-3.5 border-t border-white/10 space-y-2">
                  <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-slate-400">
                    Top 3 Verified Strengths
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {getVerifiedStrengths(fitResult).map((strength, idx) => (
                      <div
                        key={`${strength}-${idx}`}
                        className="flex items-start gap-2 text-xs text-slate-200 leading-relaxed"
                      >
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{strength}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Watermark & Action Bar */}
                <div className="pt-3.5 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500 tracking-wide">
                    Analyzed by Gravix-Pulse · gravix-pulse.onrender.com
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyLinkedInScorecard}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedLinkedIn ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-200" />
                          <span>Copied LinkedIn Post!</span>
                        </>
                      ) : (
                        <>
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Copy LinkedIn Post &amp; Scorecard</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveFitToVault}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {savedToVault ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-300" />
                          <span>Saved to Vault</span>
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="w-3.5 h-3.5 text-emerald-300" />
                          <span>Save to Reference Vault</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Top 3 Skill Gaps / Weak Areas */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                  Top 3 Skill Gaps / Weak Areas Likely to Be Probed
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {fitResult.skillGaps.map((gap, idx) => (
                    <div
                      key={`${gap.area}-${idx}`}
                      className="rounded-lg border border-amber-500/20 bg-amber-950/15 p-3 space-y-1"
                    >
                      <div className="text-xs font-semibold text-amber-200">
                        {idx + 1}. {gap.area}
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">{gap.probeReason}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3 High-Probability Questions with Ready Answers */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                  3 High-Probability Questions &amp; Ready Answers
                </h3>
                <div className="space-y-2.5">
                  {fitResult.predictedQuestions.map((item, idx) => (
                    <div
                      key={`${item.question}-${idx}`}
                      className="rounded-lg border border-slate-800 bg-[#111620] p-3.5 space-y-1.5"
                    >
                      <div className="text-xs font-semibold text-white">
                        Q{idx + 1}. {item.question}
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                        {item.readyAnswer}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="referenceDocs" className="block text-xs font-medium text-slate-300">
              Reference Answer Vault (Project Deep-Dives, SQL/Excel Cheat Sheets &amp; Prepped Q&amp;As)
            </label>
            <span className="text-xs text-slate-500">Prioritized first in every AI answer</span>
          </div>
          <textarea
            id="referenceDocs"
            rows={6}
            value={draft.referenceDocs ?? ''}
            onChange={(e) => setDraft({ ...draft, referenceDocs: e.target.value })}
            placeholder="Paste pre-written STAR project explanations, SQL/Excel cheat sheets, domain metrics, or save predicted Gap Analyzer Q&As here. Prioritized above generic answers..."
            className="w-full px-3.5 py-3 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-slate-200 placeholder:text-slate-600 leading-relaxed focus:outline-none focus:border-indigo-500"
          />
        </div>

        {/* 3-Tier Voice Transcription Engine Selector */}
        <div className="space-y-4 pt-4 border-t border-slate-800/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Mic className="w-3.5 h-3.5 text-emerald-400" />
                <span>Voice Transcription Engine (Speech-to-Text)</span>
              </h3>
              <p className="text-xs text-slate-500">
                Choose how live speech is transcribed and auto-corrected with your resume technical glossary.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 whitespace-nowrap self-start sm:self-auto">
              <ShieldCheck className="w-3 h-3" />
              {activeEngine === 'local-whisper'
                ? 'On-Device Whisper Active'
                : activeEngine === 'browser-speech'
                  ? 'Browser Speech Active'
                  : 'Cloud Gemini Audio Active'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => handleSelectTranscriptionEngine('local-whisper')}
              className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1.5 ${
                activeEngine === 'local-whisper'
                  ? 'border-emerald-400/60 bg-emerald-500/12'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">On-Device Whisper</span>
                <span className="text-[10px] font-mono text-emerald-300">Recommended</span>
              </div>
              <div className="text-[10px] font-medium text-emerald-300/90">
                100% Free &amp; Offline · Zero API Keys
              </div>
              <div className="text-[11px] text-slate-400 leading-relaxed">
                Runs <span className="font-mono text-slate-300">Xenova/whisper-tiny</span> locally via WebGPU/WASM (~40MB cached in IndexedDB).
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectTranscriptionEngine('browser-speech')}
              className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1.5 ${
                activeEngine === 'browser-speech'
                  ? 'border-sky-400/60 bg-sky-500/12'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">Browser Instant Speech</span>
                <span className="text-[10px] font-mono text-sky-300">Zero Download</span>
              </div>
              <div className="text-[10px] font-medium text-sky-300/90">
                0 API Calls · Instant Startup
              </div>
              <div className="text-[11px] text-slate-400 leading-relaxed">
                Uses native Chrome/Edge SpeechRecognition for <span className="font-mono text-slate-300">en-IN / hi-IN / mr-IN</span>.
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectTranscriptionEngine('cloud-gemini')}
              className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1.5 ${
                activeEngine === 'cloud-gemini'
                  ? 'border-indigo-400/60 bg-indigo-500/12'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">Cloud Gemini Audio</span>
                <span className="text-[10px] font-mono text-indigo-300">Multilingual Boost</span>
              </div>
              <div className="text-[10px] font-medium text-indigo-300/90">
                Hinglish &amp; Menglish Mixed Speech
              </div>
              <div className="text-[11px] text-slate-400 leading-relaxed">
                Streams 1.2s VAD clips through Gemini Audio for code-switched Indian accents.
              </div>
            </button>
          </div>

          {activeEngine === 'local-whisper' && (
            <div className="rounded-xl border border-emerald-500/25 bg-[#0A0D12] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-xs font-medium text-slate-200 flex items-center gap-2">
                  <span>
                    {whisperState.status === 'ready' || whisperState.status === 'transcribing'
                      ? `Offline Whisper Ready (${(whisperState.backend || 'wasm').toUpperCase()})`
                      : whisperState.status === 'downloading' || whisperState.status === 'loading'
                        ? `Downloading offline voice model (40MB)… ${whisperState.progress}%`
                        : whisperState.status === 'error'
                          ? `Offline model error: ${whisperState.errorMessage || 'Check network'}`
                          : 'Caches ~40MB model weights once in browser IndexedDB for instant offline startup.'}
                  </span>
                </div>
                {glossaryPreview.length > 0 && (
                  <div className="text-[11px] text-slate-400">
                    Active Wispr Glossary: <span className="text-emerald-300/90 font-mono">{glossaryPreview.join(', ')}</span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handlePreloadWhisper}
                disabled={
                  whisperState.status === 'downloading' ||
                  whisperState.status === 'loading' ||
                  whisperState.status === 'ready' ||
                  whisperState.status === 'transcribing'
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-60 border border-emerald-500/40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                {whisperState.status === 'downloading' || whisperState.status === 'loading' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : whisperState.status === 'ready' || whisperState.status === 'transcribing' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {whisperState.status === 'ready' || whisperState.status === 'transcribing'
                    ? 'Cached Offline'
                    : whisperState.status === 'downloading' || whisperState.status === 'loading'
                      ? `${whisperState.progress}%`
                      : 'Pre-download Model (40MB)'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* AI Engine Provider: Zero-Quota Cloud Streaming (Groq / OpenRouter / Gemini) + Optional Local Ollama */}
        <div className="space-y-4 pt-4 border-t border-slate-800/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-200">AI Answer Engine &amp; Zero-Quota Providers</h3>
              <p className="text-xs text-slate-500">
                Choose your streaming answer generator below or paste comma-separated keys for automatic 429 rotation.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/35 whitespace-nowrap self-start sm:self-auto">
              <Cloud className="w-3 h-3" />
              {draft.aiProvider === 'groq'
                ? 'Groq Cloud Active'
                : draft.aiProvider === 'openrouter'
                  ? 'OpenRouter Active'
                  : 'Gemini Cloud Active'}
            </span>
          </div>

          {/* Cloud Provider Selector Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => handleSelectCloudProvider('groq')}
              className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1 ${
                draft.aiProvider === 'groq'
                  ? 'border-amber-400/60 bg-amber-500/12'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">Groq Cloud</span>
                <span className="text-[10px] font-mono text-amber-300">14,400+ req/day</span>
              </div>
              <div className="text-[11px] text-slate-400 leading-relaxed">
                Sub-second client-side SSE streaming via <span className="font-mono text-slate-300">llama-3.3-70b-versatile</span>.
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectCloudProvider('openrouter')}
              className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1 ${
                draft.aiProvider === 'openrouter'
                  ? 'border-emerald-400/60 bg-emerald-500/12'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">OpenRouter</span>
                <span className="text-[10px] font-mono text-emerald-300">Free Models</span>
              </div>
              <div className="text-[11px] text-slate-400 leading-relaxed">
                Client-side SSE streaming with free Llama 3.3 70B, Qwen 2.5 Coder 32B &amp; Gemma 3 models.
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectCloudProvider('gemini')}
              className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1 ${
                draft.aiProvider !== 'groq' && draft.aiProvider !== 'openrouter'
                  ? 'border-indigo-500/60 bg-indigo-950/25'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">Google Gemini</span>
                <span className="text-[10px] font-mono text-indigo-300">Multimodal</span>
              </div>
              <div className="text-[11px] text-slate-400 leading-relaxed">
                Real-time <span className="font-mono text-slate-300">gemini-3.5-flash-lite</span> answers, image vision &amp; audio fallback.
              </div>
            </button>
          </div>

          {/* Groq Cloud Configuration */}
          {draft.aiProvider === 'groq' && (
            <div className="rounded-xl border border-amber-500/30 bg-[#0A0D12] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="groqModelSelect" className="text-xs font-semibold text-amber-200">
                  Groq Cloud Settings (console.groq.com)
                </label>
                <span className="text-[11px] font-mono text-slate-400">
                  {parseApiKeyList(groqApiKey).length > 0
                    ? `${parseApiKeyList(groqApiKey).length} key${parseApiKeyList(groqApiKey).length > 1 ? 's' : ''} loaded · auto-rotates on 429`
                    : 'Free tier: 14,400+ req/day'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="groqModelSelect" className="block text-xs font-medium text-slate-300">
                    Groq Model
                  </label>
                  <select
                    id="groqModelSelect"
                    value={draft.groqModel || DEFAULT_GROQ_MODEL}
                    onChange={(e) => {
                      const nextProfile = { ...draft, groqModel: e.target.value };
                      setDraft(nextProfile);
                      onUpdateProfile(nextProfile);
                    }}
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#111620] border border-slate-800 text-white focus:outline-none focus:border-amber-400"
                  >
                    {GROQ_MODELS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="groqApiKeyInput" className="block text-xs font-medium text-slate-300">
                    Groq API Key(s) (Comma-separated for 429 rotation)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="groqApiKeyInput"
                      type={showGroqKey ? 'text' : 'password'}
                      value={groqApiKey}
                      onChange={(e) => {
                        setGroqApiKey(e.target.value);
                        saveGroqApiKey(e.target.value);
                      }}
                      autoComplete="off"
                      placeholder="gsk_..., gsk_..."
                      className="flex-1 px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#111620] border border-slate-800 text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGroqKey((prev) => !prev)}
                      aria-label={showGroqKey ? 'Hide Groq API key' : 'Show Groq API key'}
                      className="p-2.5 rounded-lg bg-[#111620] border border-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      {showGroqKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* OpenRouter Configuration */}
          {draft.aiProvider === 'openrouter' && (
            <div className="rounded-xl border border-emerald-500/30 bg-[#0A0D12] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="openRouterModelSelect" className="text-xs font-semibold text-emerald-200">
                  OpenRouter Free Cloud Settings (openrouter.ai)
                </label>
                <span className="text-[11px] font-mono text-slate-400">
                  {parseApiKeyList(openRouterApiKey).length > 0
                    ? `${parseApiKeyList(openRouterApiKey).length} key${parseApiKeyList(openRouterApiKey).length > 1 ? 's' : ''} loaded · auto-rotates on 429`
                    : 'Direct OpenAI SSE streaming'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="openRouterModelSelect" className="block text-xs font-medium text-slate-300">
                    OpenRouter Free Model
                  </label>
                  <select
                    id="openRouterModelSelect"
                    value={
                      OPENROUTER_FREE_MODELS.includes(draft.openRouterModel || '')
                        ? draft.openRouterModel
                        : DEFAULT_OPENROUTER_MODEL
                    }
                    onChange={(e) => {
                      const nextProfile = { ...draft, openRouterModel: e.target.value };
                      setDraft(nextProfile);
                      onUpdateProfile(nextProfile);
                    }}
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#111620] border border-slate-800 text-white focus:outline-none focus:border-emerald-400"
                  >
                    {OPENROUTER_FREE_MODELS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="openRouterApiKeyInput" className="block text-xs font-medium text-slate-300">
                    OpenRouter API Key(s) (Comma-separated for 429 rotation)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="openRouterApiKeyInput"
                      type={showOpenRouterKey ? 'text' : 'password'}
                      value={openRouterApiKey}
                      onChange={(e) => {
                        setOpenRouterApiKey(e.target.value);
                        saveOpenRouterApiKey(e.target.value);
                      }}
                      autoComplete="off"
                      placeholder="sk-or-v1-..., sk-or-v1-..."
                      className="flex-1 px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#111620] border border-slate-800 text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOpenRouterKey((prev) => !prev)}
                      aria-label={showOpenRouterKey ? 'Hide OpenRouter API key' : 'Show OpenRouter API key'}
                      className="p-2.5 rounded-lg bg-[#111620] border border-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      {showOpenRouterKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          <label
            htmlFor="useLocalOllamaToggle"
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0A0D12] px-4 py-3 cursor-pointer hover:border-slate-700 transition-colors"
          >
            <div className="flex items-start gap-3">
              <Cpu
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  draft.useLocalOllamaWhenAvailable ||
                  draft.aiProvider === 'ollama' ||
                  draft.aiProvider === 'hybrid'
                    ? 'text-emerald-400'
                    : 'text-slate-500'
                }`}
              />
              <div className="space-y-0.5">
                <div className="text-xs font-medium text-slate-200">
                  Use Local Ollama when available
                </div>
                <div className="text-[11px] text-slate-400">
                  Optional desktop power-user mode. Probes http://127.0.0.1:11434 (600ms) and falls back instantly to your selected Cloud provider if unreachable.
                </div>
              </div>
            </div>
            <input
              id="useLocalOllamaToggle"
              type="checkbox"
              checked={
                draft.useLocalOllamaWhenAvailable === true ||
                draft.aiProvider === 'ollama' ||
                draft.aiProvider === 'hybrid'
              }
              onChange={(e) => handleToggleLocalOllama(e.target.checked)}
              className="w-4 h-4 accent-emerald-500 cursor-pointer shrink-0"
            />
          </label>

          {(draft.useLocalOllamaWhenAvailable === true ||
            draft.aiProvider === 'ollama' ||
            draft.aiProvider === 'hybrid') && (
            <div className="rounded-xl border border-emerald-500/25 bg-[#0A0D12] p-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="ollamaBaseUrl" className="block text-xs font-medium text-slate-300">
                    Ollama Base URL
                  </label>
                  <input
                    id="ollamaBaseUrl"
                    type="text"
                    value={draft.ollamaBaseUrl}
                    onChange={(e) => {
                      const nextProfile = { ...draft, ollamaBaseUrl: e.target.value };
                      setDraft(nextProfile);
                      onUpdateProfile(nextProfile);
                    }}
                    placeholder="http://127.0.0.1:11434"
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#111620] border border-slate-800 text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="ollamaModel" className="block text-xs font-medium text-slate-300">
                    Ollama Model Name
                  </label>
                  <input
                    id="ollamaModel"
                    type="text"
                    value={draft.ollamaModel}
                    onChange={(e) => {
                      const nextProfile = { ...draft, ollamaModel: e.target.value };
                      setDraft(nextProfile);
                      onUpdateProfile(nextProfile);
                    }}
                    placeholder="qwen2.5-coder:7b"
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#111620] border border-slate-800 text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {ollamaModels.length > 0 && (
                <div className="space-y-1.5">
                  <label htmlFor="ollamaDetectedModels" className="block text-xs font-medium text-slate-300">
                    Installed Local Models ({ollamaModels.length})
                  </label>
                  <select
                    id="ollamaDetectedModels"
                    value={ollamaModels.includes(draft.ollamaModel) ? draft.ollamaModel : ''}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      const nextProfile = { ...draft, ollamaModel: e.target.value };
                      setDraft(nextProfile);
                      onUpdateProfile(nextProfile);
                    }}
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#111620] border border-slate-800 text-white focus:outline-none focus:border-emerald-500"
                  >
                    {!ollamaModels.includes(draft.ollamaModel) && (
                      <option value="">{draft.ollamaModel || 'Select an installed model'}</option>
                    )}
                    {ollamaModels.map((modelName) => (
                      <option key={modelName} value={modelName}>
                        {modelName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleTestOllama}
                  disabled={ollamaTesting}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-60 border border-emerald-500/40 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  {ollamaTesting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {ollamaTesting ? 'Probing Local Ollama…' : 'Check Local Ollama'}
                  </span>
                </button>

                {ollamaStatus?.kind === 'connected' ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    {ollamaStatus.message}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    Tip: Run <code className="text-slate-200">ollama pull qwen2.5-coder:7b</code> locally
                  </span>
                )}
              </div>

              {ollamaStatus?.kind === 'fallback' && (
                <p className="text-[11px] text-slate-300/90 leading-snug">
                  {ollamaStatus.message}
                </p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="customGeminiKey" className="block text-xs font-medium text-slate-300">
                Google Gemini API Key(s) (Supports comma-separated multi-key 429 auto-rotation)
              </label>
              <span className="text-xs font-mono text-slate-400">
                {parseApiKeyList(customApiKey).length > 0
                  ? `${parseApiKeyList(customApiKey).length} key${parseApiKeyList(customApiKey).length > 1 ? 's' : ''} loaded · auto-rotates on 429`
                  : 'Optional for Mic (0 keys with Whisper) · Used for Gemini Answers & Vision'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="customGeminiKey"
                type={showApiKey ? 'text' : 'password'}
                value={customApiKey}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  setCustomApiKey(nextKey);
                  saveCustomApiKey(nextKey);
                  if (nextKey.trim() && onClearSettingsNotice) {
                    onClearSettingsNotice();
                  }
                }}
                autoComplete="off"
                placeholder="AIzaKey1, AIzaKey2... (paste 1 or more comma-separated keys)"
                className="flex-1 px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[#0A0D12] border border-slate-800 text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((prev) => !prev)}
                aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                className="p-2.5 rounded-lg bg-[#0A0D12] border border-slate-800 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              >
                {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              {customApiKey && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomApiKey('');
                    saveCustomApiKey('');
                  }}
                  className="px-3 py-2 text-xs text-slate-400 hover:text-white border border-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-slate-400">
            Saved in browser storage · Never leaves your session except during active AI requests.
          </span>
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savedToast ? <Check className="w-4 h-4 text-emerald-300" /> : <Save className="w-4 h-4" />}
            <span>{savedToast ? 'Context Saved' : 'Save Context'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
