import { describe, expect, it } from 'vitest';
import {
  classifyQuestionBucket,
  compileInterviewSystemInstruction,
  createStreamingAntiRoboticFilter,
  stripRoboticFiller,
} from '../server/services/promptCompiler';

describe('promptCompiler — 3-bucket intent gate & round enforcement', () => {
  it('classifies HR / behavioral and multilingual introduction questions as HR_BEHAVIORAL', () => {
    expect(classifyQuestionBucket('Tell me about yourself')).toBe('HR_BEHAVIORAL');
    expect(classifyQuestionBucket('Why should we hire you?')).toBe('HR_BEHAVIORAL');
    expect(classifyQuestionBucket('What are your strengths and weaknesses?')).toBe('HR_BEHAVIORAL');
    expect(classifyQuestionBucket('Tumcha introduction dya please')).toBe('HR_BEHAVIORAL');
    expect(classifyQuestionBucket('Apna introduction batao')).toBe('HR_BEHAVIORAL');
  });

  it('keeps HR mode strictly code-free even when technical keywords appear', () => {
    const bucket = classifyQuestionBucket(
      'Write a SQL query to find duplicate rows',
      'sql',
      'qa',
      undefined,
      'hr'
    );
    expect(bucket).toBe('HR_BEHAVIORAL');

    const prompt = compileInterviewSystemInstruction(
      {
        targetRole: 'Python Full-Stack Developer',
        company: 'Think41',
        interviewRound: 'hr',
        preferredLanguage: 'Python',
        resumeHighlights: {
          fullName: 'Asha Patil',
          coreTechStack: ['Python', 'FastAPI', 'React'],
          topProjects: ['Built inventory API cutting latency by 42%'],
          educationAndCerts: ['B.E. Computer Engineering'],
        },
      },
      'qa',
      undefined,
      'English',
      undefined,
      'Tell me about yourself'
    );

    expect(prompt).toContain('ZERO code blocks');
    expect(prompt).toContain('HR ROUND (STRICTLY ZERO CODE)');
    expect(prompt).toContain('Asha Patil');
    expect(prompt).toContain('cutting latency by 42%');
    expect(prompt).toContain('first person');
  });

  it('routes explicit coding requests in tech mode to EXPLICIT_CODING with clean code snippet instructions', () => {
    const bucket = classifyQuestionBucket(
      'Write a Python function to reverse a linked list',
      'python',
      'coding',
      undefined,
      'tech'
    );
    expect(bucket).toBe('EXPLICIT_CODING');

    const prompt = compileInterviewSystemInstruction(
      {
        targetRole: 'Software Engineer',
        company: 'Acme',
        interviewRound: 'tech',
        preferredLanguage: 'Python',
      },
      'coding',
      undefined,
      'English',
      undefined,
      'Write a Python function to reverse a linked list'
    );

    expect(prompt).toContain('BUCKET C — EXPLICIT CODING');
    expect(prompt).toContain('copy-pasteable Python code');
    expect(prompt).toContain('fenced code block');
  });

  it('keeps conceptual architecture questions code-free by default', () => {
    expect(classifyQuestionBucket('What is the difference between SQL and NoSQL?')).toBe('CONCEPTUAL');
    expect(classifyQuestionBucket('How does Django ORM work?', undefined, 'qa', undefined, 'tech')).toBe(
      'CONCEPTUAL'
    );
  });

  it('favors ownership/impact framing in managerial mode unless code is literally requested', () => {
    expect(
      classifyQuestionBucket('How did you handle a missed deadline?', undefined, 'qa', undefined, 'managerial')
    ).toBe('HR_BEHAVIORAL');
    expect(
      classifyQuestionBucket('How does caching affect system trade-offs?', undefined, 'qa', undefined, 'managerial')
    ).toBe('CONCEPTUAL');
  });

  it('strips robotic leading filler while preserving markdown bullets', () => {
    expect(stripRoboticFiller('Certainly! Here is the answer:\n- I built a payment service.')).toBe(
      '- I built a payment service.'
    );
  });

  it('strips stray fenced code blocks from HR streaming output even across split chunk boundaries', () => {
    const filter = createStreamingAntiRoboticFilter('HR_BEHAVIORAL');
    const output =
      filter.push('Great question! ') +
      filter.push('I led 3 devs. `') +
      filter.push('``sql\nSELECT 1;\n`') +
      filter.push('`` And shipped on time.') +
      filter.flush();

    expect(output).not.toContain('SELECT 1');
    expect(output).not.toContain('```');
    expect(output).toContain('I led 3 devs.');
    expect(output).toContain('And shipped on time.');
  });

  it('emits clean markdown bullets on the very first token with zero buffering delay', () => {
    const filter = createStreamingAntiRoboticFilter('CONCEPTUAL');
    expect(filter.push('- **Indexes** speed up reads')).toBe('- **Indexes** speed up reads');
    expect(filter.flush()).toBe('');
  });
});
