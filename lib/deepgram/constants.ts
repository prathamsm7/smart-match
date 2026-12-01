/** Client tool the agent calls when the candidate confirms ending. */
export const END_INTERVIEW_FUNCTION_NAME = "end_interview";

/** Technical interviewing window before timed wrap-up (seconds). */
export const WRAP_UP_AFTER_SEC = 17 * 60;

/**
 * Deepgram-managed OpenAI model from the Voice Agent think list.
 * gpt-5.x rejects the 4.1 temperature field, so agent settings omit it.
 */
export const DEEPGRAM_MANAGED_THINK_MODEL = "gpt-5.6-luna";

/** Max wait for optional role-question bank before starting the session. */
export const ROLE_QUESTIONS_TIMEOUT_MS = 12_000;

export const DEEPGRAM_AUDIO = {
  inputSampleRate: 16_000,
  outputSampleRate: 24_000,
  encoding: "linear16" as const,
} as const;
