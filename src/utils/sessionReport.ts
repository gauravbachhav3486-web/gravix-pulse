import type { AnswerCard, CopilotProfile, TranscriptEntry } from '../types/copilot';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function collectDetectedLanguages(transcript: TranscriptEntry[]): string[] {
  const counts = new Map<string, number>();
  for (const entry of transcript) {
    const lang = entry.detectedLanguage?.trim();
    if (!lang) continue;
    counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([lang, count]) => `${lang} (${count})`);
}

function renderSimpleMarkdownToHtml(markdown: string): string {
  const blocks: string[] = [];
  const fenceRegex = /```([\w+-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const formatInline = (text: string): string =>
    escapeHtml(text)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  const pushTextBlock = (segment: string) => {
    const lines = segment.split('\n');
    let inList = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (inList) {
          blocks.push('</ul>');
          inList = false;
        }
        continue;
      }
      const bulletMatch = line.match(/^(?:[-*]|\d+\.)\s+(.+)$/);
      if (bulletMatch) {
        if (!inList) {
          blocks.push('<ul>');
          inList = true;
        }
        blocks.push(`<li>${formatInline(bulletMatch[1])}</li>`);
        continue;
      }
      if (inList) {
        blocks.push('</ul>');
        inList = false;
      }
      blocks.push(`<p>${formatInline(line)}</p>`);
    }
    if (inList) blocks.push('</ul>');
  };

  while ((match = fenceRegex.exec(markdown)) !== null) {
    pushTextBlock(markdown.slice(lastIndex, match.index));
    const lang = escapeHtml(match[1] || 'code');
    blocks.push(`<pre data-lang="${lang}"><code>${escapeHtml(match[2].trimEnd())}</code></pre>`);
    lastIndex = match.index + match[0].length;
  }
  pushTextBlock(markdown.slice(lastIndex));
  return blocks.join('\n');
}

export function buildSessionReportMarkdown(params: {
  profile: CopilotProfile;
  transcript: TranscriptEntry[];
  answers: AnswerCard[];
  generatedAt?: Date;
}): string {
  const { profile, transcript, answers, generatedAt = new Date() } = params;
  const completedAnswers = [...answers].reverse();
  const detectedLangs = collectDetectedLanguages(transcript);
  const roundLabel =
    profile.interviewRound === 'hr'
      ? 'HR Round'
      : profile.interviewRound === 'managerial'
        ? 'Managerial Round'
        : 'Technical Round';

  const qaSection =
    completedAnswers.length > 0
      ? completedAnswers
          .map((card, idx) => {
            const body = card.markdownContent?.trim() || '_No answer content recorded._';
            return `### ${idx + 1}. ${card.prompt}\n_Time: ${card.createdAt} · Mode: ${card.mode}_\n\n${body}`;
          })
          .join('\n\n---\n\n')
      : '_No AI answers were generated during this session._';

  const transcriptSection =
    transcript.length > 0
      ? transcript
          .map((entry) => {
            const speaker = entry.speaker === 'interviewer' ? 'Interviewer' : 'Candidate';
            const langTag = entry.detectedLanguage ? ` · ${entry.detectedLanguage}` : '';
            const intentTag = entry.technicalIntent ? ` · _${entry.technicalIntent}_` : '';
            return `- **[${entry.timestamp}] ${speaker}** (${entry.source}${langTag})${intentTag}: ${entry.text}`;
          })
          .join('\n')
      : '_No live transcript lines recorded in this session._';

  return [
    '# Gravix-Pulse — Session Summary & Study Guide',
    '',
    `- **Generated:** ${generatedAt.toLocaleString()}`,
    `- **Target Role:** ${profile.targetRole}`,
    `- **Company:** ${profile.company || 'Not specified'}`,
    `- **Interview Round:** ${roundLabel}`,
    `- **Primary Stack:** ${profile.preferredLanguage}`,
    `- **Detected Languages:** ${detectedLangs.length > 0 ? detectedLangs.join(', ') : 'None recorded'}`,
    `- **Total Answers:** ${completedAnswers.length}`,
    '',
    '## Questions & AI Answers',
    '',
    qaSection,
    '',
    '## Transcript & Detected Languages',
    '',
    transcriptSection,
    '',
    '---',
    '_Exported from Gravix-Pulse_',
    '',
  ].join('\n');
}

