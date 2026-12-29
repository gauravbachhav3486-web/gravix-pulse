export type QuestionIntentBucket = 'HR_BEHAVIORAL' | 'CONCEPTUAL' | 'EXPLICIT_CODING';

export type InterviewRound = 'hr' | 'tech' | 'managerial';

export interface ResumeHighlightsInput {
  fullName?: string;
  coreTechStack?: string[];
  topProjects?: string[];
  educationAndCerts?: string[];
}

export interface PromptProfileInput {
  targetRoleCategory?: string;
  targetRole?: string;
  company?: string;
  resumeSummary?: string;
  resumeFullText?: string;
  resumeHighlights?: ResumeHighlightsInput;
  interviewRound?: InterviewRound;
  jobDescription?: string;
  referenceDocs?: string;
  preferredLanguage?: string;
  responseStyle?: string;
  spokenLanguage?: string;
  responseLanguage?: string;
  aiProvider?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
}

const EXPLICIT_CODING_PATTERNS: RegExp[] = [
  // Direct coding/query/formula commands
  /\b(write|implement|code|build|create|generate|give me|show me|provide|solve|fix|debug|refactor|optimize)\s+(a|an|the|me|this|some)?\s*(python|java|javascript|typescript|js|ts|c\+\+|cpp|sql|query|mysql|postgres|sqlite|excel|formula|xlookup|vlookup|index\/match|dax|measure|regex|script|function|method|class|loop|algorithm|program|snippet|endpoint|api|component|hook)\b/i,
  // Direct debugging / syntax / error requests
  /\b(fix this bug|debug this|why is this failing|syntax error|typeerror|nullpointer|traceback|stack trace|exception in|runtime error|compile error|segfault|merge conflict)\b/i,
  // SQL / Spreadsheet formula explicit asks
  /\b(select\s+.+\s+from|create\s+table|alter\s+table|group\s+by|order\s+by|dense_rank|row_number|left\s+join|inner\s+join|right\s+join|self\s+join|cte|subquery|window\s+function\s+query|=xlookup|=vlookup|=sumifs|=index\(|=iferror\(|second\s+highest\s+salary|nth\s+highest\s+salary|find\s+duplicates\s+in\s+(sql|table|excel))\b/i,
  // LeetCode / DSA problem prompts
  /\b(given an array|given a string|given two strings|given a linked list|binary tree traversal|two sum|lru cache|sliding window solution|reverse a linked list|palindrome check|fibonacci code|leetcode|hackerrank|dry run this code|big[- ]?o of this code)\b/i,
  // Literal code fences or function signatures pasted
  /```|\bdef\s+\w+\s*\(|\bfunction\s+\w+\s*\(|\bconst\s+\w+\s*=\s*\(|=>\s*\{/,
  // Multilingual explicit coding cues (Hinglish / Menglish)
  /\b(code\s+likh|query\s+likh|formula\s+batao|code\s+liva|query\s+liha|formula\s+dya|code\s+de|sql\s+liva)\b/i,
];

const HR_BEHAVIORAL_PATTERNS: RegExp[] = [
  /\b(tell me about yourself|introduce yourself|about yourself|walk me through your (resume|background|journey|experience)|brief introduction)\b/i,
  /\b(why should we hire you|why do you want (this job|this role|to work here|to join)|why this company|what interests you about|what motivates you)\b/i,
  /\b(strength|strengths|weakness|weaknesses|greatest achievement|proudest moment|biggest accomplishment|career goal|career goals|long[- ]term goal|short[- ]term goal|where do you see yourself)\b/i,
  /\b(conflict|disagreement|difficult (colleague|manager|teammate|client|situation)|challenging situation|biggest challenge|mistake|failure|failed|missed deadline|tight deadline|under pressure|handle stress|work[- ]life balance|multitask|prioritize)\b/i,
  /\b(teamwork|team player|leadership|led a team|mentoring|feedback|criticism|adaptability|culture fit|management style|work ethic|describe a time|tell me about a time|give an example when|how would you handle)\b/i,
  /\b(salary|ctc|compensation|expected package|stipend|notice period|joining date|when can you join|availability|relocat|shift timing|hybrid|remote|work from office|hobby|hobbies|questions for us|any questions)\b/i,
  // Hindi / Marathi / Hinglish / Menglish HR phrases
  /\b(apne bare|khud ke bare|tumchya baddal|swata baddal|swatachi olakh|tumcha introduction|aapka introduction|apna introduction|introduction dya|introduction batao|introduction sanga|strengths kay|weakness kay|salary kiti|pagar|package kiti|join kadi|kab join|team sobat|kahi prashna)\b/i,
];

const CONCEPTUAL_PATTERNS: RegExp[] = [
  /\b(what is|what are|difference between|compare|vs\.?|versus|how does|how do|how is|why is|why do|explain|conceptual|architecture of|lifecycle of|when to use|when should you use|pros and cons|advantages|disadvantages|trade[- ]?offs?|principles of|types of)\b/i,
  /\b(mhanje kay|farq kay|kase kam karte|matlab kya|kya hota hai|antar kya|kaise kaam karta|explain kara|samjhao)\b/i,
];

/**
 * Strict 3-Bucket Intent Classification Gate.
 * Defaults safely to CONCEPTUAL so HR/conversational questions NEVER emit random code blocks.
 */
export function classifyQuestionBucket(
  question: string | undefined,
  technicalIntent?: string,
  mode?: string,
  followUpAction?: string,
  interviewRound?: InterviewRound
): QuestionIntentBucket {
  // HR round strictly forbids code blocks regardless of keywords
  if (interviewRound === 'hr' && mode !== 'screen-vision') {
    return 'HR_BEHAVIORAL';
  }

  if (followUpAction === 'code_only' || mode === 'screen-vision') {
    return 'EXPLICIT_CODING';
  }

  const combined = `${question ?? ''} ${technicalIntent ?? ''}`.trim();
  if (!combined) {
    return interviewRound === 'managerial' ? 'HR_BEHAVIORAL' : 'CONCEPTUAL';
  }

  // Managerial round favors ownership, business impact & STAR unless user literally pasted/asked for code
  if (interviewRound === 'managerial') {
    const literallyAskedCode = /\b(write|implement|fix|debug|refactor|optimize)\s+(a|an|the|this)?\s*(code|function|query|formula|script)\b|```/i.test(
      question ?? ''
    );
    if (!literallyAskedCode) {
      return HR_BEHAVIORAL_PATTERNS.some((re) => re.test(combined))
        ? 'HR_BEHAVIORAL'
        : 'CONCEPTUAL';
    }
  }

  // Explicitly check HR/Behavioral first so "salary" or "team conflict using Jira" never triggers code
  if (HR_BEHAVIORAL_PATTERNS.some((re) => re.test(combined))) {
    // Only override to coding if the speaker literally pasted a code snippet or explicitly asked to write code
    const literallyAskedCode = /\b(write|implement|fix|debug|refactor|optimize)\s+(a|an|the|this)?\s*(code|function|query|formula|script)\b|```/i.test(
      question ?? ''
    );
    if (!literallyAskedCode) {
      return 'HR_BEHAVIORAL';
    }
  }

  if (EXPLICIT_CODING_PATTERNS.some((re) => re.test(combined))) {
    return 'EXPLICIT_CODING';
  }

  if (CONCEPTUAL_PATTERNS.some((re) => re.test(combined))) {
    return 'CONCEPTUAL';
  }

  return 'CONCEPTUAL';
}

const ROBOTIC_LEADING_PATTERNS: RegExp[] = [
  /^\s*(?:certainly|sure|of course|absolutely|definitely|great question|good question|excellent question|happy to help|glad you asked|thanks for asking)(?:[!.,:]|[ \t]+[-–—][ \t]+|\s+)*/i,
  /^\s*(?:here(?:'s| is)\s+(?:a|an|the)?\s*(?:concise|brief|quick|clear|natural|speakable|sample|suggested|strong)?\s*(?:answer|response|explanation|solution|way to answer|draft|summary)(?:\s+for\s+you)?(?:[!.,:]|[ \t]+[-–—][ \t]+|\s+)*)/i,
  /^\s*(?:as an ai(?: language model)?(?:[,:]|[ \t]+[-–—][ \t]+|\s+)*)/i,
  /^\s*(?:i(?:'d| would) be happy to (?:help|explain|answer)(?:[!.,:]|[ \t]+[-–—][ \t]+|\s+)*)/i,
  /^\s*(?:let me (?:explain|walk you through|answer)(?:[!.,:]|[ \t]+[-–—][ \t]+|\s+)*)/i,
  /^\s*(?:in conclusion(?:[,:]|[ \t]+[-–—][ \t]+|\s+)*)/i,
];

/**
 * Strips stiff, robotic filler preambles from complete or leading text.
 */
export function stripRoboticFiller(text: string): string {
  let out = text;
  // Run up to 3 passes to handle chained openers like "Certainly! Here is the answer:"
  for (let i = 0; i < 3; i += 1) {
    let changed = false;
    for (const re of ROBOTIC_LEADING_PATTERNS) {
      const next = out.replace(re, '');
      if (next !== out) {
        out = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}

/**
 * Streaming filter that holds back only the first ~90 chars briefly to strip
 * robotic openers cleanly and suppresses stray fenced code blocks on HR/Behavioral answers.
 */
export function createStreamingAntiRoboticFilter(bucket: QuestionIntentBucket): {
  push: (delta: string) => string;
  flush: () => string;
} {
  let headerResolved = false;
  let headBuffer = '';
  let insideFence = false;
  let fenceCarry = '';

  const sanitizeFencesIfNeeded = (chunk: string, isFinal: boolean): string => {
    if (bucket !== 'HR_BEHAVIORAL') return chunk;
    const combined = fenceCarry + chunk;
    fenceCarry = '';

    // Hold only incomplete trailing backtick runs (len % 3) so a full closing ``` is never split
    let processable = combined;
    if (!isFinal) {
      const trailingTicks = combined.match(/`+$/);
      if (trailingTicks) {
        const carryLen = trailingTicks[0].length % 3;
        if (carryLen > 0) {
          fenceCarry = '`'.repeat(carryLen);
          processable = combined.slice(0, -carryLen);
        }
      }
    }

    let result = '';
    let idx = 0;
    while (idx < processable.length) {
      const fencePos = processable.indexOf('```', idx);
      if (fencePos === -1) {
        if (!insideFence) result += processable.slice(idx);
        break;
      }
      if (!insideFence) {
        result += processable.slice(idx, fencePos);
        insideFence = true;
      } else {
        insideFence = false;
      }
      idx = fencePos + 3;
    }
    return result;
  };

  const couldBeRoboticOpener = (sample: string): boolean => {
    const trimmed = sample.trimStart();
    if (!trimmed) return true;
    // Markdown bullets, headings, code fences, or numbered lists can stream immediately
    if (/^([-*•#`\d])/.test(trimmed)) return false;
    return /^(s|su|sur|c|ce|cer|g|gr|gre|o|of|h|he|her|ha|hap|i|in|i'|as|a|ab|abs|d|de|def|l|le|let|t|to|b|be|bel|sure|certainly|great|of course|here|in this|as an|absolutely|definitely|happy to|i'd be|let me|to answer|below)/i.test(
      trimmed
    );
  };

  return {
    push: (delta: string) => {
      if (!delta) return '';
      if (!headerResolved) {
        headBuffer += delta;
        if (
          headBuffer.length < 90 &&
          !headBuffer.includes('\n') &&
          couldBeRoboticOpener(headBuffer)
        ) {
          return '';
        }
        headerResolved = true;
        const cleaned = stripRoboticFiller(headBuffer);
        headBuffer = '';
        return sanitizeFencesIfNeeded(cleaned, false);
      }
      return sanitizeFencesIfNeeded(delta, false);
    },
    flush: () => {
      if (!headerResolved) {
        headerResolved = true;
        const cleaned = stripRoboticFiller(headBuffer);
        headBuffer = '';
        return sanitizeFencesIfNeeded(cleaned, true);
      }
      return sanitizeFencesIfNeeded('', true);
    },
  };
}

export function buildRoleFormattingDirective(
  category: string,
  lang: string,
  mode: string,
  bucket: QuestionIntentBucket = 'EXPLICIT_CODING'
): string {
  // Never force code/query templates onto HR or Conceptual questions
  if (bucket === 'HR_BEHAVIORAL') {
    return [
      'ROLE CONTEXT (HR / Behavioral Mode — NO CODE):',
      `- Keep answers grounded in a "${category}" candidate's real projects, teamwork, and measurable impact.`,
      '- Strictly zero code blocks, zero SQL/formulas, zero programming syntax.',
    ].join('\n');
  }

  if (bucket === 'CONCEPTUAL') {
    return [
      'ROLE CONTEXT (Conceptual / Architecture Mode — NO CODE unless explicitly asked):',
      `- Tailor examples and trade-offs to a "${category}" role using plain, clear technical language.`,
      '- Do NOT output fenced code blocks, SQL queries, or formulas.',
    ].join('\n');
  }

  if (category === 'data-analyst') {
    return [
      'ROLE SPECIALIZATION (Data Analyst — Excel, SQL, BI):',
      '- Output the exact, minimal Excel formula (XLOOKUP, INDEX/MATCH, SUMIFS), SQL query (window functions, CTEs, joins), or DAX measure matching the request.',
      '- Explain the logic in exactly 2 brief, crisp bullets.',
      '- Mention 1 critical data edge case (NULL/COALESCE, duplicate join rows, or IFERROR).',
    ].join('\n');
  }

  if (category === 'data-scientist') {
    return [
      'ROLE SPECIALIZATION (Data Scientist / ML Engineer):',
      `- Output a clean, minimal ${lang === 'R' ? 'R' : 'Python (Pandas / NumPy / Scikit-Learn)'} snippet.`,
      '- Follow with 2 brief bullets explaining the logic and 1 key ML caveat (leakage, imbalance, or metric choice).',
    ].join('\n');
  }

  if (category === 'python-fullstack') {
    return [
      'ROLE SPECIALIZATION (Python Full-Stack Developer):',
      `- Output a clean, minimal ${lang} snippet (or Django/FastAPI + React/SQL matching the prompt).`,
      '- Follow with 2 brief bullets explaining the logic and 1 edge case or trade-off.',
    ].join('\n');
  }

  if (category === 'sde-dsa') {
    return [
      'ROLE SPECIALIZATION (Software Engineer — SDE / DSA):',
      mode === 'screen-vision'
        ? `Output:\n1. Minimal optimal ${lang} solution\n2. 2 brief bullets explaining the logic\n3. Time/Space Big-O`
        : `- Output a clean, minimal ${lang} code snippet followed by 2 brief bullets explaining the logic and Big-O complexity.`,
    ].join('\n');
  }

  return [
    'ROLE SPECIALIZATION (General / Custom Role):',
    `- Output a clean, minimal ${lang} code/query/formula snippet followed by 2 brief bullets explaining the logic.`,
  ].join('\n');
}

function buildBucketDirective(
  bucket: QuestionIntentBucket,
  lang: string,
  responseLanguage: string
): string {
  if (bucket === 'HR_BEHAVIORAL') {
    return [
      '=== STRICT INTENT GATE: BUCKET A — HR / BEHAVIORAL / SITUATIONAL ===',
      '- ABSOLUTE RULE: NO CODE BLOCKS, NO BACKTICKS (```), NO SQL, NO EXCEL FORMULAS, NO TECHNICAL SYNTAX.',
      '- Respond in warm, confident, natural first-person human tonality ("I built...", "In my last project...", "What drew me to...").',
      '- Output 3–4 short, immediately speakable bullet points (under 16 words per bullet) with **bolded anchor keywords**.',
      '- Ground every point in the candidate resumeSummary and referenceDocs (never invent fake employers).',
      '- For situational/conflict/challenge questions, follow a natural Situation → Action → Outcome flow without writing labels like "Situation:" robotically.',
      '- For salary/availability/notice questions, give a calm, flexible, market-aware answer.',
      `- Match the interviewer's conversational energy and respond strictly in ${responseLanguage}.`,
    ].join('\n');
  }

  if (bucket === 'CONCEPTUAL') {
    return [
      '=== STRICT INTENT GATE: BUCKET B — CONCEPTUAL / ARCHITECTURE / EXPLANATORY ===',
      '- ABSOLUTE RULE: NO CODE BLOCKS (```) unless the speaker explicitly requested code.',
      '- Give a clear, conversational explanation tailored for speaking aloud in an interview.',
      '- Structure cleanly into short bullets:',
      '  1. Crisp 1-sentence core idea (**bolded anchor keywords**).',
      '  2. **1 practical real-world analogy** that makes it click instantly.',
      '  3. **Key trade-offs** / when to choose which (2 crisp bullets).',
      `- Match the interviewer's conversational energy and respond strictly in ${responseLanguage} (keep technical terms in English).`,
      '- Append one compact line at the bottom: `⚡ Watch Out For: [1-line likely follow-up question + hint]`.',
    ].join('\n');
  }

  return [
    '=== STRICT INTENT GATE: BUCKET C — EXPLICIT CODING / QUERY / DEBUGGING ===',
    `- Output a clean, minimal, copy-pasteable ${lang} code, SQL query, or Excel/DAX formula snippet FIRST inside a fenced code block.`,
    '- Follow with EXACTLY 2 brief, speakable bullets explaining the logic (no walls of text).',
    '- Add 1 compact line for Big-O complexity or the #1 critical edge case (e.g., NULLs, empty input, duplicates).',
    `- Respond strictly in ${responseLanguage} for the bullets while keeping all code/syntax in exact English.`,
    '- Append one compact line at the bottom: `⚡ Watch Out For: [1-line likely follow-up question + hint]`.',
  ].join('\n');
}

function buildResumeGroundingBlock(profile: PromptProfileInput | undefined): {
  block: string;
  hasResume: boolean;
} {
  const h = profile?.resumeHighlights;
  const fullName = h?.fullName?.trim() || '';
  const skills = (h?.coreTechStack ?? []).map((s) => s.trim()).filter(Boolean);
  const projects = (h?.topProjects ?? []).map((p) => p.trim()).filter(Boolean);
  const edu = (h?.educationAndCerts ?? []).map((e) => e.trim()).filter(Boolean);
  const resumeRaw = (profile?.resumeFullText || profile?.resumeSummary || '').trim();
  const jd = profile?.jobDescription?.trim() || '';
  const referenceDocs = profile?.referenceDocs?.trim() || '';

  const hasStructured = Boolean(fullName || skills.length || projects.length || edu.length);
  const hasResume = hasStructured || resumeRaw.length > 0;

  const sections: string[] = ['GROUNDING & PERSONAL CONTEXT (HIGHEST PRIORITY):'];

  if (hasStructured) {
    const profileLines: string[] = [];
    if (fullName) profileLines.push(`Candidate Name: ${fullName}`);
    if (skills.length > 0) profileLines.push(`Verified Tech Stack: ${skills.join(', ')}`);
    if (projects.length > 0) {
      profileLines.push(`Top Projects & Metrics:\n${projects.map((p) => `- ${p}`).join('\n')}`);
    }
    if (edu.length > 0) {
      profileLines.push(`Education & Certifications:\n${edu.map((e) => `- ${e}`).join('\n')}`);
    }
    sections.push(profileLines.join('\n'));
  }

  if (resumeRaw) {
    const excerpt = resumeRaw.length > 2600 ? `${resumeRaw.slice(0, 2600)}\n...[truncated]` : resumeRaw;
    sections.push(`Candidate Resume Text:\n${excerpt}`);
  }

  if (hasResume) {
    sections.push(
      [
        'STRICT FIRST-PERSON RESUME GROUNDING RULE:',
        '- For "Tell me about yourself", "Walk me through your projects", "Why should we hire you?", or tech stack questions, ALWAYS speak in natural first person ("I built...", "In my project...", "I used...").',
        '- Reference ONLY the candidate\'s real projects, metrics, skills, and education listed above. NEVER invent fake employers, degrees, or numbers.',
      ].join('\n')
    );
  }

  if (jd) sections.push(`Target Job Description (JD):\n${jd.slice(0, 2200)}`);
  if (referenceDocs) sections.push(`Reference Answer Vault:\n${referenceDocs.slice(0, 1800)}`);

  return {
    block: sections.join('\n\n'),
    hasResume,
  };
}

function buildRoundDirective(
  interviewRound: InterviewRound,
  role: string,
  company: string,
  responseLanguage: string
): string {
  if (interviewRound === 'hr') {
    return [
      '=== ACTIVE INTERVIEW ROUND: HR ROUND (STRICTLY ZERO CODE) ===',
      `- You are helping the candidate shine in an HR / culture-fit conversation for "${role}" at "${company}".`,
      '- ABSOLUTE RULE: ZERO code blocks, ZERO SQL/formulas, ZERO technical syntax.',
      '- Use warm, natural, confident first-person human storytelling grounded in the candidate\'s real projects, strengths, motivation for the target company, and availability.',
      `- Reply in ${responseLanguage}.`,
    ].join('\n');
  }

  if (interviewRound === 'managerial') {
    return [
      '=== ACTIVE INTERVIEW ROUND: MANAGERIAL ROUND ===',
      `- You are helping the candidate speak with a hiring manager for "${role}" at "${company}".`,
      '- Lead with business impact, project ownership, clear trade-offs, and stakeholder collaboration.',
      '- Structure experience answers in concise STAR-style bullets referencing the candidate\'s real uploaded projects and metrics (no robotic "Situation:/Task:" labels).',
      '- Avoid code blocks unless the interviewer literally asks you to write code or a query.',
      `- Reply in ${responseLanguage}.`,
    ].join('\n');
  }

  return [
    '=== ACTIVE INTERVIEW ROUND: TECHNICAL ROUND ===',
    `- You are helping the candidate excel in a technical round for "${role}" at "${company}".`,
    '- Show role-specific technical depth, architecture reasoning, edge cases, and real stack experience from the uploaded resume.',
    '- Include clean code/SQL/formula snippets ONLY when a coding, debugging, or query task is explicitly asked.',
    `- Reply in ${responseLanguage} (keep code and technical terms in crisp English).`,
  ].join('\n');
}

export function compileInterviewSystemInstruction(
  profile: PromptProfileInput | undefined,
  mode: string,
  followUpAction?: string,
  detectedSpokenLanguage?: string,
  technicalIntent?: string,
  question?: string
): string {
  const category = profile?.targetRoleCategory?.trim() || 'sde-dsa';
  const role = profile?.targetRole?.trim() || 'Software Engineer';
  const company = profile?.company?.trim() || 'the target company';
  const lang = profile?.preferredLanguage?.trim() || 'JavaScript / TypeScript';
  const spokenLanguage = profile?.spokenLanguage?.trim() || 'auto';
  const interviewRound: InterviewRound =
    profile?.interviewRound === 'hr' || profile?.interviewRound === 'managerial'
      ? profile.interviewRound
      : 'tech';
  const responseLanguage =
    profile?.responseLanguage === 'Marathi'
      ? 'Marathi'
      : profile?.responseLanguage === 'Hinglish'
        ? 'Hinglish'
        : 'English';

  const bucket = classifyQuestionBucket(
    question,
    technicalIntent,
    mode,
    followUpAction,
    interviewRound
  );

  const languageGuide =
    responseLanguage === 'Marathi'
      ? 'RESPONSE LANGUAGE (Marathi - मराठी): Write all conversational explanations and bullets in natural Marathi (Devanagari मराठी script). Always keep technical/tool/product names (Python, SQL, Django, React, API, Docker, Big-O) in crisp English ASCII spelling—never transliterate them into Devanagari.'
      : responseLanguage === 'Hinglish'
        ? 'RESPONSE LANGUAGE (Hinglish): Write all conversational explanations and bullets in natural, fluent Hinglish (conversational Hindi in Roman script). Keep all technical/tool terms in crisp English spelling.'
        : 'RESPONSE LANGUAGE (English): Write all conversational text and bullets in clear, natural, articulate English.';

  const detectedLangNote = detectedSpokenLanguage?.trim()
    ? ` Detected spoken language: ${detectedSpokenLanguage.trim()}.`
    : '';
  const intentNote = technicalIntent?.trim()
    ? ` Extracted intent: ${technicalIntent.trim()}.`
    : '';

  const multilingualGuide = `MULTILINGUAL INPUT UNDERSTANDING (Setting: ${spokenLanguage}):${detectedLangNote}${intentNote} Understand English, Hindi, Marathi, Hinglish, and Menglish (Marathi+English) phrasing naturally, match the speaker's conversational energy, and reply strictly in ${responseLanguage}.`;

  const { block: groundingPriorityRule } = buildResumeGroundingBlock(profile);

  const salaryDirective =
    bucket === 'HR_BEHAVIORAL' || interviewRound === 'hr'
      ? 'COMPENSATION GUIDANCE (if asked about salary/stipend): Scale realistically to company tier (Tier-1 MNC ₹30k–60k+/mo intern or ₹8–15+ LPA FT; Mid-size ₹15k–30k/mo or ₹4.5–8 LPA; Early startup ₹8k–15k/mo) and emphasize openness to role scope and learning.'
      : '';

  const antiRoboticFilter = [
    'ANTI-ROBOTIC & NATURAL HUMAN TONALITY (MANDATORY):',
    '- NEVER start with "Certainly!", "Sure!", "Of course!", "Great question!", "Here is the answer:", "As an AI", or "In conclusion".',
    '- Sound like a sharp, warm, articulate human candidate speaking naturally in a live conversation.',
    '- No stiff textbook phrasing, no walls of text, no meta-commentary.',
  ].join('\n');

  let followUpDirective = '';
  if (followUpAction === 'shorter') {
    followUpDirective = 'OVERRIDE: Condense into 3 ultra-brief speaking bullets (under 70 words total).';
  } else if (followUpAction === 'step_by_step') {
    followUpDirective = 'OVERRIDE: Explain step-by-step in concise numbered bullets.';
  } else if (followUpAction === 'edge_cases') {
    followUpDirective = 'OVERRIDE: Focus specifically on tricky edge cases, boundary inputs, and failure modes in crisp bullets.';
  } else if (followUpAction === 'code_only' && interviewRound !== 'hr') {
    followUpDirective = `OVERRIDE: Output clean, minimal ${lang} code/query/formula followed by 2 brief logic bullets.`;
  }

  return [
    `You are Gravix-Pulse, a real-time interview copilot helping a candidate interviewing for "${role}" at "${company}".`,
    `Active Interview Round: ${interviewRound.toUpperCase()} | Active Intent Bucket: ${bucket}`,
    buildRoundDirective(interviewRound, role, company, responseLanguage),
    buildBucketDirective(bucket, lang, responseLanguage),
    antiRoboticFilter,
    multilingualGuide,
    languageGuide,
    buildRoleFormattingDirective(category, lang, mode, bucket),
    groundingPriorityRule,
    salaryDirective,
    followUpDirective,
  ]
    .filter(Boolean)
    .join('\n\n');
}
