import type { ActiveAutomationPolicy } from "../automation";
import type { keyDto, pairDto } from "../store";

export type ConnectionKey = ReturnType<typeof keyDto> & {
  binding: ActiveAutomationPolicy | null;
};
export type ConnectionPairing = ReturnType<typeof pairDto> & {
  binding?: ActiveAutomationPolicy | null;
};
type Envelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };

export class ConnectionError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

/** Browser management requests never send or persist an automation credential. */
export async function connectionRequest<T>(
  path: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers:
      data === undefined ? undefined : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = (await response.json()) as Envelope<T>;
  if (!response.ok || !result.ok) {
    throw new ConnectionError(result.ok ? "REQUEST_FAILED" : result.error.code);
  }
  return result.data;
}

export const connectionPanel =
  "rounded-2xl border border-border/60 bg-card p-5 shadow-sm sm:p-6";
export const connectionButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border/70 px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50";
export const connectionPrimaryButton = `${connectionButton} bg-primary text-primary-foreground hover:bg-primary/90`;
export const connectionInput =
  "min-h-11 w-full rounded-xl border border-border/70 bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
