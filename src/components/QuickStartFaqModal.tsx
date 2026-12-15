import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, KeyRound, Mic, Search, Settings, Sliders, X } from 'lucide-react';
import type { RatingRoleTag, RatingsSummary } from '../types/copilot';
import { AppInstallButtons } from './AppInstallButtons';
import { RatingPillButton, RatingsFeedbackPopover } from './RatingsFeedbackPopover';

interface QuickStartFaqModalProps {
  isElectron: boolean;
  topOffsetPx: number;
  onDismiss: () => void;
  onOpenSettings: () => void;
  ratingsSummary: RatingsSummary;
  defaultRoleTag?: RatingRoleTag;
  onUpdateRatingsSummary: (next: RatingsSummary) => void;
}

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'free-api-key',
    question: '1. How do I get a free Gemini API key, and is it really free?',
    answer:
      'Visit aistudio.google.com, sign in with your Google account, and click "Create API key". Google AI Studio provides a generous free tier with zero credit card or billing setup required. Paste that key into Settings (⚙️) -> Context Setup -> Custom Gemini API Key, where it stays saved locally in your browser.',
  },
  {
    id: 'earphones-tab-audio',
    question: '2. How does it capture audio from Google Meet, Zoom, or YouTube practice videos?',
    answer:
      'You can wear earphones normally. Click "+ Tab Audio" in the floating HUD bar, select your browser tab, and make sure the "Share tab audio" checkbox is checked. Gravix-Pulse transcribes audio directly from that tab even with headphones on.',
  },
  {
    id: 'mixed-indian-languages',
    question: '3. Does it understand mixed Indian languages like Menglish, Hinglish, Marathi, and Hindi?',
    answer:
      'Yes. Keep Spoken Language set to "Auto (MR/HI/EN)" (or choose mr-IN / hi-IN) so rolling audio chunks go to Gemini multimodal transcription. It understands natural Marathi, Hindi, Hinglish, and Menglish while keeping all technical keywords, SQL queries, Excel formulas, and code in crisp English.',
  },
  {
    id: 'screen-share-privacy',
    question: '4. How do Focus Notes and Second-Screen Sync keep my workspace clean while presenting?',
    answer:
      'In a browser, share only your target coding or slide tab so your personal workspace stays tidy, or press Ctrl + Shift + H anytime to toggle Focus Notes. You can also scan the Phone Sync QR code in Settings (⚙️) to review study prompts on your phone or tablet.',
  },
  {
    id: 'shortcuts-not-triggering',
    question: "5. Why didn't Alt + S or Ctrl + Enter trigger immediately?",
    answer:
      'For zero-popup Alt + S screen grabs in a browser, toggle "Live" ON and click "Arm Screen Capture" once per session (the Windows desktop app captures frames directly without re-prompting). For Ctrl + Enter (or Alt + A), make sure the browser window has focus or use the desktop app for OS-wide shortcuts.',
  },
  {
    id: 'quota-backup-key',
    question: '6. What if my free API quota runs out mid-call?',
    answer:
      'You can swap keys in under 5 seconds without losing your transcript or Q&A history. Open Settings (⚙️) -> Context Setup, paste a backup free Google AI Studio key into the Custom Gemini API Key field (it saves immediately on paste), close Settings, and press Ctrl + Enter to continue.',
  },
  {
    id: 'mobile-qr-network',
    question: "7. Why won't the Mobile Phone QR link open on my phone?",
    answer:
      'When running locally on your computer, your laptop and phone must be connected to the same Wi-Fi network or mobile hotspot so your phone can reach the local server (and ensure Windows Firewall allows port 3000 if prompted). If you are using a hosted cloud URL, check that your phone has internet access.',
  },
];

