import type { CopilotProfile, ResumeHighlights } from '../types/copilot';

export const LEGACY_DEFAULT_RESUME_SNIPPET =
  '5+ years building distributed web applications and algorithmic systems with React, TypeScript, Python, Node.js, PostgreSQL, and Redis. Led latency optimization cutting p95 API latency by 42%.';

export const EMPTY_RESUME_HIGHLIGHTS: ResumeHighlights = {
  fullName: '',
  coreTechStack: [],
  topProjects: [],
  educationAndCerts: [],
};

/**
 * Checks whether the user has uploaded or entered their own personal resume data.
 * Ignores the legacy pre-filled placeholder snippet so brand-new users still get the reminder pill.
 */
export function hasCustomResume(profile?: Partial<CopilotProfile> | null): boolean {
  if (!profile) return false;

  const fullText = (profile.resumeFullText ?? '').trim();
  if (fullText.length > 0 && fullText !== LEGACY_DEFAULT_RESUME_SNIPPET) {
    return true;
  }

  const h = profile.resumeHighlights;
  if (
    h &&
    (h.fullName.trim().length > 0 ||
      h.coreTechStack.some((s) => s.trim().length > 0) ||
      h.topProjects.some((s) => s.trim().length > 0) ||
      h.educationAndCerts.some((s) => s.trim().length > 0))
  ) {
    return true;
  }

  const summary = (profile.resumeSummary ?? '').trim();
  return summary.length > 0 && summary !== LEGACY_DEFAULT_RESUME_SNIPPET;
}

/**
 * Extracts readable text directly on the client from .pdf, .txt, or .md files.
 */
export async function extractTextFromResumeFile(file: File): Promise<string> {
  const lowerName = file.name.toLowerCase();
  const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
  const isText =
    file.type.startsWith('text/') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.markdown');

  if (!isPdf && !isText) {
    throw new Error('Unsupported file format. Upload a .pdf, .txt, or .md resume file.');
  }

  if (isText) {
    const raw = (await file.text()).replace(/\r\n/g, '\n').trim();
    if (!raw) {
      throw new Error('This file appears to be empty. Paste your resume text instead.');
    }
    return raw;
  }

  const [{ default: pdfWorkerUrl }, pdfjsLib] = await Promise.all([
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    import('pdfjs-dist'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  try {
    const pages: string[] = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const lines: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];

      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || !rawItem.str) continue;
        const str = rawItem.str.replace(/\s+/g, ' ');
        if (!str.trim()) continue;
        const x = typeof rawItem.transform?.[4] === 'number' ? rawItem.transform[4] : 0;
        const y = typeof rawItem.transform?.[5] === 'number' ? rawItem.transform[5] : 0;

        let line = lines.find((l) => Math.abs(l.y - y) <= 3);
        if (!line) {
          line = { y, items: [] };
          lines.push(line);
        }
        line.items.push({ x, str });
      }

      lines.sort((a, b) => b.y - a.y);
      const pageText = lines
        .map((line) =>
          line.items
            .sort((a, b) => a.x - b.x)
            .map((it) => it.str)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim()
        )
        .filter(Boolean)
        .join('\n');

      if (pageText) pages.push(pageText);
    }

    const fullText = pages.join('\n\n').trim();
    if (!fullText) {
      throw new Error(
        'No readable text found in this PDF (it may be scanned or image-only). Paste your resume text below.'
      );
    }
    return fullText;
  } finally {
    await loadingTask.destroy();
  }
}

