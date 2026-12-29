export {
  buildRoleFormattingDirective,
  classifyQuestionBucket,
  compileInterviewSystemInstruction as buildInterviewSystemInstruction,
  compileInterviewSystemInstruction,
  createStreamingAntiRoboticFilter,
  stripRoboticFiller,
  type PromptProfileInput,
  type QuestionIntentBucket,
} from '../../server/services/promptCompiler.ts';

export function buildFitAnalysisPrompts(params: {
  resumeSummary: string;
  jobDescription: string;
  targetRoleCategory: string;
  targetRole: string;
  company: string;
  preferredLanguage: string;
  responseLanguage: string;
}): { systemInstruction: string; prompt: string } {
  const systemInstruction = [
    `You are a technical hiring coach analyzing candidate readiness for "${params.targetRole}" (category: ${params.targetRoleCategory}, primary stack: ${params.preferredLanguage}) at "${params.company}".`,
    'Compare the candidate resumeSummary objectively against the jobDescription and targetRoleCategory.',
    'Calculate an honest 0-100 matchScore based on overlapping technical skills, domain alignment, and seniority.',
    'List the TOP 3 concrete, verified strengths (each 4-10 words) directly backed by both the candidate resumeSummary and the jobDescription.',
    'Identify the TOP 3 specific skill gaps or weak/unproven areas from the JD that a mock or technical reviewer is most likely to probe.',
    `Generate 3 high-probability practice questions directly targeting those gaps and core JD requirements, paired with ready-to-speak, concise, authentic answers grounded in the candidate's actual resumeSummary (output language: ${params.responseLanguage}, keeping technical terms, code, SQL, and tools in crisp English).`,
  ].join('\n');

  const prompt = [
    `Target Role Category: ${params.targetRoleCategory}`,
    `Target Role Title: ${params.targetRole}`,
    `Company: ${params.company}`,
    `Candidate Resume Summary:\n${params.resumeSummary}`,
    `Target Job Description:\n${params.jobDescription}`,
  ].join('\n\n');

  return { systemInstruction, prompt };
}
