import {
  buildDeepgramLlmProxyUrl,
  getAppBaseUrl,
  isPubliclyReachableBaseUrl,
  resolveByoProxyBaseUrl,
} from "./appUrl";
import { isInterviewLlmProxyConfigured } from "./llmProxyAuth";

export type ByoThinkDisabledReason =
  | "missing_openai_key"
  | "localhost_no_public_url"
  | "missing_proxy_secret";

export type ByoThinkStatus = {
  enabled: boolean;
  reason?: ByoThinkDisabledReason;
  proxyBaseUrl?: string;
};

const BYO_DISABLED_MESSAGES: Record<ByoThinkDisabledReason, string> = {
  missing_openai_key:
    "Set OPENAI_API_KEY in .env (server-only, never NEXT_PUBLIC_*).",
  localhost_no_public_url:
    "Deepgram cannot reach localhost for BYO think. Set DEEPGRAM_LLM_PROXY_PUBLIC_BASE_URL in .env.local to your ngrok URL (tunneling to this dev server), or omit it to use Deepgram managed think locally.",
  missing_proxy_secret:
    "Set INTERVIEW_LLM_PROXY_SECRET in your environment (e.g. Vercel project env). Use a long random string; the same value must be available at runtime for signing and verifying LLM proxy tokens.",
};

export function formatByoThinkDisabledMessage(
  reason: ByoThinkDisabledReason,
): string {
  return BYO_DISABLED_MESSAGES[reason];
}

export function getByoThinkStatus(req?: Request): ByoThinkStatus {
  if (!process.env.OPENAI_API_KEY?.trim()) {
    return { enabled: false, reason: "missing_openai_key" };
  }

  const proxyBaseUrl = resolveByoProxyBaseUrl(req);
  if (!isPubliclyReachableBaseUrl(proxyBaseUrl)) {
    return { enabled: false, reason: "localhost_no_public_url" };
  }

  if (!isInterviewLlmProxyConfigured()) {
    return { enabled: false, reason: "missing_proxy_secret" };
  }

  return { enabled: true, proxyBaseUrl };
}

/** @deprecated Use getByoThinkStatus(req).enabled */
export function isByoThinkEnabled(req?: Request): boolean {
  return getByoThinkStatus(req).enabled;
}

export function resolveByoThinkProxy(baseUrl: string): {
  proxyUrl: string;
} {
  return { proxyUrl: buildDeepgramLlmProxyUrl(baseUrl) };
}
