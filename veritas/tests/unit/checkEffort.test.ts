/**
 * Difficulty-based search effort: where checks start, when they escalate,
 * and that difficulty never lowers the evidence bar. All APIs mocked.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { effortFor, evaluatorTier, nextLevel, startLevel } from "../../src/lib/veritas/checkEffort";
import { loadEngineConfig } from "../../src/lib/veritas/config";
import { verifyText } from "../../src/lib/veritas/engine";
import { TavilyProvider } from "../../src/lib/veritas/providers/webSearchProvider";
import { MockLlm, MockProvider, claimsOutput, collect, hit, judge, makeDeps, type ClaimSpec } from "../helpers";

const one = async (...args: Parameters<typeof verifyText>) => (await verifyText(...args)).claims[0];

describe("where a check starts", () => {
  it("maps difficulty and stakes to a starting level", () => {
    assert.equal(startLevel("EASY", "HIGH"), "QUICK");
    assert.equal(startLevel("STANDARD", "MEDIUM"), "STANDARD");
    assert.equal(startLevel("HARD", "HIGH"), "DEEP");
    assert.equal(startLevel("HARD", "MEDIUM"), "DEEP");
    assert.equal(startLevel("HARD", "LOW"), "STANDARD"); // hard trivia isn't worth a deep search
  });
  it("escalates one level at a time, never to DEEP for low stakes", () => {
    assert.equal(nextLevel("QUICK", "LOW"), "STANDARD");
    assert.equal(nextLevel("STANDARD", "LOW"), null);
    assert.equal(nextLevel("STANDARD", "HIGH"), "DEEP");
    assert.equal(nextLevel("DEEP", "HIGH"), null);
  });
  it("uses the stronger model only for high stakes and deep checks", () => {
    assert.equal(evaluatorTier("QUICK", "LOW"), "fast");
    assert.equal(evaluatorTier("STANDARD", "LOW"), "fast");
    assert.equal(evaluatorTier("STANDARD", "MEDIUM"), "fast");
    assert.equal(evaluatorTier("QUICK", "HIGH"), "smart");
    assert.equal(evaluatorTier("STANDARD", "HIGH"), "smart");
    assert.equal(evaluatorTier("DEEP", "MEDIUM"), "smart");
  });
  it("standard checks read fewer sources than before (speed), deep checks still read the most", () => {
    const cfg = loadEngineConfig();
    const s = effortFor("STANDARD", cfg);
    assert.equal(s.maxQueries, 2);
    assert.equal(s.maxSources, 6);
    assert.ok(effortFor("DEEP", cfg).maxSources > s.maxSources);
  });
  it("deep checks search more, and more thoroughly", () => {
    const cfg = loadEngineConfig();
    const q = effortFor("QUICK", cfg);
    const d = effortFor("DEEP", cfg);
    assert.equal(q.maxQueries, 1);
    assert.ok(d.maxQueries > cfg.maxQueriesPerClaim && d.resultsPerQuery > cfg.resultsPerQuery);
    assert.equal(d.searchDepth, "advanced");
  });
  it("Tavily receives search_depth", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ results: [] }));
    }) as unknown as typeof fetch;
    await new TavilyProvider({ apiKey: "k", timeoutMs: 500, fetchImpl }).search("q", { limit: 5, depth: "advanced" });
    assert.equal(body.search_depth, "advanced");
  });
});

const PARIS: ClaimSpec = { normalized_claim: "The capital of France is Paris.", difficulty: "EASY", search_queries: ["capital of France", "Paris France capital city"] };
const parisWeb = () =>
  new MockProvider("tavily", () => [
    hit("https://www.britannica.com/place/Paris", "Paris is the capital of France."),
    hit("https://en.wikipedia.org/wiki/Paris", "Paris is the capital and largest city of France."),
  ]);

describe("quick checks", () => {
  it("an easy claim gets one search and the fast model", async () => {
    const web = parisWeb();
    const llm = new MockLlm({
      record_claims: () => claimsOutput(PARIS),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "Paris is the capital", stance: "SUPPORTS" }]),
    });
    const r = await one("Paris is the capital of France", makeDeps(llm, [web]));
    assert.equal(r.verdict, "TRUE");
    assert.deepEqual(r.checkPath, ["QUICK"]);
    assert.equal(web.calls.length, 1);
    assert.equal(web.opts[0].limit, 4);
    assert.equal(llm.calls.find((c) => c.tool === "record_assessment")?.tier, "fast");
  });

  it("escalates to a standard check when the quick one falls short", async () => {
    // The quick search (first query only) finds one weak page; the standard check's extra query finds more.
    const web = new MockProvider("tavily", (q) =>
      q === "capital of France"
        ? [hit("https://some-blog.net/p", "I think Paris is the capital of France, says this blog.")]
        : [hit("https://www.britannica.com/place/Paris", "Paris is the capital of France.")],
    );
    const llm = new MockLlm({
      record_claims: () => claimsOutput(PARIS),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "Paris is the capital of France", stance: "SUPPORTS" }]),
    });
    const { events, onEvent } = collect();
    const r = await one("Paris is the capital of France", makeDeps(llm, [web]), { onEvent });
    assert.deepEqual(r.checkPath, ["QUICK", "STANDARD"]);
    assert.equal(r.verdict, "TRUE");
    assert.ok(events.some((e) => e.type === "stage" && /escalating to a standard check/.test(e.detail ?? "")));
    // Low stakes: both checks use the fast model.
    assert.deepEqual(llm.calls.filter((c) => c.tool === "record_assessment").map((c) => c.tier), ["fast", "fast"]);
    // Answer first, refine after: the quick check's result was shown, marked as refining, before the final one.
    const shown = events.filter((e) => e.type === "claim_result").map((e) => (e as { result: { refining?: boolean; verdict: string } }).result);
    assert.equal(shown.length, 2);
    assert.equal(shown[0].refining, true);
    assert.equal(shown[0].verdict, "UNVERIFIED");
    assert.equal(shown[1].refining, undefined);
    assert.equal(shown[1].verdict, "TRUE");
  });
});

const STAT: ClaimSpec = {
  normalized_claim: "There were 2.4 million southwest border encounters in fiscal year 2023.",
  domain: "GOVERNMENT_STATISTICS",
  stakes: "HIGH",
  difficulty: "HARD",
  search_queries: ["southwest border encounters fiscal year 2023"],
  authority_sources: ["U.S. Customs and Border Protection"],
};

describe("deep checks", () => {
  it("a hard high-stakes statistic starts deep: advanced search, more results, claim added as a query", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.cbp.gov/stats", "There were 2.4 million southwest border encounters in fiscal year 2023.")]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput(STAT),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.deepEqual(r.checkPath, ["DEEP"]);
    assert.ok(web.opts.every((o) => o.depth === "advanced"));
    assert.ok(web.opts[0].limit > 5);
    assert.ok(web.calls.includes(STAT.normalized_claim));
    assert.equal(llm.calls.find((c) => c.tool === "record_assessment")?.tier, "smart");
  });

  it("hard trivia stays at a standard check and never goes deep", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = new MockLlm({ record_claims: () => claimsOutput({ normalized_claim: "The 1987 county fair had 4,212 visitors.", stakes: "LOW", difficulty: "HARD" }) });
    const r = await one("fair claim", makeDeps(llm, [web]));
    assert.deepEqual(r.checkPath, ["STANDARD"]);
    assert.equal(r.verdict, "UNVERIFIED");
    assert.ok(web.opts.every((o) => o.depth === "basic"));
  });

  it("a standard high-stakes check escalates to deep when it finds nothing", async () => {
    const web = new MockProvider("tavily", (_q, o) => (o.depth === "advanced" ? [hit("https://www.cbp.gov/stats", "There were 2.4 million southwest border encounters in fiscal year 2023.")] : []));
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ ...STAT, difficulty: "STANDARD" }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.deepEqual(r.checkPath, ["STANDARD", "DEEP"]);
    assert.equal(r.verdict, "TRUE");
  });

  it("difficulty never lowers the bar: a deep check with only news still can't decide a high-stakes claim", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.reuters.com/a", "There were 2.4 million southwest border encounters in fiscal year 2023, officials said.")]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput(STAT),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.equal(r.verdict, "UNVERIFIED");
  });

  it("does not escalate on conflicting evidence", async () => {
    const web = new MockProvider("tavily", () => [
      hit("https://www.reuters.com/a", "Officials confirmed the bridge reopened on Monday."),
      hit("https://apnews.com/b", "The bridge remains closed, officials said on Monday."),
    ]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "The bridge reopened on Monday.", difficulty: "EASY" }),
      record_assessment: (c) =>
        judge(c.user, "TRUE", [
          { match: "bridge reopened", stance: "SUPPORTS" },
          { match: "remains closed", stance: "CONTRADICTS" },
        ]),
    });
    const r = await one("The bridge reopened on Monday", makeDeps(llm, [web]));
    assert.equal(r.reasonCode, "CONFLICTING_EVIDENCE");
    assert.deepEqual(r.checkPath, ["QUICK"]);
  });

  it("respects the time budget (live mode can ask for less)", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = new MockLlm({ record_claims: () => claimsOutput({ ...STAT, difficulty: "STANDARD" }) });
    const { events, onEvent } = collect();
    const r = await one("border claim", makeDeps(llm, [web]), { onEvent, timeBudgetMs: 1000 });
    assert.deepEqual(r.checkPath, ["STANDARD"]);
    assert.ok(events.some((e) => e.type === "stage" && /Time limit reached/.test(e.detail ?? "")));
  });

  it("adds up timings across escalated checks", async () => {
    const web = new MockProvider("tavily", (q) =>
      q === "capital of France" ? [hit("https://some-blog.net/p", "I think Paris is the capital of France, says this blog.")] : [hit("https://www.britannica.com/place/Paris", "Paris is the capital of France.")],
    );
    const llm = new MockLlm({
      record_claims: () => claimsOutput(PARIS),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "Paris is the capital of France", stance: "SUPPORTS" }]),
    });
    const r = await one("Paris is the capital of France", makeDeps(llm, [web]));
    assert.equal(r.timings.evaluateMs, 10); // two evaluations × 5 ms (mock)
  });
});

describe("not publicly available", () => {
  it("returns UNVERIFIED/NOT_PUBLIC immediately, without searching", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "My opponent's cousin earns $90,000 a year.", difficulty: "NOT_PUBLIC" }),
    });
    const r = await one("My opponent's cousin earns $90,000 a year", makeDeps(llm, [web]));
    assert.equal(r.verdict, "UNVERIFIED");
    assert.equal(r.reasonCode, "NOT_PUBLIC");
    assert.equal(web.calls.length, 0);
    assert.deepEqual(r.checkPath, []);
  });
});

describe("not-public guard", () => {
  it("never skips the search for claims that credit a source or are high stakes", async () => {
    const { safeDifficulty } = await import("../../src/lib/veritas/claimParser");
    assert.equal(safeDifficulty("NOT_PUBLIC", "LOW", null), "NOT_PUBLIC");
    assert.equal(safeDifficulty("NOT_PUBLIC", "LOW", "the FBI"), "HARD");
    assert.equal(safeDifficulty("NOT_PUBLIC", "HIGH", null), "HARD");
    assert.equal(safeDifficulty("EASY", "HIGH", null), "EASY");
  });

  it("a high-stakes claim the model wrongly calls not public is still searched", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "The Kelvarro Institute reported 40% of Ohio farms failed in 1987.", stakes: "HIGH", difficulty: "NOT_PUBLIC" }),
    });
    const r = await one("Kelvarro claim", makeDeps(llm, [web]));
    assert.notEqual(r.reasonCode, "NOT_PUBLIC");
    assert.ok(web.calls.length > 0);
    assert.equal(r.reasonCode, "NO_RESULTS");
  });
});
