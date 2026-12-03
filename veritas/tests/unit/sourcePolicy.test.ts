/**
 * Stakes-based source rules and attribution checks (all APIs mocked).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifyText } from "../../src/lib/veritas/engine";
import { buildSearchPlan } from "../../src/lib/veritas/evidenceRetriever";
import { TavilyProvider, type SearchOptions } from "../../src/lib/veritas/providers/webSearchProvider";
import { assessSource } from "../../src/lib/veritas/sourceEvaluator";
import { isOfficialDomain, isPoliticalOffice, officialSearchDomains, resolveAgency } from "../../src/lib/veritas/sourcePolicy";
import { MockLlm, MockProvider, claimsOutput, hit, judge, makeDeps, type ClaimSpec } from "../helpers";

const one = async (...args: Parameters<typeof verifyText>) => (await verifyText(...args)).claims[0];
const restrictedTo = (opts: SearchOptions, domain: string) => (opts.includeDomains ?? []).includes(domain);

describe("agency registry", () => {
  it("resolves how debaters name sources", () => {
    for (const spoken of ["the FBI", "FBI", "Federal Bureau of Investigation", "fbi.gov", "according to the FBI", "the FBI's crime data"]) {
      assert.equal(resolveAgency(spoken)?.name, "Federal Bureau of Investigation", spoken);
    }
    assert.equal(resolveAgency("Border Patrol")?.name, "U.S. Customs and Border Protection");
    assert.equal(resolveAgency("BLS")?.domains[0], "bls.gov");
    assert.equal(resolveAgency("my uncle"), null);
  });

  it("separates political offices from statistical agencies", () => {
    for (const h of ["whitehouse.gov", "www.whitehouse.gov", "cruz.senate.gov", "pelosi.house.gov", "gov.texas.gov"]) assert.ok(isPoliticalOffice(h), h);
    for (const h of ["congress.gov", "senate.gov", "bls.gov", "census.gov", "uscode.house.gov"]) assert.ok(!isPoliticalOffice(h), h);
    assert.equal(assessSource("www.whitehouse.gov", []).tier, "GOV_POLITICAL");
    assert.deepEqual(
      { tier: assessSource("www.cbp.gov", []).tier, publisher: assessSource("www.cbp.gov", []).publisher },
      { tier: "PRIMARY", publisher: "U.S. Customs and Border Protection" },
    );
  });

  it("only accepts official domains from the model", () => {
    for (const d of ["cbp.gov", "ohss.dhs.gov", "who.int", "worldbank.org", "stanford.edu"]) assert.ok(isOfficialDomain(d), d);
    for (const d of ["cnn.com", "foxnews.com", "heritage.org", "americanprogress.org", "not a domain"]) assert.ok(!isOfficialDomain(d), d);
  });

  it("builds official search domains from the claim", () => {
    const r = officialSearchDomains({
      attributedSource: "the FBI",
      attributedDomains: ["fbi.gov", "fakenews.com"],
      authoritySources: ["U.S. Customs and Border Protection", "cnn.com", "dhs.gov"],
      domain: "GOVERNMENT_STATISTICS",
    });
    assert.ok(r.attributionDomains.includes("fbi.gov"));
    assert.ok(!r.attributionDomains.includes("fakenews.com"));
    assert.ok(r.authorityDomains.includes("cbp.gov") && r.authorityDomains.includes("dhs.gov"));
    assert.ok(!r.authorityDomains.includes("cnn.com"));
    // No suggestions: fall back to agencies registered for the topic.
    const fb = officialSearchDomains({ attributedSource: null, attributedDomains: [], authoritySources: [], domain: "GOVERNMENT_STATISTICS" });
    assert.ok(fb.authorityDomains.includes("census.gov") && fb.authorityDomains.includes("bls.gov"));
  });
});

describe("search plan by stakes", () => {
  const args = { queries: ["q1", "q2"], authorityDomains: ["cbp.gov"], attributionDomains: [] as string[] };
  it("LOW: open searches", () => assert.ok(buildSearchPlan({ ...args, stakes: "LOW" }).every((s) => !s.includeDomains)));
  it("MEDIUM: first search official, rest open", () => {
    const p = buildSearchPlan({ ...args, stakes: "MEDIUM" });
    assert.deepEqual(p.map((s) => s.purpose), ["official", "general"]);
  });
  it("HIGH: all official, plus one search of the credited source", () => {
    const p = buildSearchPlan({ ...args, stakes: "HIGH", attributionDomains: ["fbi.gov"] });
    assert.deepEqual(p.map((s) => s.purpose), ["official", "official", "attribution"]);
    assert.deepEqual(p[2].includeDomains, ["fbi.gov"]);
  });
  it("Tavily receives include_domains", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ results: [{ url: "https://www.cbp.gov/x", content: "c", title: "t" }, { url: "https://cnn.com/y", content: "c", title: "t" }] }));
    }) as unknown as typeof fetch;
    const out = await new TavilyProvider({ apiKey: "k", timeoutMs: 500, fetchImpl }).search("q", { limit: 5, includeDomains: ["cbp.gov"] });
    assert.deepEqual(body.include_domains, ["cbp.gov"]);
    assert.deepEqual(out.map((r) => r.url), ["https://www.cbp.gov/x"]); // stray results filtered out
  });
});

// A high-stakes statistic like the debate example.
const BORDER: ClaimSpec = {
  normalized_claim: "There were 2.4 million southwest border encounters in fiscal year 2023.",
  domain: "GOVERNMENT_STATISTICS",
  stakes: "HIGH",
  search_queries: ["southwest border encounters fiscal year 2023"],
  authority_sources: ["U.S. Customs and Border Protection"],
};
const CBP_PAGE = "U.S. Border Patrol and Office of Field Operations recorded 2.4 million southwest border encounters in fiscal year 2023.";

describe("HIGH stakes: only official non-partisan sources decide", () => {
  it("news and Wikipedia alone are not enough → UNVERIFIED, shown as context", async () => {
    const web = new MockProvider("tavily", (_q, o) =>
      o.includeDomains
        ? []
        : [
            hit("https://www.reuters.com/a", "Reuters: there were 2.4 million southwest border encounters in fiscal year 2023, officials said."),
            hit("https://en.wikipedia.org/wiki/Border", "Wikipedia: 2.4 million southwest border encounters in fiscal year 2023."),
          ],
    );
    const llm = new MockLlm({
      record_claims: () => claimsOutput(BORDER),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.equal(r.verdict, "UNVERIFIED");
    assert.equal(r.stakes, "HIGH");
    assert.match(r.explanation, /official non-partisan sources/);
    const reuters = r.sources.find((s) => s.domain === "reuters.com")!;
    assert.equal(reuters.stance, "SUPPORTS");
    assert.equal(reuters.countsTowardVerdict, false);
    assert.match(reuters.rationale ?? "", /Context only/);
    // official-only searches came first and found nothing, so it widened once
    assert.ok(restrictedTo(web.opts[0], "cbp.gov"));
    assert.ok(web.opts.some((o) => !o.includeDomains));
  });

  it("the agency's own page decides → TRUE, and Wikipedia is not consulted", async () => {
    const web = new MockProvider("tavily", (_q, o) => (restrictedTo(o, "cbp.gov") ? [hit("https://www.cbp.gov/newsroom/stats/southwest-land-border-encounters", CBP_PAGE)] : []));
    const wiki = new MockProvider("wikipedia", () => [hit("https://en.wikipedia.org/wiki/X", "Wikipedia text about border encounters in 2023 and more.", "X", "wikipedia")], "reference");
    const llm = new MockLlm({
      record_claims: () => claimsOutput(BORDER),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("border claim", makeDeps(llm, [web, wiki]));
    assert.equal(r.verdict, "TRUE");
    assert.equal(r.sources[0].publisher, "U.S. Customs and Border Protection");
    assert.equal(r.sources[0].countsTowardVerdict, true);
    assert.equal(wiki.calls.length, 0);
    assert.ok(r.searchQueries[0].includes("official sites: cbp.gov"));
  });

  it("a political office alone can't decide a high-stakes claim", async () => {
    const web = new MockProvider("tavily", () => [hit("https://www.whitehouse.gov/briefing", "The White House says there were 2.4 million southwest border encounters in fiscal year 2023.")]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ ...BORDER, authority_sources: ["whitehouse.gov"] }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("border claim", makeDeps(llm, [web]));
    assert.equal(r.verdict, "UNVERIFIED");
    assert.equal(r.sources[0].tier, "GOV_POLITICAL");
  });
});

describe("MEDIUM stakes", () => {
  const MED: ClaimSpec = { normalized_claim: "The Civil Rights Act was signed in 1964.", stakes: "MEDIUM", domain: "HISTORY_TRIVIA", authority_sources: ["archives.gov"] };
  it("one reference work is not enough", async () => {
    const wiki = new MockProvider("wikipedia", () => [hit("https://en.wikipedia.org/wiki/CRA", "The Civil Rights Act of 1964 was signed into law in 1964.", "CRA", "wikipedia")], "reference");
    const llm = new MockLlm({ record_claims: () => claimsOutput(MED), record_assessment: (c) => judge(c.user, "TRUE", [{ match: "signed into law in 1964", stance: "SUPPORTS" }]) });
    const r = await one("cra", makeDeps(llm, [new MockProvider("tavily", () => []), wiki]));
    assert.equal(r.verdict, "UNVERIFIED");
  });
  it("one official source is enough", async () => {
    const web = new MockProvider("tavily", (_q, o) => (o.includeDomains ? [hit("https://www.archives.gov/milestone-documents/civil-rights-act", "President Lyndon Johnson signed the Civil Rights Act on July 2, 1964.")] : []));
    const llm = new MockLlm({ record_claims: () => claimsOutput(MED), record_assessment: (c) => judge(c.user, "TRUE", [{ match: "signed the Civil Rights Act on July 2, 1964", stance: "SUPPORTS" }]) });
    const r = await one("cra", makeDeps(llm, [web]));
    assert.equal(r.verdict, "TRUE");
  });
});

describe("checking the source the speaker credited", () => {
  const ATTRIBUTED: ClaimSpec = { ...BORDER, attributed_source: "the FBI", attributed_domains: ["fbi.gov"] };
  const provider = (fbiText: string | null) =>
    new MockProvider("tavily", (_q, o) => {
      if (restrictedTo(o, "fbi.gov") && !restrictedTo(o, "cbp.gov")) return fbiText ? [hit("https://www.fbi.gov/stats", fbiText)] : [];
      return [hit("https://www.cbp.gov/newsroom/stats/southwest-land-border-encounters", CBP_PAGE)];
    });

  it("right number, wrong agency → MISLEADING (misattributed)", async () => {
    const web = provider(null);
    const llm = new MockLlm({
      record_claims: () => claimsOutput(ATTRIBUTED),
      record_assessment: (c) => {
        assert.match(c.user, /<speaker_credited_source>the FBI<\/speaker_credited_source>/);
        return judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }], "CBP data show 2.4 million encounters [S1].");
      },
    });
    const r = await one("According to the FBI, there were 2.4 million border encounters in FY2023", makeDeps(llm, [web]));
    assert.equal(r.verdict, "MISLEADING");
    assert.equal(r.reasonCode, "MISATTRIBUTED");
    assert.equal(r.attribution?.status, "MISATTRIBUTED");
    assert.equal(r.attribution?.resolvedName, "Federal Bureau of Investigation");
    assert.deepEqual(r.attribution?.actualSources, ["U.S. Customs and Border Protection"]);
    assert.match(r.explanation, /credited the wrong source/);
    assert.ok(web.opts.some((o) => restrictedTo(o, "fbi.gov")), "searched the FBI's own sites");
  });

  it("right number, right agency → TRUE (attribution confirmed)", async () => {
    const llm = new MockLlm({
      record_claims: () => claimsOutput(ATTRIBUTED),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("test claim", makeDeps(llm, [provider("FBI data: 2.4 million southwest border encounters in fiscal year 2023.")]));
    assert.equal(r.verdict, "TRUE");
    assert.equal(r.attribution?.status, "CONFIRMED");
    assert.ok(r.sources[0].matchesAttribution);
  });

  it("wrong number → FALSE regardless of who was credited", async () => {
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ ...ATTRIBUTED, normalized_claim: "There were 9 million southwest border encounters in fiscal year 2023." }),
      record_assessment: (c) => judge(c.user, "FALSE", [{ match: "2.4 million southwest border encounters", stance: "CONTRADICTS" }]),
    });
    const r = await one("test claim", makeDeps(llm, [provider(null)]));
    assert.equal(r.verdict, "FALSE");
    assert.equal(r.attribution?.status, "NOT_CONFIRMED");
  });

  it("an unknown source is reported, not judged", async () => {
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ ...BORDER, attributed_source: "my cousin's blog" }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "2.4 million southwest border encounters", stance: "SUPPORTS" }]),
    });
    const r = await one("test claim", makeDeps(llm, [provider(null)]));
    assert.equal(r.verdict, "TRUE");
    assert.equal(r.attribution?.status, "UNKNOWN_SOURCE");
  });

  it("citing a source lifts a LOW-stakes claim to MEDIUM", async () => {
    const llm = new MockLlm({ record_claims: () => claimsOutput({ normalized_claim: "x y z", stakes: "LOW", attributed_source: "NASA" }) });
    const r = await one("test claim", makeDeps(llm, [new MockProvider("tavily", () => [])]));
    assert.equal(r.stakes, "MEDIUM");
  });
});
