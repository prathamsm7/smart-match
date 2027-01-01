import { loadInterviewRuntimeConfig } from "./runtimeConfig.server";
import type { InterviewVoiceProvider } from "./runtimeConfig";

export type { InterviewVoiceProvider } from "./runtimeConfig";

export async function getInterviewVoiceProvider(): Promise<InterviewVoiceProvider> {
  return (await loadInterviewRuntimeConfig()).voiceProvider;
}
