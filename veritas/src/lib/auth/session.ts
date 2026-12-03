import { TTLCache } from "../veritas/cache";
import { fnv1a } from "../veritas/util";
import { AuthClient, type AuthUser } from "./authClient";

/**
 * Sign-in configuration (server-side only).
 *   VERITAS_AUTH_URL        the account service, e.g. https://fastapi-template-app-….ondigitalocean.app
 *   VERITAS_AUTH_APP_NAME   the app name Veritas is registered under on that service (optional)
 *   VERITAS_REQUIRE_LOGIN   "false" to let signed-out visitors use Veritas (default: true when auth is on)
 * With no VERITAS_AUTH_URL, sign-in is off and Veritas works as before.
 */
export interface AuthConfig {
  enabled: boolean;
  requireLogin: boolean;
  baseUrl: string;
  appName: string | undefined;
}

export function authConfig(env: Record<string, string | undefined> = process.env): AuthConfig {
  const baseUrl = (env.VERITAS_AUTH_URL ?? "").trim();
  let enabled = false;
  try {
    const u = new URL(baseUrl);
    enabled = u.protocol === "https:" || (u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname));
  } catch {
    enabled = false;
  }
  return {
    enabled,
    requireLogin: enabled && (env.VERITAS_REQUIRE_LOGIN ?? "true").trim().toLowerCase() !== "false",
    baseUrl,
    appName: (env.VERITAS_AUTH_APP_NAME ?? "").trim() || undefined,
  };
}

export function authClientFor(cfg: AuthConfig, fetchImpl?: typeof fetch): AuthClient {
  return new AuthClient({ baseUrl: cfg.baseUrl, appName: cfg.appName, fetchImpl });
}

// ── Veritas's own session cookie ─────────────────────────────────────────
export const SESSION_COOKIE = "veritas_session";
const SESSION_DAYS = 7;

interface SessionData {
  /** The account service's cookie ("name=value; …"). */
  c: string;
  /** Email, for display only — the service is always asked who this really is. */
  e: string;
}

export function encodeSession(d: SessionData): string {
  return Buffer.from(JSON.stringify(d), "utf8").toString("base64url");
}

export function decodeSession(v: string | undefined): SessionData | null {
  if (!v) return null;
  try {
    const d = JSON.parse(Buffer.from(v, "base64url").toString("utf8"));
    return typeof d?.c === "string" && d.c && typeof d?.e === "string" ? d : null;
  } catch {
    return null;
  }
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** httpOnly so page scripts can't read it; Secure in production; Lax so it rides along on same-site requests only. */
export function sessionCookieHeader(value: string | null, secure = process.env.NODE_ENV === "production"): string {
  const attrs = [`${SESSION_COOKIE}=${value ?? ""}`, "Path=/", "HttpOnly", "SameSite=Lax", value ? `Max-Age=${SESSION_DAYS * 86400}` : "Max-Age=0"];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

// Confirmed sessions are cached briefly so each fact-check doesn't wait on the account service.
const g = globalThis as unknown as { __veritasAuthCache?: TTLCache<AuthUser> };
const confirmed = (g.__veritasAuthCache ??= new TTLCache<AuthUser>(2000));
const CONFIRM_TTL_MS = 2 * 60 * 1000;

export function forgetSession(serviceCookie: string) {
  confirmed.delete(fnv1a(serviceCookie));
}

/** The signed-in user for this request, confirmed with the account service (cached for 2 minutes). */
export async function currentUser(req: Request, client: AuthClient): Promise<AuthUser | null> {
  const s = decodeSession(readCookie(req, SESSION_COOKIE));
  if (!s) return null;
  const key = fnv1a(s.c);
  const hit = confirmed.get(key);
  if (hit) return hit;
  const user = await client.me(s.c);
  if (user) confirmed.set(key, user, CONFIRM_TTL_MS);
  return user;
}

export function clearConfirmedCache() {
  confirmed.clear();
}
