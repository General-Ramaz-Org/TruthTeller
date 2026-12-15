/**
 * Speed benchmark — makes real OpenRouter + search API calls (costs credits).
 *   npm run eval:speed                 run tests/live/speed/statements.txt
 *   npm run eval:speed -- --repeat 2   run each statement twice (caches stay off)
 *
 * Statements run ONE AT A TIME so each timing is a real wait, not shared with
 * other checks. Every AI call and search call is timed from the outside, so the
 * engine itself is unchanged. Three moments are measured per statement:
 *   first answer  — claims identified (Fact / Opinion is known)
 *   first verdict — the first result card is ready
 *   done          — every result, including fact checks inside opinions
 * Results are saved to tests/live/speed/results-<time>.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { verifyText } from "../../src/lib/veritas/engine";
import { createEngineDeps, serviceStatus } from "../../src/lib/veritas/factory";
import type { LlmClient, StructuredCall } from "../../src/lib/veritas/llm";
import type { SearchProvider } from "../../src/lib/veritas/providers/webSearchProvider";

try {
  process.loadEnvFile(".env.local");
} catch {
  /* fall back to the existing environment */
}

const DIR = "tests/live/speed";
const TIMEZONE = process.env.VERITAS_EVAL_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

interface CallLog {
  kind: "ai" | "search";
  /** AI: the tool name (record_claims = extraction, record_assessment = evidence judging). Search: provider name. */
  what: string;
  /** AI: fast or smart model; search: the query. */
  detail: string;
  model?: string;
  startMs: number;
  ms: number;
  /** AI: size of the structured answer in characters (output length drives AI time). */
  outChars?: number;
  ok: boolean;
}

interface Row {
  statement: string;
  firstAnswerMs: number | null;
  firstVerdictMs: number | null;
  doneMs: number;
  results: Array<{ claim: string; rating: string; reason: string; checkPath: string; premiseOf?: string }>;
  aiMs: number;
  searchMs: number;
  calls: CallLog[];
}

let log: CallLog[] = [];
let t0 = 0;

function timedLlm(inner: LlmClient): LlmClient {
  return {
    name: inner.name,
    async callStructured<T>(call: StructuredCall<T>) {
      const start = Date.now();
      try {
        const r = await inner.callStructured(call);
        log.push({ kind: "ai", what: call.tool.name, detail: call.tier, model: r.model, startMs: start - t0, ms: Date.now() - start, outChars: JSON.stringify(r.data).length, ok: true });
        return r;
      } catch (err) {
        log.push({ kind: "ai", what: call.tool.name, detail: call.tier, startMs: start - t0, ms: Date.now() - start, ok: false });
        throw err;
      }
    },
  };
}

function timedProvider(inner: SearchProvider): SearchProvider {
  return {
    name: inner.name,
    role: inner.role,
    async search(query, opts) {
      const start = Date.now();
      try {
        const r = await inner.search(query, opts);
        log.push({ kind: "search", what: inner.name, detail: query, startMs: start - t0, ms: Date.now() - start, ok: true });
        return r;
      } catch (err) {
        log.push({ kind: "search", what: inner.name, detail: query, startMs: start - t0, ms: Date.now() - start, ok: false });
        throw err;
      }
    },
  };
}

