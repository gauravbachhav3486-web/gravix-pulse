import communityPresetsJson from '../data/communityPresets.json';
import type { CopilotProfile } from '../types/copilot';

interface RolePresetGlossarySource {
  id: string;
  value: string;
  label: string;
  focusSummary: string;
  defaultRole: string;
  defaultLanguage: string;
}

const ROLE_PRESETS = communityPresetsJson as RolePresetGlossarySource[];

const WHISPER_SILENCE_HALLUCINATIONS = [
  /^\[?(?:blank_audio|silence|music|applause|laughter|inaudible)\]?$/i,
  /^(?:thank you(?: very much)?(?: for watching)?|thanks for watching)[.!?\s]*$/i,
  /^(?:please subscribe|subtitles by|transcribed by).*$/i,
  /^[.\s,!?-]+$/,
];

const PHONETIC_REPLACEMENTS: Array<{
  pattern: RegExp;
  replacement: string;
  requiresGlossaryOrTechCue?: RegExp;
}> = [
  { pattern: /\b(?:pie\s+thon|pai\s+thon|pythons?)\b/gi, replacement: 'Python' },
  { pattern: /\b(?:d\s+jango|jengo|jango)\b/gi, replacement: 'Django' },
  { pattern: /\bfast\s*a\.?\s*p\.?\s*i\.?\b/gi, replacement: 'FastAPI' },
  { pattern: /\bfastapi\b/gi, replacement: 'FastAPI' },
  { pattern: /\b(?:my\s+sequel|my\s+s\.?\s*q\.?\s*l\.?)\b/gi, replacement: 'MySQL' },
  { pattern: /\b(?:post\s*gress(?:\s*q\s*l)?|post\s+gray\s+sql|postgre\s*s\.?\s*q\.?\s*l\.?)\b/gi, replacement: 'PostgreSQL' },
  { pattern: /\bno\s+(?:sequel|s\.?\s*q\.?\s*l\.?)\b/gi, replacement: 'NoSQL' },
  { pattern: /\bs\.?\s*q\.?\s*l\.?\b/gi, replacement: 'SQL' },
  {
    pattern: /\bsequel\b/gi,
    replacement: 'SQL',
    requiresGlossaryOrTechCue: /\b(?:sql|mysql|postgres|database|query|queries|table|join|schema|index|server|cte|window|data analyst)\b/i,
  },
  { pattern: /\b(?:x\s+look\s*up|ex\s+lookup)\b/gi, replacement: 'XLOOKUP' },
  { pattern: /\b(?:v\s+look\s*up|vee\s+lookup)\b/gi, replacement: 'VLOOKUP' },
  { pattern: /\b(?:d\.?\s*a\.?\s*x\.?|dacks)\b/gi, replacement: 'DAX' },
  { pattern: /\bpower\s+b\.?\s*i\.?\b/gi, replacement: 'Power BI' },
  { pattern: /\btype\s*[-]?\s*script\b/gi, replacement: 'TypeScript' },
  { pattern: /\bjava\s*[-]?\s*script\b/gi, replacement: 'JavaScript' },
  { pattern: /\breact\.?\s*js\b/gi, replacement: 'React' },
  { pattern: /\b(?:re\s+act|reeact)\b/gi, replacement: 'React' },
  { pattern: /\bnext\.?\s*js\b/gi, replacement: 'Next.js' },
  { pattern: /\bnode\.?\s*j\.?\s*s\.?\b/gi, replacement: 'Node.js' },
  { pattern: /\bnodejs\b/gi, replacement: 'Node.js' },
  { pattern: /\b(?:wrest|rest)\s+a\.?\s*p\.?\s*i\.?s?\b/gi, replacement: 'REST API' },
  { pattern: /\bgraph\s*q\.?\s*l\.?\b/gi, replacement: 'GraphQL' },
  { pattern: /\b(?:doker|dockers)\b/gi, replacement: 'Docker' },
  { pattern: /\b(?:kuber\s*netes|kube\s*netes|k8s)\b/gi, replacement: 'Kubernetes' },
  { pattern: /\b(?:c\.?\s*i\.?\s*\/?\s*c\.?\s*d\.?)\b/gi, replacement: 'CI/CD' },
  {
    pattern: /\b(?:read\s+is|red\s+is|reddis)\b/gi,
    replacement: 'Redis',
    requiresGlossaryOrTechCue: /\b(?:redis|cache|caching|queue|broker|session|memory)\b/i,
  },
  { pattern: /\b(?:pie\s+test|pi\s+test|py\s+test)\b/gi, replacement: 'Pytest' },
  { pattern: /\b(?:pan\s+das|pandes)\b/gi, replacement: 'Pandas' },
  { pattern: /\b(?:num\s+pie|num\s+py|nam\s+py)\b/gi, replacement: 'NumPy' },
  { pattern: /\b(?:sci\s*kit\s*[-]?\s*learn|psi\s+kit\s+learn)\b/gi, replacement: 'Scikit-Learn' },
  { pattern: /\b(?:py\s+torch)\b/gi, replacement: 'PyTorch' },
  { pattern: /\btensor\s+flow\b/gi, replacement: 'TensorFlow' },
  { pattern: /\bx\.?\s*g\.?\s*boost\b/gi, replacement: 'XGBoost' },
  { pattern: /\b(?:big\s+oh|big\s+o)\b/gi, replacement: 'Big-O' },
  { pattern: /\bmicro\s+services?\b/gi, replacement: 'microservices' },
  { pattern: /\bweb\s+sockets?\b/gi, replacement: 'WebSockets' },
  { pattern: /\bgit\s+hub\b/gi, replacement: 'GitHub' },
  { pattern: /\bterra\s+form\b/gi, replacement: 'Terraform' },
  { pattern: /\btail\s*wind(?:\s+css)?\b/gi, replacement: 'Tailwind CSS' },
  { pattern: /\blang\s+chain\b/gi, replacement: 'LangChain' },
  { pattern: /\ba\.?\s*w\.?\s*s\.?\b/gi, replacement: 'AWS' },
  { pattern: /\bg\.?\s*c\.?\s*p\.?\b/gi, replacement: 'GCP' },
  { pattern: /\be\.?\s*t\.?\s*l\.?\b/gi, replacement: 'ETL' },
  { pattern: /\bc\.?\s*t\.?\s*e\.?\b/gi, replacement: 'CTE' },
  { pattern: /\bo\.?\s*r\.?\s*m\.?\b/gi, replacement: 'ORM' },
  { pattern: /\bj\.?\s*w\.?\s*t\.?\b/gi, replacement: 'JWT' },
  { pattern: /\bc\.?\s*r\.?\s*u\.?\s*d\.?\b/gi, replacement: 'CRUD' },
  { pattern: /\ba\.?\s*p\.?\s*i\.?s?\b/gi, replacement: 'API' },
];

