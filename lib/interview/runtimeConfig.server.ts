import "server-only";

import { get } from "@vercel/blob";
import { z } from "zod";
import {
  DEFAULT_INTERVIEW_RUNTIME_CONFIG,
  type InterviewRuntimeConfig,
} from "./runtimeConfig";

const CACHE_TTL_MS = 30_000;
const CONFIG_PATH =
  process.env.INTERVIEW_RUNTIME_CONFIG_PATH ??
  "interview-runtime-config.json";

const runtimeConfigSchema = z.object({
  voiceProvider: z.enum(["vapi", "deepgram"]),
  maxDurationSeconds: z.number().int().positive(),
  resumeWindowSeconds: z.number().int().positive(),
  roleQuestionsTimeoutMs: z.number().int().min(0).max(30_000),
  listen: z.object({
    provider: z.literal("deepgram"),
    model: z.string().min(1),
    version: z.literal("v2"),
    eotThreshold: z.number().min(0).max(1),
    eotTimeoutMs: z.number().int().positive(),
  }),
  think: z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
  }),
  speak: z.object({
    provider: z.literal("deepgram"),
    model: z.string().min(1),
    version: z.literal("v2"),
  }),
}) satisfies z.ZodType<InterviewRuntimeConfig>;

let lastKnownConfig = DEFAULT_INTERVIEW_RUNTIME_CONFIG;
let expiresAt = 0;
let inFlight: Promise<InterviewRuntimeConfig> | null = null;

async function fetchRuntimeConfig(): Promise<InterviewRuntimeConfig> {
  const result = await get(CONFIG_PATH, {
    access: "private",
    useCache: false,
  });
  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new Error(`Runtime config blob ${CONFIG_PATH} was not found`);
  }

  const body: unknown = await new Response(result.stream).json();
  return runtimeConfigSchema.parse(body);
}

export async function loadInterviewRuntimeConfig(): Promise<InterviewRuntimeConfig> {
  const now = Date.now();
  if (now < expiresAt) return lastKnownConfig;
  if (inFlight) return inFlight;

  inFlight = fetchRuntimeConfig()
    .then((config) => {
      lastKnownConfig = config;
      expiresAt = Date.now() + CACHE_TTL_MS;
      return config;
    })
    .catch((error) => {
      console.warn("[interview-config] Using last-known-good config:", error);
      expiresAt = Date.now() + CACHE_TTL_MS;
      return lastKnownConfig;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}
