"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAgentSession, useAgentState } from "@deepgram/react";
import { DEEPGRAM_AUDIO } from "@/lib/deepgram";

const TARGET_RATE = DEEPGRAM_AUDIO.inputSampleRate;
/** Drop mic audio that sat on the main thread longer than this. */
const MAX_CAPTURE_LAG_SEC = 0.25;

const InterviewMicContext = createContext<InterviewMicValue | null>(null);

type InterviewMicValue = {
  micActive: boolean;
  micMuted: boolean;
  setMicMuted: (muted: boolean) => void;
  getInputVolume: () => number;
  error: string | null;
};

/**
 * Capture at the hardware rate, then downsample to 16 kHz.
 * Forcing a 16 kHz AudioContext makes the browser drop or warp speech on
 * some devices, so Flux sometimes never hears a turn.
 * Noise suppression and auto-gain are off: both duck the mic while the
 * agent is playing, which is why barge-in and the next answer disappear.
 */
export function InterviewMicProvider({ children }: { children: ReactNode }) {
  const session = useAgentSession();
  const { state } = useAgentState();
  const [micActive, setMicActive] = useState(false);
  const [micMuted, setMicMutedState] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutedRef = useRef(false);
  const sessionRef = useRef(session);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const generationRef = useRef(0);
  sessionRef.current = session;

  const getInputVolume = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser) return 0;
    const bins = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(bins);
    let energy = 0;
    for (let i = 0; i < bins.length; i++) {
      const sample = (bins[i] - 128) / 128;
      energy += sample * sample;
    }
    return Math.min(1, 4 * Math.sqrt(energy / bins.length));
  }, []);

  const setMicMuted = useCallback((muted: boolean) => {
    mutedRef.current = muted;
    setMicMutedState(muted);
  }, []);

  const stop = useCallback(() => {
    generationRef.current += 1;
    stopRef.current?.();
    stopRef.current = null;
    analyserRef.current = null;
    ctxRef.current = null;
    setMicActive(false);
  }, []);

  const start = useCallback(async () => {
    if (stopRef.current) return;
    const generation = generationRef.current;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: false,
        ...({ voiceIsolation: false } as MediaTrackConstraints),
      },
    });

    if (generation !== generationRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    const ctx = new AudioContext({ latencyHint: "interactive" });
    ctxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume();
    const inputRate = ctx.sampleRate;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyserRef.current = analyser;

    const workletUrl = URL.createObjectURL(
      new Blob([CAPTURE_WORKLET], { type: "application/javascript" }),
    );
    await ctx.audioWorklet.addModule(workletUrl);
    URL.revokeObjectURL(workletUrl);

    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, "dg-interview-capture");
    const silent = ctx.createGain();
    silent.gain.value = 0;

    let closed = false;
    worklet.port.onmessage = (
      event: MessageEvent<{ capturedAt: number; samples: ArrayBuffer }>,
    ) => {
      if (closed || mutedRef.current) return;
      // A backed-up queue would send old speech and the whole call would drift.
      if (ctx.currentTime - event.data.capturedAt > MAX_CAPTURE_LAG_SEC) return;
      const pcm = floatToPcm16(
        new Float32Array(event.data.samples),
        inputRate,
      );
      if (pcm.length === 0) return;
      sessionRef.current.sendAudio(pcm.buffer.slice(0) as ArrayBuffer);
    };

    source.connect(analyser);
    source.connect(worklet);
    worklet.connect(silent);
    silent.connect(ctx.destination);

    console.info("[Deepgram] mic: open", {
      inputRate,
      sendRate: TARGET_RATE,
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
    });

    const release = () => {
      closed = true;
      worklet.port.onmessage = null;
      worklet.disconnect();
      source.disconnect();
      silent.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      if (ctxRef.current === ctx) ctxRef.current = null;
      void ctx.close().catch(() => undefined);
    };
    if (generation !== generationRef.current) {
      release();
      return;
    }
    stopRef.current = release;
    setMicActive(true);
    setError(null);
  }, []);

  useEffect(() => {
    if (state === "connected") {
      void start().catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : "Microphone failed to start.";
        console.warn("[Deepgram] mic:", message);
        setError(message);
        setMicActive(false);
      });
      return;
    }
    if (state === "idle" || state === "disconnected") stop();
  }, [state, start, stop]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void ctxRef.current?.resume();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      stop();
    };
  }, [stop]);

  const value = useMemo<InterviewMicValue>(
    () => ({ micActive, micMuted, setMicMuted, getInputVolume, error }),
    [micActive, micMuted, setMicMuted, getInputVolume, error],
  );

  return (
    <InterviewMicContext.Provider value={value}>
      {children}
    </InterviewMicContext.Provider>
  );
}

export function useInterviewMic(): InterviewMicValue {
  const value = useContext(InterviewMicContext);
  if (!value) {
    throw new Error("useInterviewMic must be used inside InterviewMicProvider");
  }
  return value;
}

function floatToPcm16(samples: Float32Array, inputRate: number): Int16Array {
  const ratio = inputRate / TARGET_RATE;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const src = Math.min(samples.length - 1, Math.floor(i * ratio));
    const clamped = Math.max(-1, Math.min(1, samples[src]));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

const CAPTURE_WORKLET = `
class InterviewCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._target = Math.max(128, Math.round(sampleRate * 0.04));
    this._buf = new Float32Array(this._target * 2);
    this._used = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || !channel.length) return true;
    let offset = 0;
    while (offset < channel.length) {
      const space = this._buf.length - this._used;
      const count = Math.min(space, channel.length - offset);
      this._buf.set(channel.subarray(offset, offset + count), this._used);
      this._used += count;
      offset += count;
      if (this._used >= this._target) {
        const copy = this._buf.slice(0, this._target);
        this._buf.copyWithin(0, this._target, this._used);
        this._used -= this._target;
        this.port.postMessage(
          { capturedAt: currentTime, samples: copy.buffer },
          [copy.buffer],
        );
      }
    }
    return true;
  }
}
registerProcessor("dg-interview-capture", InterviewCaptureProcessor);
`;
