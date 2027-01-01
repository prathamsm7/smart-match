/** Client tool the agent calls when the candidate confirms ending. */
export const END_INTERVIEW_FUNCTION_NAME = "end_interview";

/** Fallback interview window when remote runtime config is unavailable. */
export const WRAP_UP_AFTER_SEC = 40 * 60;

/** Fallback think provider/model used only if the remote config is unavailable. */
export const DEEPGRAM_MANAGED_THINK_MODEL = "gemini-3.6-flash";
export const DEEPGRAM_MANAGED_THINK_MODEL_PROVIDER = "google";

/** Fallback max wait for optional role-topic anchors. */
export const ROLE_TOPICS_TIMEOUT_MS = 12_000;

export const DEEPGRAM_AUDIO = {
  inputSampleRate: 16_000,
  outputSampleRate: 24_000,
  encoding: "linear16" as const,
} as const;
