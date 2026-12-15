import { useState } from 'react';
import { Check, Copy, Send, Share2, Star, X } from 'lucide-react';
import type { RatingRoleTag, RatingsSummary } from '../types/copilot';
import { submitRating } from '../utils/ratingsApi';

const ROLE_TAGS: RatingRoleTag[] = ['SDE', 'Data Analyst', 'Full-Stack', 'Student'];

interface RatingPillButtonProps {
  summary: RatingsSummary;
  active?: boolean;
  onClick: () => void;
  title?: string;
}

export function RatingPillButton({
  summary,
  active = false,
  onClick,
  title = 'Rate Gravix-Pulse & view community feedback',
}: RatingPillButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Community rating ${summary.averageRating.toFixed(1)} from ${summary.totalCount} reviews. Click to rate Gravix-Pulse.`}
      aria-expanded={active}
      title={title}
      className={`inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        active
          ? 'bg-amber-500/20 text-amber-200 border-amber-400/45'
          : 'bg-white/5 hover:bg-white/10 text-slate-200 border-white/10'
      }`}
    >
      <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
      <span className="font-semibold text-white tabular-nums">
        {summary.averageRating.toFixed(1)}
      </span>
      <span className="text-slate-400 tabular-nums">({summary.totalCount})</span>
    </button>
  );
}

interface RatingsFeedbackPopoverProps {
  summary: RatingsSummary;
  defaultRoleTag?: RatingRoleTag;
  onUpdatedSummary: (next: RatingsSummary) => void;
  onClose: () => void;
}

function formatReviewDate(iso: string): string {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return 'Recent';
    return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return 'Recent';
  }
}

export function RatingsFeedbackPopover({
  summary,
  defaultRoleTag = 'SDE',
  onUpdatedSummary,
  onClose,
}: RatingsFeedbackPopoverProps) {
  const [stars, setStars] = useState<number>(5);
  const [hoverStars, setHoverStars] = useState<number>(0);
  const [roleTag, setRoleTag] = useState<RatingRoleTag>(defaultRoleTag);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedJustNow, setSubmittedJustNow] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const displayedStars = hoverStars || stars;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = comment.trim();
    if (trimmed.length < 2) {
      setError('Please write a short 1-line review before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      const updated = await submitRating({
        stars,
        roleTag,
        comment: trimmed,
      });
      onUpdatedSummary(updated);
      setSubmittedJustNow(true);
      setComment('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save rating.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2400);
    } catch {
      setLinkCopied(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Rate Gravix-Pulse"
      className="rounded-xl border border-white/15 bg-[#0c1018]/95 shadow-[0_16px_42px_rgba(0,0,0,0.72)] overflow-hidden"
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between gap-2 bg-black/35">
        <div className="flex items-center gap-2 min-w-0">
          <Star className="w-4 h-4 fill-amber-400 text-amber-400 shrink-0" />
          <span className="text-xs font-semibold text-white truncate">Rate Gravix-Pulse</span>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded-md bg-amber-500/15 text-amber-200 border border-amber-400/25 tabular-nums shrink-0">
            {summary.averageRating.toFixed(1)} avg · {summary.totalCount} reviews
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close rating popover"
          className="p-1 text-slate-400 hover:text-white rounded hover:bg-white/5 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3.5 space-y-3 max-h-[360px] overflow-y-auto">
        {submittedJustNow ? (
          <div className="rounded-lg border border-emerald-400/30 bg-emerald-950/35 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-emerald-200">
                Rating saved! Updated live score: ⭐ {summary.averageRating.toFixed(1)} ({summary.totalCount})
              </div>
              <button
                type="button"
                onClick={() => setSubmittedJustNow(false)}
                className="text-[11px] text-slate-300 hover:text-white underline underline-offset-2 cursor-pointer shrink-0"
              >
                Add another
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className="w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors cursor-pointer"
            >
              {linkCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Link Copied! Share Gravix-Pulse</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Thank you! Share Gravix-Pulse</span>
                  <Copy className="w-3 h-3 opacity-75" />
                </>
              )}
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2.5">
            {/* Star Selector */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1" role="radiogroup" aria-label="Select star rating">
                {[1, 2, 3, 4, 5].map((value) => {
                  const filled = value <= displayedStars;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setStars(value)}
                      onMouseEnter={() => setHoverStars(value)}
                      onMouseLeave={() => setHoverStars(0)}
                      aria-label={`${value} star${value > 1 ? 's' : ''}`}
                      aria-checked={stars === value}
                      role="radio"
                      className="p-1 rounded hover:bg-white/5 cursor-pointer transition-transform active:scale-95"
                    >
                      <Star
                        className={`w-5 h-5 transition-colors ${
                          filled
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-slate-500 hover:text-slate-300'
                        }`}
                      />
                    </button>
                  );
                })}
                <span className="ml-1.5 text-[11px] font-medium text-slate-300 tabular-nums">
                  {displayedStars}/5
                </span>
              </div>

              {/* Role Tag Selector */}
              <div className="flex flex-wrap items-center gap-1">
                {ROLE_TAGS.map((tag) => {
                  const selected = roleTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setRoleTag(tag)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'bg-indigo-600/85 text-white border-indigo-400/60'
                          : 'bg-white/5 hover:bg-white/10 text-slate-300 border-white/10'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 1-Line Review + Submit */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={comment}
                maxLength={240}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Write a quick 1-line review (e.g. Helped me ace SQL rounds)..."
                aria-label="Short 1-line review"
                className="flex-1 min-w-0 h-8 px-2.5 text-xs rounded-lg bg-black/45 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
              />
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                <span>{submitting ? 'Saving...' : 'Submit Rating'}</span>
              </button>
            </div>

            {error && <p className="text-[11px] text-red-300">{error}</p>}
          </form>
        )}

        {/* Recent Community Feedback */}
        <div className="pt-2 border-t border-white/10 space-y-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Recent Community Feedback ({summary.totalCount})
          </div>

          <div className="space-y-1.5">
            {summary.reviews.slice(0, 6).map((rev) => (
              <div
                key={rev.id}
                className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-0.5">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          className={`w-2.5 h-2.5 ${
                            i < rev.stars ? 'fill-amber-400 text-amber-400' : 'text-slate-600'
                          }`}
                        />
                      ))}
                    </span>
                    <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-white/5 border border-white/10 text-indigo-200">
                      {rev.roleTag}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500">{formatReviewDate(rev.createdAt)}</span>
                </div>
                <p className="text-[11px] text-slate-200 leading-snug">{rev.comment}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
