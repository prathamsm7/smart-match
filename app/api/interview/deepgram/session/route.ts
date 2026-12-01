import { NextResponse } from "next/server";
import { buildInterviewAgentSettings } from "@/lib/deepgram/agentSettings";
import { ROLE_QUESTIONS_TIMEOUT_MS } from "@/lib/deepgram/constants";
import { loadInterviewSession } from "@/lib/interview/loadSession";
import { fetchRoleInterviewQuestions } from "@/lib/interview/webQuestions";

/**
 * Returns Deepgram agent settings for an authenticated interview session.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const interviewId =
      typeof body?.interviewId === "string" ? body.interviewId : undefined;

    if (!interviewId) {
      return NextResponse.json(
        { error: "interviewId is required" },
        { status: 400 },
      );
    }

    const session = await loadInterviewSession(interviewId, "start");
    if (!session.ok) {
      return NextResponse.json(
        { error: session.error },
        { status: session.status },
      );
    }

    const roleQuestions = await Promise.race([
      fetchRoleInterviewQuestions(
        session.data.jobProfile,
        session.data.candidateProfile,
      ),
      new Promise<string[]>((resolve) => {
        setTimeout(() => resolve([]), ROLE_QUESTIONS_TIMEOUT_MS);
      }),
    ]);

    const agent = buildInterviewAgentSettings(
      session.data.candidateProfile,
      session.data.jobProfile,
      roleQuestions,
    );

    return NextResponse.json({ agent });
  } catch (err) {
    console.error("Deepgram session config error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
