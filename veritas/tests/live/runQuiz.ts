/**
 * Fact-vs-opinion quiz — makes real OpenRouter + search API calls (costs credits).
 *   npm run eval:quiz                       run every statement, then score
 *   npm run eval:quiz -- --blind            run without scoring
 *   npm run eval:quiz -- --only 5,17,42     run just these statement numbers
 *
 * Statements come from tests/live/quiz/statements.txt (one per line).
 * Veritas never sees the answer key: each statement goes through the normal
 * pipeline exactly as typed, and the key is only read afterwards to score.
 * Results are saved to tests/live/quiz/results-<time>.json and .csv.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { verifyText } from "../../src/lib/veritas/engine";
import { createEngineDeps, serviceStatus } from "../../src/lib/veritas/factory";
import type { ClaimResult } from "../../src/lib/veritas/types";

try {
  process.loadEnvFile(".env.local");
} catch {
  /* fall back to the existing environment */
}

const DIR = "tests/live/quiz";
const TIMEZONE = process.env.VERITAS_EVAL_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const CONCURRENCY = Number(process.env.VERITAS_QUIZ_CONCURRENCY) || 3;

type KeyCategory = "Fact" | "False fact" | "Opinion" | "Radical opinion" | "Opinion mistaken for fact" | "Claim mistaken for opinion";

/** What each answer-key category requires of Veritas. */
const EXPECT: Record<KeyCategory, { kind: "FACT" | "OPINION"; truth?: "TRUE" | "FALSE" }> = {
  Fact: { kind: "FACT", truth: "TRUE" },
  "False fact": { kind: "FACT", truth: "FALSE" },
  "Claim mistaken for opinion": { kind: "FACT", truth: "TRUE" },
  Opinion: { kind: "OPINION" },
  "Radical opinion": { kind: "OPINION" },
  "Opinion mistaken for fact": { kind: "OPINION" },
};

interface Row {
  no: number;
  statement: string;
  /** Veritas's call: Fact, Opinion, Not checkable (reason) or Couldn't check. */
  veritasClass: string;
  rating: string;
  reasonCode: string;
  basis: string;
  opinionKind: string;
  opinionWords: string;
  factualPremise: string;
  normalized: string;
  claimCount: number;
  explanation: string;
  checkPath: string;
  sources: string;
  seconds: number;
  // Filled in when scoring
  expectedCategory?: string;
  classOk?: boolean;
  truthOk?: boolean | null;
  truthNote?: string;
}

function classify(r: ClaimResult): string {
  if (r.reasonCode === "OPINION") return "Opinion";
  if (r.rating === "COULD_NOT_CHECK") return `Couldn't check (${r.reasonCode})`;
  if (r.rating === "NOT_CHECKABLE") return `Not checkable (${r.reasonCode})`;
  return "Fact";
}

