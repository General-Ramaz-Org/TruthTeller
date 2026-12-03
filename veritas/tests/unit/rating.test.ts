/**
 * The truth spectrum: True / Likely true / Uncertain / Likely false / False,
 * plus Not checkable and Couldn't check, with Misleading as a flag. APIs mocked.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifyText } from "../../src/lib/veritas/engine";
import { MockLlm, MockProvider, claimsOutput, hit, judge, makeDeps, type ClaimSpec } from "../helpers";

const one = async (...args: Parameters<typeof verifyText>) => (await verifyText(...args)).claims[0];

const BORDER: ClaimSpec = {
  normalized_claim: "There were 2.4 million southwest border encounters in fiscal year 2023.",
  domain: "GOVERNMENT_STATISTICS",
  stakes: "HIGH",
  search_queries: ["southwest border encounters fiscal year 2023"],
  authority_sources: ["U.S. Customs and Border Protection"],
};
const NEWS = "Reuters reports there were 2.4 million southwest border encounters in fiscal year 2023.";

describe("proven results keep their meaning", () => {
  it("TRUE when proven", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.cbp.gov/stats", "There were 2.4 million southwest border encounters in fiscal year 2023.")]);
    const llm = new MockLlm({ record_claims: () => claimsOutput(BORDER), record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]) });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.deepEqual([r.rating, r.ratingBasis], ["TRUE", "VERIFIED"]);
  });

  it("wrong source credited → TRUE with a Misleading flag", async () => {
    const web = new MockProvider("tavily", (_q, o) =>
      (o.includeDomains ?? []).includes("fbi.gov") && !(o.includeDomains ?? []).includes("cbp.gov")
        ? []
        : [hit("https://www.cbp.gov/stats", "There were 2.4 million southwest border encounters in fiscal year 2023.")],
    );
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ ...BORDER, attributed_source: "the FBI", attributed_domains: ["fbi.gov"] }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("According to the FBI…", makeDeps(llm, [web]));
    assert.equal(r.rating, "TRUE");
    assert.equal(r.flags[0]?.kind, "WRONG_SOURCE");
    assert.match(r.flags[0].note, /Customs and Border Protection/);
  });
});

describe("evidence that leans but can't settle the claim", () => {
  it("only news supports a high-stakes statistic → LIKELY_TRUE, naming the source", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.reuters.com/a", NEWS)]);
    const llm = new MockLlm({ record_claims: () => claimsOutput(BORDER), record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]) });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.equal(r.verdict, "UNVERIFIED");
    assert.deepEqual([r.rating, r.ratingBasis], ["LIKELY_TRUE", "EVIDENCE"]);
    assert.match(r.ratingNote, /Reuters/);
  });

  it("only news contradicts → LIKELY_FALSE", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.reuters.com/a", "There were 2.4 million southwest border encounters in fiscal year 2023, not 9 million.")]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ ...BORDER, normalized_claim: "There were 9 million southwest border encounters in fiscal year 2023." }),
      record_assessment: (c) => judge(c.user, "FALSE", [{ match: "not 9 million", stance: "CONTRADICTS" }]),
    });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.deepEqual([r.rating, r.ratingBasis], ["LIKELY_FALSE", "EVIDENCE"]);
  });

  it("the AI's leaning never overrides evidence", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.reuters.com/a", "There were 2.4 million southwest border encounters in fiscal year 2023, not 9 million.")]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ ...BORDER, prior_leaning: "LIKELY_TRUE" }),
      record_assessment: (c) => judge(c.user, "FALSE", [{ match: "not 9 million", stance: "CONTRADICTS" }], "x [S1]", "LIKELY_TRUE"),
    });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.equal(r.rating, "LIKELY_FALSE");
  });

  it("conflicting sources of similar weight → UNCERTAIN; one side dominating → LIKELY", async () => {
    const even = new MockProvider("tavily", () => [
      hit("https://www.reuters.com/a", "Officials confirmed the bridge reopened on Monday."),
      hit("https://apnews.com/b", "The bridge remains closed, officials said on Monday."),
    ]);
    const llmFor = () =>
      new MockLlm({
        record_claims: () => claimsOutput({ normalized_claim: "The bridge reopened on Monday." }),
        record_assessment: (c) =>
          judge(c.user, "TRUE", [
            { match: "bridge reopened on Monday", stance: "SUPPORTS" },
            { match: "bridge remains closed", stance: "CONTRADICTS" },
          ]),
      });
    assert.equal((await one("bridge claim", makeDeps(llmFor(), [even]))).rating, "UNCERTAIN");

    const lopsided = new MockProvider("tavily", () => [
      hit("https://www.reuters.com/a", "Officials confirmed the bridge reopened on Monday."),
      hit("https://www.nytimes.com/c", "City officials said the bridge reopened on Monday morning."),
      hit("https://some-blog.net/b", "The bridge remains closed, a local blogger says."),
      hit("https://www.dot.ny.gov/x", "The bridge reopened on Monday after repairs, the department said."),
    ]);
    const r2 = await one("bridge claim", makeDeps(llmFor(), [lopsided]));
    // Primary .gov support is decisive → proven TRUE despite one blog disagreeing
    assert.equal(r2.rating, "TRUE");
  });
});

describe("missing evidence for a claim that would be everywhere if true", () => {
  const GENOCIDE: ClaimSpec = { normalized_claim: "Facebook is committing a genocide.", stakes: "HIGH", widely_reported_if_true: true, prior_leaning: "LIKELY_FALSE" };
  const unrelated = () =>
    new MockProvider("tavily", () => [
      hit("https://about.fb.com/news/", "Meta announces new features for Facebook Groups and Marketplace this quarter."),
      hit("https://www.reuters.com/tech/meta-earnings", "Meta reported quarterly revenue growth driven by advertising on Facebook and Instagram."),
    ]);

  it("→ LIKELY_FALSE based on missing evidence", async () => {
    const llm = new MockLlm({ record_claims: () => claimsOutput(GENOCIDE), record_assessment: (c) => judge(c.user, "UNVERIFIED", [], "Nothing supports this.") });
    const r = await one("Facebook is committing a genocide", makeDeps(llm, [unrelated()]));
    assert.deepEqual([r.rating, r.ratingBasis], ["LIKELY_FALSE", "MISSING_EVIDENCE"]);
    assert.match(r.ratingNote, /widely documented/);
  });

  it("does not apply when the searches failed (that's Couldn't check)", async () => {
    const down = new MockProvider("tavily", () => {
      throw new Error("503");
    });
    const llm = new MockLlm({ record_claims: () => claimsOutput(GENOCIDE) });
    const r = await one("Facebook is committing a genocide", makeDeps(llm, [down]));
    assert.equal(r.rating, "COULD_NOT_CHECK");
  });

  it("evidence beats the missing-evidence rule", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.reuters.com/a", "UN investigators said the company is committing a genocide, a claim it denies.")]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput(GENOCIDE),
      record_assessment: (c) => judge(c.user, "UNVERIFIED", [{ match: "is committing a genocide", stance: "SUPPORTS" }]),
    });
    const r = await one("Facebook is committing a genocide", makeDeps(llm, [web]));
    assert.equal(r.rating, "LIKELY_TRUE");
  });

  it("an ordinary claim with nothing found is not treated as missing evidence", async () => {
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "The Kelvarro Institute was founded in 1987.", prior_leaning: "UNCERTAIN" }),
    });
    const r = await one("Kelvarro claim", makeDeps(llm, [new MockProvider("tavily", () => [])]));
    assert.deepEqual([r.rating, r.ratingBasis], ["UNCERTAIN", "AI_JUDGMENT"]);
  });
});

describe("AI judgment as a labelled last resort", () => {
  it("nothing found → uses the extraction model's prior, labelled", async () => {
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "The Kelvarro Institute was founded in 1987.", prior_leaning: "LIKELY_FALSE", prior_reason: "No such institute is known." }),
    });
    const r = await one("Kelvarro claim", makeDeps(llm, [new MockProvider("tavily", () => [])]));
    assert.deepEqual([r.rating, r.ratingBasis], ["LIKELY_FALSE", "AI_JUDGMENT"]);
    assert.match(r.ratingNote, /^AI judgment, not verified: No such institute is known\./);
  });

  it("when the evaluator ran, its leaning wins over the prior", async () => {
    const web = new MockProvider("tavily", () => [hit("https://some-blog.net/a", "A page that mentions the institute only in passing, nothing about its founding.")]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "The Kelvarro Institute was founded in 1987.", prior_leaning: "LIKELY_FALSE" }),
      record_assessment: (c) => judge(c.user, "UNVERIFIED", [], "Nothing settles it.", "LIKELY_TRUE"),
    });
    const r = await one("Kelvarro claim", makeDeps(llm, [web]));
    assert.deepEqual([r.rating, r.ratingBasis], ["LIKELY_TRUE", "AI_JUDGMENT"]);
  });
});

describe("outside the spectrum", () => {
  it("opinions, predictions and private claims → NOT_CHECKABLE", async () => {
    for (const [category, difficulty] of [["OPINION", "STANDARD"], ["PREDICTION", "STANDARD"], ["FACTUAL", "NOT_PUBLIC"]] as const) {
      const llm = new MockLlm({ record_claims: () => claimsOutput({ normalized_claim: "Some statement here.", category, difficulty }) });
      const r = await one("some statement", makeDeps(llm, [new MockProvider("tavily", () => [])]));
      assert.equal(r.rating, "NOT_CHECKABLE", `${category}/${difficulty}`);
    }
  });

  it("an AI failure at any stage → COULD_NOT_CHECK", async () => {
    const llm = new MockLlm({
      record_claims: () => {
        throw new Error("overloaded");
      },
    });
    assert.equal((await one("Paris is the capital of France", makeDeps(llm, []))).rating, "COULD_NOT_CHECK");
  });

  it("date claims are proven against the clock", async () => {
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "Today is October 1, 2026.", time_sensitivity: "CURRENT_CLOCK", clock_assertion: { unit: "DATE", value: "2026-10-01" }, search_queries: [] }),
    });
    const r = await one("Today is October 1, 2026", makeDeps(llm, []), { timezone: "America/New_York" });
    assert.deepEqual([r.rating, r.ratingBasis], ["FALSE", "VERIFIED"]);
  });
});

describe("private information is labelled as such", () => {
  it("a private claim the model files as 'not a claim' still shows the private-information reason", async () => {
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "My debate partner's older brother earns $90,000 a year.", category: "NOT_A_CLAIM", difficulty: "NOT_PUBLIC" }),
    });
    const r = await one("My debate partner's older brother earns $90,000 a year", makeDeps(llm, [new MockProvider("tavily", () => [])]));
    assert.deepEqual([r.rating, r.reasonCode], ["NOT_CHECKABLE", "NOT_PUBLIC"]);
  });
  it("real non-claims keep their reason", async () => {
    const llm = new MockLlm({ record_claims: () => claimsOutput({ normalized_claim: "Hello there everyone.", category: "NOT_A_CLAIM" }) });
    const r = await one("hello there everyone", makeDeps(llm, []));
    assert.equal(r.reasonCode, "NOT_A_CLAIM");
  });
});
