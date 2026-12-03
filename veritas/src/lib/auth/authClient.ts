/**
 * Server-side client for the account service (FastAPI template app).
 *
 * The service keeps users signed in with its own cookie. Veritas never sends
 * the browser to the service directly: our server calls it, captures that
 * cookie, and keeps it inside Veritas's own httpOnly session cookie
 * (see session.ts). This avoids cross-site cookie and CORS problems and keeps
 * the service's address and app name on the server.
 *
 * Endpoints used (all form-encoded, as the service expects):
 *   POST /register          email, password, app_name
 *   POST /verify_email      email, code, app_name
 *   POST /login             email, password, app_name   → sets the service's session cookie
 *   GET  /me                (cookie)                     → { email, type, … }
 *   POST /logout            (cookie)
 *   POST /reset_password    email
 *   POST /confirm_reset_password  email, code, new_password
 */

export interface AuthUser {
  email: string;
  /** Account type/role reported by the service (e.g. "user", "admin"), if any. */
  type: string | null;
}

export interface AuthClientOptions {
  baseUrl: string;
  /** The app this Veritas deployment is registered as on the service (optional). */
  appName?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class AuthError extends Error {
  constructor(
    public status: number,
    message: string,
    /** "UNVERIFIED" when the service says the email hasn't been verified yet. */
    public kind: "UNVERIFIED" | "INVALID" | "UNAVAILABLE" | "OTHER" = "OTHER",
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** Turn the service's error body ({detail: "…"} or FastAPI's validation list) into one readable sentence. */
export function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "detail" in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === "string" && d.trim()) return d.trim();
    if (Array.isArray(d)) {
      const parts = d
        .map((e) => {
          const o = e as { loc?: unknown[]; msg?: string };
          const field = Array.isArray(o.loc) ? String(o.loc[o.loc.length - 1] ?? "") : "";
          return o.msg ? (field && field !== "body" ? `${field.replace(/_/g, " ")}: ${o.msg}` : o.msg) : "";
        })
        .filter(Boolean);
      if (parts.length) return parts.join("; ");
    }
  }
  if (body && typeof body === "object" && "message" in body && typeof (body as { message: unknown }).message === "string") {
    return (body as { message: string }).message;
  }
  return fallback;
}

/** "name=value" pairs from Set-Cookie headers, ready to send back as a Cookie header. */
export function cookiePairs(res: Response): string {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  const list = typeof h.getSetCookie === "function" ? h.getSetCookie() : splitSetCookie(res.headers.get("set-cookie"));
  return list
    .map((c) => c.split(";")[0].trim())
    .filter((p) => p.includes("=") && !/=\s*$/.test(p) && !/^(deleted|null)$/i.test(p.split("=")[1] ?? ""))
    .join("; ");
}

/** Fallback for runtimes without Headers.getSetCookie(): split a combined header on cookie boundaries. */
function splitSetCookie(v: string | null): string[] {
  if (!v) return [];
  return v.split(/,(?=\s*[A-Za-z0-9_\-]+=)/).map((s) => s.trim());
}

export class AuthClient {
  private base: string;
  private timeoutMs: number;
  private fetchImpl: typeof fetch;

  constructor(private opts: AuthClientOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private form(fields: Record<string, string | undefined>): URLSearchParams {
    const f = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== "") f.set(k, v);
    return f;
  }

