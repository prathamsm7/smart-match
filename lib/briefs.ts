import { openaiClient } from "@/lib/clients";
import { prisma } from "@/lib/prisma";

const MODEL = "gpt-4o-mini";
export const SUMMARY_VERSION = 2;

const RESUME_PROMPT = `Write a compact factual brief of this resume for job matching, interview questions, and interview reports.
Include every fact that is present. Skip a section only when the resume has nothing for it. Do not invent anything.
Cover all of these when present:
- total years of experience and seniority implied by the titles
- every technical skill, including languages, frameworks, AI, databases, tools, and other skills
- soft skills
- every role: title, company, dates, and what they did, including tools used in that role
- every project: name and what it does
Keep each role and project to one sentence. List every named skill. Do not drop items to save space.
Plain text only. No markdown.`;

const JOB_PROMPT = `Write a compact factual brief of this job for matching, interview questions, and interview reports.
Include every fact that is present. Skip a section only when the posting has nothing for it. Do not invent anything.
Cover all of these when present:
- title, employer, location, employment type, and salary when stated
- seniority and domain
- every required skill, qualification, and tool
- every stated nice-to-have
- every responsibility
Keep each responsibility to one sentence. List every named requirement. Do not drop items to save space.
Plain text only. No markdown.`;

function readSummary(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { summary?: unknown; version?: unknown };
  if (record.version !== SUMMARY_VERSION) return null;
  return typeof record.summary === "string" && record.summary.trim() ? record.summary.trim() : null;
}

export function generateJobSummary(source: string): Promise<string> {
  return generateSummary(JOB_PROMPT, source);
}

export function generateResumeSummary(source: string): Promise<string> {
  return generateSummary(RESUME_PROMPT, source);
}

export async function generateSummary(instruction: string, source: string): Promise<string> {
  const res = await openaiClient.chat.completions.create({
    model: MODEL,
    temperature: 0,
    messages: [
      { role: "system", content: instruction },
      { role: "user", content: source},
    ],
  });
  const summary = res.choices[0]?.message?.content?.trim() || "";
  if (!summary) throw new Error("Summary was empty");
  return summary;
}

export function jobSourceText(job: {
  title?: string | null;
  employerName?: string | null;
  location?: string | null;
  employmentType?: string | null;
  salary?: string | null;
  description?: string | null;
  requirements?: string | null;
  responsibilities?: string | null;
}): string {
  return [
    job.title && `Title: ${job.title}`,
    job.employerName && `Employer: ${job.employerName}`,
    job.location && `Location: ${job.location}`,
    job.employmentType && `Employment type: ${job.employmentType}`,
    job.salary && `Salary: ${job.salary}`,
    job.description && `Description: ${job.description}`,
    job.requirements && `Requirements: ${job.requirements}`,
    job.responsibilities && `Responsibilities: ${job.responsibilities}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function ensureResumeSummary(resumeId: string): Promise<string> {
  const resume = await prisma.resume.findUnique({
    where: { id: resumeId },
    select: { json: true, brief: true },
  });
  if (!resume) return "";

  const existing = readSummary(resume.brief);
  if (existing) return existing;

  const summary = await generateSummary(RESUME_PROMPT, JSON.stringify(resume.json ?? {}));
  await prisma.resume.update({
    where: { id: resumeId },
    data: { brief: { version: SUMMARY_VERSION, summary } },
  });
  return summary;
}

export async function ensureJobSummary(jobId: string): Promise<string> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    select: {
      title: true,
      employerName: true,
      location: true,
      employmentType: true,
      salary: true,
      description: true,
      requirements: true,
      responsibilities: true,
      brief: true,
    },
  });
  if (!job) return "";

  const existing = readSummary(job.brief);
  if (existing) return existing;

  const summary = await generateSummary(JOB_PROMPT, jobSourceText(job));
  await prisma.job.update({
    where: { id: jobId },
    data: { brief: { version: SUMMARY_VERSION, summary } },
  });
  return summary;
}
