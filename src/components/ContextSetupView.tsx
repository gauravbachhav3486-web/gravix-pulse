import { useState } from 'react';
import { Check, Eye, EyeOff, Save } from 'lucide-react';
import type {
  CopilotProfile,
  PreferredLanguage,
  ResponseLanguage,
  ResponseStyle,
  RoleCategory,
  SpokenLanguage,
} from '../types/copilot';
import { loadCustomApiKey, saveCustomApiKey } from '../utils/storage';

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
      'Paste the target job description, key responsibilities, and your background highlights here so Gravix Pulse adapts dynamically to your exact role.',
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
            Resume Highlights, Projects & Metrics (Stored Locally Only)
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
            <label htmlFor="referenceDocs" className="block text-xs font-medium text-slate-300">
              Reference Answer Vault (Project Deep-Dives, SQL/Excel Cheat Sheets &amp; Job Description)
            </label>
            <span className="text-xs text-slate-500">Prioritized first in every AI answer</span>
          </div>
          <textarea
            id="referenceDocs"
            rows={6}
            value={draft.referenceDocs ?? ''}
            onChange={(e) => setDraft({ ...draft, referenceDocs: e.target.value })}
            placeholder="Paste pre-written STAR project explanations, SQL/Excel cheat sheets, domain metrics, or the target company's Job Description. Saved in localStorage and prioritized above generic answers..."
            className="w-full px-3.5 py-3 text-sm rounded-lg bg-[#0A0D12] border border-slate-800 text-slate-200 placeholder:text-slate-600 leading-relaxed focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-800/80">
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
              onChange={(e) => setCustomApiKey(e.target.value)}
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