/** Wall-clock time covered by a set of intervals (parallel calls count once). */
function covered(calls: CallLog[]): number {
  const iv = calls.map((c) => [c.startMs, c.startMs + c.ms]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = -Infinity;
  for (const [s, e] of iv) {
    if (s > end) {
      total += e - s;
      end = e;
    } else if (e > end) {
      total += e - end;
      end = e;
    }
  }
  return total;
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const sec = (ms: number | null) => (ms == null || Number.isNaN(ms) ? "  –  " : `${(ms / 1000).toFixed(1).padStart(5)}s`);

async function main() {
  const args = process.argv.slice(2);
  const repeat = args.includes("--repeat") ? Math.max(1, Number(args[args.indexOf("--repeat") + 1]) || 1) : 1;

  const base = createEngineDeps();
  if (!base) {
    console.error("OPENROUTER_API_KEY is not set — the benchmark needs real credentials (see .env.example).");
    process.exitCode = 1;
    return;
  }
  const deps = { ...base, llm: timedLlm(base.llm), providers: base.providers.map(timedProvider), resultCache: undefined, searchCache: undefined };
  const status = serviceStatus();
  console.log(`Providers: LLM=${status.llm.smartModel}/${status.llm.fastModel} web=${status.webSearch ?? "none"} wikipedia=${status.wikipedia}`);

  const statements = readFileSync(`${DIR}/statements.txt`, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  const todo = Array.from({ length: repeat }, () => statements).flat();
  console.log(`Running ${todo.length} statements one at a time (caches off)…\n`);
  console.log("first answer  first verdict   done   AI busy  search busy  statement");

  const rows: Row[] = [];
  for (const statement of todo) {
    log = [];
    t0 = Date.now();
    let firstAnswerMs: number | null = null;
    let firstVerdictMs: number | null = null;
    const report = await verifyText(statement, deps, {
      timezone: TIMEZONE,
      onEvent: (e) => {
        if (e.type === "claims" && firstAnswerMs == null) firstAnswerMs = Date.now() - t0;
        if (e.type === "claim_result" && firstVerdictMs == null) firstVerdictMs = Date.now() - t0;
      },
    }).catch((err: Error) => {
      console.log(`  ERROR ${err.message}`);
      return null;
    });
    const doneMs = Date.now() - t0;
    const calls = [...log].sort((a, b) => a.startMs - b.startMs);
    const row: Row = {
      statement,
      firstAnswerMs,
      firstVerdictMs,
      doneMs,
      results: (report?.claims ?? []).map((c) => ({ claim: c.normalizedClaim, rating: c.rating, reason: c.reasonCode, checkPath: (c.checkPath ?? []).join(">"), premiseOf: c.premiseOf })),
      aiMs: covered(calls.filter((c) => c.kind === "ai")),
      searchMs: covered(calls.filter((c) => c.kind === "search")),
      calls,
    };
    rows.push(row);
    const verdicts = row.results.map((r) => (r.reason === "OPINION" ? "Opinion" : r.rating)).join(" + ");
    console.log(`${sec(firstAnswerMs)}        ${sec(firstVerdictMs)}     ${sec(doneMs)}  ${sec(row.aiMs)}   ${sec(row.searchMs)}     ${statement}  → ${verdicts}`);
    for (const c of calls) {
      const label = c.kind === "ai" ? `AI ${c.what} (${c.detail}${c.model ? `, ${c.model.split("/").pop()}` : ""}, ${c.outChars ?? "?"} chars out)` : `search ${c.what}: "${c.detail.slice(0, 60)}"`;
      console.log(`      @${sec(c.startMs)} +${sec(c.ms)}  ${c.ok ? "" : "FAILED "}${label}`);
    }
  }

  // ── Summary ──
  const facts = rows.filter((r) => r.results.some((x) => x.reason !== "OPINION" && x.rating !== "NOT_CHECKABLE"));
  const line = (name: string, xs: number[]) => console.log(`${name.padEnd(34)} median ${sec(pct(xs, 50))}   p90 ${sec(pct(xs, 90))}`);
  console.log("\n── Summary ─────────────────────────────────────────────────");
  line("First answer (Fact/Opinion known)", rows.map((r) => r.firstAnswerMs ?? NaN).filter(Number.isFinite));
  line("First verdict, all statements", rows.map((r) => r.firstVerdictMs ?? NaN).filter(Number.isFinite));
  line("Done, statements with a fact", facts.map((r) => r.doneMs));
  line("Done, all statements", rows.map((r) => r.doneMs));

  const all = rows.flatMap((r) => r.calls);
  const byWhat = new Map<string, number[]>();
  for (const c of all) {
    const k = c.kind === "ai" ? `AI ${c.what} (${c.detail})` : `search ${c.what}`;
    byWhat.set(k, [...(byWhat.get(k) ?? []), c.ms]);
  }
  console.log("\nPer call type                       calls   median    p90    total");
  for (const [k, xs] of [...byWhat].sort((a, b) => b[1].reduce((x, y) => x + y, 0) - a[1].reduce((x, y) => x + y, 0))) {
    console.log(`${k.padEnd(34)} ${String(xs.length).padStart(5)}  ${sec(pct(xs, 50))} ${sec(pct(xs, 90))}  ${sec(xs.reduce((a, b) => a + b, 0))}`);
  }
  const escalated = rows.flatMap((r) => r.results).filter((x) => x.checkPath.includes(">")).length;
  console.log(`\nChecks that escalated to a deeper search: ${escalated}`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  writeFileSync(`${DIR}/results-${stamp}.json`, JSON.stringify({ ranAt: new Date().toISOString(), models: status.llm, rows }, null, 2));
  console.log(`\nSaved ${DIR}/results-${stamp}.json`);
}

main();