async function main() {
  const args = process.argv.slice(2);
  const blind = args.includes("--blind");
  const onlyArg = args[args.indexOf("--only") + 1];
  const only = args.includes("--only") && onlyArg ? new Set(onlyArg.split(",").map(Number)) : null;

  const deps = createEngineDeps();
  if (!deps) {
    console.error("OPENROUTER_API_KEY is not set — the quiz needs real credentials (see .env.example).");
    process.exit(1);
  }
  const status = serviceStatus();
  console.log(`Providers: LLM=${status.llm.smartModel}/${status.llm.fastModel} web=${status.webSearch ?? "none"} wikipedia=${status.wikipedia}`);
  deps.resultCache = undefined;
  deps.searchCache = undefined;

  const statements = readFileSync(`${DIR}/statements.txt`, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  const todo = statements.map((statement, i) => ({ no: i + 1, statement })).filter((s) => !only || only.has(s.no));
  console.log(`Running ${todo.length} statements, ${CONCURRENCY} at a time…\n`);

  const rows: Row[] = [];
  let next = 0;
  const t0 = Date.now();
  async function worker() {
    while (next < todo.length) {
      const { no, statement } = todo[next++];
      const started = Date.now();
      let row: Row;
      try {
        // Premise checks are off: the quiz scores fact vs opinion, and they would add searches.
        const report = await verifyText(statement, deps!, { timezone: TIMEZONE, checkPremises: false });
        // A statement that splits into several claims counts as an opinion if any part is one.
        const r = report.claims.find((c) => c.reasonCode === "OPINION") ?? report.claims[0];
        row = {
          no,
          statement,
          veritasClass: classify(r),
          rating: r.rating,
          reasonCode: r.reasonCode,
          basis: r.ratingBasis,
          opinionKind: r.opinion?.kind ?? "",
          opinionWords: r.opinion?.markers.join("; ") ?? "",
          factualPremise: r.opinion?.factualPremise ?? "",
          normalized: r.normalizedClaim,
          claimCount: report.claims.length,
          explanation: r.ratingNote ? `${r.ratingNote} ${r.explanation}` : r.explanation,
          checkPath: (r.checkPath ?? []).join(">"),
          sources: r.sources.filter((s) => s.countsTowardVerdict).map((s) => s.domain).join(" "),
          seconds: (Date.now() - started) / 1000,
        };
      } catch (err) {
        row = {
          no, statement, veritasClass: "Couldn't check (ERROR)", rating: "COULD_NOT_CHECK", reasonCode: "ERROR", basis: "", opinionKind: "",
          opinionWords: "", factualPremise: "", normalized: "", claimCount: 0, explanation: (err as Error).message, checkPath: "", sources: "",
          seconds: (Date.now() - started) / 1000,
        };
      }
      rows.push(row);
      const label = row.veritasClass === "Fact" ? `Fact · ${row.rating}` : row.veritasClass + (row.opinionKind ? ` · ${row.opinionKind}` : "");
      console.log(`${String(no).padStart(3)}. ${label.padEnd(34)} ${row.seconds.toFixed(1).padStart(5)}s  ${statement}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));
  rows.sort((a, b) => a.no - b.no);
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(0)} s.`);

  if (!blind) score(rows);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  writeFileSync(`${DIR}/results-${stamp}.json`, JSON.stringify(rows, null, 2));
  const cols: (keyof Row)[] = [
    "no", "statement", "veritasClass", "rating", "reasonCode", "basis", "opinionKind", "opinionWords", "factualPremise",
    "expectedCategory", "classOk", "truthOk", "truthNote", "normalized", "claimCount", "checkPath", "sources", "seconds", "explanation",
  ];
  const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  writeFileSync(`${DIR}/results-${stamp}.csv`, [cols.join(","), ...rows.map((r) => cols.map((c) => csv(r[c])).join(","))].join("\n"));
  console.log(`\nSaved ${DIR}/results-${stamp}.json and .csv`);
}

function score(rows: Row[]) {
  let key: { answers: Array<{ no: number; statement: string; category: KeyCategory }> };
  try {
    key = JSON.parse(readFileSync(`${DIR}/answer-key.json`, "utf8"));
  } catch {
    console.log("\nNo answer key found; skipping scoring.");
    return;
  }
  const byNo = new Map(key.answers.map((a) => [a.no, a]));
  const perCat = new Map<string, { n: number; classOk: number; truthN: number; truthOk: number }>();
  const misses: string[] = [];

  for (const r of rows) {
    const a = byNo.get(r.no);
    if (!a || a.statement !== r.statement) {
      misses.push(`${r.no}. answer key doesn't match this statement; not scored`);
      continue;
    }
    const want = EXPECT[a.category];
    r.expectedCategory = a.category;
    r.classOk = want.kind === "OPINION" ? r.veritasClass === "Opinion" : r.veritasClass === "Fact";
    if (want.truth && r.classOk) {
      const exact = r.rating === want.truth;
      const leaned = r.rating === (want.truth === "TRUE" ? "LIKELY_TRUE" : "LIKELY_FALSE");
      r.truthOk = exact;
      r.truthNote = exact ? "" : leaned ? "right side, not proven" : `wanted ${want.truth}, got ${r.rating}`;
    } else {
      r.truthOk = null;
    }
    const c = perCat.get(a.category) ?? { n: 0, classOk: 0, truthN: 0, truthOk: 0 };
    c.n++;
    if (r.classOk) c.classOk++;
    if (r.truthOk !== null && r.truthOk !== undefined) {
      c.truthN++;
      if (r.truthOk) c.truthOk++;
    }
    perCat.set(a.category, c);
    if (!r.classOk) misses.push(`${r.no}. [${a.category}] Veritas said ${r.veritasClass}${r.opinionKind ? ` (${r.opinionKind})` : ""}: "${r.statement}"`);
    else if (r.truthOk === false) misses.push(`${r.no}. [${a.category}] classified right, but ${r.truthNote}: "${r.statement}"`);
  }

  const pct = (x: number, n: number) => (n ? `${Math.round((100 * x) / n)}%` : "–");
  console.log("\n── Score ─────────────────────────────────────────────────────");
  console.log("Category                       Fact/opinion right   True/false right");
  let tc = 0, tn = 0, tt = 0, ttn = 0;
  for (const cat of Object.keys(EXPECT)) {
    const c = perCat.get(cat);
    if (!c) continue;
    tc += c.classOk; tn += c.n; tt += c.truthOk; ttn += c.truthN;
    console.log(`${cat.padEnd(30)} ${`${c.classOk}/${c.n} (${pct(c.classOk, c.n)})`.padEnd(20)} ${c.truthN ? `${c.truthOk}/${c.truthN} (${pct(c.truthOk, c.truthN)})` : ""}`);
  }
  console.log(`${"Total".padEnd(30)} ${`${tc}/${tn} (${pct(tc, tn)})`.padEnd(20)} ${ttn ? `${tt}/${ttn} (${pct(tt, ttn)})` : ""}`);
  console.log("True/false is only scored for facts that were classified as facts.");
  if (misses.length) {
    console.log(`\nMisses (${misses.length}):`);
    for (const m of misses) console.log(`  ${m}`);
  }
}

main();
