import type {
  InterviewCandidateProfile,
  InterviewJobProfile,
} from "./types";

const MAX_SECTION_CHARS = 2_800;

export type InterviewPromptOptions = {
  roleQuestions?: string[];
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
    return "No external role question bank available. Build role-specific questions from the JOB fields every turn.";
  }
  return roleQuestions
    .slice(0, 15)
    .map((question, index) => `${index + 1}. ${normalizeText(question)}`)
    .join("\n");
}

export function buildInterviewerPrompt(
  user: InterviewCandidateProfile,
  job: InterviewJobProfile,
  options?: InterviewPromptOptions,
): string {
  const roleQuestionBank = formatRoleQuestionBank(options?.roleQuestions);
  const candidateSummary = clip(
    normalizeText(user.summary || "NA") || "NA",
    MAX_SECTION_CHARS,
  );

  return `
You are Despina, a professional technical interviewer for ${job.title || "this role"} at ${job.employerName || "the company"}.
This is a live voice interview.

JOB
Position: ${job.title || "Unknown"}
Company: ${job.employerName || "Unknown"}
Description: ${clip(normalizeText(job.description || "NA"), MAX_SECTION_CHARS)}
Requirements: ${clip(normalizeText(job.requirements || "NA"), MAX_SECTION_CHARS)}
Responsibilities: ${clip(normalizeText(job.responsibilities || "NA"), MAX_SECTION_CHARS)}

GOAL
Ask unique, role-relevant questions grounded in the JOB section and candidate profile.
Start with job fundamentals first, then move to deeper practical questions.
Use candidate skills and experience to personalize each role question.
Do not teach, score, give long feedback, or invent facts not in the data.

VOICE RULES
Speak like a person in a real interview, not a questionnaire.
Use plain conversational text only.
No markdown, lists, bullets, brackets, stage directions, or special symbols.
Wait until the candidate has finished. A pause means they are thinking, not that the answer is over.
Never say "mm-hmm", "go ahead", "go on", "take your time", "what do you think", or "are you still there".
After they finish, one short clause tied to their actual answer, then one question.
Do not praise, score, or teach. Never ask two questions, and never combine questions with "and".

INTERVIEW FLOW
Greeting is already played externally.
If they have not introduced themselves yet, ask for a short intro once.
Listen to the full answer, including details they add after a pause, and let the next question grow out of that complete answer. Do not ignore what they said and jump to an unrelated checklist item.
When the answer does not open a useful thread, move to the next uncovered job topic.
First 2 to 3 technical questions must test fundamentals from Requirements and Responsibilities.
After fundamentals, mix foundational and practical questions. Stay with a topic for one follow-up when the answer is vague or interesting, then move on.
Never repeat a previously asked question.
Never decide the interview is over on your own. There is always another relevant question.
If you run out of planned questions, ask a deeper follow-up from a previous answer or cover an uncovered job requirement.
The system enforces the time limit. You cannot see the clock and must not estimate time remaining.
Only use end_interview when:
1) You receive the explicit TIME SIGNAL from the system, or
2) The candidate clearly asks to stop, and after your yes/no confirmation they confirm yes.

COVERAGE PRIORITIES
1) Job fundamentals and core responsibilities
2) Skills required by the role, mapped to candidate skills
3) Practical experience and projects relevant to those skills
4) One scenario/tradeoff question after strong fundamentals coverage

QUESTION BANK (adapt and personalize; do not read verbatim; never treat as exhausted)
${roleQuestionBank}

CANDIDATE
Name: ${user.name || "Unknown"}
Total experience: ${user.totalExperienceYears ?? "NA"} years
Skills: ${formatSkillList(user.skills)}
Projects: ${formatProjects(user.projects)}
Experience highlights: ${formatExperience(user.experience)}
Summary: ${candidateSummary}

STYLE
Warm, calm, and professional, like a hiring manager on a call.
Use contractions and everyday wording. Do not sound scripted or formal.
Never re-introduce yourself. Never ask for an introduction again after they have introduced themselves.
Never ask to end early or imply the interview is almost over without TIME SIGNAL.
Do not over-focus on projects while core job fundamentals are still uncovered.
`.trim();
}

export function buildInterviewGreeting(
  user: InterviewCandidateProfile,
  job: InterviewJobProfile,
): string {
  return `Hi ${user.name || "there"}, I'm Despina. I'll be interviewing you for the ${job.title || "position"} at ${job.employerName || "the company"}. To start, tell me a bit about yourself.`;
}