export function downloadSessionReportMarkdown(params: {
  profile: CopilotProfile;
  transcript: TranscriptEntry[];
  answers: AnswerCard[];
}): string {
  const markdown = buildSessionReportMarkdown(params);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const safeRole = params.profile.targetRoleCategory.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  const filename = `gravix-session-report-${safeRole}-${dateStamp}.md`;

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

/**
 * Opens a clean, printable PDF study sheet via a hidden iframe (no popup/window.open blockers).
 */
export function printSessionReportPdf(params: {
  profile: CopilotProfile;
  transcript: TranscriptEntry[];
  answers: AnswerCard[];
}): void {
  const { profile, transcript, answers } = params;
  const completedAnswers = [...answers].reverse();
  const detectedLangs = collectDetectedLanguages(transcript);
  const roundLabel =
    profile.interviewRound === 'hr'
      ? 'HR Round'
      : profile.interviewRound === 'managerial'
        ? 'Managerial Round'
        : 'Technical Round';

  const qaHtml =
    completedAnswers.length > 0
      ? completedAnswers
          .map(
            (card, idx) => `
        <article class="card">
          <h3>${idx + 1}. ${escapeHtml(card.prompt)}</h3>
          <div class="meta">${escapeHtml(card.createdAt)} · ${escapeHtml(card.mode)}</div>
          <div class="body">${renderSimpleMarkdownToHtml(card.markdownContent || '')}</div>
        </article>`
          )
          .join('\n')
      : '<p class="empty">No AI answers were generated during this session.</p>';

  const transcriptHtml =
    transcript.length > 0
      ? `<ul class="transcript">${transcript
          .map((entry) => {
            const speaker = entry.speaker === 'interviewer' ? 'Interviewer' : 'Candidate';
            const badge = entry.detectedLanguage
              ? `<span class="badge">${escapeHtml(entry.detectedLanguage)}</span>`
              : '';
            return `<li><strong>[${escapeHtml(entry.timestamp)}] ${speaker}</strong> ${badge}: ${escapeHtml(entry.text)}</li>`;
          })
          .join('\n')}</ul>`
      : '<p class="empty">No live transcript lines recorded in this session.</p>';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Gravix-Pulse Session Report</title>
  <style>
    @page { margin: 16mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      line-height: 1.5;
      font-size: 12px;
      margin: 0;
    }
    header { border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 18px; }
    h1 { font-size: 20px; margin: 0 0 6px; color: #0f172a; }
    h2 { font-size: 14px; margin: 20px 0 10px; color: #312e81; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    h3 { font-size: 13px; margin: 0 0 4px; color: #0f172a; }
    .meta-grid { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 11px; color: #475569; }
    .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px; break-inside: avoid; }
    .meta { font-size: 10px; color: #64748b; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.04em; }
    .body p { margin: 0 0 6px; }
    .body ul { margin: 4px 0 8px 18px; padding: 0; }
    .body li { margin-bottom: 3px; }
    pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; overflow-x: auto; font-size: 11px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; background: #f1f5f9; padding: 1px 4px; border-radius: 4px; }
    pre code { background: transparent; padding: 0; }
    .transcript { margin: 0; padding-left: 16px; }
    .transcript li { margin-bottom: 5px; }
    .badge { display: inline-block; font-size: 9px; font-weight: 600; padding: 1px 6px; border-radius: 999px; background: #eef2ff; color: #3730a3; }
    .empty { color: #64748b; font-style: italic; }
    footer { margin-top: 24px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #94a3b8; }
  </style>
</head>
<body>
  <header>
    <h1>Gravix-Pulse — Session Study Guide</h1>
    <div class="meta-grid">
      <span><strong>Role:</strong> ${escapeHtml(profile.targetRole)}</span>
      <span><strong>Company:</strong> ${escapeHtml(profile.company || 'Not specified')}</span>
      <span><strong>Round:</strong> ${escapeHtml(roundLabel)}</span>
      <span><strong>Stack:</strong> ${escapeHtml(profile.preferredLanguage)}</span>
      <span><strong>Languages:</strong> ${escapeHtml(detectedLangs.join(', ') || 'None')}</span>
      <span><strong>Date:</strong> ${escapeHtml(new Date().toLocaleString())}</span>
    </div>
  </header>
  <h2>Questions &amp; AI Answers (${completedAnswers.length})</h2>
  ${qaHtml}
  <h2>Transcript &amp; Detected Languages (${transcript.length})</h2>
  ${transcriptHtml}
  <footer>Generated locally by Gravix-Pulse · Ready for offline review</footer>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 150);
}
