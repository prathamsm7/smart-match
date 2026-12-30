export type InterviewCandidateProfile = {
  name?: string | null;
  totalExperienceYears?: number | string | null;
  skills?: unknown;
  projects?: unknown;
  summary?: string | null;
  experience?: unknown;
  /** Stored compact brief. Preferred over the raw resume fields. */
  compact?: string | null;
};

export type InterviewJobProfile = {
  title?: string | null;
  employerName?: string | null;
  description?: string | null;
  requirements?: string | null;
  responsibilities?: string | null;
  /** Stored compact brief. Preferred over the full posting. */
  compact?: string | null;
};

export type DeepgramAgentState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

export type ConversationUtterance = {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
};
