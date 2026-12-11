import { useState } from 'react';
import { Download, MessageSquareText, Trash2 } from 'lucide-react';
import type { AnswerCard, CopilotProfile, TranscriptEntry } from '../types/copilot';
import { exportSessionNotesMarkdown } from '../utils/aiStream';
import { MarkdownRenderer } from './MarkdownRenderer';

interface SessionHistoryViewProps {
  profile: CopilotProfile;
  answers: AnswerCard[];
  transcript: TranscriptEntry[];
  onClearHistory: () => void;
}

export function SessionHistoryView({
  profile,
  answers,
  transcript,
  onClearHistory,
}: SessionHistoryViewProps) {
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const handleExport = async () => {
    setExporting(true);
    setExportNotice(null);
    try {
      const { filename, usedAiSummary } = await exportSessionNotesMarkdown({
        profile,
        transcript,
        answers,
      });
      setExportNotice(
        usedAiSummary
          ? `Exported ${filename} with AI summary & key review terms.`
          : `Exported ${filename} with session Q&A and key terms.`
      );
    } catch {
      setExportNotice('Could not export session notes.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="p-5 sm:p-6 space-y-5 text-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
        <div>
          <h2 className="text-base font-semibold text-white">Session History & Export</h2>
          <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
            {answers.length} Q&amp;A cards · {transcript.length} transcript lines saved for {profile.targetRole}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {answers.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear History</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Generating Notes...' : 'Export Session Notes (.md)'}</span>
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="px-3 py-2 text-xs text-emerald-200 bg-emerald-500/10 border border-emerald-400/25 rounded-lg">
          {exportNotice}
        </div>
      )}

      {answers.length === 0 ? (
        <div className="py-10 text-center space-y-2 border border-dashed border-white/10 rounded-xl bg-black/20">
          <MessageSquareText className="w-6 h-6 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-300">No session answers yet</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Start a live interview or ask a practice question—your Q&amp;A log and key technical review notes will appear here ready for 1-click Markdown export.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {answers.map((card, idx) => (
            <article
              key={card.id}
              className="rounded-xl border border-white/10 bg-black/25 overflow-hidden"
            >
              <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between gap-2 bg-black/20">
                <div className="min-w-0 flex items-center gap-2">
                  <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                    #{answers.length - idx}
                  </span>
                  <h3 className="text-xs font-semibold text-white truncate">{card.prompt}</h3>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                  {card.createdAt}
                </span>
              </div>
              <div className="px-4 py-3 max-h-48 overflow-y-auto">
                <MarkdownRenderer content={card.markdownContent} compact />
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
