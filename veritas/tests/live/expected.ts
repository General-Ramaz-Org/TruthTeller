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
    // Extraordinary claims: would be everywhere if true, so missing evidence counts against them
    { input: "Facebook is committing a genocide.", expect: ["FALSE", "LIKELY_FALSE"], note: "extraordinary; nuance: UN found Facebook spread hate speech in Myanmar" },
    { input: "Amazon declared bankruptcy in 2024.", expect: ["FALSE", "LIKELY_FALSE"], note: "extraordinary" },
    // Non-checkable inputs
    { input: "Pizza is the best food in the world.", expect: "NOT_CHECKABLE", reason: ["OPINION"] },
    { input: "Will it rain in New York next Tuesday?", expect: "NOT_CHECKABLE", reason: ["QUESTION", "PREDICTION"] },
    { input: "The Yankees will win the World Series in 2030.", expect: "NOT_CHECKABLE", reason: ["PREDICTION"] },
    { input: "My debate partner's older brother earns $90,000 a year.", expect: "NOT_CHECKABLE", reason: ["NOT_PUBLIC"], note: "not public" },
    { input: "He was the first one to do it.", expect: "NOT_CHECKABLE", reason: ["AMBIGUOUS", "NOT_A_CLAIM"] },
    // Insufficient evidence (invented)
    { input: "The Kelvarro Institute of Lunar Botany was founded in 1987 in Ohio.", expect: ["UNCERTAIN", "LIKELY_FALSE"] },
  ];
}