/**
 * Strips bracketed Whisper artifacts and detects common silent-audio hallucinations.
 */
export function sanitizeWhisperRawText(rawText: string): string {
  const cleaned = rawText
    .replace(/\[(?:blank_audio|silence|music|applause|laughter|inaudible|noise)\]/gi, ' ')
    .replace(/\((?:silence|music|applause|laughter|inaudible)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  for (const re of WHISPER_SILENCE_HALLUCINATIONS) {
    if (re.test(cleaned)) return '';
  }
  return cleaned;
}

/**
 * Extracts active technical glossary keywords from the candidate's resume highlights,
 * active role preset, preferred stack, and job description.
 */
export function buildTechnicalGlossaryTerms(profile?: Partial<CopilotProfile> | null): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();

  const pushTerm = (raw: string) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2 || clean.length > 36) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(clean);
  };

  if (profile?.resumeHighlights?.coreTechStack) {
    for (const item of profile.resumeHighlights.coreTechStack) {
      pushTerm(item);
    }
  }

  if (profile?.preferredLanguage) {
    for (const part of profile.preferredLanguage.split('/')) {
      pushTerm(part);
    }
  }

  const matchedPreset = ROLE_PRESETS.find(
    (preset) =>
      preset.defaultRole === profile?.targetRole ||
      preset.value === profile?.targetRoleCategory
  );
  if (matchedPreset) {
    for (const part of matchedPreset.focusSummary.split(/[·,/]+/)) {
      pushTerm(part);
    }
  }

  if (profile?.company?.trim()) {
    pushTerm(profile.company.trim());
  }

  const extraCorpus = [profile?.resumeSummary, profile?.jobDescription].filter(Boolean).join(' ');
  const techMatches = extraCorpus.match(
    /\b(?:Python|Django|FastAPI|Flask|React|Next\.js|TypeScript|JavaScript|Node\.js|PostgreSQL|MySQL|SQL|NoSQL|MongoDB|Redis|Docker|Kubernetes|AWS|GCP|Azure|Terraform|GraphQL|REST API|Pandas|NumPy|Scikit-Learn|PyTorch|TensorFlow|Power BI|Tableau|XLOOKUP|VLOOKUP|DAX|ETL|Pytest|GitHub|Tailwind CSS)\b/gi
  );
  if (techMatches) {
    for (const m of techMatches) pushTerm(m);
  }

  return terms.slice(0, 32);
}

/**
 * Wispr-Style Technical Glossary & Context Auto-Correction:
 * Fixes common speech-to-text phonetic mistakes using the candidate's resume keywords,
 * active role preset, and canonical technical casing.
 */
export function applyTechnicalGlossaryCorrections(
  rawText: string,
  profile?: Partial<CopilotProfile> | null
): string {
  let output = sanitizeWhisperRawText(rawText);
  if (!output) return '';

  const glossaryTerms = buildTechnicalGlossaryTerms(profile);
  const glossaryCorpus = glossaryTerms.join(' ');

  for (const rule of PHONETIC_REPLACEMENTS) {
    if (rule.requiresGlossaryOrTechCue) {
      const hasCue =
        rule.requiresGlossaryOrTechCue.test(glossaryCorpus) ||
        rule.requiresGlossaryOrTechCue.test(output);
      if (!hasCue) continue;
    }
    output = output.replace(rule.pattern, rule.replacement);
  }

  // Canonicalize casing of any explicit multi-char glossary terms from resume/role/company
  for (const term of glossaryTerms) {
    if (term.length < 3 || !/[A-Z]/.test(term)) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'gi');
    output = output.replace(re, term);
  }

  return output.replace(/\s+/g, ' ').trim();
}