export function QuickStartFaqModal({
  isElectron,
  topOffsetPx,
  onDismiss,
  onOpenSettings,
  ratingsSummary,
  defaultRoleTag = 'SDE',
  onUpdateRatingsSummary,
}: QuickStartFaqModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0].id);
  const [ratingOpen, setRatingOpen] = useState(false);

  const filteredFaqs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return FAQ_ITEMS;
    return FAQ_ITEMS.filter(
      (item) =>
        item.question.toLowerCase().includes(q) || item.answer.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  return (
    <section
      id="gravix-help-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Gravix-Pulse Quick Start and FAQ"
      onMouseEnter={() => window.gravixElectron?.setIgnoreMouseEvents(false)}
      style={{
        position: 'fixed',
        top: `${topOffsetPx}px`,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9998,
      }}
      className={`w-[calc(100vw-16px)] max-w-[96vw] ${
        isElectron ? 'sm:max-w-[680px]' : 'sm:max-w-3xl'
      } rounded-[16px] border border-white/10 shadow-[0_18px_50px_rgba(0,0,0,0.72)] overflow-hidden flex flex-col hud-frosted-bar`}
    >
      {/* Modal Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3 bg-black/30">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Welcome to Gravix-Pulse — Quick Start &amp; FAQ
          </h2>
          <p className="text-[11px] text-slate-400">
            Configure your key, role, and audio in 3 quick steps before going live.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <RatingPillButton
            summary={ratingsSummary}
            active={ratingOpen}
            onClick={() => setRatingOpen((prev) => !prev)}
          />
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close Quick Start guide"
            className="p-1 text-slate-400 hover:text-white cursor-pointer rounded-md hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div
        className={`overflow-y-auto p-4 space-y-4 ${
          isElectron ? 'max-h-[300px]' : 'max-h-[calc(100vh-170px)]'
        }`}
      >
        {ratingOpen && (
          <RatingsFeedbackPopover
            summary={ratingsSummary}
            defaultRoleTag={defaultRoleTag}
            onUpdatedSummary={onUpdateRatingsSummary}
            onClose={() => setRatingOpen(false)}
          />
        )}
        {/* 3-Step Quick Setup Banner */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-indigo-400/25 bg-indigo-950/25 p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-200">
                <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
                <span>Step 1: Free API Key</span>
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Get a free Gemini key at{' '}
              <span className="font-mono text-indigo-200">aistudio.google.com</span> and paste it in{' '}
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-0.5 text-indigo-300 hover:text-white underline underline-offset-2 cursor-pointer"
              >
                <Settings className="w-3 h-3" />
                <span>Settings</span>
              </button>
              .
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/30 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Sliders className="w-3.5 h-3.5 text-indigo-400" />
              <span>Step 2: Role &amp; Language</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Select your <strong className="text-slate-100 font-medium">Role</strong> (Full-Stack, SDE, Data Analyst, Data Science) and{' '}
              <strong className="text-slate-100 font-medium">Spoken / Reply Language</strong> (EN, HI, MR, Hinglish, Menglish).
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-black/30 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Mic className="w-3.5 h-3.5 text-emerald-400" />
              <span>Step 3: Go Hands-Free</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Click <strong className="text-slate-100 font-medium">Mic</strong> or{' '}
              <strong className="text-slate-100 font-medium">+ Tab Audio</strong> (choose meeting tab + check{' '}
              <span className="text-emerald-300">&ldquo;Share tab audio&rdquo;</span>) for instant answers.
            </p>
          </div>
        </div>

        {/* Desktop .exe Download & 1-Click Web App Install */}
        <div className="rounded-xl border border-white/10 bg-black/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-white">Desktop App &amp; 1-Click Install</div>
            <p className="text-[11px] text-slate-400">
              Install as a standalone browser app or download the Windows desktop companion installer.
            </p>
          </div>
          <AppInstallButtons compact />
        </div>

        {/* Searchable 7-Question FAQ Accordion */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Frequently Asked Questions ({filteredFaqs.length})
            </h3>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search FAQ (e.g. quota, Alt+S, QR)..."
                aria-label="Search FAQ"
                className="w-full h-8 pl-8 pr-7 text-xs rounded-lg bg-black/40 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear FAQ search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-black/25 overflow-hidden">
            {filteredFaqs.length === 0 ? (
              <div className="px-4 py-5 text-center text-xs text-slate-400">
                No matching FAQ items found for &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              filteredFaqs.map((item) => {
                const isOpen = openFaqId === item.id || Boolean(searchQuery.trim());
                return (
                  <div key={item.id} className="transition-colors">
                    <button
                      type="button"
                      onClick={() => setOpenFaqId((prev) => (prev === item.id ? null : item.id))}
                      aria-expanded={isOpen}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left text-xs font-medium text-slate-100 hover:bg-white/5 cursor-pointer"
                    >
                      <span>{item.question}</span>
                      {isOpen ? (
                        <ChevronUp className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-3.5 pb-3 pt-0.5 text-xs text-slate-300 leading-relaxed">
                        {item.answer}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Modal Footer */}
      <div className="px-4 py-2.5 border-t border-white/10 bg-black/30 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11px] text-slate-400">
          Shortcuts: <kbd className="px-1 py-0.5 rounded bg-white/10 text-slate-200">Ctrl+Enter</kbd> Answer ·{' '}
          <kbd className="px-1 py-0.5 rounded bg-white/10 text-slate-200">Alt+S</kbd> Snap ·{' '}
          <kbd className="px-1 py-0.5 rounded bg-white/10 text-slate-200">Ctrl+Shift+H</kbd> Focus Notes
        </span>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Open Settings</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex items-center gap-1.5 h-8 px-4 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <span>Got It, Let&apos;s Start</span>
          </button>
        </div>
      </div>
    </section>
  );
}
