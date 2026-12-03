/**
 * Claim categories: which sites are authoritative for each kind of claim.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATEGORIES, categoryTier, effectiveStakes } from "../../src/lib/veritas/claimCategories";
import { verifyText } from "../../src/lib/veritas/engine";
import { assessSource } from "../../src/lib/veritas/sourceEvaluator";
import { officialSearchDomains, policyFor } from "../../src/lib/veritas/sourcePolicy";
import { MockLlm, MockProvider, claimsOutput, hit, judge, makeDeps } from "../helpers";

const one = async (...args: Parameters<typeof verifyText>) => (await verifyText(...args)).claims[0];

describe("category minimum stakes", () => {
  it("statistics, law and elections are always high stakes; science at least medium", () => {
    assert.equal(effectiveStakes("LOW", "GOVERNMENT_STATISTICS"), "HIGH");
    assert.equal(effectiveStakes("MEDIUM", "LAW_POLICY"), "HIGH");
    assert.equal(effectiveStakes("LOW", "ELECTIONS"), "HIGH");
    assert.equal(effectiveStakes("LOW", "SCIENCE_HEALTH"), "MEDIUM");
    assert.equal(effectiveStakes("HIGH", "SCIENCE_HEALTH"), "HIGH");
    assert.equal(effectiveStakes("LOW", "SPORTS"), "LOW");
    assert.equal(effectiveStakes("LOW", "MISC"), "LOW");
  });
});

describe("authoritative sites per category", () => {
  const cases: Array<[string, Parameters<typeof categoryTier>[1], string | null, string | null]> = [
    ["www.nba.com", "SPORTS", "PRIMARY", "NBA"],
    ["www.espn.com", "SPORTS", "REFERENCE", "ESPN"],
    ["www.basketball-reference.com", "SPORTS", "REFERENCE", "Basketball Reference"],
    ["www.nejm.org", "SCIENCE_HEALTH", "PRIMARY", "New England Journal of Medicine"],
    ["sos.ga.gov", "ELECTIONS", "PRIMARY", null],
    ["elections.ny.gov", "ELECTIONS", "PRIMARY", null],
    ["leginfo.legislature.ca.gov", "LAW_POLICY", "PRIMARY", null],
    ["www.britannica.com", "HISTORY_TRIVIA", "REFERENCE", null],
    ["www.nba.com", "MISC", null, null],
    ["www.nba.com", "GOVERNMENT_STATISTICS", null, null],
  ];
  for (const [host, cat, tier, name] of cases) {
    it(`${host} for ${cat} → ${tier ?? "no category rule"}`, () => {
      const r = categoryTier(host, cat);
      assert.equal(r?.tier ?? null, tier);
      if (name) assert.equal(r?.name, name);
    });
  }

  it("a league site is official for sports claims but general web otherwise", () => {
    assert.deepEqual([assessSource("www.nba.com", [], undefined, "SPORTS").tier, assessSource("www.nba.com", [], undefined, "SPORTS").publisher], ["PRIMARY", "NBA"]);
    assert.equal(assessSource("www.nba.com", [], undefined, "MISC").tier, "GENERAL");
  });

  it("political offices stay political in every category", () => {
    assert.equal(assessSource("www.whitehouse.gov", [], undefined, "ELECTIONS").tier, "GOV_POLITICAL");
  });

  it("searches aim at the category's sites", () => {
    const base = { attributedSource: null, attributedDomains: [], authoritySources: [] };
    assert.ok(officialSearchDomains({ ...base, domain: "SPORTS" }).authorityDomains.includes("nba.com"));
    assert.ok(officialSearchDomains({ ...base, domain: "LAW_POLICY" }).authorityDomains.includes("congress.gov"));
    assert.ok(officialSearchDomains({ ...base, domain: "ELECTIONS" }).authorityDomains.includes("fec.gov"));
    assert.deepEqual(officialSearchDomains({ ...base, domain: "MISC" }).authorityDomains, []);
    assert.equal(officialSearchDomains({ ...base, authoritySources: ["cbp.gov"], domain: "GOVERNMENT_STATISTICS" }).authorityDomains[0], "cbp.gov");
  });
});

describe("evidence rules per category", () => {
  it("major news can decide sports and history below high stakes, never statistics", () => {
    assert.ok(policyFor("MEDIUM", "SPORTS").decisiveTiers.includes("NEWS"));
    assert.ok(policyFor("MEDIUM", "HISTORY_TRIVIA").decisiveTiers.includes("NEWS"));
    assert.ok(!policyFor("HIGH", "SPORTS").decisiveTiers.includes("NEWS"));
    assert.ok(!policyFor("HIGH", "GOVERNMENT_STATISTICS").decisiveTiers.includes("NEWS"));
    assert.ok(!policyFor("MEDIUM", "SCIENCE_HEALTH").decisiveTiers.includes("NEWS"));
    assert.ok(!policyFor("MEDIUM", "MISC").decisiveTiers.includes("NEWS"));
  });
  it("shows the category's own rule", () => {
    assert.match(policyFor("HIGH", "GOVERNMENT_STATISTICS").description, /agency that produces the data/);
    assert.match(policyFor("LOW", "SPORTS").description, /league/);
    assert.equal(policyFor("LOW", "MISC").description, policyFor("LOW").description);
  });
  it("every category has a label", () => {
    for (const c of Object.values(CATEGORIES)) assert.ok(c.label.length > 2);
  });
});

describe("end to end", () => {
  const WARRIORS = { normalized_claim: "The Golden State Warriors won the 2022 NBA championship.", stakes: "MEDIUM", search_queries: ["2022 NBA champions"] };
  const sportsWeb = () =>
    new MockProvider("tavily", () => [
      hit("https://www.espn.com/nba/story/1", "The Golden State Warriors won the 2022 NBA championship, beating Boston in six games."),
      hit("https://apnews.com/article/2", "Golden State won the 2022 NBA championship, the franchise's fourth title in eight years."),
    ]);
  const llm = (domain: string) =>
    new MockLlm({
      record_claims: () => claimsOutput({ ...WARRIORS, domain }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "won the 2022 NBA championship", stance: "SUPPORTS" }]),
    });

  it("a sports result backed by a sports reference site and major news is TRUE", async () => {
    const r = await one("Warriors won the 2022 title", makeDeps(llm("SPORTS"), [sportsWeb()]));
    assert.equal(r.rating, "TRUE");
    assert.equal(r.domain, "SPORTS");
    assert.equal(r.sources.find((s) => s.domain === "espn.com")?.tier, "REFERENCE");
  });

  it("the same evidence in the Misc category doesn't settle a medium-stakes claim", async () => {
    const r = await one("Warriors won the 2022 title", makeDeps(llm("MISC"), [sportsWeb()]));
    assert.equal(r.rating, "LIKELY_TRUE");
  });

  it("a statistic the model called low stakes is still held to official sources", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.reuters.com/a", "The U.S. unemployment rate was 3.7% in December 2023, the Labor Department said.")]);
    const m = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "The U.S. unemployment rate was 3.7% in December 2023.", domain: "GOVERNMENT_STATISTICS", stakes: "LOW" }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "unemployment rate was 3.7% in December 2023", stance: "SUPPORTS" }]),
    });
    const r = await one("unemployment claim", makeDeps(m, [web]));
    assert.equal(r.stakes, "HIGH");
    assert.notEqual(r.rating, "TRUE");
  });

  it("an election result confirmed by a state election office is TRUE", async () => {
    const web = new MockProvider("tavily", () => [hit("https://sos.ga.gov/results/2020", "Certified results: Joe Biden received 2,473,633 votes in Georgia in the 2020 presidential election.")]);
    const m = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "Joe Biden received about 2.47 million votes in Georgia in 2020.", domain: "ELECTIONS" }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "Joe Biden received 2,473,633 votes", stance: "SUPPORTS" }]),
    });
    const r = await one("georgia votes", makeDeps(m, [web]));
    assert.equal(r.rating, "TRUE");
    assert.equal(r.sources[0].tier, "PRIMARY");
  });

  it("unknown or legacy category names fall back instead of failing", async () => {
    const m = new MockLlm({ record_claims: () => claimsOutput({ normalized_claim: "Some fact about something.", domain: "STATISTICS" }) });
    const r = await one("some fact", makeDeps(m, [new MockProvider("tavily", () => [])]));
    assert.equal(r.domain, "GOVERNMENT_STATISTICS");
    const m2 = new MockLlm({ record_claims: () => claimsOutput({ normalized_claim: "Some fact about something.", domain: "WEATHER" }) });
    assert.equal((await one("some fact", makeDeps(m2, [new MockProvider("tavily", () => [])]))).domain, "MISC");
  });
});
