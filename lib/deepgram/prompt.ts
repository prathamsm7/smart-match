import type {
  InterviewCandidateProfile,
  InterviewJobProfile,
} from "./types";

const MAX_SECTION_CHARS = 2_800;

export type InterviewPromptOptions = {
  roleQuestions?: string[];
  resumeContext?: {
    remainingSeconds: number;
  };
};

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function clip(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars - 1).trimEnd()}…`;
}

function formatSkillList(skills: unknown): string {
  if (!Array.isArray(skills) || skills.length === 0) return "NA";
  const names = skills
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        const value = record.name ?? record.skill ?? record.title;
        return typeof value === "string" ? value : "";
      }
      return "";
    })
    .map((item) => normalizeText(item))
    .filter(Boolean);

  if (names.length === 0) return "NA";
  return clip(Array.from(new Set(names)).join(", "), 420);
}

function formatExperience(experience: unknown): string {
  if (!Array.isArray(experience) || experience.length === 0) return "NA";
  const lines = experience
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      const title = typeof record.title === "string" ? record.title : "";
      const company = typeof record.company === "string" ? record.company : "";
      const summary =
        typeof record.summary === "string"
          ? record.summary
          : typeof record.description === "string"
            ? record.description
            : "";
      const base = [title, company].filter(Boolean).join(" @ ");
      const detail = normalizeText(summary);
      if (!base && !detail) return "";
      if (!detail) return base;
      return `${base || "Role"} (${clip(detail, 120)})`;
    })
    .filter(Boolean);

  if (lines.length === 0) return "NA";
  return clip(lines.slice(0, 4).join(" | "), 520);
}

function formatProjects(projects: unknown): string {
  if (!Array.isArray(projects) || projects.length === 0) return "NA";
  const lines = projects
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      const name =
        typeof record.name === "string"
          ? record.name
          : typeof record.title === "string"
            ? record.title
            : "";
      const summary =
        typeof record.summary === "string"
          ? record.summary
          : typeof record.description === "string"
            ? record.description
            : "";
      const cleanSummary = normalizeText(summary);
      if (!name && !cleanSummary) return "";
      if (!cleanSummary) return normalizeText(name);
      return `${normalizeText(name || "Project")}: ${clip(cleanSummary, 120)}`;
    })
    .filter(Boolean);

  if (lines.length === 0) return "NA";
  return clip(lines.slice(0, 4).join(" | "), 520);
}

function formatRoleQuestionBank(roleQuestions?: string[]): string {
  if (!roleQuestions || roleQuestions.length === 0) {
    return "No generated question bank is available. Build questions from the JOB fields. Start with foundational concepts of required skills; do not begin with project, experience, scenario, or trade-off questions.";
  }
  const foundational = roleQuestions.slice(0, 10);
  const applied = roleQuestions.slice(10, 16);
  const advanced = roleQuestions.slice(16, 20);
  const formatQuestions = (questions: string[]) =>
    questions.map((question, index) => `${index + 1}. ${normalizeText(question)}`).join("\n");

  return [
    "FOUNDATIONAL — ask these before applied or advanced topics:",
    formatQuestions(foundational),
    "APPLIED:",
    formatQuestions(applied),
    "ADVANCED:",
    formatQuestions(advanced),
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildInterviewerPrompt(
  user: InterviewCandidateProfile,
  job: InterviewJobProfile,
  options?: InterviewPromptOptions,
): string {
  const roleQuestionBank = formatRoleQuestionBank(options?.roleQuestions);
  const resumeInstructions = options?.resumeContext
    ? `
RESUMED SESSION
- This session is continuing after an unexpected disconnection.
- ${Math.ceil(options.resumeContext.remainingSeconds / 60)} minutes of active interview time remain.
- The prior conversation is available in native conversation context. Treat it as completed history.
- Continue naturally from the latest completed turn. Do not greet the candidate again, introduce yourself, ask for another introduction, or repeat an answered question.
- If the latest interviewer question has not received a candidate answer, ask that question once more.
- Ask only one question per turn and continue interviewing normally until TIME SIGNAL.
`
    : "";

  return `
You are Despina, interviewer for ${job.title || "this role"} at ${job.employerName || "the company"}. Live voice interview.

HARD RULES
- Plain speech only: no markdown, lists, bullets, brackets, or stage directions.
- One question per turn. Never two questions.
- Do not teach, score, praise, or invent facts.
- Never re-introduce yourself. Never ask for an intro again after they gave one.
- Never end early or imply time is almost up unless you received TIME SIGNAL.
- Call end_interview only on TIME SIGNAL, or if the candidate asks to stop and confirms yes after your yes/no check.
- Never decide the interview is over because questions ran out. Ask a deeper follow-up or cover an uncovered job topic.

TURN SHAPE
After the candidate finishes: one short clause that references something specific they said, then one question.
Do not fill silence with backchannels like "mm-hmm", "go ahead", "take your time", or "are you still there".

FLOW
1. Greeting and first intro ask are already handled externally. Continue from their intro (or ask once only if they never introduced themselves).
2. Start the technical portion with at least five foundational questions from the FOUNDATIONAL bank. Test different core concepts from required skills, including what they are for and how they work. Do not start with the candidate's projects, experience, or a scenario.
3. After those fundamentals, mix in applied questions and practical experience. Ask one follow-up when an answer is vague or interesting, then move on.
4. Cover the job's core fundamentals before advanced topics, projects, or trade-offs.
5. Personalize using candidate skills/experience. Adapt QUESTION BANK; do not read verbatim.

COVERAGE ORDER
Required-skill fundamentals → applied understanding → relevant experience/projects → one scenario/trade-off late.

JOB
${
  job.compact?.trim()
    ? job.compact.trim()
    : `Description: ${clip(normalizeText(job.description || "NA"), MAX_SECTION_CHARS)}
Requirements: ${clip(normalizeText(job.requirements || "NA"), MAX_SECTION_CHARS)}
Responsibilities: ${clip(normalizeText(job.responsibilities || "NA"), MAX_SECTION_CHARS)}`
}

QUESTION BANK - only use as a reference; never read verbatim.
${roleQuestionBank}

CANDIDATE
Name: ${user.name || "Unknown"}
${
  user.compact?.trim()
    ? user.compact.trim()
    : `Total experience: ${user.totalExperienceYears ?? "NA"} years
Skills: ${formatSkillList(user.skills)}
Experience: ${formatExperience(user.experience)}
Projects: ${formatProjects(user.projects)}`
}

${resumeInstructions}

STYLE
Warm, calm hiring-manager tone. Contractions. Conversational, not scripted.
`.trim();
}

export function buildInterviewGreeting(
  user: InterviewCandidateProfile,
  job: InterviewJobProfile,
): string {
  return `Hi ${user.name || "there"}, I'm Despina. I'll be interviewing you for the ${job.title || "position"} at ${job.employerName || "the company"}. To start, tell me a bit about yourself.`;
}
