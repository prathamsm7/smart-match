"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  useAgentState,
  useAgentConversation,
  useAgentPlayer,
  useAgentMode,
  useAgentSession,
  useAgentClientTool,
} from "@deepgram/react";
import { interviewsService } from "@/lib/services";
import { useInterviewMic } from "@/components/candidate/interviews/deepgram/interviewMicrophone";
import type { ChatMessage } from "@/components/candidate/interviews/types";
import {
  type InterviewResumeState,
} from "@/lib/interview/resume";
import type { InterviewRuntimeConfig } from "@/lib/interview/runtimeConfig";
import {
  END_INTERVIEW_FUNCTION_NAME,
  describeDeepgramError,
  mapAgentStateToConnectionStatus,
  appendConversationFragment,
  ensureStreamingAssistantBubble,
  markChatSettled,
  ensureEndingTurnsInChat,
  parseEndInterviewConfirmation,
} from "@/lib/deepgram";

const TRANSCRIPT_SETTLE_MS = 600;

export type DeepgramSessionArgs = {
  interviewId: string;
  bootstrapWarning: string | null;
  setBootstrapWarning: (warning: string | null) => void;
  micAllowed: boolean | null;
  resumeState: InterviewResumeState | null;
  runtimeConfig: InterviewRuntimeConfig;
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Deepgram Voice Agent session — must run under DeepgramAgentProvider.
 * @see https://developers.deepgram.com/docs/browser-agent-react
 */
export function useDeepgramSession({
  interviewId,
  bootstrapWarning,
  setBootstrapWarning,
  micAllowed,
  resumeState,
  runtimeConfig,
}: DeepgramSessionArgs) {
  const router = useRouter();
  const [textInput, setTextInput] = useState("");
  const [startTime, setStartTime] = useState<number | null>(() =>
    resumeState
      ? Date.now() - resumeState.activeElapsedSeconds * 1000
      : null,
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(
    () => resumeState?.activeElapsedSeconds ?? 0,
  );
  const [sessionWarning, setSessionWarning] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [liveChat, setLiveChat] = useState<ChatMessage[]>(
    () => resumeState?.messages.map((message) => ({ ...message })) ?? [],
  );
  const [isEnding, setIsEnding] = useState(false);
  const [thinkingStatus, setThinkingStatus] = useState<string | null>(null);
  const [resumeDeadline, setResumeDeadline] = useState<number | null>(() =>
    resumeState?.resumeDeadline
      ? new Date(resumeState.resumeDeadline).getTime()
      : null,
  );
  const [resumeExpired, setResumeExpired] = useState(false);
  const [dismissedWarning, setDismissedWarning] = useState<string | null>(null);

  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micLevelIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const isFinalizingRef = useRef(false);
  const intentionalEndRef = useRef(false);
  const isConnectingRef = useRef(false);
  const closedRef = useRef(false);
  const chatSnapshotRef = useRef<ChatMessage[]>([]);
  const requestIdRef = useRef<string | null>(null);
  const stopAgentRef = useRef<() => void>(() => {});
  const wrapUpSignaledRef = useRef(false);
  const elapsedSecondsRef = useRef(elapsedSeconds);
  const snapshotRevisionRef = useRef(resumeState?.snapshotRevision ?? 0);
  const snapshotInFlightRef = useRef<Promise<void> | null>(null);
  const snapshotRequestedRef = useRef(false);
  const snapshotConnectionStateRef = useRef<
    "connected" | "disconnected" | undefined
  >(undefined);
  const persistSnapshotRef = useRef<
    (connectionState?: "connected" | "disconnected") => Promise<void>
  >(async () => {});
  const scheduleCheckpointRef = useRef<() => void>(() => {});
  const thinkingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const resumeDeadlineRef = useRef(resumeDeadline);
  const snapshotDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  elapsedSecondsRef.current = elapsedSeconds;
  resumeDeadlineRef.current = resumeDeadline;

  const { state, start, stop } = useAgentState();
  const { sendUserMessage } = useAgentConversation();
  const { outputMuted, setOutputMuted } = useAgentPlayer();
  const { micMuted, setMicMuted, getInputVolume, micActive, error: micError } =
    useInterviewMic();
  const { isSpeaking, isListening, isThinking, mode } = useAgentMode();
  const session = useAgentSession();

  const clearTimer = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const clearThinkingStatus = useCallback(() => {
    if (thinkingTimeoutRef.current) {
      clearTimeout(thinkingTimeoutRef.current);
      thinkingTimeoutRef.current = null;
    }
    setThinkingStatus(null);
  }, []);

  const updateLiveChat = useCallback(
    (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
      setLiveChat((prev) => {
        const next = updater(prev);
        chatSnapshotRef.current = next;
        return next;
      });
    },
    [],
  );

  const persistSnapshot = useCallback(
    async (connectionState?: "connected" | "disconnected") => {
      snapshotRequestedRef.current = true;
      if (connectionState) {
        snapshotConnectionStateRef.current = connectionState;
      }
      if (snapshotInFlightRef.current) return snapshotInFlightRef.current;

      const work = (async () => {
        while (snapshotRequestedRef.current) {
          snapshotRequestedRef.current = false;
          const pendingConnectionState = snapshotConnectionStateRef.current;
          snapshotConnectionStateRef.current = undefined;

          try {
            const result = await interviewsService.persistConversation(
              interviewId,
              markChatSettled(chatSnapshotRef.current),
              "snapshot",
              {
                activeElapsedSeconds: elapsedSecondsRef.current,
                snapshotRevision: snapshotRevisionRef.current,
                connectionState: pendingConnectionState,
              },
            );
            snapshotRevisionRef.current = result.snapshotRevision;
            if (pendingConnectionState === "connected") {
              setResumeDeadline(null);
              setResumeExpired(false);
            }
          } catch (error) {
            console.error("Failed to save interview checkpoint:", error);
            if (pendingConnectionState === "disconnected") {
              setSessionWarning(
                "Connection lost. Your transcript could not be saved yet; retry Connect before leaving this page.",
              );
            } else {
              setSessionWarning(
                "Your latest conversation changes could not be saved. Please keep the interview open and try again.",
              );
            }
          }
        }
      })();

      snapshotInFlightRef.current = work;
      try {
        await work;
      } finally {
        if (snapshotInFlightRef.current === work) {
          snapshotInFlightRef.current = null;
        }
      }
    },
    [interviewId],
  );

  persistSnapshotRef.current = persistSnapshot;

  const scheduleCheckpoint = useCallback(() => {
    if (snapshotDebounceRef.current) {
      clearTimeout(snapshotDebounceRef.current);
    }
    snapshotDebounceRef.current = setTimeout(() => {
      snapshotDebounceRef.current = null;
      void persistSnapshotRef.current();
    }, 750);
  }, []);

  scheduleCheckpointRef.current = scheduleCheckpoint;

  const finalizeInterview = useCallback(
    async (messages: ChatMessage[]) => {
      if (!interviewId || isFinalizingRef.current) return;
      isFinalizingRef.current = true;
      setIsEnding(true);

      const settled = markChatSettled(messages);
      chatSnapshotRef.current = settled;
      setLiveChat(settled);

      try {
        await persistSnapshot();
        const finalCheckpoint = await interviewsService.persistConversation(
          interviewId,
          settled,
          "final",
          {
            activeElapsedSeconds: elapsedSecondsRef.current,
            snapshotRevision: snapshotRevisionRef.current,
          },
        );
        snapshotRevisionRef.current = finalCheckpoint.snapshotRevision;
        await interviewsService.updateInterviewStatus(interviewId, "COMPLETED");
        router.push(`/interview/report?interviewId=${interviewId}`);
      } catch (error) {
        console.error("Failed to finalize interview:", error);
        isFinalizingRef.current = false;
        setIsEnding(false);
        intentionalEndRef.current = false;
        setSessionWarning("Failed to save interview. Please try again.");
      }
    },
    [interviewId, persistSnapshot, router],
  );

  const finalizeRef = useRef(finalizeInterview);
  finalizeRef.current = finalizeInterview;

  /** User-confirmed end from UI: settle transcript, persist, then disconnect. */
  const endCall = useCallback(async () => {
    if (isFinalizingRef.current || intentionalEndRef.current) return;

    setIsEnding(true);
    intentionalEndRef.current = true;

    await delay(TRANSCRIPT_SETTLE_MS);
    const messages = ensureEndingTurnsInChat(chatSnapshotRef.current, true);
    await finalizeRef.current(messages);

    try {
      stop();
    } catch {
      // ignore — already finalized
    }
  }, [stop]);

  stopAgentRef.current = () => {
    try {
      stop();
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const onWelcome = (msg: { request_id?: string; session_id?: string }) => {
      console.info("[Deepgram] turn: welcome", msg);
      const id = msg?.request_id ?? msg?.session_id ?? null;
      if (id) {
        requestIdRef.current = id;
        setRequestId(id);
      }
      if (
        resumeDeadlineRef.current !== null &&
        Date.now() >= resumeDeadlineRef.current
      ) {
        setResumeExpired(true);
        setSessionWarning(
          `The ${runtimeConfig.resumeWindowSeconds / 60}-minute resume window has expired. This interview cannot be resumed.`,
        );
        try {
          stop();
        } catch {
          // ignore
        }
        return;
      }
      clearThinkingStatus();
      void persistSnapshotRef.current("connected");
    };

    const onSettingsApplied = () => {
      console.info("[Deepgram] turn: settings-applied", {
        micActive,
        micMuted,
        inputVolume: getInputVolume(),
      });
    };

    const onAgentError = (msg: unknown) => {
      if (closedRef.current || intentionalEndRef.current) return;
      const message = describeDeepgramError(msg);
      console.warn("[Deepgram] agent error:", message);
      clearThinkingStatus();
      setSessionWarning(message);
      void persistSnapshotRef.current();
    };

    const onWarning = (msg: unknown) => {
      console.warn("[Deepgram] warning:", describeDeepgramError(msg));
    };

    const onDisconnected = (reason: string) => {
      if (
        closedRef.current ||
        intentionalEndRef.current ||
        isFinalizingRef.current ||
        /user requested disconnect/i.test(reason)
      ) {
        return;
      }
      clearThinkingStatus();
      const deadline =
        Date.now() + runtimeConfig.resumeWindowSeconds * 1000;
      setResumeDeadline(deadline);
      resumeDeadlineRef.current = deadline;
      setResumeExpired(false);
      setSessionWarning(
        `Connection lost. Your place was saved; click Connect within ${runtimeConfig.resumeWindowSeconds / 60} minutes to resume.`,
      );
      void persistSnapshotRef.current("disconnected");
    };

    const onConversationText = (msg: {
      role?: string;
      content?: string;
      conversational_behavior?: string;
    }) => {
      console.info("[Deepgram] turn: conversation-text", {
        role: msg.role,
        behavior: msg.conversational_behavior ?? "default",
        content: msg.content,
      });

      if (
        msg.conversational_behavior &&
        msg.conversational_behavior !== "default"
      ) {
        return;
      }

      const role = msg?.role === "user" ? "user" : "assistant";
      const content = typeof msg?.content === "string" ? msg.content : "";
      if (!content) return;

      if (role === "user") setIsUserSpeaking(false);

      updateLiveChat((prev) =>
        appendConversationFragment(prev, role, content, "audio"),
      );
      scheduleCheckpointRef.current();
    };

    const onUserStartedSpeaking = () => {
      console.info("[Deepgram] turn: user-started-speaking", {
        micActive,
        micMuted,
        inputVolume: getInputVolume(),
      });
      clearThinkingStatus();
      setIsUserSpeaking(true);
      updateLiveChat((prev) => markChatSettled(prev));
    };

    const onAgentThinking = () => {
      console.info("[Deepgram] turn: agent-thinking");
      setThinkingStatus(
        chatSnapshotRef.current.at(-1)?.role === "user"
          ? "Reviewing your answer…"
          : "Preparing the next follow-up…",
      );
      if (thinkingTimeoutRef.current) {
        clearTimeout(thinkingTimeoutRef.current);
      }
      thinkingTimeoutRef.current = setTimeout(() => {
        setThinkingStatus(null);
        thinkingTimeoutRef.current = null;
      }, 12_000);
    };

    const onAgentStartedSpeaking = () => {
      console.info("[Deepgram] turn: agent-started-speaking");
      clearThinkingStatus();
      setIsUserSpeaking(false);
      updateLiveChat((prev) => ensureStreamingAssistantBubble(prev));
    };

    const onAgentAudioDone = () => {
      console.info("[Deepgram] turn: agent-audio-done");
      updateLiveChat((prev) => markChatSettled(prev));
      scheduleCheckpointRef.current();
    };

    session.on("welcome", onWelcome);
    session.on("settings-applied", onSettingsApplied);
    session.on("error", onAgentError);
    session.on("sdk-error", onAgentError);
    session.on("warning", onWarning);
    session.on("disconnected", onDisconnected);
    session.on("user-started-speaking", onUserStartedSpeaking);
    session.on("agent-thinking", onAgentThinking);
    session.on("agent-started-speaking", onAgentStartedSpeaking);
    session.on("agent-audio-done", onAgentAudioDone);
    session.on("conversation-text", onConversationText);

    return () => {
      session.off("welcome", onWelcome);
      session.off("settings-applied", onSettingsApplied);
      session.off("error", onAgentError);
      session.off("sdk-error", onAgentError);
      session.off("warning", onWarning);
      session.off("disconnected", onDisconnected);
      session.off("user-started-speaking", onUserStartedSpeaking);
      session.off("agent-thinking", onAgentThinking);
      session.off("agent-started-speaking", onAgentStartedSpeaking);
      session.off("agent-audio-done", onAgentAudioDone);
      session.off("conversation-text", onConversationText);
    };
  }, [
    session,
    updateLiveChat,
    micActive,
    micMuted,
    getInputVolume,
    clearThinkingStatus,
    stop,
    runtimeConfig.resumeWindowSeconds,
  ]);

  useAgentClientTool(END_INTERVIEW_FUNCTION_NAME, async (fn) => {
    const confirmed = parseEndInterviewConfirmation(fn);

    if (!confirmed) {
      return JSON.stringify({
        ok: true,
        ended: false,
        request_id: requestIdRef.current,
      });
    }

    setIsEnding(true);
    intentionalEndRef.current = true;

    await delay(TRANSCRIPT_SETTLE_MS);
    const messages = ensureEndingTurnsInChat(chatSnapshotRef.current, true);
    await finalizeRef.current(messages);

    try {
      stopAgentRef.current();
    } catch {
      // ignore
    }

    return JSON.stringify({
      ok: true,
      ended: true,
      request_id: requestIdRef.current,
    });
  });

  chatSnapshotRef.current = liveChat;

  const status = mapAgentStateToConnectionStatus(state);
  const warningSource = sessionWarning || bootstrapWarning || micError;
  const warning =
    warningSource && warningSource !== dismissedWarning ? warningSource : null;

  const dismissWarning = useCallback(() => {
    if (warningSource) setDismissedWarning(warningSource);
  }, [warningSource]);

  useEffect(() => {
    if (!warningSource) return;
    const timeout = window.setTimeout(() => {
      setDismissedWarning(warningSource);
    }, 10_000);
    return () => window.clearTimeout(timeout);
  }, [warningSource]);

  useEffect(() => {
    if (state !== "connected") {
      if (micLevelIntervalRef.current) {
        clearInterval(micLevelIntervalRef.current);
        micLevelIntervalRef.current = null;
      }
      setMicLevel(0);
      return;
    }

    let silentTicks = 0;
    micLevelIntervalRef.current = setInterval(() => {
      const level = getInputVolume();
      setMicLevel((prev) => (Math.abs(prev - level) < 0.02 ? prev : level));
      if (!micMuted && level < 0.01) {
        silentTicks += 1;
        if (silentTicks === 8) {
          setSessionWarning(
            "No microphone signal detected. Check the correct input device and that the mic is not muted in the OS/browser.",
          );
        }
      } else {
        silentTicks = 0;
        setSessionWarning((prev) =>
          prev?.startsWith("No microphone signal") ? null : prev,
        );
      }
    }, 500);

    return () => {
      if (micLevelIntervalRef.current) {
        clearInterval(micLevelIntervalRef.current);
        micLevelIntervalRef.current = null;
      }
    };
  }, [state, getInputVolume, micMuted]);

  useEffect(() => {
    if (state !== "connected") {
      clearTimer();
      return;
    }

    const connectedAt = Date.now();
    const startingElapsed = elapsedSecondsRef.current;
    if (startTime == null) {
      setStartTime(Date.now() - startingElapsed * 1000);
    }

    timerIntervalRef.current = setInterval(() => {
      const next = Math.min(
        runtimeConfig.maxDurationSeconds,
        startingElapsed + Math.floor((Date.now() - connectedAt) / 1000),
      );
      elapsedSecondsRef.current = next;
      setElapsedSeconds(next);
    }, 1000);

    return () => clearTimer();
  }, [
    state,
    startTime,
    clearTimer,
    runtimeConfig.maxDurationSeconds,
  ]);

  useEffect(() => {
    return () => {
      if (snapshotDebounceRef.current) {
        clearTimeout(snapshotDebounceRef.current);
        snapshotDebounceRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (resumeDeadline == null) {
      setResumeExpired(false);
      return;
    }

    const updateExpiry = () => {
      const expired = Date.now() >= resumeDeadline;
      setResumeExpired(expired);
      if (expired) {
        setSessionWarning(
          `The ${runtimeConfig.resumeWindowSeconds / 60}-minute resume window has expired. This interview cannot be resumed.`,
        );
      }
    };
    updateExpiry();
    const timer = setInterval(updateExpiry, 1000);
    return () => clearInterval(timer);
  }, [resumeDeadline, runtimeConfig.resumeWindowSeconds]);

  useEffect(() => {
    return () => {
      void persistSnapshotRef.current("disconnected");
      closedRef.current = true;
      clearTimer();
      clearThinkingStatus();
      try {
        stop();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cleanup on unmount only
  }, []);

  useEffect(() => {
    if (
      wrapUpSignaledRef.current ||
      state !== "connected" ||
      elapsedSeconds < runtimeConfig.maxDurationSeconds ||
      isFinalizingRef.current
    ) {
      return;
    }

    wrapUpSignaledRef.current = true;

    session.updatePrompt(`
        TIME SIGNAL: interview time limit reached. WRAP-UP PHASE is active.
        IMPORTANT:
        - The wrap-up question was ALREADY spoken to the candidate (injected).
        - Do NOT mention the time limit again.
        - Do NOT ask another wrap-up / "anything to add" question.
        - Do NOT start new technical questions.
        AFTER wrap-up answer (even "no" / "nothing"):
        1. Speak thanks + brief closing once.
        2. Say You are ending the interview now due to the time limit.
        3. call end_interview function to end the interview with confirmed:true.
        Never continue with new questions after TIME SIGNAL.
        "no" here means "nothing to add", NOT "continue the interview".
    `.trim());

    session.injectAgentMessage(
      "We've reached the interview time limit. Before we finish, is there anything you'd like to add?",
      "interrupt",
    );
  }, [
    elapsedSeconds,
    state,
    session,
    runtimeConfig.maxDurationSeconds,
  ]);

  const connectSession = useCallback(async () => {
    if (
      isConnectingRef.current ||
      isEnding ||
      isFinalizingRef.current ||
      state === "connecting" ||
      state === "reconnecting"
    ) {
      return;
    }
    if (
      resumeDeadlineRef.current !== null &&
      Date.now() >= resumeDeadlineRef.current
    ) {
      setResumeExpired(true);
      setSessionWarning(
        `The ${runtimeConfig.resumeWindowSeconds / 60}-minute resume window has expired. This interview cannot be resumed.`,
      );
      return;
    }
    if (elapsedSecondsRef.current >= runtimeConfig.maxDurationSeconds) {
      setSessionWarning("The interview time limit has been reached.");
      return;
    }

    if (status === "connected") {
      void endCall();
      return;
    }

    setSessionWarning(null);
    setBootstrapWarning(null);
    isConnectingRef.current = true;

    try {
      await start();
    } catch (error) {
      const message = describeDeepgramError(error);
      console.warn("[Deepgram] connect failed:", message);
      try {
        stop();
      } catch {
        // ignore
      }
      setSessionWarning(`Failed to connect: ${message}`);
    } finally {
      isConnectingRef.current = false;
    }
  }, [
    status,
    state,
    endCall,
    start,
    stop,
    setBootstrapWarning,
    isEnding,
    runtimeConfig.maxDurationSeconds,
    runtimeConfig.resumeWindowSeconds,
  ]);

  const toggleMic = useCallback(() => {
    if (isEnding) return;
    setMicMuted(!micMuted);
  }, [micMuted, setMicMuted, isEnding]);

  const toggleSpeaker = useCallback(() => {
    if (isEnding) return;
    setOutputMuted(!outputMuted);
  }, [outputMuted, setOutputMuted, isEnding]);

  const sendTextMessage = useCallback(() => {
    if (!textInput.trim() || status !== "connected" || isEnding) return;
    const text = textInput.trim();
    updateLiveChat((prev) =>
      appendConversationFragment(prev, "user", text, "text"),
    );
    sendUserMessage(text);
    setTextInput("");
  }, [textInput, status, sendUserMessage, isEnding, updateLiveChat]);

  return {
    status,
    isSpeaking,
    isListening,
    isThinking,
    mode,
    isUserSpeaking,
    chat: liveChat,
    warning,
    dismissWarning,
    startTime,
    elapsedSeconds,
    remainingSeconds: Math.max(
      0,
      runtimeConfig.maxDurationSeconds - elapsedSeconds,
    ),
    resumeExpired,
    micAllowed,
    textInput,
    setTextInput,
    isAIPlaying: isSpeaking,
    isMicOn: !micMuted,
    isSpeakerOn: !outputMuted,
    micLevel,
    micActive,
    isLoadingData: false,
    isEnding,
    requestId,
    thinkingStatus,
    connectSession,
    endCall,
    toggleMic,
    toggleSpeaker,
    sendTextMessage,
  };
}