  private async call(path: string, init: RequestInit & { cookie?: string } = {}): Promise<{ res: Response; body: unknown }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    const headers: Record<string, string> = { accept: "application/json" };
    if (init.body instanceof URLSearchParams) headers["content-type"] = "application/x-www-form-urlencoded";
    if (init.cookie) headers.cookie = init.cookie;
    try {
      const res = await this.fetchImpl(`${this.base}${path}`, { ...init, headers, signal: ctrl.signal, redirect: "manual" });
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { message: text.slice(0, 200) };
      }
      return { res, body };
    } catch (err) {
      throw new AuthError(503, ctrl.signal.aborted ? "The account service didn't respond in time. Try again." : "Couldn't reach the account service. Try again.", "UNAVAILABLE");
    } finally {
      clearTimeout(timer);
    }
  }

  private fail(res: Response, body: unknown, fallback: string): never {
    const msg = errorMessage(body, fallback);
    let kind: AuthError["kind"] = "OTHER";
    if (/verif/i.test(msg)) kind = "UNVERIFIED";
    else if (res.status === 401 || res.status === 403 || /invalid|incorrect|wrong/i.test(msg)) kind = "INVALID";
    else if (res.status >= 500) kind = "UNAVAILABLE";
    throw new AuthError(res.status >= 500 ? 502 : res.status, res.status >= 500 ? "The account service had a problem. Try again in a moment." : msg, kind);
  }

  async register(email: string, password: string): Promise<{ message: string }> {
    const { res, body } = await this.call("/register", { method: "POST", body: this.form({ email, password, app_name: this.opts.appName }) });
    if (!res.ok) this.fail(res, body, "Couldn't create the account.");
    return { message: errorMessage(body, "Account created. Check your email for a verification code.") };
  }

  async verifyEmail(email: string, code: string): Promise<{ message: string }> {
    const { res, body } = await this.call("/verify_email", { method: "POST", body: this.form({ email, code, app_name: this.opts.appName }) });
    if (!res.ok) this.fail(res, body, "That code didn't work.");
    return { message: errorMessage(body, "Email verified.") };
  }

  /** Returns the service's session cookie ("name=value; …") to store in Veritas's own session. */
  async login(email: string, password: string): Promise<{ serviceCookie: string; user: AuthUser }> {
    const { res, body } = await this.call("/login", { method: "POST", body: this.form({ email, password, app_name: this.opts.appName }) });
    if (!res.ok) this.fail(res, body, "Couldn't sign in.");
    const serviceCookie = cookiePairs(res);
    if (!serviceCookie) throw new AuthError(502, "The account service signed you in but didn't return a session. Contact the app owner.", "UNAVAILABLE");
    const user = (await this.me(serviceCookie)) ?? { email, type: null };
    return { serviceCookie, user };
  }

  /** The signed-in user for a service cookie, or null if the session is no longer valid. */
  async me(serviceCookie: string): Promise<AuthUser | null> {
    if (!serviceCookie) return null;
    const { res, body } = await this.call("/me", { method: "GET", cookie: serviceCookie });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) this.fail(res, body, "Couldn't check your session.");
    const o = (body ?? {}) as Record<string, unknown>;
    const email = typeof o.email === "string" ? o.email : typeof o.username === "string" ? o.username : null;
    if (!email) return null;
    const type = typeof o.type === "string" ? o.type : typeof o.user_type === "string" ? o.user_type : typeof o.role === "string" ? o.role : null;
    return { email, type };
  }

  async logout(serviceCookie: string): Promise<void> {
    if (!serviceCookie) return;
    try {
      await this.call("/logout", { method: "POST", cookie: serviceCookie });
    } catch {
      /* signing out locally still works if the service is unreachable */
    }
  }

  async requestPasswordReset(email: string): Promise<{ message: string }> {
    const { res, body } = await this.call("/reset_password", { method: "POST", body: this.form({ email }) });
    if (!res.ok) this.fail(res, body, "Couldn't start the password reset.");
    return { message: errorMessage(body, "If that email has an account, a reset code is on its way.") };
  }

  async confirmPasswordReset(email: string, code: string, newPassword: string): Promise<{ message: string }> {
    const { res, body } = await this.call("/confirm_reset_password", { method: "POST", body: this.form({ email, code, new_password: newPassword }) });
    if (!res.ok) this.fail(res, body, "Couldn't reset the password.");
    return { message: errorMessage(body, "Password updated. You can sign in now.") };
  }
}
