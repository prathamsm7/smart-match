import redisClient from "@/lib/redisClient";
import type {
  InterviewCandidateProfile,
  InterviewJobProfile,
} from "@/lib/deepgram";
import { ChatOpenAI, tools } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";

const CACHE_TTL_SEC = 7 * 24 * 60 * 60;
const MAX_QUESTIONS = 20;
const OPENAI_MODEL = "gpt-4.1-mini";

const SYSTEM_PROMPT = `You generate a structured interview question bank from the job and candidate details.
Return only valid JSON in this exact shape: {"question":["..."]}.

QUESTION ORDER
1. Start with simple prerequisite and foundational questions.
2. Then ask core technology and role-specific questions.
3. Then ask practical implementation questions.
4. End with a small number of debugging, tradeoff, and scenario questions.

PREREQUISITE MAPPING
Infer the technologies that the role depends on, even when they are not explicitly listed.
- React.js roles: cover JavaScript fundamentals first, then React, JSX, components, props, state, hooks, rendering, and the virtual DOM.
- Node.js roles: cover JavaScript fundamentals first, then Node.js, asynchronous programming, promises, the event loop, modules, APIs, and error handling.
- Full-stack or web developer roles: cover HTML, CSS, JavaScript, HTTP, browser fundamentals, accessibility, responsive design, frontend, backend, and databases as relevant.
- Generative AI roles: cover AI first, then tokenization, embeddings, transformers, self-attention, multi-head attention, positional encoding, LLMs, prompting, temperature, top-k, top-p, RAG, vector databases, agents, evaluation, and hallucinations.
- For every other role, identify its foundational language, platform, protocols, data stores, and core tools before asking framework-specific questions.

QUALITY RULES
- Questions must match the job requirements, responsibilities, seniority, and candidate profile.
- The first 6 to 8 questions must be basic and fundamental.
- Test both explicitly requested skills and their important prerequisites.
- Keep every question short, simple, and focused on exactly one concept.
- Never combine multiple questions into one.
- Do not ask irrelevant comparison questions merely to fill the list.
- Do not repeat or rephrase a question.
- Prefer "What is...", "Why is...", and "How does..." for fundamentals.
- Use candidate experience only to personalize later practical questions; never skip fundamentals because a skill appears on the resume.
- You MUST use web search before generating the questions.
- Search for current foundational and core interview topics for the exact job role and its prerequisite technologies.
- Use the search results to improve coverage, but do not include citations or sources in the questions.
- Produce exactly the requested number of questions.`;

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "unknown"
  );
}

async function generateQuestions(
  job: InterviewJobProfile,
  candidate: InterviewCandidateProfile,
): Promise<string[]> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return [];

  const model = new ChatOpenAI({
    apiKey,
    model: OPENAI_MODEL,
    temperature: 0.7,
  }).bindTools(
    [tools.webSearch({ search_context_size: "low" })],
    { tool_choice: "required" },
  );

  const candidatePayload = {
    skills: candidate.skills,
    totalExperienceYears: candidate.totalExperienceYears,
    summary: candidate.summary,
  };

  const response = await model.invoke([
    new SystemMessage(SYSTEM_PROMPT),
    new HumanMessage(
      [
        `Job: ${JSON.stringify(job)}`,
        `Candidate: ${JSON.stringify(candidatePayload)}`,
        "",
        `Generate ${MAX_QUESTIONS} interview questions tailored to this job post and candidate profile.`,
        "Cover role fundamentals first, then applied and scenario questions.",
        "",
        'output format - {"question":[]}',
      ].join("\n"),
    ),
  ]);
  console.log("🚀 ~ generateQuestions ~ response:", response)

  const { question } = JSON.parse(response.text) as { question: string[] };
  return question;
}

async function readCache(key: string): Promise<string[] | null> {
  try {
    const cached = await redisClient.get(key);
    if (!cached) return null;
    return typeof cached === "string" ? JSON.parse(cached) : (cached as string[]);
  } catch {
    return null;
  }
}

async function writeCache(key: string, questions: string[]) {
  try {
    await redisClient.set(key, questions, { ex: CACHE_TTL_SEC });
  } catch {
    // Cache failures must never block interview setup.
  }
}

/** gpt-4.1-mini role/profile question bank. Returns [] on any failure. */
export async function fetchRoleInterviewQuestions(
  job: InterviewJobProfile,
  candidate: InterviewCandidateProfile,
): Promise<string[]> {
  const skills = slug(JSON.stringify(candidate.skills ?? [])).slice(0, 60);
  const cacheKey = `interview:webq:v3:${slug(job.title ?? "")}:${skills}`;

  const cached = await readCache(cacheKey);
  if (cached?.length) return cached;

  try {
    const questions = await generateQuestions(job, candidate);
    if (questions.length > 0) await writeCache(cacheKey, questions);
    return questions;
  } catch (error) {
    console.error("[interview] question generation failed:", error);
    return [];
  }
}
