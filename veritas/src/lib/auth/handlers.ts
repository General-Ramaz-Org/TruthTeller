import { rateLimit } from "../server/rateLimit";
import { AuthError, type AuthClient } from "./authClient";
import { authClientFor, authConfig, type AuthConfig, currentUser, decodeSession, encodeSession, forgetSession, readCookie, SESSION_COOKIE, sessionCookieHeader } from "./session";

/**
 * Request handlers for /api/auth/*. Plain (Request) => Response functions so
 * they can be unit-tested without Next.js; the route files just call them.
 * Passwords are only forwarded to the account service, never stored or logged.
 */

interface Deps {
  cfg: AuthConfig;
  client: AuthClient;
}

function deps(): Deps {
  const cfg = authConfig();
  return { cfg, client: authClientFor(cfg) };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

function clientKey(req: Request) {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

async function readBody(req: Request): Promise<Record<string, unknown> | Response> {
  try {
    const raw = await req.text();
    if (raw.length > 4000) return json({ code: "INPUT_INVALID", message: "Request too large." }, 413);
    const b = JSON.parse(raw || "{}");
    return b && typeof b === "object" ? b : json({ code: "INPUT_INVALID", message: "Body must be a JSON object." }, 400);
  } catch {
    return json({ code: "INPUT_INVALID", message: "Body must be JSON." }, 400);
  }
}

function field(b: Record<string, unknown>, name: string, max = 200): string {
  const v = b[name];
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function fromError(err: unknown): Response {
  if (err instanceof AuthError) {
    return json({ code: err.kind === "UNVERIFIED" ? "EMAIL_NOT_VERIFIED" : err.kind === "UNAVAILABLE" ? "AUTH_UNAVAILABLE" : "AUTH_FAILED", message: err.message }, err.status >= 400 && err.status < 600 ? err.status : 400);
  }
  console.error("[veritas-auth] unexpected error", err instanceof Error ? err.message : err);
  return json({ code: "AUTH_FAILED", message: "Something went wrong. Try again." }, 500);
}

/** Shared guard: auth configured, not rate limited (stricter than fact-checking, to slow password guessing). */
function guard(req: Request, d: Deps): Response | null {
  if (!d.cfg.enabled) return json({ code: "AUTH_DISABLED", message: "Sign-in isn't set up on this server." }, 404);
  const rl = rateLimit(`auth:${clientKey(req)}`, Number(process.env.VERITAS_AUTH_RATE_LIMIT_PER_MIN) || 10, 60_000);
  if (!rl.ok) return json({ code: "RATE_LIMITED", message: `Too many attempts. Try again in ${rl.retryAfterSec}s.` }, 429, { "retry-after": String(rl.retryAfterSec) });
  return null;
}

function needEmail(email: string): Response | null {
  return EMAIL.test(email) ? null : json({ code: "INPUT_INVALID", message: "Enter a valid email address." }, 400);
}

// ── Handlers ────────────────────────────────────────────────────────────

export async function handleMe(req: Request, d: Deps = deps()): Promise<Response> {
  if (!d.cfg.enabled) return json({ authEnabled: false, requireLogin: false, user: null });
  try {
    const user = await currentUser(req, d.client);
    // An expired session cookie is cleared so the browser stops sending it.
    const clear = !user && readCookie(req, SESSION_COOKIE) ? { "set-cookie": sessionCookieHeader(null) } : undefined;
    return json({ authEnabled: true, requireLogin: d.cfg.requireLogin, user }, 200, clear);
  } catch (err) {
    return fromError(err);
  }
}

export async function handleRegister(req: Request, d: Deps = deps()): Promise<Response> {
  const blocked = guard(req, d);
  if (blocked) return blocked;
  const b = await readBody(req);
  if (b instanceof Response) return b;
  const email = field(b, "email", 254).toLowerCase();
  const password = typeof b.password === "string" ? b.password.slice(0, 200) : "";
  const bad = needEmail(email) ?? (password.length >= 8 ? null : json({ code: "INPUT_INVALID", message: "Use a password with at least 8 characters." }, 400));
  if (bad) return bad;
  try {
    const r = await d.client.register(email, password);
    return json({ ok: true, next: "VERIFY", message: r.message });
  } catch (err) {
    return fromError(err);
  }
}

export async function handleVerifyEmail(req: Request, d: Deps = deps()): Promise<Response> {
  const blocked = guard(req, d);
  if (blocked) return blocked;
  const b = await readBody(req);
  if (b instanceof Response) return b;
  const email = field(b, "email", 254).toLowerCase();
  const code = field(b, "code", 32);
  const bad = needEmail(email) ?? (code ? null : json({ code: "INPUT_INVALID", message: "Enter the code from your email." }, 400));
  if (bad) return bad;
  try {
    const r = await d.client.verifyEmail(email, code);
    return json({ ok: true, next: "LOGIN", message: r.message });
  } catch (err) {
    return fromError(err);
  }
}

export async function handleLogin(req: Request, d: Deps = deps()): Promise<Response> {
  const blocked = guard(req, d);
  if (blocked) return blocked;
  const b = await readBody(req);
  if (b instanceof Response) return b;
  const email = field(b, "email", 254).toLowerCase();
  const password = typeof b.password === "string" ? b.password.slice(0, 200) : "";
  const bad = needEmail(email) ?? (password ? null : json({ code: "INPUT_INVALID", message: "Enter your password." }, 400));
  if (bad) return bad;
  try {
    const { serviceCookie, user } = await d.client.login(email, password);
    return json({ ok: true, user }, 200, { "set-cookie": sessionCookieHeader(encodeSession({ c: serviceCookie, e: user.email })) });
  } catch (err) {
    return fromError(err);
  }
}

export async function handleLogout(req: Request, d: Deps = deps()): Promise<Response> {
  const s = decodeSession(readCookie(req, SESSION_COOKIE));
  if (s && d.cfg.enabled) {
    forgetSession(s.c);
    await d.client.logout(s.c);
  }
  return json({ ok: true }, 200, { "set-cookie": sessionCookieHeader(null) });
}

export async function handleResetRequest(req: Request, d: Deps = deps()): Promise<Response> {
  const blocked = guard(req, d);
  if (blocked) return blocked;
  const b = await readBody(req);
  if (b instanceof Response) return b;
  const email = field(b, "email", 254).toLowerCase();
  const bad = needEmail(email);
  if (bad) return bad;
  try {
    const r = await d.client.requestPasswordReset(email);
    return json({ ok: true, next: "RESET_CONFIRM", message: r.message });
  } catch (err) {
    return fromError(err);
  }
}

export async function handleResetConfirm(req: Request, d: Deps = deps()): Promise<Response> {
  const blocked = guard(req, d);
  if (blocked) return blocked;
  const b = await readBody(req);
  if (b instanceof Response) return b;
  const email = field(b, "email", 254).toLowerCase();
  const code = field(b, "code", 32);
  const newPassword = typeof b.newPassword === "string" ? b.newPassword.slice(0, 200) : "";
  const bad =
    needEmail(email) ??
    (code ? null : json({ code: "INPUT_INVALID", message: "Enter the code from your email." }, 400)) ??
    (newPassword.length >= 8 ? null : json({ code: "INPUT_INVALID", message: "Use a password with at least 8 characters." }, 400));
  if (bad) return bad;
  try {
    const r = await d.client.confirmPasswordReset(email, code, newPassword);
    return json({ ok: true, next: "LOGIN", message: r.message });
  } catch (err) {
    return fromError(err);
  }
}

/**
 * For other API routes: returns a 401 Response when sign-in is required and the
 * request has no valid session, otherwise null (proceed).
 */
export async function requireSignIn(req: Request, d: Deps = deps()): Promise<Response | null> {
  if (!d.cfg.requireLogin) return null;
  try {
    const user = await currentUser(req, d.client);
    if (user) return null;
    return json({ code: "AUTH_REQUIRED", message: "Sign in to verify claims." }, 401);
  } catch (err) {
    // If the account service is down, fail closed: don't hand out free API usage.
    return fromError(err);
  }
}
