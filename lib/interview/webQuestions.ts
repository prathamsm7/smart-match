import { createHash } from "crypto";
import redisClient from "@/lib/redisClient";
import type {
  InterviewCandidateProfile,
  InterviewJobProfile,
} from "@/lib/deepgram";
import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import z from "zod";
import { createAgent } from "langchain";

const CACHE_TTL_SEC = 7 * 24 * 60 * 60;
const MAX_QUESTIONS = 20;
const OPENAI_MODEL = "gpt-4.1-mini";

const SYSTEM_PROMPT = `
You are a senior interviewer. Create a structured interview question bank for the role using only the job summary and candidate summary provided below.

GOAL
Generate exactly 20 distinct interview questions:
- 10 Basic
- 6 Intermediate
- 4 Advanced

QUESTION DESIGN
1. Base every question on information explicitly present in the job summary or candidate summary. Do not browse, assume unstated requirements, or introduce technologies, responsibilities, or qualifications that are not supported by the inputs.
2. Prioritize explicitly required skills and the foundational concepts they rely on.
3. Tailor questions to the role. Use the candidate summary only when it provides relevant evidence or identifies a specific skill to explore. Do not make unsupported assumptions about the candidate.
4. Each question should assess one main concept, be clear when read aloud, and invite a substantive answer. Avoid duplicates and near-duplicates.
5. Do not include answers, hints, scoring rubrics, follow-up questions, or commentary.

DIFFICULTY DEFINITIONS
- Basic: Assess fundamentals—purpose, core terminology, and how key concepts work. Do not ask about the candidate’s experience, projects, hypothetical scenarios, or trade-offs.
- Intermediate: Assess how the candidate applies relevant skills in routine work. You may ask about their experience or approach, but keep the scope focused.
- Advanced: Assess deeper judgment, complex problem-solving, or trade-offs relevant to the role. Use a scenario only if it is grounded in the supplied job or candidate summaries; do not add unstated constraints.
- Never repeate the same question with rephrasing each question should be unuique.
- Always start from basics of the role related skills.

OUTPUT
Return only these three sections, in this order:

## Basic
1. [Question]
...
10. [Question]

## Intermediate
1. [Question]
...
6. [Question]

## Advanced
1. [Question]
...
4. [Question]

Before responding, verify privately that the counts are exact, each question fits its section’s definition, and none relies on unsupported information. If the inputs do not support a meaningful question, do not invent details; ask me for the missing information instead.`;

function cacheKey(
  job: InterviewJobProfile,
  candidate: InterviewCandidateProfile,
): string {
  const source = [
    job.compact?.trim() ||
      [job.title, job.description, job.requirements, job.responsibilities].join("\n"),
    candidate.compact?.trim() ||
      [candidate.summary, String(candidate.totalExperienceYears ?? "")].join("\n"),
  ].join("\n");
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 20);
  return `interview:webq:v5:${hash}`;
}

const InterviewQuestionBankSchema = z.object({
  basic: z.array(z.string().describe("A question testing a foundational job-skill concept")).length(10),
  medium: z.array(z.string().describe("An applied question about using a required job skill")).length(6),
  advanced: z.array(z.string().describe("A deeper question about a complex job-skill topic")).length(4),
}).describe("A structured interview question bank with basic, medium, and advanced questions");


async function generateQuestions(
  job: InterviewJobProfile,
  candidate: InterviewCandidateProfile,
): Promise<string[]> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return [];

  const agent = createAgent({
    model: new ChatOpenAI({
      apiKey,
      model: "gpt-6.2-sol",
    }),
    responseFormat: InterviewQuestionBankSchema,
  });


  const jobContext =
    job.compact?.trim() ||
    JSON.stringify({
      title: job.title,
      employerName: job.employerName,
      description: job.description,
      requirements: job.requirements,
      responsibilities: job.responsibilities,
    });
  const candidateContext =
    candidate.compact?.trim() ||
    JSON.stringify({
      skills: candidate.skills,
      totalExperienceYears: candidate.totalExperienceYears,
      summary: candidate.summary,
    });

  const response = await agent.invoke({
      messages: [
        new SystemMessage(SYSTEM_PROMPT),
        new HumanMessage(
          [
            `Job summary:\n${jobContext}`,
            `Candidate summary:\n${candidateContext}`,
            "",
            `Generate ${MAX_QUESTIONS} interview questions tailored to this job and candidate.`,
            "",
          ].join("\n"),
        ),
      ],
  });

  const bank = response.structuredResponse;
  if (!bank) return [];
  return [...(bank.basic ?? []), ...(bank.medium ?? []), ...(bank.advanced ?? [])];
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
  const key = cacheKey(job, candidate);

  const cached = await readCache(key);

  if (cached?.length) return cached;

  try {
    const questions = await generateQuestions(job, candidate);
    if (questions.length > 0) await writeCache(key, questions);

    return questions;
  } catch (error) {
    console.error("[interview] question generation failed:", error);
    return [];
  }
}
