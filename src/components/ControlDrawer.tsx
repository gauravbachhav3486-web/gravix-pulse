import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Printer,
  Search,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { platformBridge } from '../core';
import { downloadSessionReportMarkdown, printSessionReportPdf } from '../utils/sessionReport';
import type {
  AnswerCard,
  CopilotProfile,
  InterviewRound,
  RatingRoleTag,
  RatingsSummary,
  RoomPresence,
  SettingsSection,
  StealthConfig,
  TranscriptEntry,
} from '../types/copilot';
import { AppInstallButtons } from './AppInstallButtons';
import { ContextSetupView } from './ContextSetupView';
import { DiagnosticsView } from './DiagnosticsView';
import { MyProfileTab } from './MyProfileTab';
import { PhoneSyncView } from './PhoneSyncView';
import { RatingPillButton, RatingsFeedbackPopover } from './RatingsFeedbackPopover';
import { SessionHistoryView } from './SessionHistoryView';
import { StealthGuideView } from './StealthGuideView';

export type DrawerTab = SettingsSection | 'faq';

interface ControlDrawerProps {
  isElectron: boolean;
  activeTab: DrawerTab;
  onChangeTab: (tab: DrawerTab) => void;
  onClose: () => void;
  profile: CopilotProfile;
  onUpdateProfile: (next: CopilotProfile) => void;
  stealthConfig: StealthConfig;
  onUpdateStealth: (patch: Partial<StealthConfig>) => void;
  presence: RoomPresence;
  answers: AnswerCard[];
  transcript: TranscriptEntry[];
  onClearAnswers: () => void;
  onRegenerateRoom: () => void;
  onExportNotes: () => void;
  exportingNotes: boolean;
  onDetachHud: () => void;
  onEnterFocusNotes: () => void;
  onOpenAskPaste: () => void;
  systemAudioActive?: boolean;
  onToggleSystemAudio?: () => void;
  ratingsSummary: RatingsSummary;
  onUpdateRatingsSummary: (next: RatingsSummary) => void;
  settingsNotice?: string | null;
  onClearSettingsNotice?: () => void;
}

const DRAWER_TABS: Array<{ id: DrawerTab; label: string }> = [
  { id: 'profile', label: 'My Profile & Resume' },
  { id: 'context', label: 'Settings & JD Gap' },
  { id: 'faq', label: 'Quick Start & FAQ' },
  { id: 'history', label: 'History' },
  { id: 'sync', label: 'Phone Sync' },
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'stealth', label: 'Privacy Guide' },
];

const DRAWER_ROUNDS: Array<{ id: InterviewRound; label: string }> = [
  { id: 'hr', label: 'HR' },
  { id: 'tech', label: 'Tech' },
  { id: 'managerial', label: 'Managerial' },
];

const FAQ_ITEMS = [
  {
    id: 'free-api-key',
    question: '1. How do I get a free Gemini API key?',
    answer:
      'Visit aistudio.google.com, sign in with Google, and click "Create API key". Paste it into Settings & JD Gap -> Custom Gemini API Key where it stays saved locally in your browser.',
  },
  {
    id: 'audio-capture',
    question: '2. How does audio capture work without screen-recording prompts?',
    answer:
      'In the browser, click the Mic button on the Dynamic Island pill to capture live speech with zero screen-recording permissions. On the Windows desktop app, click System Audio inside the pill or drawer for silent OS audio loopback (no screen picker or video capture).',
  },
  {
    id: 'mixed-languages',
    question: '3. Does it support English, Hindi, Marathi, Hinglish, and Menglish?',
    answer:
      'Yes. Set Spoken Language to Auto (MR/HI/EN) or enable Hybrid Mode (Gemini detection + Local Ollama answers) so technical terms, SQL, and code stay in crisp English.',
  },
  {
    id: 'privacy-protection',
    question: '4. How does Gravix-Pulse stay excluded from screen shares and screenshots?',
    answer:
      'The Windows desktop app turns on OS-level content protection (setContentProtection) by default so it stays visible to you and excluded from OS screen shares and screenshots. In a browser, use Float HUD or press Ctrl + Shift + H for Focus Notes.',
  },
  {
    id: 'paste-input',
    question: '5. How do I analyze a coding problem or text without screen recording?',
    answer:
      'Copy any text, code, or screenshot (Win+Shift+S / Cmd+Shift+4) and press Ctrl + V directly inside Gravix-Pulse (or drop an image onto the Dynamic Island).',
  },
];

