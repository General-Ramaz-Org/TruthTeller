import { authConfig } from "@/lib/auth/session";
import { serviceStatus } from "@/lib/veritas/factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which evidence sources are configured. Exposes booleans only — never keys. */
export function GET() {
  const auth = authConfig();
  return Response.json({ ...serviceStatus(), auth: { enabled: auth.enabled, requireLogin: auth.requireLogin } });
}
