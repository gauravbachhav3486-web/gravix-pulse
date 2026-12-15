import { useState } from 'react';
import { Eye } from 'lucide-react';

interface CamouflageViewProps {
  onRestore: () => void;
}

export function CamouflageView({ onRestore }: CamouflageViewProps) {
  const [notes, setNotes] = useState(
    'Scratchpad notes:\n- Check time complexity for sliding window O(N)\n- Clarify constraints on empty input and negative numbers\n- Dry run edge case: single element array'
  );

  return (
    <div className="min-h-screen bg-[#0D1117] text-[#C9D1D9] font-sans">
      <div className="max-w-4xl mx-auto px-6 py-10 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-slate-100">
              Focus Notes — JavaScript Quick Reference
            </h1>
            <p className="text-xs text-slate-400">
              Distraction-free coding scratchpad &amp; study notes
            </p>
          </div>
          <button
            type="button"
            onClick={onRestore}
            title="Restore live copilot HUD (Ctrl+Shift+H)"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200 border border-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Back to Copilot</span>
          </button>
        </div>

        <p className="text-sm leading-relaxed text-slate-300">
          The <code className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-xs">reduce()</code>{' '}
          method executes a user-supplied reducer callback function on each element of the array, in order, passing in
          the return value from the calculation on the preceding element.
        </p>

        <pre className="p-4 rounded-lg bg-[#161B22] border border-slate-800 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
{`const numbers = [1, 2, 3, 4];
const initialValue = 0;

const sumWithInitial = numbers.reduce(
  (accumulator, currentValue) => accumulator + currentValue,
  initialValue,
);`}
        </pre>

        <div className="space-y-2 pt-2">
          <label htmlFor="camouflage-scratchpad" className="block text-xs font-medium text-slate-400">
            Local Scratchpad
          </label>
          <textarea
            id="camouflage-scratchpad"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={6}
            className="w-full rounded-lg bg-[#161B22] border border-slate-800 p-3 text-sm text-slate-200 font-mono focus:outline-none focus:border-slate-600"
          />
        </div>
      </div>
    </div>
  );
}
