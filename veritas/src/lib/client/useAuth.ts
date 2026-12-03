"use client";

import { useCallback, useEffect, useState } from "react";

export interface AuthUser {
  email: string;
  type: string | null;
}

export interface AuthState {
  loading: boolean;
  /** False when the server has no account service configured (sign-in hidden). */
  enabled: boolean;
  requireLogin: boolean;
  user: AuthUser | null;
}

/** Who's signed in, according to Veritas's server (which asks the account service). */
export function useAuth() {
  const [state, setState] = useState<AuthState>({ loading: true, enabled: false, requireLogin: false, user: null });

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/auth/me", { cache: "no-store" });
      const b = await r.json();
      setState({ loading: false, enabled: Boolean(b.authEnabled), requireLogin: Boolean(b.requireLogin), user: b.user ?? null });
    } catch {
      // Can't reach our own server: keep whatever we knew, stop the spinner.
      setState((s) => ({ ...s, loading: false }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signedIn = useCallback((user: AuthUser) => setState((s) => ({ ...s, user })), []);

  const signOut = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      setState((s) => ({ ...s, user: null }));
    }
  }, []);

  return { auth: state, refresh, signedIn, signOut };
}

/** POST JSON to one of our /api/auth routes; returns the parsed body or throws with the server's message. */
export async function authPost<T = Record<string, unknown>>(path: string, body: unknown): Promise<T & { message?: string; code?: string }> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw Object.assign(new Error("Couldn't reach the Veritas server. Check that it's running."), { code: "NETWORK" });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || "Something went wrong. Try again."), { code: data.code });
  return data;
}
