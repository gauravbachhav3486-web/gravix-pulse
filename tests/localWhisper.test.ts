import { describe, expect, it } from 'vitest';
import {
  applyTechnicalGlossaryCorrections,
  buildTechnicalGlossaryTerms,
  sanitizeWhisperRawText,
} from '../src/core/technicalGlossary';
import { resolveWhisperLanguageHint } from '../src/core/localWhisper';
import { resolveEffectiveTranscriptionEngine } from '../src/core/audioPipeline';
import type { CopilotProfile } from '../src/types/copilot';

const SAMPLE_PROFILE: Partial<CopilotProfile> = {
  targetRoleCategory: 'python-fullstack',
  targetRole: 'Full-Stack Python & React Engineer',
  preferredLanguage: 'Python',
  company: 'Acme Cloud',
  resumeSummary: 'Built FastAPI microservices, Django backends, PostgreSQL schemas, and Dockerized React apps.',
  resumeHighlights: {
    fullName: 'Aarav',
    coreTechStack: ['Python', 'Django', 'SQL', 'React', 'TypeScript', 'Docker'],
    topProjects: ['FastAPI Gateway'],
    educationAndCerts: ['B.Tech Computer Science'],
  },
};

describe('technicalGlossary — Wispr-style post-processing & hallucination filtering', () => {
  it('filters silent Whisper hallucinations cleanly', () => {
    expect(sanitizeWhisperRawText('[BLANK_AUDIO]')).toBe('');
    expect(sanitizeWhisperRawText('Thank you for watching.')).toBe('');
    expect(sanitizeWhisperRawText('Please subscribe!')).toBe('');
    expect(sanitizeWhisperRawText('[noise] Explain REST API (silence)')).toBe('Explain REST API');
  });

  it('corrects phonetic mistakes for Python, Django, FastAPI, TypeScript, Docker, and REST API', () => {
    const raw =
      'How do you deploy pie thon and jango with fast a p i, type script, wrest a p i, and doker?';
    const corrected = applyTechnicalGlossaryCorrections(raw, SAMPLE_PROFILE);

    expect(corrected).toContain('Python');
    expect(corrected).toContain('Django');
    expect(corrected).toContain('FastAPI');
    expect(corrected).toContain('TypeScript');
    expect(corrected).toContain('REST API');
    expect(corrected).toContain('Docker');
  });

  it('resolves ambiguous "sequel" to SQL when SQL is in the active resume glossary or technical context', () => {
    expect(
      applyTechnicalGlossaryCorrections('Write a sequel query to rank top salaries.', SAMPLE_PROFILE)
    ).toBe('Write a SQL query to rank top salaries.');

    expect(
      applyTechnicalGlossaryCorrections('That movie sequel was disappointing.', {
        preferredLanguage: 'Python',
        resumeHighlights: {
          fullName: '',
          coreTechStack: ['Python'],
          topProjects: [],
          educationAndCerts: [],
        },
      })
    ).toBe('That movie sequel was disappointing.');
  });

  it('extracts deduplicated glossary terms from resume highlights and active role presets', () => {
    const terms = buildTechnicalGlossaryTerms(SAMPLE_PROFILE);
    expect(terms).toContain('Python');
    expect(terms).toContain('Django');
    expect(terms).toContain('SQL');
    expect(terms).toContain('Docker');
    expect(terms).toContain('Acme Cloud');
  });
});

describe('localWhisper & audioPipeline — language hints and engine routing', () => {
  it('maps Gravix-Pulse spoken language settings to Whisper language tags', () => {
    expect(resolveWhisperLanguageHint('mr-IN')).toBe('marathi');
    expect(resolveWhisperLanguageHint('hi-IN')).toBe('hindi');
    expect(resolveWhisperLanguageHint('en-IN')).toBe('english');
    expect(resolveWhisperLanguageHint('auto')).toBeNull();
  });

  it('preserves cloud-gemini selection regardless of local browser APIs', () => {
    expect(resolveEffectiveTranscriptionEngine('cloud-gemini')).toBe('cloud-gemini');
  });
});
