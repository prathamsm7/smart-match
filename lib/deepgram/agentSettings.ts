import type { AgentSettingsObject } from "@deepgram/react";
import {
  DEEPGRAM_MANAGED_THINK_MODEL,
  END_INTERVIEW_FUNCTION_NAME,
} from "./constants";
import {
  buildInterviewGreeting,
  buildInterviewerPrompt,
} from "./prompt";
import type {
  InterviewCandidateProfile,
  InterviewJobProfile,
} from "./types";

/**
 * Flux speech-to-text. Threshold and timeout are the documented defaults
 * so a pause produces a transcript instead of waiting out a long silence.
 * Docs: https://developers.deepgram.com/docs/flux/configuration
 */
const INTERVIEW_LISTEN_PROVIDER = {
  type: "deepgram" as const,
  model: "flux-general-en",
  version: "v2" as const,
  eot_threshold: 0.7,
  eot_timeout_ms: 5000,
};

const END_INTERVIEW_FUNCTION = {
  name: END_INTERVIEW_FUNCTION_NAME,
  description:
    "Call this only after the system time signal arrives, or when the candidate explicitly asks to stop and confirms yes. Never call this because you ran out of questions.",
  // Hold until the user's turn is confirmed so a speculative reply cannot end the interview.
  defer_until_eot: true,
  parameters: {
    type: "object",
    properties: {
      confirmed: {
        type: "boolean",
        description:
          "True if the candidate confirmed ending; false if they want to continue.",
      },
      reason: {
        type: "string",
        description: "Optional reason the candidate gave for ending.",
      },
    },
    required: ["confirmed"],
  },
};

function interviewKeyterms(
  user: InterviewCandidateProfile,
  job: InterviewJobProfile,
): string[] {
  const terms: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const term = value.trim();
    if (!term || terms.includes(term)) return;
    terms.push(term);
  };

  push(job.title);
  push(job.employerName);
  if (Array.isArray(user.skills)) {
    for (const skill of user.skills) push(skill);
  }

  return terms.slice(0, 20);
}

export function buildInterviewAgentSettings(
  user: InterviewCandidateProfile,
  job: InterviewJobProfile,
  roleQuestions?: string[],
): AgentSettingsObject {
  const prompt = buildInterviewerPrompt(user, job, { roleQuestions });

  const keyterms = interviewKeyterms(user, job);

  return {
    listen: {
      // SDK types lag Flux EOT and keyterm fields.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      provider: {
        ...INTERVIEW_LISTEN_PROVIDER,
        ...(keyterms.length > 0 ? { keyterms } : {}),
      } as any,
    },
    think: {
      provider: {
        type: "open_ai",
        model: DEEPGRAM_MANAGED_THINK_MODEL,
        // gpt-5.x rejects function tools unless reasoning effort is none.
        reasoning_mode: "none",
      },
      prompt,
      functions: [END_INTERVIEW_FUNCTION],
    },
    speak: {
      provider: {
        type: "deepgram",
        version: "v2",
        model: "flux-kit-en",
      },
    },
    greeting: buildInterviewGreeting(user, job),
  };
}
