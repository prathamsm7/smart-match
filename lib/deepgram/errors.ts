export function describeDeepgramError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  if (err && typeof err === "object") {
    const o = err as Record<string, unknown>;
    if (typeof o.message === "string" && o.message.trim()) return o.message;
    if (typeof o.description === "string" && o.description.trim()) {
      return o.description;
    }
    if (typeof o.error === "string" && o.error.trim()) return o.error;
  }
  return "Unknown connection error";
}
