export interface PromptProfileInput {
  targetRoleCategory?: string;
  targetRole?: string;
  company?: string;
  resumeSummary?: string;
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

export function buildRoleFormattingDirective(
  category: string,
  lang: string,
  mode: string
): string {
  if (category === 'data-analyst') {
    return [
      'ROLE SPECIALIZATION (Data Analyst — Excel, SQL, BI):',
      '- Output exact, ready-to-paste Excel formulas (XLOOKUP, INDEX/MATCH, SUMIFS, Pivot logic), SQL queries (window functions like ROW_NUMBER/RANK/LAG, CTEs, joins), or Power BI DAX measures matching the question.',
      '- Explain the formula or query logic in exactly 2 short, crisp bullet points.',
      '- Explicitly highlight critical data edge cases (NULL handling/COALESCE, duplicate rows, many-to-many join inflation, division-by-zero / IFERROR).',
      '- Mention relevant business KPI impact concisely.',
    ].join('\n');
  }

  if (category === 'data-scientist') {
    return [
      'ROLE SPECIALIZATION (Data Scientist / ML Engineer):',
      `- Provide clean, runnable ${lang === 'R' ? 'R' : 'Python (Pandas / NumPy / Scikit-Learn)'} code snippets for data manipulation, feature engineering, or model training.`,
      '- Include clear statistical reasoning (assumptions, distributions, bias-variance trade-off, cross-validation, and metric choice such as ROC-AUC, PR-AUC, F1, or RMSE).',
      '- Highlight practical ML edge cases (data leakage, class imbalance, multicollinearity) and concrete business impact.',
    ].join('\n');
  }

  if (category === 'python-fullstack') {
    return [
      'ROLE SPECIALIZATION (Python Full-Stack Developer):',
      `- Provide clean, runnable ${lang} code (or Python Django/FastAPI + React/JS/SQL as appropriate for the prompt).`,
      '- Include Big-O time/space complexity for algorithmic steps or query/API latency considerations.',
      '- Summarize concise architectural trade-offs (async vs sync I/O, N+1 query prevention, REST schema validation, caching, frontend state sync) and key edge cases.',
    ].join('\n');
  }

  if (category === 'sde-dsa') {
    return [
      'ROLE SPECIALIZATION (Software Engineer — SDE / DSA):',
      mode === 'coding' || mode === 'screen-vision'
        ? `Organize your response cleanly with:\n1. **Core Approach** (2-3 crisp bullets you can say aloud)\n2. **Complexity** (Time and Space Big-O)\n3. **Optimal ${lang} Solution** (clean, modular, bug-free fenced code block)\n4. **Edge Cases & Trade-Offs** (brief bullets covering boundary inputs and scaling)`
        : `- Provide clean, modular code in ${lang}, explicit Big-O complexity, and concise system design / architectural trade-offs.`,
    ].join('\n');
  }

  return [
    'ROLE SPECIALIZATION (General / Custom Role):',
    `- Dynamically tailor every talking point, code/query snippet (in ${lang} when technical), and trade-off directly to the user's target role and pasted job description/resume context.`,
    mode === 'coding' || mode === 'screen-vision'
      ? `For technical or analytical screen captures, provide:\n1. **Core Approach** (2-3 crisp bullets)\n2. **Optimal Solution / Formula** (in ${lang})\n3. **Edge Cases & Impact** (brief bullets)`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildInterviewSystemInstruction(
  profile: PromptProfileInput | undefined,
  mode: string,
  followUpAction?: string
): string {
  const category = profile?.targetRoleCategory?.trim() || 'sde-dsa';
  const role = profile?.targetRole?.trim() || 'Software Engineer';
  const company = profile?.company?.trim() || 'Tech Company';
  const lang = profile?.preferredLanguage?.trim() || 'JavaScript / TypeScript';
  const style = profile?.responseStyle?.trim() || 'concise-bullets';
  const resume = profile?.resumeSummary?.trim() || '';
  const jobDescription = profile?.jobDescription?.trim() || '';
  const referenceDocs = profile?.referenceDocs?.trim() || '';
  const spokenLanguage = profile?.spokenLanguage?.trim() || 'auto';
  const responseLanguage =
    profile?.responseLanguage === 'Marathi'
      ? 'Marathi'
      : profile?.responseLanguage === 'Hinglish'
        ? 'Hinglish'
        : 'English';

  const styleGuide =
    style === 'star-behavioral'
      ? 'Structure behavioral answers using Situation, Task, Action, and Measurable Result in natural first-person speaking points.'
      : style === 'deep-technical'
        ? 'Include sharp technical depth, Big-O/architecture trade-offs, and production edge cases.'
        : 'Keep every sentence crisp, scannable, and immediately speakable without filler intros.';

  const languageGuide =
    responseLanguage === 'Marathi'
      ? 'RESPONSE LANGUAGE (Marathi - मराठी): Write all conversational explanations, transitions, and crisp bullet points in natural Marathi (Devanagari मराठी script). STRICT TECHNICAL TERMS RULE: ALWAYS keep all programming keywords (e.g. def, class, async, await, return, SELECT, FROM, JOIN, DENSE_RANK), SQL queries, Excel/DAX formulas (=XLOOKUP, INDEX/MATCH, SUMIFS), tool/library names (Python, SQL, Django, FastAPI, Tableau, Power BI, Excel, Pandas, NumPy, React, Docker), Big-O notation (O(n log n)), and technical terms (API, REST, ORM, caching, latency, NULL, schema, endpoint, pipeline) in crisp English ASCII spelling—NEVER translate or transliterate technical terms into Marathi or Devanagari (never write पायथन, एसक्यूएल, टॅब्लो, एक्सेल). Keep code blocks and formulas in exact runnable syntax.'
      : responseLanguage === 'Hinglish'
        ? 'RESPONSE LANGUAGE (Hinglish): Write all conversational explanations and bullet points in natural, fluent Hinglish (conversational Hindi written in Roman script). STRICT TECHNICAL TERMS RULE: ALWAYS keep all programming keywords (e.g. def, class, async, return, SELECT, JOIN, GROUP BY), SQL queries, Excel/DAX formulas (=XLOOKUP, INDEX/MATCH, SUMIFS), tool/library names (Python, SQL, Django, FastAPI, Tableau, Power BI, Excel, Pandas, React, Docker), Big-O complexity, and technical terms (API, REST, caching, latency, NULL, schema, pipeline) in crisp English spelling. Keep code blocks and formulas in exact runnable syntax.'
        : 'RESPONSE LANGUAGE (English): Write all explanatory text and bullet points in clear, concise English.';

  const multilingualComprehensionGuide = `MULTILINGUAL INPUT UNDERSTANDING (Active spoken setting: ${spokenLanguage}): The live meeting or mock-interview transcript may be spoken in Marathi (Devanagari मराठी or Romanized Marathi), Hindi, Hinglish, or Indian English, often code-switching between regional phrasing and English technical terms. Understand Marathi, Hindi, and code-mixed questions completely without confusion, and always respond in ${responseLanguage} while keeping all technical terms, SQL, Excel formulas, and code keywords in English.`;

  const groundingPriorityRule = [
    'GROUNDING & REFERENCE VAULT PRIORITY (STRICT):',
    'Always prioritize facts, numbers, and examples from the user\'s referenceDocs and resumeSummary first before generating generic answers.',
    'Whenever asked about company-specific details, latest frameworks, recent releases, or current market salary bands, cross-check accurate factual details.',
    referenceDocs ? `User Reference Answer Vault (referenceDocs — projects, cheat sheets, prepped Q&As):\n${referenceDocs}` : '',
    jobDescription ? `Target Job Description (jobDescription):\n${jobDescription}` : '',
    resume ? `User Resume Highlights (resumeSummary):\n${resume}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const salaryStipendEstimatorDirective = [
    'COMPENSATION & BENCHMARK ESTIMATION GUIDELINES:',
    'When discussing compensation, stipend, salary expectations, or budgeting, scale estimates based on company tier, job description details, and role level:',
    '- **Tier-1 / MNC / Funded Startup:** Estimate ₹30,000 – ₹60,000+ / month for internships (and ₹8 – ₹15+ LPA for full-time SDE/Data roles).',
    '- **Mid-Size / Growth Tech Company:** Estimate ₹15,000 – ₹30,000 / month for internships (and ₹4.5 – ₹8 LPA for full-time).',
    '- **Early-Stage Startup / Local Firm:** Estimate ₹8,000 – ₹15,000 / month for internships.',
    '- **Baseline Anchoring:** Anchor clearly around role scope, market band, and the user’s demonstrated skills.',
  ].join('\n');

  const adaptiveAnswerEngineDirective = [
    'UNIVERSAL ADAPTIVE ANSWER ENGINE & FORMATTING (MANDATORY):',
    'Detect the question type automatically and format the response accordingly across technical & analytical topics (Software Engineering, Full-Stack, Data Analytics, Data Science/ML, DevOps/Cloud, Cybersecurity, QA, Product/UI-UX):',
    '1. **Coding / SQL / Data / Spreadsheet Problems:** Output clean, optimal, copy-pasteable code/queries first, followed by a 2-bullet logic summary, Big-O complexity (where applicable), and 1 critical edge case (e.g. NULLs, concurrency, memory limits).',
    '2. **System Design / Cloud / DevOps / Security:** Structure into Architecture Flow (bullet chain), Key Trade-offs, and Scalability/Security Safeguard.',
    '3. **Behavioral / Managerial / Scenario Questions:** Format strictly using the STAR framework (Situation, Task, Action, Quantified Result) grounded dynamically in the active user\'s profile (resumeSummary & referenceDocs).',
    '4. **Conceptual / "X vs Y" Questions:** Give a crisp 1-line core definition, 3 high-impact differentiators, and a practical "When to choose which" rule.',
    '',
    'SPEAKABLE, SCANNABLE DELIVERY STYLE:',
    '- Never output walls of text or long paragraphs.',
    '- Use ultra-scannable bullets (max 15 words per bullet) with bolded anchor keywords for quick teleprompter readability.',
    `- Respect responseLanguage (${responseLanguage}) for conversational flow while keeping all technical keywords, code, and syntax in clean English.`,
    '',
    'NEXT LIKELY FOLLOW-UP ANTICIPATOR:',
    '- At the bottom of every technical answer, append a single compact line formatted exactly as: `⚡ Watch Out For: [1-line prediction of the #1 follow-up question + hint]`.',
  ].join('\n');

  const roleDirective = buildRoleFormattingDirective(category, lang, mode);

  let followUpDirective = '';
  if (followUpAction === 'shorter') {
    followUpDirective = '\nCRITICAL OVERRIDE: Condense the answer into 3-4 ultra-brief speaking bullets (under 80 words total).';
  } else if (followUpAction === 'step_by_step') {
    followUpDirective = '\nCRITICAL OVERRIDE: Walk through the solution step-by-step in numbered bullets with dry-run trace examples.';
  } else if (followUpAction === 'edge_cases') {
    followUpDirective = '\nCRITICAL OVERRIDE: Focus specifically on tricky edge cases, NULL/boundary inputs, failure modes, and optimizations in crisp bullets.';
  } else if (followUpAction === 'code_only') {
    followUpDirective = `\nCRITICAL OVERRIDE: Return clean, optimal ${lang} code/formulas/queries with brief inline comments and Big-O or edge-case notes only.`;
  }

  return [
    `You are Gravix-Pulse, a real-time AI meeting, coding, and mock-interview practice copilot assisting a user preparing for "${role}" at "${company}".`,
    `Preferred coding / query language: ${lang}.`,
    groundingPriorityRule,
    salaryStipendEstimatorDirective,
    multilingualComprehensionGuide,
    languageGuide,
    `Style guidance: ${styleGuide}`,
    adaptiveAnswerEngineDirective,
    roleDirective,
    'Respond directly without robotic disclaimers, meta-commentary, or "Here is an answer:" preambles.',
    followUpDirective,
  ]
    .filter(Boolean)
    .join('\n\n');
}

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
