"use client";

import type { VerificationEvent, VerificationReport } from "@/lib/veritas/types";

/**
 * One call to /api/verify, reading its stream of events. Used by debate mode,
 * which runs several checks at once (the main page's useVerification runs one).
 */
export async function streamVerify(
  input: string,
  opts: { context?: string; live?: boolean; signal?: AbortSignal; onEvent?: (e: VerificationEvent) => void } = {},
): Promise<{ report: VerificationReport | null; error: { code: string; message: string } | null }> {
  let res: Response;
  try {
    res = await fetch("/api/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input, context: opts.context, live: opts.live, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      signal: opts.signal,
    });
  } catch {
    return { report: null, error: { code: "NETWORK", message: "Couldn't reach the Veritas server." } };
  }
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    return { report: null, error: { code: body.code ?? `HTTP_${res.status}`, message: body.message ?? `Request failed (${res.status}).` } };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let report: VerificationReport | null = null;
  let error: { code: string; message: string } | null = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const evt = JSON.parse(line) as VerificationEvent;
        if (evt.type === "result") report = evt.report;
        if (evt.type === "error") error = { code: evt.code, message: evt.message };
        opts.onEvent?.(evt);
      }
    }
  } catch {
    if (!report) error = { code: "STREAM_ENDED", message: "The connection closed before a verdict arrived." };
  }
  if (!report && !error) error = { code: "STREAM_ENDED", message: "The connection closed before a verdict arrived." };
  return { report, error };
}
