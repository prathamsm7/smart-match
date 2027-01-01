export type InterviewVoiceProvider = "vapi" | "deepgram";

export type InterviewRuntimeConfig = {
  voiceProvider: InterviewVoiceProvider;
  maxDurationSeconds: number;
  resumeWindowSeconds: number;
  roleQuestionsTimeoutMs: number;
  listen: {
    provider: "deepgram";
    model: string;
    version: "v2";
    eotThreshold: number;
    eotTimeoutMs: number;
  };
  think: {
    provider: string;
    model: string;
  };
  speak: {
    provider: "deepgram";
    model: string;
    version: "v2";
  };
};

export const DEFAULT_INTERVIEW_RUNTIME_CONFIG: InterviewRuntimeConfig = {
  voiceProvider: "deepgram",
  maxDurationSeconds: 40 * 60,
  resumeWindowSeconds: 15 * 60,
  roleQuestionsTimeoutMs: 12_000,
  listen: {
    provider: "deepgram",
    model: "flux-general-en",
    version: "v2",
    eotThreshold: 0.9,
    eotTimeoutMs: 7000,
  },
  think: {
    provider: "google",
    model: "gemini-3.6-flash",
  },
  speak: {
    provider: "deepgram",
    model: "flux-priya-en",
    version: "v2",
  },
};
