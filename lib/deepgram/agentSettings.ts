import type { AgentSettingsObject } from "@deepgram/react";
import {
  DEEPGRAM_MANAGED_THINK_MODEL,
  WRAP_UP_AFTER_SEC,
  END_INTERVIEW_FUNCTION_NAME,
  DEEPGRAM_MANAGED_THINK_MODEL_PROVIDER,
} from "./constants";
import {
  buildInterviewGreeting,
  buildInterviewerPrompt,
} from "./prompt";
import type {
  InterviewCandidateProfile,
  InterviewJobProfile,
} from "./types";
import type { InterviewResumeState } from "@/lib/interview/resume";
import type { InterviewRuntimeConfig } from "@/lib/interview/runtimeConfig";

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
  resumeState?: InterviewResumeState | null,
  runtimeConfig?: InterviewRuntimeConfig,
): AgentSettingsObject {
  console.log("\n\n config \n\n",runtimeConfig)
  const maxDurationSeconds =
    runtimeConfig?.maxDurationSeconds ?? WRAP_UP_AFTER_SEC;
  const prompt = buildInterviewerPrompt(user, job, {
    roleQuestions,
    resumeContext: resumeState
      ? {
          remainingSeconds:
            maxDurationSeconds - resumeState.activeElapsedSeconds,
        }
      : undefined,
  });

  const keyterms = interviewKeyterms(user, job);
  const history = resumeState?.messages.map((message) => ({
    type: "History" as const,
    role: message.role,
    content: message.text,
  }));
  const lastUnansweredQuestion =
    history?.at(-1)?.role === "assistant"
      ? history.at(-1)?.content
      : undefined;

  return {
    listen: {
      // SDK types lag Flux EOT and keyterm fields.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      provider: {
        ...(runtimeConfig
          ? {
              type: runtimeConfig.listen.provider,
              model: runtimeConfig.listen.model,
              version: runtimeConfig.listen.version,
              eot_threshold: runtimeConfig.listen.eotThreshold,
              eot_timeout_ms: runtimeConfig.listen.eotTimeoutMs,
            }
          : INTERVIEW_LISTEN_PROVIDER),
        ...(keyterms.length > 0 ? { keyterms } : {}),
      } as any,
    },
    think: {
      provider: {
        type:
          runtimeConfig?.think.provider ||
          DEEPGRAM_MANAGED_THINK_MODEL_PROVIDER,
        model: runtimeConfig?.think.model || DEEPGRAM_MANAGED_THINK_MODEL,
      },
      prompt,
      functions: [END_INTERVIEW_FUNCTION],
    },
    speak: {
      provider: {
        type: runtimeConfig?.speak.provider ?? "deepgram",
        version: runtimeConfig?.speak.version ?? "v2",
        model: runtimeConfig?.speak.model ?? "flux-priya-en",
        expressivity: 0,
      },
    },
    greeting: resumeState
      ? lastUnansweredQuestion
        ? `Thanks for your patience. Let's continue. ${lastUnansweredQuestion}`
        : "Thanks for your patience. Building on your last answer, what implementation trade-offs or risks would you address next?"
      : buildInterviewGreeting(user, job),
    ...(history?.length ? { context: { messages: history } } : {}),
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
