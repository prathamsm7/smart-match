import { WRAP_UP_AFTER_SEC } from "@/lib/deepgram/constants";

export const INTERVIEW_RESUME_WINDOW_MS = 15 * 60 * 1000;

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
  snapshotRevision: number;
  resumeDeadline: string | null;
};

type InterviewResumeSource = {
  status: string;
  transcript: unknown;
  activeElapsedSeconds: number;
  snapshotRevision: number;
  lastSnapshotAt: Date | null;
  disconnectedAt: Date | null;
  startedAt: Date | null;
};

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
    "disconnectedAt" | "lastSnapshotAt" | "startedAt"
  >,
): Date | null {
  const interruptionStarted =
    interview.disconnectedAt ?? interview.lastSnapshotAt ?? interview.startedAt;
  if (!interruptionStarted) return null;
  return new Date(interruptionStarted.getTime() + INTERVIEW_RESUME_WINDOW_MS);
}

export function getInterviewResumeEligibility(
  interview: InterviewResumeSource,
  now = new Date(),
):
  | { allowed: true; remainingSeconds: number; resumeDeadline: Date | null }
  | { allowed: false; reason: string; status: number } {
  if (interview.activeElapsedSeconds >= WRAP_UP_AFTER_SEC) {
    return {
      allowed: false,
      reason: "Interview time has expired.",
      status: 409,
    };
  }

  const resumeDeadline = getInterviewResumeDeadline(interview);
  if (resumeDeadline && now >= resumeDeadline) {
    return {
      allowed: false,
      reason:
        "The 15-minute resume window has expired. This interrupted interview can no longer be resumed.",
      status: 409,
    };
  }

  return {
    allowed: true,
    remainingSeconds: WRAP_UP_AFTER_SEC - interview.activeElapsedSeconds,
    resumeDeadline,
  };
}

export function buildInterviewResumeState(
  interview: InterviewResumeSource,
): InterviewResumeState | null {
  if (interview.status !== "IN_PROGRESS") return null;
  const messages = normalizeInterviewTranscript(interview.transcript);
  if (
    messages.length === 0 &&
    interview.activeElapsedSeconds === 0 &&
    interview.lastSnapshotAt === null &&
    interview.disconnectedAt === null
  ) {
    return null;
  }
  const resumeDeadline = getInterviewResumeDeadline(interview);

  return {
    messages,
    activeElapsedSeconds: Math.min(
      WRAP_UP_AFTER_SEC,
      Math.max(0, Math.floor(interview.activeElapsedSeconds)),
    ),
    snapshotRevision: Math.max(0, interview.snapshotRevision),
    resumeDeadline: resumeDeadline?.toISOString() ?? null,
  };
}
