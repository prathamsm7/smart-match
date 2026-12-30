/** Client tool the agent calls when the candidate confirms ending. */
export const END_INTERVIEW_FUNCTION_NAME = "end_interview";

/** Technical interviewing window before timed wrap-up (seconds). */
export const WRAP_UP_AFTER_SEC = 40 * 60;

/**
 * Deepgram-managed OpenAI model from the Voice Agent think list.
 * gpt-5.x rejects the 4.1 temperature field, so agent settings omit it.
 */
export const DEEPGRAM_MANAGED_THINK_MODEL = "gemini-3.8-flash";
export const DEEPGRAM_MANAGED_THINK_MODEL_PROVIDER = "google";

/** Max wait for optional role-topic anchors before starting the session. */
export const ROLE_TOPICS_TIMEOUT_MS = 12_000;

export const DEEPGRAM_AUDIO = {
  inputSampleRate: 16_000,
  outputSampleRate: 24_000,
  encoding: "linear16" as const,
} as const;
