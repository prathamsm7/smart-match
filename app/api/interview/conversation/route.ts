import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import redisClient from "@/lib/redisClient";
import {
  getActiveInterviewElapsedSeconds,
  getInterviewResumeEligibility,
  normalizeInterviewTranscript,
} from "@/lib/interview/resume";
import { loadInterviewRuntimeConfig } from "@/lib/interview/runtimeConfig.server";
import { checkUsageLimit, incrementUsage } from "@/lib/usageHelper";

type ConversationStage = "snapshot" | "final";
type ConnectionState = "connected" | "disconnected";

export async function POST(req: Request) {
  try {
    const runtimeConfig = await loadInterviewRuntimeConfig();
    const { user: dbUser, error: authError } = await authenticateRequest();
    if (authError || !dbUser) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const body = (await req.json()) as Record<string, unknown>;
    const interviewId =
      typeof body.interviewId === "string" ? body.interviewId : "";
    const chatInput = body.chat ?? body.messages;
    const stageValue = body.stage ?? body.type;
    const stage: ConversationStage =
      stageValue === "final" ? "final" : "snapshot";

    if (!interviewId || !Array.isArray(chatInput)) {
      return NextResponse.json(
        { success: false, error: "Missing interviewId or chat transcript." },
        { status: 400 },
      );
    }

    const interview = await prisma.interview.findUnique({
      where: { id: interviewId },
    });
    if (!interview) {
      return NextResponse.json(
        { success: false, error: "Interview not found" },
        { status: 404 },
      );
    }
    if (interview.userId !== dbUser.id) {
      return NextResponse.json(
        {
          success: false,
          error: "Unauthorized to update this interview",
        },
        { status: 403 },
      );
    }
    if (
      stage === "snapshot" &&
      interview.status !== "PENDING" &&
      interview.status !== "IN_PROGRESS"
    ) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot checkpoint interview with status ${interview.status}.`,
        },
        { status: 409 },
      );
    }

    if (stage === "snapshot" && interview.status === "PENDING") {
      const usage = await checkUsageLimit(dbUser.id, "interview");
      if (!usage.allowed) {
        return NextResponse.json(
          {
            success: false,
            error: "Monthly AI interview limit reached",
            limit: usage.limit,
            used: usage.used,
            upgradeRequired: true,
          },
          { status: 403 },
        );
      }

      const now = new Date();
      const started = await prisma.interview.updateMany({
        where: { id: interview.id, status: "PENDING" },
        data: {
          status: "IN_PROGRESS",
          startedAt: now,
          lastSnapshotAt: now,
        },
      });
      if (started.count > 0) {
        await incrementUsage(dbUser.id, "interview");
      }
    }

    const connectionState: ConnectionState | null =
      body.connectionState === "connected" ||
      body.connectionState === "disconnected"
        ? body.connectionState
        : null;
    if (
      connectionState === "connected" &&
      interview.status === "IN_PROGRESS"
    ) {
      const eligibility = getInterviewResumeEligibility(
        interview,
        new Date(),
        runtimeConfig,
      );
      if (!eligibility.allowed) {
        return NextResponse.json(
          { success: false, error: eligibility.reason },
          { status: eligibility.status },
        );
      }
    }

    const now = new Date();
    let startedAt = interview.startedAt ?? now;
    if (
      connectionState === "connected" &&
      interview.startedAt &&
      interview.disconnectedAt
    ) {
      startedAt = new Date(
        interview.startedAt.getTime() +
          (now.getTime() - interview.disconnectedAt.getTime()),
      );
    }
    const disconnectedAt =
      connectionState === "connected"
        ? null
        : connectionState === "disconnected"
          ? interview.disconnectedAt ?? now
          : interview.disconnectedAt;
    const activeElapsedSeconds = Math.min(
      runtimeConfig.maxDurationSeconds,
      getActiveInterviewElapsedSeconds({
        startedAt,
        disconnectedAt,
      }, now),
    );

    const chat = normalizeInterviewTranscript(chatInput);
    const data = {
      transcript: chat as unknown as Prisma.InputJsonValue,
      startedAt,
      disconnectedAt,
      lastSnapshotAt: now,
    } as unknown as Prisma.InterviewUpdateInput;

    await prisma.interview.update({
      where: { id: interview.id },
      data,
    });

    try {
      if (redisClient && stage === "final") {
        await redisClient.del(`interview:${interviewId}:chat`);
      }
    } catch (cacheError) {
      console.warn("Interview transcript cache update failed:", cacheError);
    }

    return NextResponse.json({
      success: true,
      activeElapsedSeconds,
    });
  } catch (error) {
    console.error("Failed to persist interview conversation:", error);
    return NextResponse.json(
      { success: false, error: "Failed to persist conversation." },
      { status: 500 },
    );
  }
}
