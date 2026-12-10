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
 * Flux speech-to-text, tuned so a thinking pause is not the end of the turn.
 * The agent speaks only after a confident end, or after ~7s of silence.
 * Docs: https://developers.deepgram.com/docs/flux/configuration
 */
const INTERVIEW_LISTEN_PROVIDER = {
  type: "deepgram" as const,
  model: "flux-general-en",
  version: "v2" as const,
  eot_threshold: 0.9,
  eot_timeout_ms: 7000,
};

/** Domain words Flux was mishearing in generative-AI interviews. */
const DOMAIN_KEYTERMS = [
  "RAG",
  "chunking",
  "embedding",
  "vector",
  "cosine similarity",
  "Qdrant",
  "FastAPI",
  "LangGraph",
  "LangSmith",
  "reranking",
];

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

  for (const term of DOMAIN_KEYTERMS) push(term);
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
        model: "flux-priya-en",
        // 0 is the tuned delivery. Higher values add the extra vocal fillers.
        expressivity: 0,
      },
    },
    greeting: buildInterviewGreeting(user, job),
    // Installed SDK types predate Think Live. The server still accepts this field.
    think_live: {
      provider: {
        type: "deepgram",
        version: "v1",
        agent_backchannel_sensitivity: 0,
        presence_check_max_count: 1,
        presence_check_interval_ms: 15000,
        frustration_max_count: 0,
        restricted_terms: [
          "human",
          "transfer",
          "mm-hmm",
          "go ahead",
          "take your time",
          "are you still there",
        ],
      },
    },
  } as AgentSettingsObject;
}
