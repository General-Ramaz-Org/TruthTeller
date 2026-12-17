/**
 * Fact-vs-opinion quiz — makes real OpenRouter + search API calls (costs credits).
 *   npm run eval:quiz                       run every statement, then score
 *   npm run eval:quiz -- --blind            run without scoring
 *   npm run eval:quiz -- --only 5,17,42     run just these statement numbers
 *   npm run eval:quiz -- --set quiz2        run another quiz (tests/live/quiz2)
 *
 * Statements come from tests/live/<set>/statements.txt (one per line).
 * Veritas never sees the answer key: each statement goes through the normal
 * pipeline exactly as typed, and the key is only read afterwards to score.
 * (The one setting read beforehand is whether to check facts inside opinions.)
 * Results are saved to tests/live/<set>/results-<time>.json and .csv.
 *
 * Answer keys come in two forms. Quiz 1 gives each statement a category.
 * Later quizzes give an "expect" per statement:
 *   { type: "FACT", truth: ["FALSE", "LIKELY_FALSE"] }      a fact, with accepted ratings
 *   { type: "OPINION" }                                      an opinion with nothing factual in it
 *   { type: "OPINION_WITH_FACT", premise: ["TRUE", ...] }    an opinion whose factual reason gets that rating
 *   { type: "SPLIT", fact: ["TRUE", ...] }                   a fact card plus an opinion card
 * The first accepted rating is the exact answer; the others are "right side, not proven".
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

const SET = (() => {
  const i = process.argv.indexOf("--set");
  const name = i > -1 ? process.argv[i + 1] : "quiz";
  if (!name || !/^[\w-]+$/.test(name)) throw new Error("--set takes a folder name under tests/live, e.g. quiz2");
  return name;
})();
const DIR = `tests/live/${SET}`;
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

type Expect =
  | { type: "FACT"; truth: string[] }
  | { type: "OPINION" }
  | { type: "OPINION_WITH_FACT"; premise: string[] }
  | { type: "SPLIT"; fact: string[] };

interface ClaimSummary {
  class: string;
  rating: string;
  reason: string;
  claim: string;
  premise?: string;
  premiseRating?: string;
  premiseOf?: string;
}

interface Row {
  no: number;
  /** Every card Veritas produced for this statement. */
  claims: ClaimSummary[];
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
  expected?: string;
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

  let checkPremises = false;
  try {
    checkPremises = Boolean(JSON.parse(readFileSync(`${DIR}/answer-key.json`, "utf8")).checkPremises);
  } catch {
    /* no key: leave premise checks off */
  }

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
        // Quiz 1 scores fact vs opinion only, so facts inside opinions aren't checked (saves searches).
        const report = await verifyText(statement, deps!, { timezone: TIMEZONE, checkPremises });
        // A statement that splits into several claims counts as an opinion if any part is one.
        const r = report.claims.find((c) => c.reasonCode === "OPINION") ?? report.claims[0];
        row = {
          no,
          claims: report.claims.map((c) => ({
            class: classify(c),
            rating: c.rating,
            reason: c.reasonCode,
            claim: c.normalizedClaim,
            premise: c.opinion?.factualPremise ?? undefined,
            premiseRating: c.opinion?.premiseCheck?.rating,
            premiseOf: c.premiseOf,
          })),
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
          // For opinions and other unrated results the rating note IS the explanation's first sentence; don't print it twice.
          explanation: r.ratingNote && !r.explanation.startsWith(r.ratingNote) ? `${r.ratingNote} ${r.explanation}` : r.explanation,
          checkPath: (r.checkPath ?? []).join(">"),
          sources: r.sources.filter((s) => s.countsTowardVerdict).map((s) => s.domain).join(" "),
          seconds: (Date.now() - started) / 1000,
        };
      } catch (err) {
        row = {
          no, claims: [], statement, veritasClass: "Couldn't check (ERROR)", rating: "COULD_NOT_CHECK", reasonCode: "ERROR", basis: "", opinionKind: "",
          opinionWords: "", factualPremise: "", normalized: "", claimCount: 0, explanation: (err as Error).message, checkPath: "", sources: "",
          seconds: (Date.now() - started) / 1000,
        };
      }
      rows.push(row);
      const label = row.claims.length
        ? row.claims
            .filter((c) => !c.premiseOf)
            .map((c) => (c.class === "Fact" ? `Fact ${c.rating}` : c.class === "Opinion" ? `Opinion${c.premiseRating ? ` (fact: ${c.premiseRating})` : ""}` : c.class))
            .join(" + ")
        : row.veritasClass;
      console.log(`${String(no).padStart(3)}. ${label.padEnd(40)} ${row.seconds.toFixed(1).padStart(5)}s  ${statement}`);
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
    "expectedCategory", "expected", "classOk", "truthOk", "truthNote", "normalized", "claimCount", "checkPath", "sources", "seconds", "explanation",
  ];
  const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const cell = (r: Row, c: keyof Row) => csv(c === "claims" ? JSON.stringify(r.claims) : r[c]);
  writeFileSync(`${DIR}/results-${stamp}.csv`, [[...cols, "claims"].join(","), ...rows.map((r) => [...cols, "claims" as const].map((c) => cell(r, c)).join(","))].join("\n"));
  console.log(`\nSaved ${DIR}/results-${stamp}.json and .csv`);
}

