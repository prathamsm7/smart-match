import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import redisClient from "@/lib/redisClient";
import {
  getInterviewResumeEligibility,
  normalizeInterviewTranscript,
} from "@/lib/interview/resume";
import { loadInterviewRuntimeConfig } from "@/lib/interview/runtimeConfig.server";

const TTL_SECONDS = 6 * 60 * 60;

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
    if (stage === "snapshot" && interview.status !== "IN_PROGRESS") {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot checkpoint interview with status ${interview.status}.`,
        },
        { status: 409 },
      );
    }

    const elapsedInput = Number(body.activeElapsedSeconds);
    const requestedElapsedSeconds = Number.isFinite(elapsedInput)
      ? Math.min(
          runtimeConfig.maxDurationSeconds,
          Math.max(0, Math.floor(elapsedInput)),
        )
      : interview.activeElapsedSeconds;
    const activeElapsedSeconds = Math.max(
      interview.activeElapsedSeconds,
      requestedElapsedSeconds,
    );
    const expectedRevision =
      typeof body.snapshotRevision === "number"
        ? Math.floor(body.snapshotRevision)
        : null;
    if (
      expectedRevision !== null &&
      expectedRevision !== interview.snapshotRevision
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Interview checkpoint is stale. Reload the latest session.",
          snapshotRevision: interview.snapshotRevision,
        },
        { status: 409 },
      );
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

    const chat = normalizeInterviewTranscript(chatInput);
    const data: Prisma.InterviewUpdateManyMutationInput = {
      transcript: chat as unknown as Prisma.InputJsonValue,
      activeElapsedSeconds,
      snapshotRevision: { increment: 1 },
      lastSnapshotAt: new Date(),
      ...(connectionState === "connected"
        ? { disconnectedAt: null }
        : connectionState === "disconnected"
          ? { disconnectedAt: interview.disconnectedAt ?? new Date() }
          : {}),
    };

    const updated = await prisma.interview.updateMany({
      where: {
        id: interview.id,
        userId: dbUser.id,
        snapshotRevision: interview.snapshotRevision,
      },
      data,
    });

    if (updated.count !== 1) {
      const latest = await prisma.interview.findUnique({
        where: { id: interview.id },
        select: { snapshotRevision: true },
      });
      return NextResponse.json(
        {
          success: false,
          error: "Interview changed while saving. Retry with the latest revision.",
          snapshotRevision: latest?.snapshotRevision ?? interview.snapshotRevision,
        },
        { status: 409 },
      );
    }

    try {
      const value = JSON.stringify({
        chat,
        stage,
        activeElapsedSeconds,
        updatedAt: Date.now(),
      });
      if (!redisClient) {
        // Database is the source of truth; Redis is an optional cache.
      } else if (stage === "final") {
        await redisClient.del(`interview:${interviewId}:chat`);
      } else {
        await redisClient.set(`interview:${interviewId}:chat`, value, {
          ex: TTL_SECONDS,
        });
      }
    } catch (cacheError) {
      console.warn("Interview transcript cache update failed:", cacheError);
    }

    return NextResponse.json({
      success: true,
      snapshotRevision: interview.snapshotRevision + 1,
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
