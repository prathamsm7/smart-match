import type { AgentSessionConfig, AgentSettingsObject } from "@deepgram/react";
import { DEEPGRAM_AUDIO } from "./constants";

/** Mint a short-lived JWT from our API (never expose DEEPGRAM_API_KEY). */
export async function fetchDeepgramAccessToken(
  interviewId: string,
): Promise<string> {
  const res = await fetch("/api/interview/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ interviewId }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error || "Failed to get Deepgram token",
    );
  }

  return res.text();
}

/** Load agent settings from the server. */
export async function fetchDeepgramSessionAgent(
  interviewId: string,
): Promise<AgentSettingsObject> {
  const res = await fetch("/api/interview/deepgram/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ interviewId }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error ||
        "Failed to load Deepgram session settings",
    );
  }

  const data = (await res.json()) as { agent: AgentSettingsObject };
  return data.agent;
}

/**
 * Browser AgentSession config. The token is fetched when the session starts.
 * Reconnect stays on: the SDK buffers mic audio until SettingsApplied and
 * restores this inline agent, including prompt updates, on a new socket.
 */
export async function buildDeepgramSessionConfig(
  interviewId: string,
): Promise<AgentSessionConfig> {
  const agent = await fetchDeepgramSessionAgent(interviewId);
  const timestamp = new Date()

  return {
    auth: {
      tokenFactory: () => fetchDeepgramAccessToken(interviewId),
    },
    agent,
    audio: {
      input: {
        encoding: DEEPGRAM_AUDIO.encoding,
        sampleRate: DEEPGRAM_AUDIO.inputSampleRate,
      },
      output: {
        encoding: DEEPGRAM_AUDIO.encoding,
        sampleRate: DEEPGRAM_AUDIO.outputSampleRate,
      },
    },
    tags:[`interview-${interviewId}`,`${timestamp}`]
  };
}