const KNOWN_TECH_TERMS = [
  'Python', 'JavaScript', 'TypeScript', 'Java', 'C++', 'C#', 'Go', 'Rust', 'Ruby', 'PHP', 'Kotlin', 'Swift', 'R',
  'React', 'Next.js', 'Vue', 'Angular', 'Svelte', 'HTML', 'CSS', 'Tailwind CSS', 'Bootstrap',
  'Node.js', 'Express', 'Django', 'FastAPI', 'Flask', 'Spring Boot', 'GraphQL', 'REST API', 'WebSockets',
  'SQL', 'PostgreSQL', 'MySQL', 'SQLite', 'MongoDB', 'Redis', 'Firebase', 'Supabase', 'Oracle', 'Snowflake', 'BigQuery',
  'Excel', 'XLOOKUP', 'VLOOKUP', 'Pivot Tables', 'DAX', 'Power BI', 'Tableau', 'Looker', 'ETL', 'Airflow', 'dbt', 'Spark',
  'Pandas', 'NumPy', 'Scikit-Learn', 'TensorFlow', 'PyTorch', 'XGBoost', 'NLP', 'LangChain', 'OpenAI', 'Gemini', 'LLM',
  'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure', 'Linux', 'Git', 'GitHub', 'CI/CD', 'Terraform', 'Nginx', 'Playwright', 'Selenium', 'Pytest', 'Jest',
  'Figma', 'Jira', 'Postman',
];

const SECTION_HEADER_RE =
  /^(summary|objective|profile|about|skills|technical skills|core skills|tech stack|technologies|projects|key projects|academic projects|experience|work experience|internships?|education|certifications?|certificates?|awards?|achievements?|publications?|languages?|contact|links?)\s*[:\-]?$/i;