export function ControlDrawer({
  isElectron,
  activeTab,
  onChangeTab,
  onClose,
  profile,
  onUpdateProfile,
  stealthConfig,
  onUpdateStealth,
  presence,
  answers,
  transcript,
  onClearAnswers,
  onRegenerateRoom,
  onExportNotes,
  exportingNotes,
  onDetachHud,
  onEnterFocusNotes,
  onOpenAskPaste,
  systemAudioActive = false,
  onToggleSystemAudio,
  ratingsSummary,
  onUpdateRatingsSummary,
  settingsNotice = null,
  onClearSettingsNotice,
}: ControlDrawerProps) {
  const [faqSearch, setFaqSearch] = useState('');
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0].id);
  const [ratingOpen, setRatingOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const filteredFaqs = useMemo(() => {
    const q = faqSearch.trim().toLowerCase();
    if (!q) return FAQ_ITEMS;
    return FAQ_ITEMS.filter(
      (item) =>
        item.question.toLowerCase().includes(q) || item.answer.toLowerCase().includes(q)
    );
  }, [faqSearch]);

  const defaultRoleTag: RatingRoleTag =
    profile.targetRoleCategory === 'data-analyst' || profile.targetRoleCategory === 'data-scientist'
      ? 'Data Analyst'
      : profile.targetRoleCategory === 'python-fullstack'
        ? 'Full-Stack'
        : 'SDE';

  return (
    <section
      id="gravix-control-drawer"
      aria-label="Gravix-Pulse Control Drawer"
      onMouseEnter={() => platformBridge.setIgnoreMouseEvents(false)}
      style={{
        position: 'fixed',
        top: '50px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9998,
      }}
      className={`w-[calc(100vw-20px)] ${
        isElectron ? 'max-w-[660px]' : 'max-w-4xl'
      } rounded-[20px] border border-white/10 shadow-[0_22px_56px_rgba(0,0,0,0.72)] overflow-hidden flex flex-col hud-frosted-bar`}
    >
      {/* Top navigation & quick utilities */}
      <div className="px-4 py-2.5 border-b border-white/10 bg-black/30 flex flex-wrap items-center justify-between gap-2.5">
        <nav className="flex items-center gap-4 overflow-x-auto">
          {DRAWER_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`text-xs font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-white border-indigo-500'
                    : 'text-slate-400 border-transparent hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 text-xs shrink-0">
          {isElectron && onToggleSystemAudio && (
            <button
              type="button"
              onClick={onToggleSystemAudio}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                systemAudioActive
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40'
                  : 'bg-white/5 hover:bg-white/10 text-slate-200 border-white/10'
              }`}
            >
              {systemAudioActive ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
              <span>{systemAudioActive ? 'Loopback On' : 'System Audio'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAskPaste}
            title="Open prompt input or paste with Ctrl+V"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <ClipboardPaste className="w-3 h-3" />
            <span className="hidden sm:inline">Ask / Paste</span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen((prev) => !prev)}
              disabled={exportingNotes}
              aria-expanded={exportMenuOpen}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-3 h-3" />
              <span className="hidden sm:inline">
                {exportingNotes ? 'Exporting…' : 'Export Session Report'}
              </span>
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-48 rounded-xl border border-white/15 bg-[#0D121C] shadow-[0_14px_32px_rgba(0,0,0,0.6)] py-1 z-50"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    downloadSessionReportMarkdown({ profile, transcript, answers });
                  }}
                  className="w-full px-3 py-2 text-left text-[11px] text-slate-200 hover:bg-white/8 flex items-center gap-2 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Download Study Guide (.md)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    printSessionReportPdf({ profile, transcript, answers });
                  }}
                  className="w-full px-3 py-2 text-left text-[11px] text-slate-200 hover:bg-white/8 flex items-center gap-2 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-indigo-300" />
                  <span>Print / Save as PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onExportNotes();
                  }}
                  className="w-full px-3 py-2 text-left text-[11px] text-slate-300 hover:bg-white/8 flex items-center gap-2 border-t border-white/8 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>AI Summary Notes (.md)</span>
                </button>
              </div>
            )}
          </div>

          {!isElectron && (
            <button
              type="button"
              onClick={onDetachHud}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-indigo-200 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/30 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <ExternalLink className="w-3 h-3" />
              <span className="hidden sm:inline">Float HUD</span>
            </button>
          )}

          <button
            type="button"
            onClick={onEnterFocusNotes}
            title="Switch to Focus Notes (Ctrl+Shift+H)"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-300 hover:text-white border border-white/10 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <EyeOff className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Subtle Glass Opacity & Status Bar */}
      <div className="px-4 py-1.5 border-b border-white/8 bg-black/20 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Interview Round Mode"
            className="inline-flex items-center p-0.5 rounded-full bg-black/45 border border-white/10"
          >
            {DRAWER_ROUNDS.map((round) => {
              const active = (profile.interviewRound ?? 'tech') === round.id;
              return (
                <button
                  key={round.id}
                  type="button"
                  onClick={() => onUpdateProfile({ ...profile, interviewRound: round.id })}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? round.id === 'hr'
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : round.id === 'managerial'
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'bg-indigo-500/30 text-indigo-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {round.label}
                </button>
              );
            })}
          </div>
          <span aria-hidden="true">·</span>
          <span className="text-slate-300 truncate max-w-[160px]">{profile.targetRole}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{profile.preferredLanguage}</span>
        </div>

        <div className="flex items-center gap-3">
          <label className="hidden sm:inline-flex items-center gap-1.5 cursor-pointer">
            <span>Glass</span>
            <input
              type="range"
              min={0.65}
              max={0.98}
              step={0.02}
              value={stealthConfig.hudOpacity}
              onChange={(e) => onUpdateStealth({ hudOpacity: Number(e.target.value) })}
              className="w-16 accent-indigo-500 cursor-pointer"
              aria-label="HUD Glass Opacity"
            />
            <span className="font-mono tabular-nums text-slate-300 w-8">
              {Math.round(stealthConfig.hudOpacity * 100)}%
            </span>
          </label>

          <RatingPillButton
            summary={ratingsSummary}
            active={ratingOpen}
            onClick={() => setRatingOpen((p) => !p)}
          />
        </div>
      </div>

      {/* Scrollable Drawer Body */}
      <div
        className={`overflow-y-auto ${
          isElectron ? 'max-h-[300px]' : 'max-h-[calc(100vh-150px)]'
        }`}
      >
        {ratingOpen && (
          <div className="p-4 border-b border-white/10">
            <RatingsFeedbackPopover
              summary={ratingsSummary}
              defaultRoleTag={defaultRoleTag}
              onUpdatedSummary={onUpdateRatingsSummary}
              onClose={() => setRatingOpen(false)}
            />
          </div>
        )}

        {activeTab === 'profile' && (
          <MyProfileTab
            profile={profile}
            onUpdateProfile={onUpdateProfile}
            onBackToHud={onClose}
          />
        )}

        {activeTab === 'context' && (
          <ContextSetupView
            profile={profile}
            onUpdateProfile={onUpdateProfile}
            onBackToHud={onClose}
            settingsNotice={settingsNotice}
            onClearSettingsNotice={onClearSettingsNotice}
          />
        )}

        {activeTab === 'faq' && (
          <div className="p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Quick Start &amp; FAQ
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Configure Gemini or Hybrid Ollama mode once, then run hands-free from the Dynamic Island.
                </p>
              </div>
              <AppInstallButtons compact />
            </div>

            <div className="relative max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={faqSearch}
                onChange={(e) => setFaqSearch(e.target.value)}
                placeholder="Search FAQ (e.g. key, Ctrl+V, Ollama)…"
                aria-label="Search FAQ"
                className="w-full h-8 pl-8 pr-7 text-xs rounded-lg bg-black/40 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              {faqSearch && (
                <button
                  type="button"
                  onClick={() => setFaqSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-black/25 overflow-hidden">
              {filteredFaqs.map((item) => {
                const isOpen = openFaqId === item.id || Boolean(faqSearch.trim());
                return (
                  <div key={item.id}>
                    <button
                      type="button"
                      onClick={() => setOpenFaqId((prev) => (prev === item.id ? null : item.id))}
                      aria-expanded={isOpen}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left text-xs font-medium text-slate-100 hover:bg-white/5 cursor-pointer"
                    >
                      <span>{item.question}</span>
                      {isOpen ? (
                        <ChevronUp className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-4 pb-3.5 text-xs text-slate-300 leading-relaxed">
                        {item.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2 pt-1">
              <span>
                Shortcuts: <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200">Ctrl+Enter</kbd> Answer ·{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200">Ctrl+V</kbd> Paste ·{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200">Ctrl+Shift+H</kbd> Focus Notes
              </span>
              <button
                type="button"
                onClick={() => onChangeTab('context')}
                className="text-indigo-300 hover:text-white cursor-pointer"
              >
                Open Settings &amp; JD Gap Analyzer →
              </button>
            </div>
          </div>
        )}

        {activeTab === 'history' && (
          <SessionHistoryView
            profile={profile}
            answers={answers}
            transcript={transcript}
            onClearHistory={onClearAnswers}
          />
        )}

        {activeTab === 'sync' && (
          <PhoneSyncView
            roomCode={stealthConfig.sessionRoomCode}
            roomToken={stealthConfig.sessionRoomToken}
            presence={presence}
            onRegenerateRoom={onRegenerateRoom}
          />
        )}

        {activeTab === 'diagnostics' && (
          <DiagnosticsView profile={profile} presence={presence} />
        )}

        {activeTab === 'stealth' && <StealthGuideView />}
      </div>
    </section>
  );
}
