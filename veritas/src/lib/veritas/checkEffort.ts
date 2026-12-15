import type { EngineConfig } from "./config";
import type { CheckLevel, Difficulty, Stakes } from "./types";

/**
 * Search effort per check level. Difficulty picks where a check STARTS;
 * it never changes what counts as proof (that is the stakes policy).
 */
export interface EffortProfile {
  level: CheckLevel;
  maxQueries: number;
  resultsPerQuery: number;
  maxSources: number;
  maxExcerptChars: number;
  /** Tavily "advanced" search returns more relevant passages but is slower and costs 2 credits. */
  searchDepth: "basic" | "advanced";
  /** Add the claim itself as an extra search query. */
  includeClaimQuery: boolean;
}

export function effortFor(level: CheckLevel, cfg: EngineConfig): EffortProfile {
  switch (level) {
    case "QUICK":
      return {
        level,
        maxQueries: 1,
        resultsPerQuery: Math.min(4, cfg.resultsPerQuery),
        maxSources: Math.min(5, cfg.maxSourcesPerClaim),
        maxExcerptChars: Math.min(900, cfg.maxExcerptChars),
        searchDepth: "basic",
        includeClaimQuery: false,
      };
    case "STANDARD":
      // Two targeted searches and six sources settle most claims; more mostly adds reading time.
      return {
        level,
        maxQueries: Math.min(2, cfg.maxQueriesPerClaim),
        resultsPerQuery: cfg.resultsPerQuery,
        maxSources: Math.min(6, cfg.maxSourcesPerClaim),
        maxExcerptChars: Math.min(1000, cfg.maxExcerptChars),
        searchDepth: "basic",
        includeClaimQuery: false,
      };
    case "DEEP":
      return {
        level,
        maxQueries: cfg.maxQueriesPerClaim + 1,
        resultsPerQuery: cfg.resultsPerQuery + 3,
        // More candidates are searched, but the AI reads only the best 8 at 1,500 characters:
        // reading 10 long excerpts was the single slowest step measured (about 11 s).
        maxSources: Math.min(8, cfg.maxSourcesPerClaim),
        maxExcerptChars: Math.min(1500, Math.round(cfg.maxExcerptChars * 1.25)),
        searchDepth: "advanced",
        includeClaimQuery: true,
      };
  }
}

/**
 * Where a check starts. Hard trivia is not worth a deep search, so
 * low-stakes HARD claims start (and stay) at STANDARD.
 */
export function startLevel(difficulty: Difficulty, stakes: Stakes): CheckLevel {
  if (difficulty === "EASY") return "QUICK";
  if (difficulty === "HARD") return stakes === "LOW" ? "STANDARD" : "DEEP";
  return "STANDARD";
}

/** The next level to try when a check came back without enough evidence, or null to stop. */
export function nextLevel(level: CheckLevel, stakes: Stakes): CheckLevel | null {
  if (level === "QUICK") return "STANDARD";
  if (level === "STANDARD") return stakes === "LOW" ? null : "DEEP";
  return null;
}

/** Rough time a level needs; escalation only happens if this much of the claim's time budget is left. */
export const LEVEL_MIN_REMAINING_MS: Record<CheckLevel, number> = { QUICK: 3000, STANDARD: 6000, DEEP: 12000 };

/**
 * The evaluator model. The fast one judges evidence for low and medium stakes
 * claims (the evidence gate still verifies every quote and applies the same
 * proof rules); the stronger, slower one is kept for high stakes and deep checks.
 */
export function evaluatorTier(level: CheckLevel, stakes: Stakes): "fast" | "smart" {
  return stakes === "HIGH" || level === "DEEP" ? "smart" : "fast";
}

/**
 * The lanes, for reference and for the UI. Which lane a claim is in follows
 * from its category, stakes and difficulty; the time is a target, not a cutoff.
 */
export const LANES = {
  INSTANT: { label: "Instant", targetMs: 2000, what: "Opinions with nothing factual, questions, predictions, private information, today's date" },
  QUICK: { label: "Common knowledge", targetMs: 3000, what: "Easy, low or medium stakes facts" },
  STANDARD: { label: "Standard", targetMs: 5000, what: "Ordinary facts: history, science, sports" },
  OFFICIAL: { label: "Official record", targetMs: 8000, what: "High stakes: statistics, law, elections, checked against official sources" },
  DEEP: { label: "Deep", targetMs: 12000, what: "Hard, important facts; an early answer is shown while it runs" },
} as const;
