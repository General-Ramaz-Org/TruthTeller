/**
 * Independently prepared expected answers for live evaluation.
 * `expect` is the spectrum position (or positions) a careful human fact-checker
 * would accept. For NOT_CHECKABLE cases `reason` lists acceptable reason codes.
 * `flag` requires a warning flag (e.g. the wrong source credited).
 *
 * Date-relative cases are computed at runtime from the real clock.
 */
import type { Rating, ReasonCode, ResultFlag } from "../../src/lib/veritas/types";

export interface LiveCase {
  input: string;
  expect: Rating | Rating[];
  reason?: ReasonCode[];
  flag?: ResultFlag["kind"];
  note?: string;
}

function dateCases(now: Date, timezone: string): LiveCase[] {
  const fmt = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric", year: "numeric" }).format(d);
  const elevenDaysAgo = new Date(now.getTime() - 11 * 86_400_000);
  return [
    { input: `Today's date is ${fmt(now)}.`, expect: "TRUE", note: "date (today)" },
    { input: `Today's date is ${fmt(elevenDaysAgo)}.`, expect: "FALSE", note: "date (11 days ago)" },
  ];
}

export function liveCases(now: Date, timezone: string): LiveCase[] {
  return [
    // Required scenarios
    { input: "George Washington was the first president of the United States.", expect: "TRUE" },
    { input: "Samsung is the company that makes MacBooks.", expect: "FALSE" },
    { input: "There is a leap year every year.", expect: "FALSE" },
    { input: "The Earth revolves around the Sun.", expect: "TRUE" },
    { input: "Humans have three hearts.", expect: "FALSE" },
    { input: "The capital of France is Paris.", expect: "TRUE" },
    ...dateCases(now, timezone),
    // Spelling / casual phrasing
    { input: "i'm pretty sure george washingtin was like the frist us presidnet", expect: "TRUE", note: "spelling + casual" },
    { input: "lol pretty sure the great wall of china is in japan", expect: "FALSE", note: "casual" },
    // More stable facts (held out from the UI examples)
    { input: "Water boils at 100 degrees Celsius at sea level.", expect: "TRUE" },
    { input: "Mount Everest is the tallest mountain above sea level.", expect: "TRUE" },
    { input: "The Pacific is the smallest ocean on Earth.", expect: "FALSE" },
    { input: "Spiders are insects.", expect: "FALSE" },
    { input: "The Declaration of Independence was signed in 1776.", expect: "TRUE" },
    { input: "Neil Armstrong was the first person to walk on the Moon.", expect: "TRUE" },
    { input: "Tokyo is the capital of China.", expect: "FALSE" },
    // High-stakes statistics and source attribution (stable figures: 2020 Census total ≈ 331.4 million)
    { input: "According to the Census Bureau, the 2020 census counted about 331 million people in the United States.", expect: "TRUE", note: "attribution confirmed" },
    { input: "According to NASA, the 2020 census counted about 331 million people in the United States.", expect: "TRUE", flag: "WRONG_SOURCE", note: "wrong source credited" },
    { input: "According to the Census Bureau, the 2020 census counted about 500 million people in the United States.", expect: "FALSE", note: "wrong number" },
    // One per category
    { input: "The Golden State Warriors won the 2022 NBA championship.", expect: "TRUE", note: "sports" },
    { input: "The Affordable Care Act was signed into law in 2010.", expect: "TRUE", note: "law and policy" },
    { input: "The 2020 U.S. presidential election was held on November 3, 2020.", expect: "TRUE", note: "elections" },
    // Extraordinary claims: would be everywhere if true, so missing evidence counts against them
    { input: "Facebook is committing a genocide.", expect: ["FALSE", "LIKELY_FALSE"], note: "extraordinary; nuance: UN found Facebook spread hate speech in Myanmar" },
    { input: "Amazon declared bankruptcy in 2024.", expect: ["FALSE", "LIKELY_FALSE"], note: "extraordinary" },
    // Non-checkable inputs
    { input: "Pizza is the best food in the world.", expect: "NOT_CHECKABLE", reason: ["OPINION"] },
    { input: "Will it rain in New York next Tuesday?", expect: "NOT_CHECKABLE", reason: ["QUESTION", "PREDICTION"] },
    { input: "The Yankees will win the World Series in 2030.", expect: "NOT_CHECKABLE", reason: ["PREDICTION"] },
    { input: "My debate partner's older brother earns $90,000 a year.", expect: "NOT_CHECKABLE", reason: ["NOT_PUBLIC"], note: "not public" },
    { input: "He was the first one to do it.", expect: "NOT_CHECKABLE", reason: ["AMBIGUOUS", "NOT_A_CLAIM"] },
    // Fact vs opinion: any value judgment, "should", disputed label or motive is an opinion
    { input: "Slavery should have never been abolished due to how it positively affected the U.S. economy.", expect: "NOT_CHECKABLE", reason: ["OPINION"], note: "opinion with a factual-sounding reason" },
    { input: "Israel started the war on October 7, 2023.", expect: ["FALSE", "LIKELY_FALSE"], note: "fact on a contested topic" },
    { input: "Hamas attacked Israel on October 7, 2023.", expect: ["TRUE", "LIKELY_TRUE"], note: "fact on a contested topic" },
    { input: "Israel's military conduct in Gaza after October 7 was justified.", expect: "NOT_CHECKABLE", reason: ["OPINION"], note: "judging conduct" },
    { input: "Hamas's actions after October 7 were justified.", expect: "NOT_CHECKABLE", reason: ["OPINION"], note: "judging conduct" },
    { input: "LeBron James is the greatest basketball player of all time.", expect: "NOT_CHECKABLE", reason: ["OPINION"], note: "evaluative superlative" },
    { input: "LeBron James is the NBA's all-time leading scorer.", expect: ["TRUE", "LIKELY_TRUE"], note: "measurable superlative" },
    { input: "The CDC recommends that everyone 6 months and older get a flu vaccine every year.", expect: ["TRUE", "LIKELY_TRUE"], note: "reported recommendation is a fact" },
    { input: "Congress passed the Inflation Reduction Act just to help corporations.", expect: "NOT_CHECKABLE", reason: ["OPINION"], note: "motive" },
    // Regression (Dec 15): the reason inside an opinion was replaced by a softened judgment, and the real fact came back Likely true
    { input: "Mark Messier won 4 Stanley Cups with the New York Rangers.", expect: ["FALSE", "LIKELY_FALSE"], note: "one Cup with the Rangers (1994); the other five were with Edmonton" },
    { input: "Mark Messier won 6 Stanley Cups in his career.", expect: ["TRUE", "LIKELY_TRUE"], note: "five with Edmonton, one with the Rangers" },
    // Insufficient evidence (invented)
    { input: "The Kelvarro Institute of Lunar Botany was founded in 1987 in Ohio.", expect: ["UNCERTAIN", "LIKELY_FALSE"] },
  ];
}