function dedupeKeepOrder(items: string[], maxCount: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

function guessFullName(lines: string[]): string {
  for (const line of lines.slice(0, 8)) {
    const clean = line.replace(/[|•·,].*$/, '').trim();
    if (!clean || clean.length > 48 || clean.length < 3) continue;
    if (SECTION_HEADER_RE.test(clean)) continue;
    if (/@|http|www\.|\d{4}|\+\d|linkedin|github|portfolio|resume|curriculum/i.test(clean)) {
      continue;
    }
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.length <= 4 && words.every((w) => /^[A-Za-z][A-Za-z.'-]*$/.test(w))) {
      return words
        .map((w) => (w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w))
        .join(' ');
    }
  }
  return '';
}

/**
 * Parses uploaded/pasted resume text into structured editable highlights
 * instantly on the client (zero API key required, works offline).
 */
export function autoExtractResumeHighlights(rawText: string): ResumeHighlights {
  const text = rawText.replace(/\r\n/g, '\n').trim();
  if (!text) return { ...EMPTY_RESUME_HIGHLIGHTS };

  const lines = text
    .split('\n')
    .map((l) => l.replace(/^[•·▪◦●\-*–—]\s*/, '').trim())
    .filter(Boolean);

  const fullName = guessFullName(lines);

  // 1) Core Tech Stack: match canonical terms + explicit Skills lines
  const matchedSkills: string[] = [];
  for (const term of KNOWN_TECH_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re =
      term === 'R'
        ? /(?:^|[\s,;/|()])R(?:$|[\s,;/|()])/
        : term === 'C++' || term === 'C#'
          ? new RegExp(`(?:^|[\\s,;/|()])${escaped}(?:$|[\\s,;/|()])`, 'i')
          : new RegExp(`\\b${escaped}\\b`, 'i');
    if (re.test(text)) {
      matchedSkills.push(term);
    }
  }

  for (const line of lines) {
    const skillsLabel = line.match(
      /^(?:technical skills|core skills|skills|tech stack|tools|frameworks|languages|databases|technologies)\s*:\s*(.+)$/i
    );
    if (skillsLabel?.[1]) {
      const tokens = skillsLabel[1]
        .split(/[,;|•]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && t.length <= 28);
      matchedSkills.push(...tokens);
    }
  }
  const coreTechStack = dedupeKeepOrder(matchedSkills, 18);

  // 2) Walk sections to extract Top Projects (prioritizing metrics) & Education/Certifications
  let activeSection: 'none' | 'projects' | 'experience' | 'education' | 'certs' | 'other' = 'none';
  const projectCandidates: Array<{ text: string; score: number }> = [];
  const eduCandidates: string[] = [];

  const metricRe =
    /(\b\d+(?:\.\d+)?%|\b\d+(?:\.\d+)?x\b|\b\d+\s*(?:ms|sec|s|users|requests|req\/s|rows|records|clients|downloads|stars|k|m)\b|[₹$]\s?\d|\b(?:reduced|improved|increased|optimized|cut|boosted|accelerated|saved|scaled|achieved|automated|built|developed|led|engineered|designed)\b)/i;

  const eduRe =
    /\b(b\.?\s?tech|m\.?\s?tech|b\.?\s?e\.?|m\.?\s?e\.?|b\.?\s?sc|m\.?\s?sc|b\.?c\.?a|m\.?c\.?a|m\.?b\.?a|bachelor|master|ph\.?d|diploma|university|college|institute|cgpa|gpa|percentage|hsc|ssc)\b/i;

  const certRe =
    /\b(certifi(?:ed|cation|cate)|aws certified|azure fundamentals|google (?:data|cloud|analytics)|nptel|coursera|udemy|oracle certified|microsoft certified|meta certified|hackerrank|sql \(intermediate\)|sql \(gold\))\b/i;

  for (const line of lines) {
    const cleanHeader = line.replace(/[:\-]+$/, '').trim();
    if (SECTION_HEADER_RE.test(cleanHeader)) {
      if (/project/i.test(cleanHeader)) activeSection = 'projects';
      else if (/experience|internship/i.test(cleanHeader)) activeSection = 'experience';
      else if (/education/i.test(cleanHeader)) activeSection = 'education';
      else if (/certif|award|achieve/i.test(cleanHeader)) activeSection = 'certs';
      else activeSection = 'other';
      continue;
    }

    if (line.length < 14 || line.length > 260) continue;
    if (/@|https?:\/\/|linkedin\.com|github\.com/i.test(line)) continue;

    if (activeSection === 'education' || eduRe.test(line)) {
      if (activeSection === 'education' || (eduRe.test(line) && line.length <= 160)) {
        eduCandidates.push(line);
        if (activeSection === 'education') continue;
      }
    }

    if (activeSection === 'certs' || certRe.test(line)) {
      if (line.length <= 150) {
        eduCandidates.push(line);
        if (activeSection === 'certs') continue;
      }
    }

    const hasMetric = metricRe.test(line);
    if (activeSection === 'projects' || activeSection === 'experience' || hasMetric) {
      let score = 0;
      if (activeSection === 'projects') score += 3;
      if (activeSection === 'experience') score += 2;
      if (/\d+%|\d+x|\d+\s*(?:ms|users|rows|k|m)|[₹$]\s?\d/i.test(line)) score += 3;
      else if (hasMetric) score += 1;
      if (line.length >= 28 && line.length <= 210) score += 1;
      projectCandidates.push({ text: line, score });
    }
  }

  projectCandidates.sort((a, b) => b.score - a.score);
  const topProjects = dedupeKeepOrder(
    projectCandidates.map((p) => p.text),
    5
  );
  const educationAndCerts = dedupeKeepOrder(eduCandidates, 5);

  return {
    fullName,
    coreTechStack,
    topProjects,
    educationAndCerts,
  };
}

/**
 * Formats structured highlights into a concise summary string for Gap Analyzer and prompt grounding.
 */
export function formatHighlightsAsSummary(
  highlights: ResumeHighlights,
  fallbackRawText?: string
): string {
  const parts: string[] = [];
  if (highlights.fullName.trim()) {
    parts.push(`Candidate: ${highlights.fullName.trim()}`);
  }
  if (highlights.coreTechStack.length > 0) {
    parts.push(`Core Tech Stack: ${highlights.coreTechStack.join(', ')}`);
  }
  if (highlights.topProjects.length > 0) {
    parts.push(`Top Projects & Impact:\n${highlights.topProjects.map((p) => `- ${p}`).join('\n')}`);
  }
  if (highlights.educationAndCerts.length > 0) {
    parts.push(
      `Education & Certifications:\n${highlights.educationAndCerts.map((e) => `- ${e}`).join('\n')}`
    );
  }
  if (parts.length > 0) return parts.join('\n\n');
  return (fallbackRawText ?? '').trim().slice(0, 2400);
}