/** Grade one statement against a v2 "expect". Returns [classification right, verdict right or null, note]. */
function grade(r: Row, e: Expect): [boolean, boolean | null, string] {
  const main = r.claims.filter((c) => !c.premiseOf);
  const facts = main.filter((c) => c.class === "Fact");
  const opinions = main.filter((c) => c.class === "Opinion");
  const judge = (rating: string | undefined, ok: string[]): [boolean, string] => {
    if (!rating) return [false, "no verdict"];
    if (rating === ok[0]) return [true, ""];
    if (ok.includes(rating)) return [true, `right side, not proven (${rating})`];
    return [false, `wanted ${ok[0]}, got ${rating}`];
  };
  switch (e.type) {
    case "FACT": {
      if (opinions.length || facts.length !== main.length || !facts.length) return [false, null, `wanted a fact, got ${main.map((c) => c.class).join(" + ") || "nothing"}`];
      const [ok, note] = judge(facts[0].rating, e.truth);
      return [true, ok, note];
    }
    case "OPINION": {
      if (!opinions.length || facts.length) return [false, null, `wanted an opinion only, got ${main.map((c) => c.class).join(" + ")}`];
      const extra = opinions.find((o) => o.premiseRating && o.premiseRating !== "NOT_CHECKABLE");
      return [true, null, extra ? `also checked a factual part that isn't there: "${extra.premise}"` : ""];
    }
    case "OPINION_WITH_FACT": {
      if (!opinions.length) return [false, null, `wanted an opinion, got ${main.map((c) => c.class).join(" + ")}`];
      const withFact = opinions.find((o) => o.premise);
      if (!withFact) return [true, false, "didn't find the factual reason"];
      const [ok, note] = judge(withFact.premiseRating, e.premise);
      return [true, ok, `${note}${note ? "; " : ""}factual part read as "${withFact.premise}"`];
    }
    case "SPLIT": {
      if (!opinions.length || !facts.length) return [false, null, `wanted a fact + an opinion, got ${main.map((c) => c.class).join(" + ")}`];
      const [ok, note] = judge(facts[0].rating, e.fact);
      return [true, ok, note];
    }
  }
}

