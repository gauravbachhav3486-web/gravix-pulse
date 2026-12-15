import { useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Cloud,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  Target,
} from 'lucide-react';
import type {
  AiProvider,
  CopilotProfile,
  FitAnalysisResult,
  PreferredLanguage,
  ResponseLanguage,
  ResponseStyle,
  RoleCategory,
  SpokenLanguage,
} from '../types/copilot';
import { analyzeResumeVsJdFit, fetchOllamaInstalledModels } from '../utils/aiStream';
import { AppInstallButtons } from './AppInstallButtons';
import {
  loadCustomApiKey,
  loadLastFitAnalysis,
  saveCustomApiKey,
  saveLastFitAnalysis,
} from '../utils/storage';

interface ContextSetupViewProps {
  profile: CopilotProfile;
  onUpdateProfile: (next: CopilotProfile) => void;
  onBackToHud: () => void;
}

const ROLE_CATEGORIES: Array<{
  value: RoleCategory;
  label: string;
  focusSummary: string;
  defaultRole: string;
  defaultLanguage: PreferredLanguage;
  defaultStyle: ResponseStyle;
  sampleResume: string;
}> = [
  {
    value: 'python-fullstack',
    label: 'Python Full-Stack Developer',
    focusSummary: 'Python · Django/FastAPI · REST · React/JS · SQL · System Architecture',
    defaultRole: 'Python Full-Stack Developer',
    defaultLanguage: 'Python',
    defaultStyle: 'deep-technical',
    sampleResume:
      'Built scalable REST & async APIs with Python, FastAPI, Django, PostgreSQL, and Redis paired with modern React/JavaScript frontends, Dockerized CI/CD, and clean modular architecture.',
  },
  {
    value: 'sde-dsa',
    label: 'Software Engineer (SDE / DSA)',
    focusSummary: 'Algorithms · Big-O Complexity · Modular Code · Edge Cases · System Design',
    defaultRole: 'Software Engineer (SDE)',
    defaultLanguage: 'JavaScript / TypeScript',
    defaultStyle: 'deep-technical',
    sampleResume:
      'Strong foundation in data structures, graphs, dynamic programming, sliding window, and distributed system design. Experienced in writing clean modular code with optimal time and space complexity.',
  },
  {
    value: 'data-analyst',
    label: 'Data Analyst (Excel, SQL, BI)',
    focusSummary: 'XLOOKUP / INDEX-MATCH · SQL Window Functions · Power BI DAX · Business KPIs',
    defaultRole: 'Senior Data Analyst',
    defaultLanguage: 'SQL',
    defaultStyle: 'concise-bullets',
    sampleResume:
      'Analyzed multi-million-row datasets using SQL window functions, CTEs, complex joins, Excel dynamic arrays/XLOOKUP/Pivot tables, and Power BI DAX & Tableau dashboards to drive executive KPI decisions.',
  },
  {
    value: 'data-scientist',
    label: 'Data Scientist / ML Engineer',
    focusSummary: 'Pandas · NumPy · EDA · Feature Engineering · Scikit-Learn · Evaluation Metrics',
    defaultRole: 'Data Scientist / ML Engineer',
    defaultLanguage: 'Python',
    defaultStyle: 'deep-technical',
    sampleResume:
      'Built end-to-end ML pipelines using Python, Pandas, NumPy, Scikit-Learn, and XGBoost. Experienced in hypothesis testing, A/B experimentation, feature engineering, class imbalance handling, and ROC-AUC/RMSE optimization.',
  },
  {
    value: 'custom',
    label: 'General / Custom Role',
    focusSummary: 'Adapts dynamically to your pasted job description and resume highlights',
    defaultRole: 'Custom Tech / Product Role',
    defaultLanguage: 'Python',
    defaultStyle: 'concise-bullets',
    sampleResume:
      'Paste the target job description, key responsibilities, and your background highlights here so Gravix-Pulse adapts dynamically to your exact role.',
  },
];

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

