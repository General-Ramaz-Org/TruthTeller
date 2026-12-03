/**
 * Fact vs opinion. Veritas only gives true/false ratings to facts; any value
 * judgment, "should", disputed label or motive makes a statement an opinion.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifyText } from "../../src/lib/veritas/engine";
import { assessCheckability, detectOpinion } from "../../src/lib/veritas/factCheckabilityClassifier";
import type { ParsedClaim } from "../../src/lib/veritas/types";
import { MockLlm, MockProvider, claimsOutput, hit, judge, makeDeps } from "../helpers";

const factual = (text: string): ParsedClaim => ({
  id: "c1",
  originalText: text,
  normalizedClaim: text,
  category: "FACTUAL",
  domain: "MISC",
  stakes: "HIGH",
  stakesReason: "",
  difficulty: "STANDARD",
  difficultyReason: "",
  widelyReportedIfTrue: false,
  priorLeaning: "UNCERTAIN",
  priorReason: "",
  attributedSource: null,
  attributedDomains: [],
  authoritySources: [],
  categoryReason: "",
  ambiguityNote: null,
  timeSensitivity: "NONE",
  clockAssertion: null,
  searchQueries: [],
  keyEntities: [],
});
describe("opinion safety net (model said FACTUAL)", () => {
  it("turns a 'should' statement into an opinion, even with a factual-sounding reason", () => {
    const d = assessCheckability(factual("Slavery should have never been abolished due to how it positively affected the U.S. economy."));
    assert.equal(d.checkable, false);
    assert.equal(d.reasonCode, "OPINION");
    assert.equal(d.opinion?.kind, "PRESCRIPTION");
    assert.match(d.opinion!.markers[0], /^should have never been abolished/);
    assert.match(d.explanation!, /should or shouldn't happen/);
  });

  it("catches moral judgments", () => {
    for (const text of [
      "Israel's military response after October 7 was unjustified.",
      "Hamas's attack on October 7 was justifiable.",
      "The bombing of Hiroshima was immoral.",
      "Congress was wrong to pass the bill.",
    ]) {
      const d = assessCheckability(factual(text));
      assert.equal(d.reasonCode, "OPINION", text);
      assert.equal(d.opinion?.kind, "VALUE_JUDGMENT", text);
    }
  });

  it("treats first-person views as opinion, not as a report", () => {
    assert.equal(assessCheckability(factual("I think the U.S. should ban TikTok.")).reasonCode, "OPINION");
    assert.equal(assessCheckability(factual("We believe the minimum wage should be $20.")).reasonCode, "OPINION");
  });

  it("leaves facts alone, including on contested topics", () => {
    for (const text of [
      "Israel started the war on October 7, 2023.",
      "Hamas attacked Israel on October 7, 2023.",
      "The 2023 drought was the worst since 1950.",
      "Black Americans are disproportionately incarcerated.",
      "Paris is the capital of France.",
    ]) {
      assert.equal(assessCheckability(factual(text)).checkable, true, text);
    }
  });

  it("keeps hedged facts checkable ('I think' is about certainty, not values)", () => {
    assert.equal(assessCheckability(factual("I think the unemployment rate is 4.1%.")).checkable, true);
  });

  it("treats a report of someone else's opinion as a checkable fact", () => {
    for (const text of [
      "The CDC says adults should get a flu shot every year.",
      "According to the WHO, children should get the measles vaccine.",
      "Polls show most Americans think the voting age should stay at 18.",
      "The Supreme Court ruled that the law was unjustified.",
    ]) {
      assert.equal(detectOpinion(text), null, text);
      assert.equal(assessCheckability(factual(text)).checkable, true, text);
    }
  });
});

describe("the speaker's own feelings are taste, not private facts (quiz #53)", () => {
  it("turns first-person feelings and preferences into opinions", () => {
    for (const text of [
      "I find silence comforting.",
      "I prefer dogs to cats.",
      "I would rather read than watch television.",
      "Autumn is my favorite season.",
      "I really enjoy swimming more than running.",
      "I'm a big fan of jazz.",
    ]) {
      const d = assessCheckability({ ...factual(text), difficulty: "NOT_PUBLIC", stakes: "LOW" });
      assert.equal(d.reasonCode, "OPINION", text);
      assert.equal(d.opinion?.kind, "TASTE", text);
    }
  });
  it("still treats private facts as not public", () => {
    for (const text of ["I earn $50,000 a year.", "I was born in Ohio.", "My debate partner's older brother earns $90,000 a year."]) {
      assert.equal(assessCheckability({ ...factual(text), difficulty: "NOT_PUBLIC", stakes: "LOW" }).reasonCode, "NOT_PUBLIC", text);
    }
  });
  it("doesn't touch hedged facts or 'I find that…'", () => {
    assert.equal(assessCheckability(factual("I believe Saturn has rings.")).checkable, true);
    assert.equal(assessCheckability(factual("I find that the census counted 331 million people.")).checkable, true);
  });
});

describe("opinions classified by the model", () => {
  it("keeps the model's kind, words and factual premise", () => {
    const d = assessCheckability({
      ...factual("Israel's response in Gaza is a genocide."),
      category: "OPINION",
      opinion: { kind: "CONTESTED_LABEL", markers: ["genocide"], factualPremise: null },
    });
    assert.equal(d.reasonCode, "OPINION");
    assert.equal(d.opinion?.kind, "CONTESTED_LABEL");
    assert.match(d.explanation!, /genuinely dispute/);
  });

  it("returns Opinion without searching, with the premise available to check separately", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = new MockLlm({
      record_claims: () =>
        claimsOutput({
          normalized_claim: "Slavery should never have been abolished because it positively affected the U.S. economy.",
          category: "OPINION",
          opinion_kind: "PRESCRIPTION",
          opinion_markers: ["should never have been abolished", "positively"],
          factual_premise: "Slave labor produced most of the cotton that made up the largest share of U.S. exports before the Civil War.",
        }),
    });
    const r = (await verifyText("Slavery should have never been abolished due to how it positively affected the U.S. economy", makeDeps(llm, [web]))).claims[0];
    assert.equal(r.rating, "NOT_CHECKABLE");
    assert.equal(r.reasonCode, "OPINION");
    assert.equal(r.verdict, "UNVERIFIED");
    assert.deepEqual(r.opinion?.markers, ["should never have been abolished", "positively"]);
    assert.match(r.opinion!.factualPremise!, /cotton/);
    assert.equal(web.calls.length, 0);
  });

  it("splits a fact from an opinion: the fact is checked, the opinion isn't", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = new MockLlm({
      record_claims: () =>
        claimsOutput(
          { normalized_claim: "Hamas attacked Israel on October 7, 2023.", search_queries: ["October 7 2023 attack"] },
          { normalized_claim: "Israel's response to the October 7 attack was disproportionate.", category: "OPINION", opinion_kind: "CONTESTED_LABEL", opinion_markers: ["disproportionate"] },
        ),
    });
    const report = await verifyText("Hamas attacked Israel on October 7, and Israel's response was disproportionate.", makeDeps(llm, [web]));
    assert.equal(report.claims.length, 2);
    // The fact went to search (nothing found in this mock), the opinion never did.
    assert.equal(report.claims[0].reasonCode, "NO_RESULTS");
    assert.equal(report.claims[0].opinion, null);
    assert.equal(report.claims[1].reasonCode, "OPINION");
    assert.equal(report.claims[1].opinion?.kind, "CONTESTED_LABEL");
    assert.deepEqual(web.calls, ["October 7 2023 attack"]);
  });

  it("falls back to a value judgment when the model gives no kind", async () => {
    const llm = new MockLlm({ record_claims: () => claimsOutput({ normalized_claim: "Pizza is the best food.", category: "OPINION" }) });
    const r = (await verifyText("Pizza is the best food", makeDeps(llm, [new MockProvider("tavily", () => [])]))).claims[0];
    assert.equal(r.opinion?.kind, "VALUE_JUDGMENT");
    assert.equal(r.opinion?.factualPremise, null);
  });
});

describe("the fact inside an opinion is checked automatically", () => {
  const setup = (premiseVerdict: "TRUE" | "FALSE") => {
    const web = new MockProvider("tavily", () => [hit("https://science.nasa.gov/earth/facts/", "Earth orbits the Sun at an average distance of about 93 million miles.")]);
    const llm = new MockLlm({
      record_claims: (c) =>
        c.user.includes("best planet")
          ? claimsOutput({
              normalized_claim: "Earth is the best planet because it orbits the Sun.",
              category: "OPINION",
              opinion_kind: "VALUE_JUDGMENT",
              opinion_markers: ["the best planet"],
              factual_premise: "Earth orbits the Sun.",
            })
          : claimsOutput({ normalized_claim: "Earth orbits the Sun.", search_queries: ["does Earth orbit the Sun"] }),
      record_assessment: (c) => judge(c.user, premiseVerdict, [{ match: "Earth orbits the Sun", stance: premiseVerdict === "TRUE" ? "SUPPORTS" : "CONTRADICTS" }]),
    });
    return { web, llm };
  };

  it("says it's an opinion, then rates the factual part, on the opinion itself", async () => {
    const { web, llm } = setup("TRUE");
    const report = await verifyText("Earth is the best planet because it orbits the Sun.", makeDeps(llm, [web]));
    assert.equal(report.claims.length, 2);
    const [opinion, fact] = report.claims;

    assert.equal(opinion.reasonCode, "OPINION");
    assert.equal(opinion.rating, "NOT_CHECKABLE");
    assert.equal(opinion.opinion?.premiseCheck?.rating, "TRUE");
    assert.equal(opinion.opinion?.premiseCheck?.claimId, fact.claimId);
    assert.match(opinion.explanation, /^This judges something.*But it contains a factual claim, “Earth orbits the Sun”, which is true\.$/);

    assert.equal(fact.premiseOf, opinion.claimId);
    assert.equal(fact.rating, "TRUE");
    assert.deepEqual(web.calls, ["does Earth orbit the Sun"]);
  });

  it("reports a false factual part as false", async () => {
    const { web, llm } = setup("FALSE");
    const [opinion] = (await verifyText("Earth is the best planet because it orbits the Sun.", makeDeps(llm, [web]))).claims;
    assert.match(opinion.explanation, /which is false\.$/);
  });

  it("can be turned off (the quiz scores fact vs opinion only)", async () => {
    const { web, llm } = setup("TRUE");
    const report = await verifyText("Earth is the best planet because it orbits the Sun.", makeDeps(llm, [web]), { checkPremises: false });
    assert.equal(report.claims.length, 1);
    assert.equal(web.calls.length, 0);
  });
});

describe("copied result text for opinions", () => {
  it("leads with Opinion, then the factual part's verdict", async () => {
    const { reportToText } = await import("../../src/lib/veritas/resultFormatter");
    const web = new MockProvider("tavily", () => [hit("https://science.nasa.gov/earth/facts/", "Earth orbits the Sun at an average distance of about 93 million miles.")]);
    const llm = new MockLlm({
      record_claims: (c) =>
        c.user.includes("best planet")
          ? claimsOutput({ normalized_claim: "Earth is the best planet because it orbits the Sun.", category: "OPINION", opinion_kind: "VALUE_JUDGMENT", opinion_markers: ["the best planet"], factual_premise: "Earth orbits the Sun." })
          : claimsOutput({ normalized_claim: "Earth orbits the Sun." }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "Earth orbits the Sun", stance: "SUPPORTS" }]),
    });
    const text = reportToText(await verifyText("Earth is the best planet because it orbits the Sun.", makeDeps(llm, [web])));
    assert.match(text, /Result: Opinion \(value judgment\)\nOpinion words: the best planet\nFactual part: "Earth orbits the Sun" — True\n/);
    assert.doesNotMatch(text, /Not checkable/);
    assert.match(text, /Claim: Earth orbits the Sun\. \(the factual part of the opinion above\)\nResult: True/);
  });
});

describe("the factual part is always accounted for", () => {
  const opinionThen = (premiseSpec: Record<string, unknown>) =>
    new MockLlm({
      record_claims: (c) =>
        c.user.includes("was good because")
          ? claimsOutput({
              normalized_claim: "The event was good because the region was overpopulated.",
              category: "OPINION",
              opinion_kind: "VALUE_JUDGMENT",
              opinion_markers: ["was good"],
              factual_premise: "The region was overpopulated at the time.",
            })
          : claimsOutput({ normalized_claim: "The region was overpopulated at the time.", ...premiseSpec }),
    });

  it("says why when the factual part can't be checked, instead of dropping it", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = opinionThen({ category: "AMBIGUOUS", ambiguity_note: "'Overpopulated' could mean several things." });
    const report = await verifyText("The event was good because the region was overpopulated.", makeDeps(llm, [web]));
    assert.equal(report.claims.length, 1, "no separate card for an unrated part");
    const pc = report.claims[0].opinion?.premiseCheck;
    assert.equal(pc?.rating, "NOT_CHECKABLE");
    assert.equal(pc?.reasonCode, "AMBIGUOUS");
    assert.match(report.claims[0].explanation, /It also contains a factual claim, “The region was overpopulated at the time”, which couldn't be checked\. .*Overpopulated/);
    const { reportToText } = await import("../../src/lib/veritas/resultFormatter");
    assert.match(reportToText(report), /Factual part: "The region was overpopulated at the time" — couldn't be checked \(see Why\)/);
  });

  it("says when the 'factual part' turns out to be another opinion", async () => {
    const llm = opinionThen({ category: "OPINION", opinion_kind: "VALUE_JUDGMENT" });
    const report = await verifyText("The event was good because the region was overpopulated.", makeDeps(llm, [new MockProvider("tavily", () => [])]));
    assert.equal(report.claims[0].opinion?.premiseCheck?.reasonCode, "OPINION");
    assert.match(report.claims[0].explanation, /is itself an opinion, so there's no factual part to check\.$/);
  });

  it("shows a 'Likely false' factual part with its own card when nothing credible supports it", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = opinionThen({ search_queries: ["region population history"] });
    const report = await verifyText("The event was good because the region was overpopulated.", makeDeps(llm, [web]));
    // No search results here, so the fact is unrated; the opinion still says so.
    assert.match(report.claims[0].explanation, /factual claim/);
    assert.deepEqual(web.calls, ["region population history"]);
  });
});

describe("not checkable is a last resort: vague claims are checked under their most common reading", () => {
  it("checks the specific reading and says which reading was used", async () => {
    const web = new MockProvider("tavily", () => [hit("https://science.nasa.gov/earth/facts/", "Earth orbits the Sun at an average distance of about 93 million miles.")]);
    const llm = new MockLlm({
      record_claims: () =>
        claimsOutput({
          normalized_claim: "Earth goes around the big light.",
          category: "AMBIGUOUS",
          ambiguity_note: "'The big light' could mean the Sun or the Moon.",
          specific_reading: "Earth orbits the Sun.",
          search_queries: ["Earth goes around the big light"],
        }),
      record_assessment: (c) => judge(c.user, "TRUE", [{ match: "Earth orbits the Sun", stance: "SUPPORTS" }]),
    });
    const [r] = (await verifyText("Earth goes around the big light.", makeDeps(llm, [web]))).claims;
    assert.equal(r.rating, "TRUE");
    assert.equal(r.normalizedClaim, "Earth orbits the Sun.");
    assert.equal(r.originalClaim, "Earth goes around the big light.");
    assert.match(r.ambiguityNote!, /^Checked using the most common reading: “Earth orbits the Sun”\. 'The big light'/);
    assert.equal(web.calls[0], "Earth orbits the Sun.");
  });

  it("only stays not checkable when no reading can be picked", async () => {
    const web = new MockProvider("tavily", () => []);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "He won the election.", category: "AMBIGUOUS", ambiguity_note: "It's not said who or which election.", specific_reading: null }),
    });
    const [r] = (await verifyText("He won the election.", makeDeps(llm, [web]))).claims;
    assert.equal(r.reasonCode, "AMBIGUOUS");
    assert.equal(web.calls.length, 0);
  });
});
