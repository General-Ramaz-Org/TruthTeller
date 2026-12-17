/**
 * A verdict must never contradict its own explanation (the Messier case:
 * "won 4 Stanley Cups with the Rangers" came back Likely true while the
 * explanation said he won one). And the "factual part" of an opinion must be a
 * fact the speaker stated, never the judgment reworded.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { factualOrNull } from "../../src/lib/veritas/claimParser";
import { verifyText } from "../../src/lib/veritas/engine";
import { isSelfContradictory, type Assessment } from "../../src/lib/veritas/verdictEngine";
import { MockLlm, MockProvider, claimsOutput, hit, judge, makeDeps } from "../helpers";

const NHL = hit("https://www.nhl.com/rangers/team/history/1994-stanley-cup", "Mark Messier captained the New York Rangers to the 1994 Stanley Cup, ending a 54-year drought.");
const WIKI = hit("https://en.wikipedia.org/wiki/Mark_Messier", "Messier won five Stanley Cups with the Edmonton Oilers and one with the New York Rangers in 1994.", "Mark Messier", "wikipedia");
const CLAIM = "Mark Messier won four Stanley Cups with the New York Rangers.";
const WRONG_EXPLANATION = "Messier captained the Rangers to the 1994 Cup [S1]; his Rangers total is one Cup, not four [S2].";

const a = (verdict: Assessment["verdict"], leaning: Assessment["leaning"], stances: Array<Assessment["assessments"][number]["stance"]>): Assessment => ({
  assessments: stances.map((stance, i) => ({ source_id: `S${i + 1}`, stance, quote: "q", rationale: "" })),
  verdict,
  leaning,
  leaning_reason: "",
  explanation: "x",
});

describe("spotting an assessment that disagrees with itself", () => {
  it("flags a false verdict or lean with only supporting sources, and the reverse", () => {
    assert.ok(isSelfContradictory(a("FALSE", "UNCERTAIN", ["SUPPORTS", "SUPPORTS"])));
    assert.ok(isSelfContradictory(a("UNVERIFIED", "LIKELY_FALSE", ["SUPPORTS"])));
    assert.ok(isSelfContradictory(a("TRUE", "UNCERTAIN", ["CONTRADICTS"])));
    assert.ok(isSelfContradictory(a("UNVERIFIED", "LIKELY_TRUE", ["CONTRADICTS", "IRRELEVANT"])));
  });
  it("leaves consistent or mixed readings alone", () => {
    assert.ok(!isSelfContradictory(a("FALSE", "UNCERTAIN", ["CONTRADICTS", "SUPPORTS"])));
    assert.ok(!isSelfContradictory(a("TRUE", "UNCERTAIN", ["SUPPORTS", "IRRELEVANT"])));
    assert.ok(!isSelfContradictory(a("UNVERIFIED", "UNCERTAIN", ["SUPPORTS"])));
    assert.ok(!isSelfContradictory(a("FALSE", "UNCERTAIN", ["IRRELEVANT"])));
  });
});

describe("a self-contradicting reading is never shown", () => {
  const setup = (second: "fixed" | "still wrong") => {
    const web = new MockProvider("tavily", () => [NHL]);
    const wiki = new MockProvider("wikipedia", () => [WIKI], "reference");
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: CLAIM, stakes: "LOW", difficulty: "EASY" }),
      record_assessment: (c) =>
        c.tier === "fast" || second === "still wrong"
          ? judge(c.user, "FALSE", [{ match: "1994 Stanley Cup", stance: "SUPPORTS" }, { match: "one with the New York Rangers", stance: "SUPPORTS" }], WRONG_EXPLANATION)
          : judge(c.user, "FALSE", [{ match: "1994 Stanley Cup", stance: "CONTRADICTS" }, { match: "one with the New York Rangers", stance: "CONTRADICTS" }], WRONG_EXPLANATION),
    });
    return { llm, deps: makeDeps(llm, [web, wiki]) };
  };

  it("re-checks with the stronger model and uses the consistent answer (False, not Likely true)", async () => {
    const { llm, deps } = setup("fixed");
    const [r] = (await verifyText("Messier won 4 Stanley Cups with the Rangers", deps)).claims;
    assert.deepEqual(llm.calls.filter((c) => c.tool === "record_assessment").map((c) => c.tier), ["fast", "smart"]);
    assert.equal(r.rating, "FALSE");
  });

  it("if the second reading still disagrees with itself, it doesn't lean either way", async () => {
    const { deps } = setup("still wrong");
    const [r] = (await verifyText("Messier won 4 Stanley Cups with the Rangers", deps)).claims;
    assert.notEqual(r.rating, "LIKELY_TRUE");
    assert.notEqual(r.rating, "TRUE");
    assert.equal(r.sources.filter((s) => s.countsTowardVerdict).length, 0);
    assert.match(r.explanation, /disagreed with itself/);
  });
});

describe("the factual part of an opinion is a fact the speaker stated", () => {
  it("drops a 'fact' that is just the judgment reworded", () => {
    assert.equal(factualOrNull("Mark Messier is one of the most accomplished New York Rangers players in team history."), null);
    assert.equal(factualOrNull("He is among the greatest centers of all time."), null);
    assert.equal(factualOrNull("Jordan is the most celebrated player of his era."), null);
  });
  it("keeps real facts, including measurable 'most' facts", () => {
    assert.equal(factualOrNull("Mark Messier won four Stanley Cups with the New York Rangers."), "Mark Messier won four Stanley Cups with the New York Rangers.");
    assert.equal(factualOrNull("Gretzky scored the most points in NHL history."), "Gretzky scored the most points in NHL history.");
    assert.equal(factualOrNull("Slavery contributed to the growth of the U.S. economy."), "Slavery contributed to the growth of the U.S. economy.");
  });
  it("when the speaker's reason is also its own claim, the opinion links to that one check (Messier case)", async () => {
    const web = new MockProvider("tavily", () => [NHL]);
    const wiki = new MockProvider("wikipedia", () => [WIKI], "reference");
    const llm = new MockLlm({
      record_claims: () =>
        claimsOutput(
          {
            normalized_claim: "Mark Messier is the greatest New York Rangers player ever.",
            category: "OPINION",
            opinion_kind: "VALUE_JUDGMENT",
            opinion_markers: ["the greatest"],
            factual_premise: CLAIM,
            premise: { stakes: "LOW", search_queries: ["Messier Stanley Cups Rangers"], widely_reported_if_true: true },
          },
          { normalized_claim: CLAIM, stakes: "LOW", search_queries: ["Messier Stanley Cups Rangers"] },
        ),
      record_assessment: (c) => judge(c.user, "FALSE", [{ match: "1994 Stanley Cup", stance: "CONTRADICTS" }, { match: "one with the New York Rangers", stance: "CONTRADICTS" }], WRONG_EXPLANATION),
    });
    const report = await verifyText("Mark Messier is the greatest ranger ever after he won 4 stanley cups with them", makeDeps(llm, [web, wiki]));
    assert.equal(report.claims.length, 2, "opinion + the one fact, no softened third card");
    const [opinion, fact] = report.claims;
    assert.equal(fact.rating, "FALSE");
    assert.equal(opinion.opinion?.premiseCheck?.claimId, fact.claimId);
    assert.match(opinion.explanation, /“Mark Messier won four Stanley Cups with the New York Rangers”, which is false\.$/);
  });
});

describe("no invented facts: only what the speaker stated is checked (quiz 2 #7, #29)", async () => {
  const { premiseFromSpeaker } = await import("../../src/lib/veritas/claimParser");
  it("drops a fact the speaker never said", () => {
    assert.equal(premiseFromSpeaker("The New York Rangers have won more Stanley Cups than any other NHL franchise.", "The Rangers are the best franchise in the NHL.", "VALUE_JUDGMENT"), null);
    assert.equal(premiseFromSpeaker("Requiring all students to learn a musical instrument produces measurable benefits for them.", "Every student should have to learn a musical instrument.", "PRESCRIPTION"), null);
    assert.equal(premiseFromSpeaker("Open borders increase economic growth.", "Every country should abolish its national borders.", "PRESCRIPTION"), null);
  });
  it("keeps the facts speakers actually state", () => {
    assert.ok(premiseFromSpeaker("Mark Messier won four Stanley Cups with the New York Rangers.", "Mark Messier is the greatest ranger ever after he won 4 stanley cups with them", "VALUE_JUDGMENT"));
    assert.ok(premiseFromSpeaker("Costa Rica abolished its military in 1948.", "The U.S. should abolish its military because Costa Rica did it in 1948.", "PRESCRIPTION"));
    assert.ok(premiseFromSpeaker("Slavery contributed to the growth of the U.S. economy.", "Slavery positively affected the American economy.", "VALUE_JUDGMENT"));
    assert.ok(premiseFromSpeaker("Pluto is bigger than Earth's Moon.", "Pluto should be a planet again because it is bigger than Earth's Moon.", "PRESCRIPTION"));
  });
});

describe("a False from the faster model is never final on its own (quiz 1 #113, Australia)", () => {
  const GOV = hit("https://www.ga.gov.au/scientific-topics/national-location-information/dimensions/continental-extremities", "Cape York, the northernmost point of mainland Australia, lies at 10°41'S, south of the equator.");
  const ATLAS = hit("https://www.britannica.com/place/Australia", "Australia lies entirely in the Southern Hemisphere, south of the equator.");
  const setup = (fast: "FALSE" | "TRUE", smart: "FALSE" | "TRUE") => {
    const web = new MockProvider("tavily", () => [GOV, ATLAS]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "Australia lies entirely south of the equator.", stakes: "LOW", difficulty: "EASY" }),
      record_assessment: (c) => {
        const v = c.tier === "fast" ? fast : smart;
        const stance = v === "TRUE" ? "SUPPORTS" : "CONTRADICTS";
        return judge(c.user, v, [{ match: "10°41'S", stance }, { match: "Southern Hemisphere", stance }]);
      },
    });
    return { llm, web };
  };

  it("the stronger model confirms or overturns it, and an early answer is shown meanwhile", async () => {
    const { llm, web } = setup("FALSE", "TRUE");
    const shown: Array<{ rating: string; refining?: boolean }> = [];
    const [r] = (
      await verifyText("I believe Australia lies entirely south of the equator.", makeDeps(llm, [web]), {
        onEvent: (e) => e.type === "claim_result" && shown.push({ rating: e.result.rating, refining: e.result.refining }),
      })
    ).claims;
    assert.deepEqual(llm.calls.filter((c) => c.tool === "record_assessment").map((c) => c.tier), ["fast", "smart"]);
    assert.equal(r.rating, "TRUE", "the stronger model's reading is final");
    assert.equal(shown[0].refining, true, "the first answer was marked as an early answer");
    assert.equal(shown.at(-1)!.refining, undefined);
  });

  it("a True from the faster model needs no second look (keeps the speed)", async () => {
    const { llm, web } = setup("TRUE", "TRUE");
    const [r] = (await verifyText("Australia lies entirely south of the equator.", makeDeps(llm, [web]))).claims;
    assert.deepEqual(llm.calls.filter((c) => c.tool === "record_assessment").map((c) => c.tier), ["fast"]);
    assert.equal(r.rating, "TRUE");
  });

  it("a verdict that clashes with its own source tags ('sources disagree') gets a second look (quiz 1 #36)", async () => {
    const NIST1 = hit("https://www.nist.gov/pml/owm/metric-si/si-units-length", "One meter is equal to 100 centimeters.");
    const NIST2 = hit("https://physics.nist.gov/cuu/Units/prefixes.html", "The prefix centi means one hundredth, so a centimeter is a hundredth of a meter.");
    const UNI = hit("https://www.mit.edu/units", "There are 100 centimeters in one meter.");
    const web = new MockProvider("tavily", () => [NIST1, NIST2, UNI]);
    const llm = new MockLlm({
      record_claims: () => claimsOutput({ normalized_claim: "A meter contains 100 centimeters.", stakes: "LOW", difficulty: "EASY" }),
      record_assessment: (c) =>
        c.tier === "fast"
          ? judge(c.user, "TRUE", [{ match: "One meter is equal", stance: "SUPPORTS" }, { match: "centi means", stance: "CONTRADICTS" }, { match: "There are 100", stance: "CONTRADICTS" }])
          : judge(c.user, "TRUE", [{ match: "One meter is equal", stance: "SUPPORTS" }, { match: "centi means", stance: "SUPPORTS" }, { match: "There are 100", stance: "SUPPORTS" }]),
    });
    const [r] = (await verifyText("In my view, a meter contains 100 centimeters.", makeDeps(llm, [web]))).claims;
    assert.deepEqual(llm.calls.filter((c) => c.tool === "record_assessment").map((c) => c.tier), ["fast", "smart"]);
    assert.equal(r.rating, "TRUE");
  });
});