function score(rows: Row[]) {
  let key: { answers: Array<{ no: number; statement: string; category: string; expect?: Expect }> };
  try {
    key = JSON.parse(readFileSync(`${DIR}/answer-key.json`, "utf8"));
  } catch {
    console.log("\nNo answer key found; skipping scoring.");
    return;
  }
  const byNo = new Map(key.answers.map((a) => [a.no, a]));
  const perCat = new Map<string, { n: number; classOk: number; truthN: number; truthOk: number }>();
  const misses: string[] = [];
  const notes: string[] = [];

  for (const r of rows) {
    const a = byNo.get(r.no);
    if (!a || a.statement !== r.statement) {
      misses.push(`${r.no}. answer key doesn't match this statement; not scored`);
      continue;
    }
    r.expectedCategory = a.category;
    if (a.expect) {
      const [classOk, truthOk, note] = grade(r, a.expect);
      r.expected = JSON.stringify(a.expect);
      r.classOk = classOk;
      r.truthOk = truthOk;
      r.truthNote = note;
    } else {
    const want = EXPECT[a.category as KeyCategory];
    r.classOk = want.kind === "OPINION" ? r.veritasClass === "Opinion" : r.veritasClass === "Fact";
    if (want.truth && r.classOk) {
      const exact = r.rating === want.truth;
      const leaned = r.rating === (want.truth === "TRUE" ? "LIKELY_TRUE" : "LIKELY_FALSE");
      r.truthOk = exact;
      r.truthNote = exact ? "" : leaned ? "right side, not proven" : `wanted ${want.truth}, got ${r.rating}`;
    } else {
      r.truthOk = null;
    }
    }
    const c = perCat.get(a.category) ?? { n: 0, classOk: 0, truthN: 0, truthOk: 0 };
    c.n++;
    if (r.classOk) c.classOk++;
    if (r.truthOk !== null && r.truthOk !== undefined) {
      c.truthN++;
      if (r.truthOk) c.truthOk++;
    }
    perCat.set(a.category, c);
    if (a.expect) {
      if (!r.classOk) misses.push(`${r.no}. [${a.category}] ${r.truthNote}: "${r.statement}"`);
      else if (r.truthOk === false) misses.push(`${r.no}. [${a.category}] classified right, but ${r.truthNote}: "${r.statement}"`);
      else if (r.truthNote) notes.push(`${r.no}. [${a.category}] ${r.truthNote}: "${r.statement}"`);
    } else if (!r.classOk) misses.push(`${r.no}. [${a.category}] Veritas said ${r.veritasClass}${r.opinionKind ? ` (${r.opinionKind})` : ""}: "${r.statement}"`);
    else if (r.truthOk === false) misses.push(`${r.no}. [${a.category}] classified right, but ${r.truthNote}: "${r.statement}"`);
  }

  const pct = (x: number, n: number) => (n ? `${Math.round((100 * x) / n)}%` : "–");
  console.log("\n── Score ─────────────────────────────────────────────────────");
  console.log("Category                       Fact/opinion right   Verdict right");
  let tc = 0, tn = 0, tt = 0, ttn = 0;
  const order = [...new Set([...Object.keys(EXPECT), ...key.answers.map((a) => a.category)])];
  for (const cat of order) {
    const c = perCat.get(cat);
    if (!c) continue;
    tc += c.classOk; tn += c.n; tt += c.truthOk; ttn += c.truthN;
    console.log(`${cat.padEnd(30)} ${`${c.classOk}/${c.n} (${pct(c.classOk, c.n)})`.padEnd(20)} ${c.truthN ? `${c.truthOk}/${c.truthN} (${pct(c.truthOk, c.truthN)})` : ""}`);
  }
  console.log(`${"Total".padEnd(30)} ${`${tc}/${tn} (${pct(tc, tn)})`.padEnd(20)} ${ttn ? `${tt}/${ttn} (${pct(tt, ttn)})` : ""}`);
  console.log(
    key.answers.some((a) => a.expect)
      ? "Verdicts are only scored for statements that were classified right. \"Likely\" on the right side counts as right (listed under notes)."
      : "True/false is only scored for facts that were classified as facts, and only an exact True/False counts.",
  );
  if (misses.length) {
    console.log(`\nMisses (${misses.length}):`);
    for (const m of misses) console.log(`  ${m}`);
  }
  if (notes.length) {
    console.log(`\nRight, with a note (${notes.length}):`);
    for (const m of notes) console.log(`  ${m}`);
  }
}

main();
