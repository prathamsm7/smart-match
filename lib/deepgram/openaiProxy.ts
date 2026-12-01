type ChatCompletionsBody = Record<string, unknown> & {
  model?: string;
  stream?: boolean;
  tools?: unknown[];
  functions?: unknown[];
  tool_choice?: unknown;
  temperature?: number;
  reasoning_effort?: string;
  reasoning_mode?: string;
};

function isReasoningModel(model: string): boolean {
  return /^(gpt-5|o[134])/i.test(model);
}

function hasFunctionTools(body: ChatCompletionsBody): boolean {
  return (
    (Array.isArray(body.tools) && body.tools.length > 0) ||
    (Array.isArray(body.functions) && body.functions.length > 0) ||
    body.tool_choice != null
  );
}

/**
 * OpenAI chat/completions rejects gpt-5.4 + reasoning_effort + tools.
 * Deepgram BYO proxy forwards agent think requests here.
 */
export function sanitizeOpenAiChatCompletionsBody(
  body: ChatCompletionsBody,
  model: string,
): ChatCompletionsBody {
  const sanitized: ChatCompletionsBody = { ...body, model };

  if (!isReasoningModel(model)) {
    return sanitized;
  }

  delete sanitized.temperature;

  const effort =
    (typeof sanitized.reasoning_effort === "string"
      ? sanitized.reasoning_effort
      : undefined) ??
    (typeof sanitized.reasoning_mode === "string"
      ? sanitized.reasoning_mode
      : undefined);

  delete sanitized.reasoning_mode;

  if (hasFunctionTools(sanitized)) {
    sanitized.reasoning_effort = "none";
  } else if (effort) {
    sanitized.reasoning_effort = effort;
  }

  return sanitized;
}
