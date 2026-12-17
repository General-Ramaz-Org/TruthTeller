/**
 * Speed: don't wait on slow searches, don't check the same fact twice,
 * don't read the fact inside an opinion twice.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifyText } from "../../src/lib/veritas/engine";
import { retrieveEvidence, type RetrievalOptions } from "../../src/lib/veritas/evidenceRetriever";
import { MockLlm, MockProvider, claimsOutput, hit, judge, makeDeps } from "../helpers";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const base = (plan: RetrievalOptions["plan"], graceMs: number): RetrievalOptions => ({
  plan,
  primaryQuery: plan[0].query,
  entities: [],
  useReference: false,
  resultsPerQuery: 5,
  maxSources: 8,
  maxExcerptChars: 1200,
  graceMs,
});

/** A web provider whose answer time depends on the query. */
const timed = (delays: Record<string, number>) =>
  new MockProvider("tavily", async (q) => {
    await wait(delays[q] ?? 0);
    return [hit(`https://example.edu/${encodeURIComponent(q)}`, `A long enough excerpt about ${q} for the test.`)];
  });

describe("slow searches don't hold up the rest", () => {
  it("goes ahead without a straggler once the grace period has passed", async () => {
    const web = timed({ fast: 10, slow: 4000 });
    const t0 = Date.now();
    const r = await retrieveEvidence([web], base([{ query: "fast", purpose: "general" }, { query: "slow", purpose: "general" }], 100));
    const ms = Date.now() - t0;
    assert.ok(ms < 2000, `took ${ms} ms, should not wait for the 4 s search`);
    assert.equal(r.callsSkipped, 1);
    assert.equal(r.callsFailed, 0);
    assert.equal(r.records.length, 1);
  });

  it("still waits for every search when they all arrive within the grace period", async () => {
    const web = timed({ a: 10, b: 60 });
    const r = await retrieveEvidence([web], base([{ query: "a", purpose: "general" }, { query: "b", purpose: "general" }], 300));
    assert.equal(r.callsSkipped, 0);
    assert.equal(r.records.length, 2);
  });

  it("always waits for the credited-source search", async () => {
    const web = timed({ fast: 10, fbi: 400 });
    const r = await retrieveEvidence(
      [web],
      base([{ query: "fast", purpose: "general" }, { query: "fbi", purpose: "attribution", includeDomains: ["fbi.gov"] }], 50),
    );
    assert.equal(r.callsSkipped, 0);
    assert.equal(r.records.length, 2);
  });

  it("waits for official sites until one of them has results", async () => {
    const web = timed({ news: 10, official: 400 });
    const r = await retrieveEvidence([web], base([{ query: "news", purpose: "general" }, { query: "official", purpose: "official", includeDomains: ["bls.gov"] }], 50));
    assert.equal(r.callsSkipped, 0, "the only official search must not be skipped");
  });

  it("can be switched off (grace 0 waits for everything)", async () => {
    const web = timed({ fast: 10, slow: 300 });
    const r = await retrieveEvidence([web], base([{ query: "fast", purpose: "general" }, { query: "slow", purpose: "general" }], 0));
    assert.equal(r.callsSkipped, 0);
  });
});

const NASA = hit("https://science.nasa.gov/earth/facts/", "Earth orbits the Sun at an average distance of about 93 million miles.");
const assessTrue = (c: { user: string }) => judge(c.user, "TRUE", [{ match: "Earth orbits the Sun", stance: "SUPPORTS" }]);

describe("the same fact is never checked twice", () => {
  it("links an opinion's factual part to the identical claim instead of checking it again (Costa Rica case)", async () => {
    const web = new MockProvider("tavily", () => [NASA]);
    const llm = new MockLlm({
      record_claims: () =>
        claimsOutput(
          {
            original_text: "Earth is the best planet because it orbits the Sun.",
            normalized_claim: "Earth is the best planet.",
            category: "OPINION",
            opinion_kind: "VALUE_JUDGMENT",
            opinion_markers: ["the best planet"],
            factual_premise: "Earth orbits the Sun.",
            premise: { stakes: "LOW", search_queries: ["does Earth orbit the Sun"], widely_reported_if_true: true },
          },
          { normalized_claim: "Earth orbits the Sun.", search_queries: ["Earth orbit Sun"] },
        ),
      record_assessment: assessTrue,
    });
    const events: string[] = [];
    const report = await verifyText("Earth is the best planet because it orbits the Sun.", makeDeps(llm, [web]), {
      onEvent: (e) => e.type === "claim_result" && events.push(e.result.claimId),
    });
    assert.equal(report.claims.length, 2, "one opinion card + one fact card, not a third duplicate");
    const [opinion, fact] = report.claims;
    assert.equal(fact.claimId, "c2");
    assert.equal(fact.premiseOf, undefined);
    assert.equal(opinion.opinion?.premiseCheck?.claimId, "c2");
    assert.equal(opinion.opinion?.premiseCheck?.rating, "TRUE");
    assert.match(opinion.explanation, /which is true\.$/);
    assert.deepEqual(web.calls, ["Earth orbit Sun"], "the fact was searched once");
    assert.equal(llm.calls.filter((c) => c.tool === "record_assessment").length, 1, "and judged once");
    assert.ok(events.filter((id) => id === "c1").length >= 2, "the opinion card is updated once the fact is in");
  });

  it("matches the same fact despite small wording differences, but not different facts", async () => {
    const { sameFact } = await import("../../src/lib/veritas/engine");
    assert.ok(sameFact("Costa Rica abolished its military in 1948.", "Costa Rica abolished the military in 1948"));
    assert.ok(!sameFact("Costa Rica abolished its military in 1948.", "Panama abolished its military in 1990."));
    assert.ok(!sameFact("Costa Rica abolished its military in 1948.", "Costa Rica has no navy."));
  });
});

describe("the fact inside an opinion is read only once", () => {
  it("uses the plan from the first analysis instead of a second AI call", async () => {
    const web = new MockProvider("tavily", () => [NASA]);
    const llm = new MockLlm({
      record_claims: () =>
        claimsOutput({
          normalized_claim: "Earth is the best planet because it orbits the Sun.",
          category: "OPINION",
          opinion_kind: "VALUE_JUDGMENT",
          opinion_markers: ["the best planet"],
          factual_premise: "Earth orbits the Sun.",
          premise: { stakes: "MEDIUM", search_queries: ["does Earth orbit the Sun"], widely_reported_if_true: true },
        }),
      record_assessment: assessTrue,
    });
    const report = await verifyText("Earth is the best planet because it orbits the Sun.", makeDeps(llm, [web]));
    assert.equal(llm.calls.filter((c) => c.tool === "record_claims").length, 1, "no second analysis");
    assert.deepEqual(web.calls, ["does Earth orbit the Sun"], "searched with the planned query");
    const [opinion, fact] = report.claims;
    assert.equal(fact.premiseOf, opinion.claimId);
    assert.equal(fact.stakes, "MEDIUM");
    assert.equal(fact.rating, "TRUE");
  });
});
