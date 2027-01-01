import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getInterviewResumeEligibility } from "@/lib/interview/resume";
import { loadInterviewRuntimeConfig } from "@/lib/interview/runtimeConfig.server";

/**
 * Mint a short-lived Deepgram JWT for browser Voice Agent sessions.
 * Never expose DEEPGRAM_API_KEY to the client.
 */
export async function POST(req: Request) {
  try {
    const { user: dbUser, error } = await authenticateRequest();
    if (error) return error;

    const apiKey = process.env.DEEPGRAM_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "DEEPGRAM_API_KEY is not configured." },
        { status: 500 },
      );
    }

    let interviewId: string | undefined;
    try {
      const body = await req.json();
      interviewId = body?.interviewId;
    } catch {
      // Body is optional
    }

    if (interviewId) {
      const interview = await prisma.interview.findUnique({
        where: { id: interviewId },
        select: {
          userId: true,
          status: true,
          transcript: true,
          activeElapsedSeconds: true,
          snapshotRevision: true,
          lastSnapshotAt: true,
          disconnectedAt: true,
          startedAt: true,
        },
      });

      if (!interview || interview.userId !== dbUser.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
      if (
        interview.status !== "PENDING" &&
        interview.status !== "IN_PROGRESS"
      ) {
        return NextResponse.json(
          {
            error: `Interview cannot connect. Current status: ${interview.status}`,
          },
          { status: 409 },
        );
      }
      if (interview.status === "IN_PROGRESS") {
        const eligibility = getInterviewResumeEligibility(
          interview,
          new Date(),
          await loadInterviewRuntimeConfig(),
        );
        if (!eligibility.allowed) {
          return NextResponse.json(
            { error: eligibility.reason },
            { status: eligibility.status },
          );
        }
      }
    }

    const grantRes = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl_seconds: 600 }),
    });

    if (!grantRes.ok) {
      console.error("Deepgram auth/grant failed:", grantRes);
      return NextResponse.json(
        { error: "Failed to mint Deepgram token." },
        { status: 502 },
      );
    }

    const data = (await grantRes.json()) as {
      access_token?: string;
      accessToken?: string;
    };
    const accessToken = data.access_token ?? data.accessToken;
    if (!accessToken) {
      return NextResponse.json(
        { error: "Deepgram grant response missing access_token." },
        { status: 502 },
      );
    }

    return new NextResponse(accessToken, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  } catch (err) {
    console.error("Interview Deepgram token error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
