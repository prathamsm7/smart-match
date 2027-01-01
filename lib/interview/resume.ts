import { WRAP_UP_AFTER_SEC } from "@/lib/deepgram/constants";
import type { InterviewRuntimeConfig } from "./runtimeConfig";

export type InterviewResumeMessage = {
  role: "user" | "assistant";
  text: string;
  via: "audio" | "text";
  timestamp?: number;
  isStreaming?: boolean;
};

export type InterviewResumeState = {
  messages: InterviewResumeMessage[];
  activeElapsedSeconds: number;
  resumeDeadline: string | null;
};

type InterviewResumeSource = {
  status: string;
  transcript: unknown;
  lastSnapshotAt: Date | null;
  disconnectedAt: Date | null;
  startedAt: Date | null;
};

export function getActiveInterviewElapsedSeconds(
  interview: Pick<
    InterviewResumeSource,
    "startedAt" | "disconnectedAt"
  >,
  now = new Date(),
): number {
  if (!interview.startedAt) return 0;
  const endedAt = interview.disconnectedAt ?? now;
  return Math.max(
    0,
    Math.floor((endedAt.getTime() - interview.startedAt.getTime()) / 1000),
  );
}

export function normalizeInterviewTranscript(
  transcript: unknown,
): InterviewResumeMessage[] {
  const record =
    transcript && typeof transcript === "object" && !Array.isArray(transcript)
      ? (transcript as { chat?: unknown })
      : null;
  const entries = Array.isArray(transcript)
    ? transcript
    : Array.isArray(record?.chat)
      ? record.chat
      : [];

  return entries.flatMap((entry): InterviewResumeMessage[] => {
    if (!entry || typeof entry !== "object") return [];
    const message = entry as Record<string, unknown>;
    if (message.role !== "user" && message.role !== "assistant") return [];
    if (typeof message.text !== "string" || !message.text.trim()) return [];

    return [
      {
        role: message.role,
        text: message.text,
        via: message.via === "text" ? "text" : "audio",
        ...(typeof message.timestamp === "number"
          ? { timestamp: message.timestamp }
          : {}),
        isStreaming: false,
      },
    ];
  });
}

export function getInterviewResumeDeadline(
  interview: Pick<
    InterviewResumeSource,
    "disconnectedAt"
  >,
  resumeWindowSeconds = 15 * 60,
): Date | null {
  if (!interview.disconnectedAt) return null;
  return new Date(
    interview.disconnectedAt.getTime() + resumeWindowSeconds * 1000,
  );
}

export function getInterviewResumeEligibility(
  interview: InterviewResumeSource,
  now = new Date(),
  runtimeConfig?: InterviewRuntimeConfig,
):
  | { allowed: true; remainingSeconds: number; resumeDeadline: Date | null }
  | { allowed: false; reason: string; status: number } {
  const maxDurationSeconds =
    runtimeConfig?.maxDurationSeconds ?? WRAP_UP_AFTER_SEC;
  const activeElapsedSeconds = getActiveInterviewElapsedSeconds(interview, now);
  if (activeElapsedSeconds >= maxDurationSeconds) {
    return {
      allowed: false,
      reason: "Interview time has expired.",
      status: 409,
    };
  }

  const resumeDeadline = getInterviewResumeDeadline(
    interview,
    runtimeConfig?.resumeWindowSeconds,
  );
  if (resumeDeadline && now >= resumeDeadline) {
    return {
      allowed: false,
      reason:
        "The resume window has expired. This interrupted interview can no longer be resumed.",
      status: 409,
    };
  }

  return {
    allowed: true,
    remainingSeconds: maxDurationSeconds - activeElapsedSeconds,
    resumeDeadline,
  };
}

export function buildInterviewResumeState(
  interview: InterviewResumeSource,
  runtimeConfig?: InterviewRuntimeConfig,
): InterviewResumeState | null {
  if (interview.status !== "IN_PROGRESS") return null;
  const messages = normalizeInterviewTranscript(interview.transcript);
  if (
    messages.length === 0 &&
    !interview.startedAt &&
    interview.lastSnapshotAt === null &&
    interview.disconnectedAt === null
  ) {
    return null;
  }
  const resumeDeadline = getInterviewResumeDeadline(
    interview,
    runtimeConfig?.resumeWindowSeconds,
  );
  const maxDurationSeconds =
    runtimeConfig?.maxDurationSeconds ?? WRAP_UP_AFTER_SEC;

  return {
    messages,
    activeElapsedSeconds: Math.min(
      maxDurationSeconds,
      getActiveInterviewElapsedSeconds(interview),
    ),
    resumeDeadline: resumeDeadline?.toISOString() ?? null,
  };
}
