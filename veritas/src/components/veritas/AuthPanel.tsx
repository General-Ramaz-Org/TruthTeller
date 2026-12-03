"use client";

import { Loader2, MailCheck } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type AuthUser, authPost } from "@/lib/client/useAuth";

type Mode = "signin" | "register" | "verify" | "forgot" | "reset";

const TITLE: Record<Mode, string> = {
  signin: "Sign in to Veritas",
  register: "Create your account",
  verify: "Check your email",
  forgot: "Reset your password",
  reset: "Choose a new password",
};

const SUBTITLE: Record<Mode, string> = {
  signin: "Use the email and password for your Veritas account.",
  register: "You'll get a verification code by email.",
  verify: "Enter the verification code we sent you.",
  forgot: "We'll email you a code to reset it.",
  reset: "Enter the code from your email and a new password.",
};

function Field({
  label,
  type = "text",
  value,
  onChange,
  autoComplete,
  inputMode,
  autoFocus,
  hint,
}: {
  label: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  inputMode?: "email" | "numeric" | "text";
  autoFocus?: boolean;
  hint?: string;
}) {
  const id = `auth-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm text-muted">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        autoComplete={autoComplete}
        inputMode={inputMode}
        autoFocus={autoFocus}
        required
        onChange={(e) => onChange(e.target.value)}
        className="h-11 w-full rounded-lg border border-rule bg-ink/60 px-3 text-[15px] text-fg placeholder:text-faint focus:border-ice/50 focus:outline-none"
      />
      {hint && <p className="mt-1 text-xs text-faint">{hint}</p>}
    </div>
  );
}

/**
 * Sign in, create an account, verify email, and reset password, in one card.
 * All requests go to Veritas's own /api/auth routes, never to the account service directly.
 */
export function AuthPanel({ onSignedIn, initialMode = "signin", onCancel }: { onSignedIn: (u: AuthUser) => void; initialMode?: Mode; onCancel?: () => void }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const go = (m: Mode, message: string | null = null) => {
    setMode(m);
    setError(null);
    setNotice(message);
    setCode("");
    if (m !== "signin") setPassword("");
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "signin") {
        const r = await authPost<{ user: AuthUser }>("/api/auth/login", { email, password });
        setPassword("");
        onSignedIn(r.user);
      } else if (mode === "register") {
        const r = await authPost("/api/auth/register", { email, password });
        go("verify", r.message ?? "Account created. Check your email for a verification code.");
      } else if (mode === "verify") {
        const r = await authPost("/api/auth/verify-email", { email, code });
        go("signin", r.message ?? "Email verified. Sign in to continue.");
      } else if (mode === "forgot") {
        const r = await authPost("/api/auth/reset", { email });
        go("reset", r.message ?? "If that email has an account, a reset code is on its way.");
      } else {
        const r = await authPost("/api/auth/reset/confirm", { email, code, newPassword: password });
        go("signin", r.message ?? "Password updated. Sign in with your new password.");
      }
    } catch (err) {
      const e2 = err as Error & { code?: string };
      if (mode === "signin" && e2.code === "EMAIL_NOT_VERIFIED") {
        go("verify", "Your email isn't verified yet. Enter the code we sent you.");
      } else {
        setError(e2.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const action: Record<Mode, string> = {
    signin: "Sign in",
    register: "Create account",
    verify: "Verify email",
    forgot: "Send reset code",
    reset: "Update password",
  };

  return (
    <section aria-labelledby="auth-title" className="max-w-md rounded-2xl border border-rule bg-ink-2/80 p-6 sm:p-7">
      {mode === "verify" && <MailCheck className="mb-3 size-6 text-ice" aria-hidden />}
      <h2 id="auth-title" className="font-serif text-[28px] leading-tight text-fg">
        {TITLE[mode]}
      </h2>
      {!notice && <p className="mt-1.5 text-sm text-muted">{SUBTITLE[mode]}</p>}

      {notice && <p className="mt-4 rounded-lg border border-ice/25 bg-ice/[0.06] px-3 py-2 text-sm text-fg/90">{notice}</p>}

      <form onSubmit={submit} className="mt-5 space-y-4" noValidate={false}>
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" inputMode="email" autoFocus={mode === "signin" || mode === "register" || mode === "forgot"} />
        {(mode === "verify" || mode === "reset") && (
          <Field label={mode === "verify" ? "Verification code" : "Reset code"} value={code} onChange={setCode} autoComplete="one-time-code" inputMode="numeric" autoFocus />
        )}
        {(mode === "signin" || mode === "register" || mode === "reset") && (
          <Field
            label={mode === "reset" ? "New password" : "Password"}
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            hint={mode === "signin" ? undefined : "At least 8 characters."}
          />
        )}

        {error && (
          <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-lg border border-false/30 bg-false/[0.06] px-3 py-2 text-sm text-fg/90 focus:outline-none">
            {error}
          </p>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}
          {action[mode]}
        </Button>
      </form>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        {mode === "signin" && (
          <>
            <button type="button" className="text-ice hover:underline" onClick={() => go("register")}>
              Create an account
            </button>
            <button type="button" className="text-muted hover:text-fg" onClick={() => go("forgot")}>
              Forgot password?
            </button>
          </>
        )}
        {mode !== "signin" && (
          <button type="button" className="text-ice hover:underline" onClick={() => go("signin")}>
            Back to sign in
          </button>
        )}
        {onCancel && (
          <button type="button" className="text-muted hover:text-fg" onClick={onCancel}>
            Not now
          </button>
        )}
      </div>
    </section>
  );
}
