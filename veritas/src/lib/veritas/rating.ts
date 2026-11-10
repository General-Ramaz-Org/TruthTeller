import { TIER_WEIGHT } from "./sourceEvaluator";
import type { ClaimResult, Leaning, ParsedClaim, Rating, RatingBasis, ReasonCode, ResultFlag, SourceCitation } from "./types";

const NOT_CHECKABLE: ReasonCode[] = ["OPINION", "PREDICTION", "QUESTION", "AMBIGUOUS", "NOT_A_CLAIM", "NOT_PUBLIC"];
const COULD_NOT_CHECK: ReasonCode[] = ["SEARCH_FAILED", "LLM_FAILED"];

/** Minimum verified weight (any source type) for evidence to tip an unproven claim to "Likely". */
const LEAN_MIN_WEIGHT = 2;

export interface RatingOutcome {
  rating: Rating;
  ratingBasis: RatingBasis;
  ratingNote: string;
  flags: ResultFlag[];
}

/** Verified stance weight per side, counting every source type once per independent group. */
export function leanWeights(sources: SourceCitation[]): { support: number; contradict: number; supporters: string[]; contradictors: string[] } {
  const side = (stance: "SUPPORTS" | "CONTRADICTS") => {
    const best = new Map<string, number>();
    const names = new Set<string>();
    for (const s of sources) {
      if (s.stance !== stance || !s.excerptIsVerifiedQuote) continue;
      best.set(s.independenceGroup, Math.max(best.get(s.independenceGroup) ?? 0, TIER_WEIGHT[s.tier] ?? 1));
      names.add(s.publisher);
    }
    return { weight: [...best.values()].reduce((a, b) => a + b, 0), names: [...names] };
  };
  const sup = side("SUPPORTS");
  const con = side("CONTRADICTS");
  return { support: sup.weight, contradict: con.weight, supporters: sup.names, contradictors: con.names };
}

function names(xs: string[], max = 2): string {
  const shown = xs.slice(0, max);
  const more = xs.length - shown.length;
  return shown.join(" and ") + (more > 0 ? ` and ${more} other${more === 1 ? "" : "s"}` : "");
}

const leanToRating = (l: Leaning): Rating => l;

/**
 * Place a claim on the spectrum. Order of grounds, strongest first:
 *   1. proven verdicts (TRUE/FALSE) stay as they are;
 *   2. verified evidence that leans one way but can't settle the claim;
 *   3. missing evidence for a claim that would be widely reported if true;
 *   4. the AI's labelled judgment (evaluator's, else the extraction model's prior).
 * Judgment never overrides evidence: steps 3–4 only run when step 2 found no lean.
 */
export function rateResult(result: ClaimResult, claim: Pick<ParsedClaim, "widelyReportedIfTrue" | "priorLeaning" | "priorReason" | "stakes">): RatingOutcome {
  const flags: ResultFlag[] = [];
  if (result.verdict === "MISLEADING" && result.attribution) {
    flags.push({ kind: "WRONG_SOURCE", label: "Wrong source credited", note: result.attribution.note });
  }

  if (NOT_CHECKABLE.includes(result.reasonCode)) {
    return { rating: "NOT_CHECKABLE", ratingBasis: "NONE", ratingNote: result.explanation, flags };
  }
  if (COULD_NOT_CHECK.includes(result.reasonCode)) {
    return { rating: "COULD_NOT_CHECK", ratingBasis: "NONE", ratingNote: "A search or analysis step failed, so this isn't a judgment about the claim. Try again.", flags };
  }
  if (result.verdict === "TRUE" || result.verdict === "MISLEADING") {
    return { rating: "TRUE", ratingBasis: "VERIFIED", ratingNote: "Confirmed by sources that meet the rules for this claim.", flags };
  }
  if (result.verdict === "FALSE") {
    return { rating: "FALSE", ratingBasis: "VERIFIED", ratingNote: "Contradicted by sources that meet the rules for this claim.", flags };
  }

  // ── Unproven: find the strongest honest grounds for a lean ──
  const w = leanWeights(result.sources);
  const stakesWord = claim.stakes === "HIGH" ? "a high-stakes" : claim.stakes === "MEDIUM" ? "a medium-stakes" : "this";

  if (result.reasonCode === "CONFLICTING_EVIDENCE") {
    if (w.support >= LEAN_MIN_WEIGHT && w.support >= 2 * w.contradict)
      return { rating: "LIKELY_TRUE", ratingBasis: "EVIDENCE", ratingNote: `Sources disagree, but most of the evidence supports it (${names(w.supporters)}).`, flags };
    if (w.contradict >= LEAN_MIN_WEIGHT && w.contradict >= 2 * w.support)
      return { rating: "LIKELY_FALSE", ratingBasis: "EVIDENCE", ratingNote: `Sources disagree, but most of the evidence contradicts it (${names(w.contradictors)}).`, flags };
    return { rating: "UNCERTAIN", ratingBasis: "EVIDENCE", ratingNote: "Reliable sources disagree about this.", flags };
  }

  if (w.support >= LEAN_MIN_WEIGHT && w.contradict === 0)
    return {
      rating: "LIKELY_TRUE",
      ratingBasis: "EVIDENCE",
      ratingNote: `Supported by ${names(w.supporters)}, but not by enough of the sources that can settle ${stakesWord} claim.`,
      flags,
    };
  if (w.contradict >= LEAN_MIN_WEIGHT && w.support === 0)
    return {
      rating: "LIKELY_FALSE",
      ratingBasis: "EVIDENCE",
      ratingNote: `Contradicted by ${names(w.contradictors)}, but not by enough of the sources that can settle ${stakesWord} claim.`,
      flags,
    };
  if (w.support > 0 && w.contradict > 0) {
    return { rating: "UNCERTAIN", ratingBasis: "EVIDENCE", ratingNote: "The little evidence found points both ways.", flags };
  }

  // No usable lean from evidence. A claim that would be everywhere if true, but isn't: that silence is evidence.
  const searchesWorked = result.providersUsed.length > 0;
  if (claim.widelyReportedIfTrue && searchesWorked && w.support === 0) {
    return {
      rating: "LIKELY_FALSE",
      ratingBasis: "MISSING_EVIDENCE",
      ratingNote: "If this were true it would be widely documented, and no credible source reports it.",
      flags,
    };
  }

  // Last resort: the AI's judgment, clearly labelled.
  const leaning = result.modelLeaning ?? (claim.priorLeaning ? { leaning: claim.priorLeaning, reason: claim.priorReason } : null);
  if (leaning && leaning.leaning !== "UNCERTAIN") {
    return {
      rating: leanToRating(leaning.leaning),
      ratingBasis: "AI_JUDGMENT",
      ratingNote: `AI judgment, not verified${leaning.reason ? `: ${leaning.reason}` : "."}`,
      flags,
    };
  }
  return {
    rating: "UNCERTAIN",
    ratingBasis: leaning ? "AI_JUDGMENT" : "NONE",
    ratingNote: result.reasonCode === "NO_RESULTS" ? "No usable sources were found, and there's no strong reason to lean either way." : "The evidence doesn't lean clearly either way.",
    flags,
  };
}

export function applyRating(result: ClaimResult, claim: Parameters<typeof rateResult>[1]): ClaimResult {
  return { ...result, ...rateResult(result, claim) };
}
