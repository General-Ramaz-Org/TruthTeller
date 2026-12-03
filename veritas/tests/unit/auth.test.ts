/**
 * Sign-in: the account-service client, the session cookie, and the /api/auth handlers.
 * The account service is simulated; nothing here touches the network.
 */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { AuthClient, AuthError, cookiePairs, errorMessage } from "../../src/lib/auth/authClient";
import { handleLogin, handleLogout, handleMe, handleRegister, handleResetConfirm, handleVerifyEmail, requireSignIn } from "../../src/lib/auth/handlers";
import { authConfig, clearConfirmedCache, decodeSession, encodeSession, readCookie, SESSION_COOKIE, sessionCookieHeader } from "../../src/lib/auth/session";

const BASE = "https://auth.example.test";

interface Call {
  url: string;
  method: string;
  form: Record<string, string>;
  cookie: string | null;
}

/** A tiny fake of the FastAPI account service. */
function fakeService(opts: { verified?: boolean; down?: boolean; slow?: boolean } = {}) {
  const calls: Call[] = [];
  const users = new Map<string, { password: string; verified: boolean }>([["ada@example.com", { password: "correct horse", verified: opts.verified ?? true }]]);
  const sessions = new Set<string>(["session=valid-token"]);
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (opts.slow) await new Promise((_, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
    if (opts.down) return new Response("Internal Server Error", { status: 500 });
    const path = new URL(url).pathname;
    const form = Object.fromEntries(new URLSearchParams(String(init.body ?? "")));
    const cookie = (init.headers as Record<string, string>)?.cookie ?? null;
    calls.push({ url, method: String(init.method), form, cookie });
    const j = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
    switch (path) {
      case "/register":
        if (users.has(form.email)) return j({ detail: "Email already registered" }, 400);
        users.set(form.email, { password: form.password, verified: false });
        return j({ message: "Registered. Check your email for a verification code." });
      case "/verify_email":
        if (form.code !== "123456") return j({ detail: "Invalid verification code" }, 400);
        users.get(form.email)!.verified = true;
        return j({ message: "Email verified" });
      case "/login": {
        const u = users.get(form.email);
        if (!u || u.password !== form.password) return j({ detail: "Invalid email or password" }, 401);
        if (!u.verified) return j({ detail: "Please verify your email before logging in" }, 403);
        const h = new Headers({ "content-type": "application/json" });
        h.append("set-cookie", "session=valid-token; Path=/; HttpOnly; SameSite=Lax");
        return new Response(JSON.stringify({ message: "Logged in" }), { status: 200, headers: h });
      }
      case "/me":
        return cookie && sessions.has(cookie) ? j({ email: "ada@example.com", type: "user" }) : j({ detail: "Not authenticated" }, 401);
      case "/logout":
        return j({ message: "Logged out" });
      case "/confirm_reset_password":
        return form.code === "999999" ? j({ message: "Password updated" }) : j({ detail: [{ loc: ["body", "code"], msg: "Invalid code" }] }, 422);
      default:
        return j({ detail: "Not Found" }, 404);
    }
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const cfg = { enabled: true, requireLogin: true, baseUrl: BASE, appName: "veritas" };
const depsFor = (svc: ReturnType<typeof fakeService>, over: Partial<typeof cfg> = {}) => ({
  cfg: { ...cfg, ...over },
  client: new AuthClient({ baseUrl: BASE, appName: over.appName === undefined ? cfg.appName : over.appName, fetchImpl: svc.fetchImpl, timeoutMs: 200 }),
});

let ip = 0;
const req = (path: string, body?: unknown, cookie?: string) =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${++ip % 250}`, ...(cookie ? { cookie } : {}) },
  });

const setCookieOf = (res: Response) => res.headers.get("set-cookie") ?? "";
const sessionFrom = (res: Response) => setCookieOf(res).split(";")[0];

beforeEach(() => clearConfirmedCache());

describe("account service client", () => {
  it("sends form-encoded fields with the app name", async () => {
    const svc = fakeService();
    await new AuthClient({ baseUrl: BASE + "/", appName: "veritas", fetchImpl: svc.fetchImpl }).register("new@example.com", "longpassword");
    assert.equal(svc.calls[0].url, `${BASE}/register`);
    assert.deepEqual(svc.calls[0].form, { email: "new@example.com", password: "longpassword", app_name: "veritas" });
  });

  it("leaves out app_name when none is configured", async () => {
    const svc = fakeService();
    await new AuthClient({ baseUrl: BASE, fetchImpl: svc.fetchImpl }).register("new@example.com", "longpassword");
    assert.ok(!("app_name" in svc.calls[0].form));
  });

  it("login captures the service's session cookie and asks /me who it is", async () => {
    const svc = fakeService();
    const r = await new AuthClient({ baseUrl: BASE, fetchImpl: svc.fetchImpl }).login("ada@example.com", "correct horse");
    assert.equal(r.serviceCookie, "session=valid-token");
    assert.deepEqual(r.user, { email: "ada@example.com", type: "user" });
    assert.equal(svc.calls[1].cookie, "session=valid-token");
  });

  it("classifies errors: unverified email, wrong password, service down, timeout", async () => {
    const c = (o: Parameters<typeof fakeService>[0]) => new AuthClient({ baseUrl: BASE, fetchImpl: fakeService(o).fetchImpl, timeoutMs: 50 });
    await assert.rejects(c({ verified: false }).login("ada@example.com", "correct horse"), (e: AuthError) => e.kind === "UNVERIFIED");
    await assert.rejects(c({}).login("ada@example.com", "nope"), (e: AuthError) => e.kind === "INVALID" && e.status === 401);
    await assert.rejects(c({ down: true }).login("ada@example.com", "x"), (e: AuthError) => e.kind === "UNAVAILABLE" && !/Internal Server Error/.test(e.message));
    await assert.rejects(c({ slow: true }).login("ada@example.com", "x"), (e: AuthError) => e.kind === "UNAVAILABLE" && /in time/.test(e.message));
  });

  it("returns null for an expired session", async () => {
    assert.equal(await new AuthClient({ baseUrl: BASE, fetchImpl: fakeService().fetchImpl }).me("session=expired"), null);
  });

  it("reads FastAPI's error formats", () => {
    assert.equal(errorMessage({ detail: "Nope" }, "x"), "Nope");
    assert.equal(errorMessage({ detail: [{ loc: ["body", "new_password"], msg: "too short" }] }, "x"), "new password: too short");
    assert.equal(errorMessage(null, "fallback"), "fallback");
  });

  it("extracts cookie pairs and ignores cleared cookies", () => {
    const h = new Headers();
    h.append("set-cookie", "a=1; Path=/; HttpOnly");
    h.append("set-cookie", "b=; Max-Age=0");
    h.append("set-cookie", "c=3; Secure");
    assert.equal(cookiePairs(new Response(null, { headers: h })), "a=1; c=3");
  });
});

describe("session cookie and config", () => {
  it("round-trips the session and rejects junk", () => {
    const v = encodeSession({ c: "session=abc", e: "ada@example.com" });
    assert.deepEqual(decodeSession(v), { c: "session=abc", e: "ada@example.com" });
    assert.equal(decodeSession("not-base64-json"), null);
    assert.equal(decodeSession(undefined), null);
  });

  it("sets a protected cookie and clears it on sign-out", () => {
    const on = sessionCookieHeader("xyz", true);
    for (const attr of ["HttpOnly", "SameSite=Lax", "Secure", "Path=/", "Max-Age=604800"]) assert.ok(on.includes(attr), attr);
    assert.ok(sessionCookieHeader(null, false).includes("Max-Age=0"));
  });

  it("reads one cookie out of many", () => {
    assert.equal(readCookie(new Request("http://x", { headers: { cookie: `a=1; ${SESSION_COOKIE}=abc; b=2` } }), SESSION_COOKIE), "abc");
  });

  it("is off without a URL, requires https, and requires sign-in by default", () => {
    assert.equal(authConfig({}).enabled, false);
    assert.equal(authConfig({ VERITAS_AUTH_URL: "http://evil.example.com" }).enabled, false);
    assert.equal(authConfig({ VERITAS_AUTH_URL: "http://localhost:8000" }).enabled, true);
    const on = authConfig({ VERITAS_AUTH_URL: BASE, VERITAS_AUTH_APP_NAME: " veritas " });
    assert.deepEqual([on.enabled, on.requireLogin, on.appName], [true, true, "veritas"]);
    assert.equal(authConfig({ VERITAS_AUTH_URL: BASE, VERITAS_REQUIRE_LOGIN: "false" }).requireLogin, false);
  });
});

describe("/api/auth handlers", () => {
  it("full flow: register → verify → sign in → who am I → sign out", async () => {
    const svc = fakeService();
    const d = depsFor(svc);

    const reg = await handleRegister(req("/api/auth/register", { email: "New@Example.com", password: "longpassword" }), d);
    assert.equal(reg.status, 200);
    assert.equal((await reg.json()).next, "VERIFY");

    const bad = await handleVerifyEmail(req("/api/auth/verify-email", { email: "new@example.com", code: "000000" }), d);
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).message, /Invalid verification code/);
    assert.equal((await handleVerifyEmail(req("/api/auth/verify-email", { email: "new@example.com", code: "123456" }), d)).status, 200);

    const login = await handleLogin(req("/api/auth/login", { email: "ada@example.com", password: "correct horse" }), d);
    assert.equal(login.status, 200);
    assert.match(setCookieOf(login), /HttpOnly/);
    const cookie = sessionFrom(login);
    assert.ok(!cookie.includes("valid-token"), "service token is wrapped, not exposed as-is in the cookie name");

    const me = await (await handleMe(req("/api/auth/me", undefined, cookie), d)).json();
    assert.deepEqual(me, { authEnabled: true, requireLogin: true, user: { email: "ada@example.com", type: "user" } });

    const out = await handleLogout(req("/api/auth/logout", {}, cookie), d);
    assert.match(setCookieOf(out), /Max-Age=0/);
    assert.ok(svc.calls.some((c) => c.url.endsWith("/logout") && c.cookie === "session=valid-token"));
  });

  it("tells the user to verify their email when the service says so", async () => {
    const r = await handleLogin(req("/api/auth/login", { email: "ada@example.com", password: "correct horse" }), depsFor(fakeService({ verified: false })));
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, "EMAIL_NOT_VERIFIED");
  });

  it("validates input before calling the service", async () => {
    const svc = fakeService();
    const d = depsFor(svc);
    assert.equal((await handleRegister(req("/x", { email: "not-an-email", password: "longpassword" }), d)).status, 400);
    assert.equal((await handleRegister(req("/x", { email: "a@b.co", password: "short" }), d)).status, 400);
    assert.equal((await handleResetConfirm(req("/x", { email: "a@b.co", code: "", newPassword: "longpassword" }), d)).status, 400);
    assert.equal(svc.calls.length, 0);
  });

  it("shows the service's field errors in plain words", async () => {
    const r = await handleResetConfirm(req("/x", { email: "ada@example.com", code: "111111", newPassword: "longpassword" }), depsFor(fakeService()));
    assert.match((await r.json()).message, /code: Invalid code/);
  });

  it("clears an expired session cookie", async () => {
    const stale = `${SESSION_COOKIE}=${encodeSession({ c: "session=expired", e: "ada@example.com" })}`;
    const r = await handleMe(req("/api/auth/me", undefined, stale), depsFor(fakeService()));
    assert.equal((await r.json()).user, null);
    assert.match(setCookieOf(r), /Max-Age=0/);
  });

  it("does nothing when sign-in isn't configured", async () => {
    const d = depsFor(fakeService(), { enabled: false, requireLogin: false });
    assert.deepEqual(await (await handleMe(req("/api/auth/me"), d)).json(), { authEnabled: false, requireLogin: false, user: null });
    assert.equal((await handleLogin(req("/x", { email: "a@b.co", password: "x" }), d)).status, 404);
  });

  it("slows down repeated attempts from one address", async () => {
    const d = depsFor(fakeService());
    const same = () => new Request("http://localhost/api/auth/login", { method: "POST", body: JSON.stringify({ email: "ada@example.com", password: "nope" }), headers: { "x-forwarded-for": "10.9.9.9" } });
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await handleLogin(same(), d)).status;
    assert.equal(last, 429);
  });
});

describe("sign-in gate on fact-checking", () => {
  it("blocks signed-out requests when sign-in is required", async () => {
    const r = await requireSignIn(req("/api/verify", {}), depsFor(fakeService()));
    assert.equal(r?.status, 401);
    assert.equal((await r!.json()).code, "AUTH_REQUIRED");
  });

  it("lets signed-in requests through, checking the service only once per couple of minutes", async () => {
    const svc = fakeService();
    const cookie = `${SESSION_COOKIE}=${encodeSession({ c: "session=valid-token", e: "ada@example.com" })}`;
    assert.equal(await requireSignIn(req("/api/verify", {}, cookie), depsFor(svc)), null);
    assert.equal(await requireSignIn(req("/api/verify", {}, cookie), depsFor(svc)), null);
    assert.equal(svc.calls.filter((c) => c.url.endsWith("/me")).length, 1);
  });

  it("is open when sign-in isn't required", async () => {
    assert.equal(await requireSignIn(req("/api/verify", {}), depsFor(fakeService(), { requireLogin: false })), null);
  });

  it("fails closed if the account service is down", async () => {
    const cookie = `${SESSION_COOKIE}=${encodeSession({ c: "session=valid-token", e: "ada@example.com" })}`;
    const r = await requireSignIn(req("/api/verify", {}, cookie), depsFor(fakeService({ down: true })));
    assert.equal(r?.status, 502);
  });
});