export function ContextSetupView({ profile, onUpdateProfile, onBackToHud }: ContextSetupViewProps) {
  const [draft, setDraft] = useState<CopilotProfile>(profile);
  const [customApiKey, setCustomApiKey] = useState<string>(() => loadCustomApiKey());
  const [showApiKey, setShowApiKey] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [analyzingFit, setAnalyzingFit] = useState(false);
  const [fitError, setFitError] = useState<string | null>(null);
  const [fitResult, setFitResult] = useState<FitAnalysisResult | null>(() => loadLastFitAnalysis());
  const [savedToVault, setSavedToVault] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaTesting, setOllamaTesting] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const handleSelectAiProvider = (provider: AiProvider) => {
    const nextProfile: CopilotProfile = {
      ...draft,
      aiProvider: provider,
      ollamaBaseUrl: draft.ollamaBaseUrl?.trim() || 'http://localhost:11434',
      ollamaModel: draft.ollamaModel?.trim() || 'qwen2.5-coder:7b',
    };
    setDraft(nextProfile);
    onUpdateProfile(nextProfile);
    setOllamaStatus(null);
  };

  const handleTestOllama = async () => {
    const baseUrl = draft.ollamaBaseUrl?.trim() || 'http://localhost:11434';
    setOllamaTesting(true);
    setOllamaStatus(null);
    try {
      const models = await fetchOllamaInstalledModels(baseUrl);
      setOllamaModels(models);
      if (models.length > 0) {
        const currentModel = draft.ollamaModel?.trim();
        const chosenModel = currentModel && models.includes(currentModel) ? currentModel : models[0];
        const nextProfile: CopilotProfile = {
          ...draft,
          ollamaBaseUrl: baseUrl,
          ollamaModel: chosenModel,
        };
        setDraft(nextProfile);
        onUpdateProfile(nextProfile);
        setOllamaStatus({
          kind: 'success',
          message: `Connected to ${baseUrl} · ${models.length} local ${
            models.length === 1 ? 'model' : 'models'
          } found.`,
        });
      } else {
        setOllamaStatus({
          kind: 'error',
          message: `Connected to ${baseUrl}, but no local models are installed yet. Run: ollama pull qwen2.5-coder:7b`,
        });
      }
    } catch (err) {
      setOllamaStatus({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : `Could not reach Ollama at ${baseUrl}. Run "ollama serve" locally.`,
      });
    } finally {
      setOllamaTesting(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProfile(draft);
    saveCustomApiKey(customApiKey);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  };

  const applyRoleCategory = (category: RoleCategory, overwriteResume = false) => {
    const preset = ROLE_CATEGORIES.find((r) => r.value === category);
    if (!preset) return;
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

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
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
            const isSelected = draft.targetRoleCategory === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => applyRoleCategory(preset.value, true)}
                className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                  isSelected
                    ? 'border-indigo-500 bg-indigo-950/25'
                    : 'border-slate-800 bg-[#111620] hover:border-indigo-500/60'
                }`}
              >
                <div className="text-xs font-semibold text-slate-100">{preset.label}</div>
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
              value={draft.targetRoleCategory}
              onChange={(e) => applyRoleCategory(e.target.value as RoleCategory, false)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-white focus:outline-none focus:border-indigo-500"
            >
              {ROLE_CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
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
              {/* Match Score Banner */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#111620] p-3.5">
                <div className="space-y-1 flex-1">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                      Resume-to-JD Match Score
                    </span>
                    <span
                      className={`text-sm font-bold px-2 py-0.5 rounded-md ${
                        fitResult.matchScore >= 75
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : fitResult.matchScore >= 50
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                      }`}
                    >
                      {fitResult.matchScore}%
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{fitResult.scoreSummary}</p>
                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden mt-1.5">
                    <div
                      className={`h-full transition-all duration-500 ${
                        fitResult.matchScore >= 75
                          ? 'bg-emerald-500'
                          : fitResult.matchScore >= 50
                            ? 'bg-amber-500'
                            : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.max(4, Math.min(100, fitResult.matchScore))}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveFitToVault}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-200 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                >
                  {savedToVault ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Saved to Reference Vault</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Save Answers to Reference Vault</span>
                    </>
                  )}
                </button>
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

        {/* AI Provider Selector: Google Gemini vs. Local Ollama */}
        <div className="space-y-4 pt-4 border-t border-slate-800/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-200">AI Engine Provider</h3>
              <p className="text-xs text-slate-500">
                Choose fast cloud Gemini or 100% free offline Local Ollama with zero API keys or rate limits.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleSelectAiProvider('gemini')}
              className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer flex items-start gap-3 ${
                draft.aiProvider !== 'ollama'
                  ? 'border-indigo-500 bg-indigo-950/30'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-700'
              }`}
            >
              <Cloud
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  draft.aiProvider !== 'ollama' ? 'text-indigo-400' : 'text-slate-400'
                }`}
              />
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-white">Google Gemini (Cloud / Fast)</div>
                <div className="text-[11px] text-slate-400">
                  Sub-second streaming, screen vision &amp; Google Search grounding.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectAiProvider('ollama')}
              className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer flex items-start gap-3 ${
                draft.aiProvider === 'ollama'
                  ? 'border-emerald-500 bg-emerald-950/25'
                  : 'border-slate-800 bg-[#0A0D12] hover:border-slate-700'
              }`}
            >
              <Cpu
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  draft.aiProvider === 'ollama' ? 'text-emerald-400' : 'text-slate-400'
                }`}
              />
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-white">Local Ollama (Offline / 100% Free)</div>
                <div className="text-[11px] text-slate-400">
                  Runs locally on your machine with zero API keys or rate limits.
                </div>
              </div>
            </button>
          </div>

          {draft.aiProvider === 'ollama' ? (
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
                    placeholder="http://localhost:11434"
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
                    {ollamaTesting
                      ? 'Checking Local Ollama...'
                      : 'Test Connection & Fetch Installed Models'}
                  </span>
                </button>

                <span className="text-[11px] text-slate-400">
                  Tip: Run <code className="text-slate-200">ollama pull qwen2.5-coder:7b</code> locally
                </span>
              </div>

              {ollamaStatus && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    ollamaStatus.kind === 'success'
                      ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200'
                      : 'border-rose-500/30 bg-rose-950/30 text-rose-200'
                  }`}
                >
                  {ollamaStatus.message}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="customGeminiKey" className="block text-xs font-medium text-slate-300">
                  Custom Gemini API Key (Optional)
                </label>
                <span className="text-xs text-slate-500">
                  Leave blank to use server default key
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
                  }}
                  autoComplete="off"
                  placeholder="AIza... (optional override, saved in localStorage)"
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
          )}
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
