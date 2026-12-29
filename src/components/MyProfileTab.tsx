import { useRef, useState } from 'react';
import {
  Briefcase,
  Building2,
  Check,
  FileText,
  GraduationCap,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import type { CopilotProfile, InterviewRound, ResumeHighlights } from '../types/copilot';
import {
  autoExtractResumeHighlights,
  EMPTY_RESUME_HIGHLIGHTS,
  extractTextFromResumeFile,
  formatHighlightsAsSummary,
  hasCustomResume,
} from '../utils/resumeParser';

interface MyProfileTabProps {
  profile: CopilotProfile;
  onUpdateProfile: (next: CopilotProfile) => void;
  onBackToHud: () => void;
}

const ROUND_OPTIONS: Array<{
  id: InterviewRound;
  label: string;
  desc: string;
}> = [
  {
    id: 'hr',
    label: 'HR Round',
    desc: 'Zero code. Warm first-person storytelling, projects, strengths, motivation & availability.',
  },
  {
    id: 'tech',
    label: 'Tech Round',
    desc: 'Role-specific depth, architecture reasoning & code/SQL only when explicitly asked.',
  },
  {
    id: 'managerial',
    label: 'Managerial',
    desc: 'Business impact, ownership, trade-offs & concise STAR stories from your real projects.',
  },
];

export function MyProfileTab({ profile, onUpdateProfile, onBackToHud }: MyProfileTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [extractingFile, setExtractingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [justExtracted, setJustExtracted] = useState(false);
  const [newSkill, setNewSkill] = useState('');
  const [newProject, setNewProject] = useState('');
  const [newEdu, setNewEdu] = useState('');

  const resumeText = profile.resumeFullText || profile.resumeSummary || '';
  const highlights: ResumeHighlights = profile.resumeHighlights ?? EMPTY_RESUME_HIGHLIGHTS;
  const activeRound: InterviewRound = profile.interviewRound ?? 'tech';
  const resumeReady = hasCustomResume(profile);

  const patchProfile = (patch: Partial<CopilotProfile>) => {
    onUpdateProfile({
      ...profile,
      ...patch,
    });
  };

  const commitHighlights = (nextHighlights: ResumeHighlights, rawOverride?: string) => {
    const raw = rawOverride ?? resumeText;
    const summary = formatHighlightsAsSummary(nextHighlights, raw);
    patchProfile({
      resumeHighlights: nextHighlights,
      resumeFullText: raw,
      resumeSummary: summary,
    });
  };

  const handleResumeFile = async (file: File) => {
    setFileError(null);
    setExtractingFile(true);
    try {
      const extractedText = await extractTextFromResumeFile(file);
      const parsedHighlights = autoExtractResumeHighlights(extractedText);
      const summary = formatHighlightsAsSummary(parsedHighlights, extractedText);
      patchProfile({
        resumeFileName: file.name,
        resumeFullText: extractedText,
        resumeHighlights: parsedHighlights,
        resumeSummary: summary,
      });
      setJustExtracted(true);
      window.setTimeout(() => setJustExtracted(false), 2200);
    } catch (err) {
      setFileError(
        err instanceof Error ? err.message : 'Could not read this file. Try pasting your text instead.'
      );
    } finally {
      setExtractingFile(false);
    }
  };

  const handleAutoExtract = () => {
    const source = resumeText.trim();
    if (!source) {
      setFileError('Upload a PDF/TXT/MD file or paste your resume text first.');
      return;
    }
    setFileError(null);
    const parsedHighlights = autoExtractResumeHighlights(source);
    commitHighlights(parsedHighlights, source);
    setJustExtracted(true);
    window.setTimeout(() => setJustExtracted(false), 2000);
  };

  const handleClearResume = () => {
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    patchProfile({
      resumeFileName: '',
      resumeFullText: '',
      resumeSummary: '',
      resumeHighlights: { ...EMPTY_RESUME_HIGHLIGHTS },
    });
  };

  const handleAddSkill = () => {
    const skill = newSkill.trim();
    if (!skill) return;
    if (highlights.coreTechStack.some((s) => s.toLowerCase() === skill.toLowerCase())) {
      setNewSkill('');
      return;
    }
    commitHighlights({
      ...highlights,
      coreTechStack: [...highlights.coreTechStack, skill],
    });
    setNewSkill('');
  };

  const handleRemoveSkill = (idx: number) => {
    commitHighlights({
      ...highlights,
      coreTechStack: highlights.coreTechStack.filter((_, i) => i !== idx),
    });
  };

  const handleAddProject = () => {
    const proj = newProject.trim();
    if (!proj) return;
    commitHighlights({
      ...highlights,
      topProjects: [...highlights.topProjects, proj],
    });
    setNewProject('');
  };

  const handleUpdateProject = (idx: number, val: string) => {
    const next = [...highlights.topProjects];
    next[idx] = val;
    commitHighlights({ ...highlights, topProjects: next });
  };

  const handleRemoveProject = (idx: number) => {
    commitHighlights({
      ...highlights,
      topProjects: highlights.topProjects.filter((_, i) => i !== idx),
    });
  };

  const handleAddEdu = () => {
    const edu = newEdu.trim();
    if (!edu) return;
    commitHighlights({
      ...highlights,
      educationAndCerts: [...highlights.educationAndCerts, edu],
    });
    setNewEdu('');
  };

  const handleRemoveEdu = (idx: number) => {
    commitHighlights({
      ...highlights,
      educationAndCerts: highlights.educationAndCerts.filter((_, i) => i !== idx),
    });
  };

  return (
    <div className="p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-white/10">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-white">My Profile &amp; Resume Brain</h2>
            {resumeReady ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                <Check className="w-2.5 h-2.5" />
                Personalized
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/12 text-amber-200 border border-amber-500/30">
                No Resume Yet
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Saved privately in your browser and injected into every live Gemini &amp; local Ollama answer.
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToHud}
          className="self-start sm:self-auto px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg cursor-pointer whitespace-nowrap"
        >
          Done
        </button>
      </div>

      {/* 1. Resume File Upload & Editable Raw Text */}
      <section className="space-y-3">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleResumeFile(file);
          }}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleResumeFile(file);
          }}
          className={`rounded-xl border border-dashed p-3.5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            dragActive
              ? 'border-indigo-400 bg-indigo-500/10'
              : 'border-white/15 bg-black/25 hover:border-white/25'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center shrink-0">
              {extractingFile ? (
                <Loader2 className="w-4 h-4 text-indigo-300 animate-spin" />
              ) : (
                <FileText className="w-4 h-4 text-indigo-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-white truncate">
                {extractingFile
                  ? 'Extracting readable text from resume…'
                  : profile.resumeFileName
                    ? profile.resumeFileName
                    : 'Upload Resume (.pdf, .txt, .md)'}
              </div>
              <div className="text-[11px] text-slate-400">
                1-click client-side extraction — never uploaded to third-party storage.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={extractingFile}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{profile.resumeFileName ? 'Replace File' : 'Upload Resume'}</span>
            </button>
            {(profile.resumeFileName || resumeReady) && (
              <button
                type="button"
                onClick={handleClearResume}
                title="Clear / Replace Resume"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-300 hover:text-rose-300 bg-white/5 hover:bg-rose-500/10 border border-white/10 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {fileError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
            {fileError}
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="profileResumeText" className="text-xs font-medium text-slate-300">
              Resume Text (Editable)
            </label>
            <button
              type="button"
              onClick={handleAutoExtract}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-indigo-200 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {justExtracted ? (
                <>
                  <Check className="w-3 h-3 text-emerald-300" />
                  <span>Highlights Extracted</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3 h-3" />
                  <span>Auto-Extract Key Highlights</span>
                </>
              )}
            </button>
          </div>
          <textarea
            id="profileResumeText"
            rows={5}
            value={resumeText}
            onChange={(e) => {
              const nextText = e.target.value;
              patchProfile({
                resumeFullText: nextText,
                resumeSummary: nextText,
              });
            }}
            placeholder="Upload your PDF/TXT/MD resume above or paste your full resume text here..."
            className="w-full px-3 py-2.5 text-xs rounded-xl bg-black/40 border border-white/10 text-slate-200 placeholder:text-slate-500 leading-relaxed focus:outline-none focus:border-indigo-400"
          />
        </div>
      </section>

      {/* 2. Structured Editable Key Highlights */}
      <section className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <UserRound className="w-3.5 h-3.5 text-indigo-300" />
            <span>Structured Resume Highlights</span>
          </div>
          <span className="text-[11px] text-slate-500">Editable · Auto-saved</span>
        </div>

        {/* Full Name */}
        <div className="space-y-1">
          <label htmlFor="highlightFullName" className="block text-[11px] font-medium text-slate-400">
            Full Name
          </label>
          <input
            id="highlightFullName"
            type="text"
            value={highlights.fullName}
            onChange={(e) => commitHighlights({ ...highlights, fullName: e.target.value })}
            placeholder="e.g., Gaurav Bachhav"
            className="w-full h-8 px-3 text-xs rounded-lg bg-black/45 border border-white/10 text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-400"
          />
        </div>

        {/* Core Tech Stack Chips */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
            <Layers className="w-3 h-3" />
            <span>Core Tech Stack ({highlights.coreTechStack.length})</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {highlights.coreTechStack.map((skill, idx) => (
              <span
                key={`${skill}-${idx}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-indigo-500/15 text-indigo-200 border border-indigo-400/25"
              >
                <span>{skill}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveSkill(idx)}
                  aria-label={`Remove ${skill}`}
                  className="text-indigo-300/70 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <div className="inline-flex items-center gap-1">
              <input
                type="text"
                value={newSkill}
                onChange={(e) => setNewSkill(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddSkill();
                  }
                }}
                placeholder="+ Add skill"
                className="h-6 w-28 px-2 text-[11px] rounded-full bg-black/45 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              {newSkill.trim() && (
                <button
                  type="button"
                  onClick={handleAddSkill}
                  aria-label="Add skill"
                  className="w-6 h-6 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white inline-flex items-center justify-center cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Top Projects with Metrics */}
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-slate-400">
            Top Projects &amp; Metrics ({highlights.topProjects.length})
          </div>
          <div className="space-y-1.5">
            {highlights.topProjects.map((proj, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={proj}
                  onChange={(e) => handleUpdateProject(idx, e.target.value)}
                  className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-lg bg-black/45 border border-white/10 text-slate-100 focus:outline-none focus:border-indigo-400"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveProject(idx)}
                  aria-label="Remove project"
                  className="p-1.5 text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newProject}
                onChange={(e) => setNewProject(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddProject();
                  }
                }}
                placeholder="Add project with metric (e.g., Built FastAPI billing app reducing latency by 38%)"
                className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-lg bg-black/35 border border-dashed border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              <button
                type="button"
                onClick={handleAddProject}
                className="h-8 px-2.5 text-[11px] font-medium text-slate-200 bg-white/8 hover:bg-white/14 border border-white/10 rounded-lg cursor-pointer shrink-0"
              >
                Add
              </button>
            </div>
          </div>
        </div>

        {/* Education & Certifications */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
            <GraduationCap className="w-3 h-3" />
            <span>Education &amp; Certifications ({highlights.educationAndCerts.length})</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {highlights.educationAndCerts.map((item, idx) => (
              <span
                key={`${item}-${idx}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] bg-white/6 text-slate-200 border border-white/10"
              >
                <span className="truncate max-w-[320px]">{item}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveEdu(idx)}
                  aria-label="Remove education or certification"
                  className="text-slate-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newEdu}
              onChange={(e) => setNewEdu(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddEdu();
                }
              }}
              placeholder="Add degree or certification (e.g., B.E. Computer Engg, AWS CCP)"
              className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-lg bg-black/35 border border-dashed border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
            />
            <button
              type="button"
              onClick={handleAddEdu}
              className="h-8 px-2.5 text-[11px] font-medium text-slate-200 bg-white/8 hover:bg-white/14 border border-white/10 rounded-lg cursor-pointer shrink-0"
            >
              Add
            </button>
          </div>
        </div>
      </section>

      {/* 3. Target Role, Company & JD Context */}
      <section className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <Briefcase className="w-3.5 h-3.5 text-indigo-300" />
          <span>Target Role, Company &amp; Job Description</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="profileTargetRole" className="block text-[11px] font-medium text-slate-400">
              Target Role Title
            </label>
            <input
              id="profileTargetRole"
              type="text"
              value={profile.targetRole}
              onChange={(e) => patchProfile({ targetRole: e.target.value })}
              placeholder="e.g., Python Full-Stack Developer, Data Analyst, SDE Intern"
              className="w-full h-9 px-3 text-xs rounded-lg bg-black/45 border border-white/10 text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-400"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="profileCompany" className="flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <Building2 className="w-3 h-3" />
              <span>Target Company Name (Optional)</span>
            </label>
            <input
              id="profileCompany"
              type="text"
              value={profile.company}
              onChange={(e) => patchProfile({ company: e.target.value })}
              placeholder="e.g., Think41, Deloitte"
              className="w-full h-9 px-3 text-xs rounded-lg bg-black/45 border border-white/10 text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-400"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="profileJd" className="block text-[11px] font-medium text-slate-400">
            Job Description (JD) / Key Requirements
          </label>
          <textarea
            id="profileJd"
            rows={4}
            value={profile.jobDescription ?? ''}
            onChange={(e) => patchProfile({ jobDescription: e.target.value })}
            placeholder="Paste must-have skills, responsibilities, and company context so live answers map directly to the role..."
            className="w-full px-3 py-2.5 text-xs rounded-lg bg-black/45 border border-white/10 text-slate-200 placeholder:text-slate-600 leading-relaxed focus:outline-none focus:border-indigo-400"
          />
        </div>
      </section>

      {/* 4. Active Interview Round Switcher */}
      <section className="space-y-2">
        <div className="text-xs font-semibold text-white">Active Interview Round</div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {ROUND_OPTIONS.map((round) => {
            const isSelected = activeRound === round.id;
            return (
              <button
                key={round.id}
                type="button"
                onClick={() => patchProfile({ interviewRound: round.id })}
                className={`text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-1 ${
                  isSelected
                    ? round.id === 'hr'
                      ? 'border-emerald-400/60 bg-emerald-500/12'
                      : round.id === 'managerial'
                        ? 'border-amber-400/60 bg-amber-500/12'
                        : 'border-indigo-400/60 bg-indigo-500/15'
                    : 'border-white/10 bg-black/25 hover:border-white/25'
                }`}
              >
                <div className="text-xs font-semibold text-white">{round.label}</div>
                <p className="text-[11px] text-slate-400 leading-snug">{round.desc}</p>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
