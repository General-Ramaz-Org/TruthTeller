/**
 * Live listening: sentence detection, what gets checked, the check queue,
 * and the debate consent rules.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addRound, affirmMediator, consentStatus, createDebate, roundTally, signParticipant, updateRound, withdrawParticipant } from "../../src/lib/live/debate";
import { CheckQueue, SentenceSegmenter, splitSentences, triage } from "../../src/lib/live/pipeline";

describe("splitting speech into sentences", () => {
  it("splits on sentence ends but not on abbreviations or decimals", () => {
    const r = splitSentences("The U.S. unemployment rate hit 14.7 percent in April 2020. Dr. Smith agreed. And then");
    assert.deepEqual(r.sentences, ["The U.S. unemployment rate hit 14.7 percent in April 2020.", "Dr. Smith agreed."]);
    assert.equal(r.rest, "And then");
  });

  it("treats a pause-delimited piece without punctuation as one sentence", () => {
    const seg = new SentenceSegmenter();
    assert.deepEqual(seg.add("the FBI reported that violent crime fell in 2023", 0), ["the FBI reported that violent crime fell in 2023"]);
  });

  it("holds short bits until the next piece, or lets them go after a pause", () => {
    const seg = new SentenceSegmenter(6, 3000);
    assert.deepEqual(seg.add("crime fell", 0), []);
    assert.deepEqual(seg.add("by twelve percent last year nationally", 500), ["crime fell by twelve percent last year nationally"]);
    assert.deepEqual(seg.add("that is simply false", 1000), []);
    assert.deepEqual(seg.tick(2000), [], "not yet");
    assert.deepEqual(seg.tick(4500), ["that is simply false"]);
  });

  it("joins a very short sentence onto the next one", () => {
    const seg = new SentenceSegmenter();
    assert.deepEqual(seg.add("That's wrong. Unemployment was 3.5 percent in 2019.", 0), ["That's wrong. Unemployment was 3.5 percent in 2019."]);
  });

  it("cuts very long run-ons into checkable pieces", () => {
    const seg = new SentenceSegmenter(6, 3000, 10);
    const out = seg.add(Array.from({ length: 25 }, (_, i) => `w${i}`).join(" "), 0);
    assert.equal(out.length, 3);
  });
});

describe("deciding what to check", () => {
  it("skips pleasantries, questions and tiny bits", () => {
    assert.equal(triage("Thank you judges and good evening everyone").check, false);
    assert.equal(triage("Why would anyone believe that?").check, false);
    assert.equal(triage("Is that really true").check, false);
    assert.equal(triage("I agree").check, false);
  });

  it("puts statistics, credited sources and records first", () => {
    for (const s of [
      "Unemployment hit 14.7 percent in April 2020.",
      "According to the FBI violent crime fell last year.",
      "The CDC says most adults should get a flu shot.",
      "This was the largest tax cut in American history.",
      "Wages rose faster than inflation under this policy.",
    ]) {
      const t = triage(s);
      assert.equal(t.check, true, s);
      assert.equal(t.priority, "high", s);
    }
  });

  it("still checks plain claims and opinions (opinions are labelled instantly, no search)", () => {
    assert.deepEqual(triage("Hamas attacked Israel that morning."), { check: true, priority: "normal" });
    assert.deepEqual(triage("Pineapple belongs on pizza, everyone knows it."), { check: true, priority: "normal" });
  });

  it("checks a sentence without buzzwords at normal priority", () => {
    assert.deepEqual(triage("My opponent's plan would hurt working families."), { check: true, priority: "normal" });
  });
});

describe("the check queue", () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("runs high-priority sentences first", async () => {
    const order: string[] = [];
    const q = new CheckQueue<string>({ concurrency: 1, run: async (s) => void order.push(s) });
    q.push("a", "normal"); // starts at once
    q.push("b", "normal");
    q.push("c", "high");
    await wait(10);
    assert.deepEqual(order, ["a", "c", "b"]);
  });

  it("drops the oldest ordinary sentence when speech outpaces checking", async () => {
    const dropped: string[] = [];
    const q = new CheckQueue<string>({ concurrency: 1, maxWaiting: 2, run: async () => void (await wait(50)), onDrop: (s) => dropped.push(s) });
    q.push("running", "normal");
    q.push("n1", "normal");
    q.push("h1", "high");
    q.push("n2", "normal");
    assert.deepEqual(dropped, ["n1"]);
    q.clear();
    assert.deepEqual(dropped, ["n1", "h1", "n2"]);
  });
});

describe("debate consent rules", () => {
  const base = () =>
    createDebate({
      name: "Practice round",
      mediator: { name: "Ms. Lee", organization: "Debate club" },
      participants: [
        { name: "Ava", side: "AFF", under18: false, guardianName: null },
        { name: "Ben", side: "NEG", under18: true, guardianName: null },
      ],
    });

  it("won't listen until the mediator affirms and every speaker signs", () => {
    let d = base();
    assert.equal(consentStatus(d).ready, false);
    assert.ok(consentStatus(d).missing.includes("The mediator's affirmation"));
    d = affirmMediator(d);
    d = signParticipant(d, d.participants[0].id, null);
    d = signParticipant(d, d.participants[1].id, null);
    assert.deepEqual(consentStatus(d).missing, ["A parent or guardian's consent for Ben"]);
    d = signParticipant(d, d.participants[1].id, "Ben's mom");
    assert.equal(consentStatus(d).ready, true);
  });

  it("stops being ready when anyone withdraws", () => {
    let d = affirmMediator(base());
    for (const p of d.participants) d = signParticipant(d, p.id, "Guardian");
    d = withdrawParticipant(d, d.participants[0].id);
    const s = consentStatus(d);
    assert.equal(s.ready, false);
    assert.ok(s.missing.includes("Ava withdrew consent"));
    assert.ok(s.missing.includes("At least one Affirmative speaker"));
  });

  it("needs a speaker on each side", () => {
    const d = createDebate({ name: "x", mediator: { name: "M", organization: "" }, participants: [{ name: "A", side: "AFF", under18: false, guardianName: null }] });
    assert.ok(consentStatus(d).missing.includes("At least one Negative speaker"));
  });

  it("numbers rounds and tallies verdicts per side", () => {
    let d = addRound(addRound(base(), "Q1", ""), "Q2", "bg");
    assert.deepEqual(d.rounds.map((r) => r.number), [1, 2]);
    const r = (rating: string, reasonCode = "SUPPORTED", premiseOf?: string) => ({ rating, reasonCode, premiseOf }) as never;
    d = updateRound(d, d.rounds[0].id, (round) => ({
      ...round,
      checks: [
        { id: "k1", side: "AFF", heard: "", at: 0, priority: "high", status: "done", results: [r("TRUE"), r("NOT_CHECKABLE", "OPINION"), r("FALSE", "CONTRADICTED", "c1")] },
        { id: "k2", side: "NEG", heard: "", at: 0, priority: "high", status: "done", results: [r("LIKELY_FALSE", "INSUFFICIENT_EVIDENCE")] },
      ],
    }));
    const t = roundTally(d.rounds[0]);
    assert.deepEqual(t.AFF, { claims: 2, trueish: 1, falseish: 0, opinions: 1, unsettled: 0 }, "the opinion's factual-part card isn't double-counted");
    assert.deepEqual(t.NEG, { claims: 1, trueish: 0, falseish: 1, opinions: 0, unsettled: 0 });
  });
});
