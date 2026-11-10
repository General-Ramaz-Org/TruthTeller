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
      return {
        level,
        maxQueries: cfg.maxQueriesPerClaim,
        resultsPerQuery: cfg.resultsPerQuery,
        maxSources: cfg.maxSourcesPerClaim,
        maxExcerptChars: cfg.maxExcerptChars,
        searchDepth: "basic",
        includeClaimQuery: false,
      };
    case "DEEP":
      return {
        level,
        maxQueries: cfg.maxQueriesPerClaim + 1,
        resultsPerQuery: cfg.resultsPerQuery + 3,
        maxSources: cfg.maxSourcesPerClaim + 2,
        maxExcerptChars: cfg.maxExcerptChars * 2,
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

/** The evaluator model: the fast one only for quick checks of non-high-stakes claims. */
export function evaluatorTier(level: CheckLevel, stakes: Stakes): "fast" | "smart" {
  return level === "QUICK" && stakes !== "HIGH" ? "fast" : "smart";
}
