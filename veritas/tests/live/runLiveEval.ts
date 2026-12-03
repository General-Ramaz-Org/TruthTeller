/**
 * LIVE evaluation — makes real OpenRouter + search API calls (costs credits).
 *   npm run eval:live
 * Reports correct verdicts, incorrect verdicts (the dangerous kind) and
 * abstentions separately. A handful of cases is NOT evidence of general accuracy.
 */
import { verifyText } from "../../src/lib/veritas/engine";
import { createEngineDeps, serviceStatus } from "../../src/lib/veritas/factory";
import { liveCases } from "./expected";
import type { Rating } from "../../src/lib/veritas/types";

try {
  process.loadEnvFile(".env.local");
} catch {
  /* fall back to the existing environment */
}

const TIMEZONE = process.env.VERITAS_EVAL_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

async function main() {
  const deps = createEngineDeps();
  if (!deps) {
    console.error("OPENROUTER_API_KEY is not set — live evaluation needs real credentials (see .env.example).");
    process.exit(1);
  }
  const status = serviceStatus();
  console.log(`Providers: LLM=${status.llm.smartModel}/${status.llm.fastModel} web=${status.webSearch ?? "none"} wikipedia=${status.wikipedia} factcheck=${status.factCheck}`);
  // Fresh caches so every case is actually re-verified.
  deps.resultCache = undefined;
  deps.searchCache = undefined;

  const cases = liveCases(new Date(), TIMEZONE);
  const tally = { correct: 0, leaned: 0, uncertain: 0, incorrect: 0 };
  const SIDE: Partial<Record<Rating, number>> = { TRUE: 1, LIKELY_TRUE: 1, UNCERTAIN: 0, LIKELY_FALSE: -1, FALSE: -1 };

  for (const c of cases) {
    const t0 = Date.now();
    const expected = Array.isArray(c.expect) ? c.expect : [c.expect];
    try {
      const report = await verifyText(c.input, deps, { timezone: TIMEZONE });
      const r = report.claims[0];
      const reasonOk = !c.reason || c.reason.includes(r.reasonCode);
      const flagOk = !c.flag || r.flags.some((f) => f.kind === c.flag);
      let outcome: keyof typeof tally;
      if (expected.includes(r.rating) && reasonOk && flagOk) outcome = "correct";
      else if (!reasonOk || !flagOk) outcome = "incorrect";
      else {
        // Same side of the spectrum but less certain than expected (e.g. Likely true for a True fact).
        const want = SIDE[expected[0]];
        const got = SIDE[r.rating];
        if (want !== undefined && got !== undefined && want !== 0 && got === want) outcome = "leaned";
        else if (r.rating === "UNCERTAIN") outcome = "uncertain";
        else outcome = "incorrect";
      }
      tally[outcome]++;
      const mark = { correct: "✔", leaned: "≈", uncertain: "–", incorrect: "✖" }[outcome];
      const shown = `${r.rating}${r.rating === "NOT_CHECKABLE" || r.rating === "COULD_NOT_CHECK" ? "/" + r.reasonCode : ""}${r.flags.length ? "+" + r.flags.map((f) => f.kind).join("+") : ""}`;
      const notes = [
        !reasonOk ? `wrong reason: ${r.reasonCode}, expected ${c.reason!.join(" or ")}` : "",
        !flagOk ? `missing flag: ${c.flag}` : "",
        outcome !== "correct" ? `basis (${r.ratingBasis}): ${r.ratingNote}` : "",
        outcome === "incorrect" && r.gateNote ? `gate: ${r.gateNote}` : "",
      ].filter(Boolean);
      console.log(
        `${mark} [${shown} · ${r.ratingBasis} · ${r.domain} · ${(r.checkPath ?? []).join(">") || "no search"}] expected ${expected.join(" or ")}${c.flag ? "+" + c.flag : ""}  ${((Date.now() - t0) / 1000).toFixed(1)}s  "${c.input}"` +
          notes.map((n) => `\n    ↳ ${n}`).join(""),
      );
    } catch (err) {
      tally.incorrect++;
      console.log(`✖ ERROR "${c.input}": ${(err as Error).message}`);
    }
  }

  const n = cases.length;
  console.log(`\n${n} cases · ${tally.correct} correct · ${tally.leaned} leaned the right way (Likely instead of proven) · ${tally.uncertain} uncertain · ${tally.incorrect} incorrect`);
  console.log("✔ exact  ≈ right side, less certain  – uncertain  ✖ wrong side, wrong reason or missing flag");
  console.log("Note: this is a small smoke-test set; it does not establish real-world accuracy.");
  process.exit(tally.incorrect > 0 ? 1 : 0);
}

main();
