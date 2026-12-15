import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
  compact?: boolean;
  teleprompter?: boolean;
}

function renderInlineFormatting(text: string, teleprompter = false): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong
          key={match.index}
          className={
            teleprompter
              ? 'font-bold text-white bg-indigo-500/25 px-1 py-0.5 rounded'
              : 'font-semibold text-slate-100'
          }
        >
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={match.index}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-800/90 text-indigo-300 text-[0.88em] font-mono border border-slate-700/60"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        tokens.push(
          <a
            key={match.index}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        tokens.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="my-3 rounded-lg border border-slate-800 bg-[#07090D] overflow-hidden text-left">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800/90 bg-slate-900/60 text-xs text-slate-400">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownRenderer({ content, compact = false, teleprompter = false }: MarkdownRendererProps) {
  if (!content) return null;

  const segments: Array<{ type: 'text' | 'code'; content: string; language?: string }> = [];
  const codeBlockRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', content: content.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      language: match[1] || 'code',
      content: match[2].replace(/\n$/, ''),
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    segments.push({ type: 'text', content: content.slice(lastIndex) });
  }

  const rootClassName = teleprompter
    ? 'space-y-3 text-[18px] leading-[1.6] text-center text-slate-100 px-2'
    : compact
      ? 'space-y-2 text-[13px] leading-relaxed text-slate-300'
      : 'space-y-2.5 text-[14px] leading-relaxed text-slate-300';

  return (
    <div className={rootClassName}>
      {segments.map((segment, idx) => {
        if (segment.type === 'code') {
          return <CodeBlock key={idx} language={segment.language || 'code'} code={segment.content} />;
        }

        const lines = segment.content.split('\n');
        return (
          <div key={idx} className={teleprompter ? 'space-y-2.5' : 'space-y-1.5'}>
            {lines.map((rawLine, lineIdx) => {
              const line = rawLine.trimEnd();
              if (!line.trim()) return <div key={lineIdx} className="h-1" />;

              if (line.startsWith('### ')) {
                return (
                  <h4
                    key={lineIdx}
                    className={
                      teleprompter
                        ? 'text-[19px] font-bold text-white pt-2'
                        : 'text-sm font-semibold text-slate-100 pt-1.5'
                    }
                  >
                    {renderInlineFormatting(line.slice(4), teleprompter)}
                  </h4>
                );
              }
              if (line.startsWith('## ')) {
                return (
                  <h3
                    key={lineIdx}
                    className={
                      teleprompter
                        ? 'text-[20px] font-bold text-white pt-2'
                        : 'text-[15px] font-semibold text-white pt-2'
                    }
                  >
                    {renderInlineFormatting(line.slice(3), teleprompter)}
                  </h3>
                );
              }
              if (line.startsWith('# ')) {
                return (
                  <h2
                    key={lineIdx}
                    className={
                      teleprompter
                        ? 'text-[21px] font-bold text-white pt-2'
                        : 'text-base font-semibold text-white pt-2'
                    }
                  >
                    {renderInlineFormatting(line.slice(2), teleprompter)}
                  </h2>
                );
              }

              const bulletMatch = line.match(/^(\s*[-*]|\s*\d+\.)\s+(.*)$/);
              if (bulletMatch) {
                const isOrdered = /^\s*\d+\./.test(bulletMatch[1]);
                if (teleprompter) {
                  return (
                    <p key={lineIdx} className="text-center">
                      <span className="text-indigo-300 font-semibold mr-2 select-none">
                        {isOrdered ? bulletMatch[1].trim() : '•'}
                      </span>
                      <span>{renderInlineFormatting(bulletMatch[2], true)}</span>
                    </p>
                  );
                }
                return (
                  <div key={lineIdx} className="flex items-start gap-2.5 pl-1">
                    <span className="text-indigo-400 font-mono text-xs mt-1 shrink-0 select-none">
                      {isOrdered ? bulletMatch[1].trim() : '•'}
                    </span>
                    <span className="flex-1">{renderInlineFormatting(bulletMatch[2], false)}</span>
                  </div>
                );
              }

              return <p key={lineIdx}>{renderInlineFormatting(line, teleprompter)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}
