import type { AttributionStatus, CheckLevel, ClaimResult, OpinionKind, Rating, RatingBasis, EvidenceStrength, PipelineStage, ReasonCode, SourceTier, Stakes, Stance, Verdict } from "@/lib/veritas/types";

export const VERDICT_STYLE: Record<Verdict, { text: string; rule: string; glow: string; tone: "pos" | "neg" | "misleading" | "unverified"; word: string }> = {
  TRUE: { text: "text-true", rule: "bg-true", glow: "shadow-[0_0_60px_-20px_rgba(67,209,151,0.55)]", tone: "pos", word: "True" },
  FALSE: { text: "text-false", rule: "bg-false", glow: "shadow-[0_0_60px_-20px_rgba(242,100,111,0.55)]", tone: "neg", word: "False" },
  MISLEADING: { text: "text-misleading", rule: "bg-misleading", glow: "shadow-[0_0_60px_-20px_rgba(238,166,63,0.5)]", tone: "misleading", word: "Misleading" },
  UNVERIFIED: { text: "text-unverified", rule: "bg-unverified", glow: "shadow-[0_0_60px_-24px_rgba(154,166,189,0.35)]", tone: "unverified", word: "Unverified" },
};

/** Visual style per spectrum position. Proven results get full colour, "Likely" results a softer version. */
export const RATING_STYLE: Record<Rating, { word: string; text: string; rule: string; glow: string; onSpectrum: boolean }> = {
  TRUE: { word: "True", text: "text-true", rule: "bg-true", glow: "shadow-[0_0_60px_-20px_rgba(67,209,151,0.55)]", onSpectrum: true },
  LIKELY_TRUE: { word: "Likely true", text: "text-likely-true", rule: "bg-likely-true", glow: "shadow-[0_0_60px_-26px_rgba(143,207,174,0.4)]", onSpectrum: true },
  UNCERTAIN: { word: "Uncertain", text: "text-unverified", rule: "bg-unverified", glow: "shadow-[0_0_60px_-26px_rgba(154,166,189,0.3)]", onSpectrum: true },
  LIKELY_FALSE: { word: "Likely false", text: "text-likely-false", rule: "bg-likely-false", glow: "shadow-[0_0_60px_-26px_rgba(236,154,161,0.4)]", onSpectrum: true },
  FALSE: { word: "False", text: "text-false", rule: "bg-false", glow: "shadow-[0_0_60px_-20px_rgba(242,100,111,0.55)]", onSpectrum: true },
  NOT_CHECKABLE: { word: "Not checkable", text: "text-muted", rule: "bg-rule", glow: "", onSpectrum: false },
  COULD_NOT_CHECK: { word: "Couldn't check", text: "text-muted", rule: "bg-rule", glow: "", onSpectrum: false },
};

export const SPECTRUM: Rating[] = ["TRUE", "LIKELY_TRUE", "UNCERTAIN", "LIKELY_FALSE", "FALSE"];

export const BASIS_LABEL: Record<RatingBasis, string> = {
  VERIFIED: "Proven",
  EVIDENCE: "Based on evidence that can't settle it",
  MISSING_EVIDENCE: "Based on missing evidence",
  AI_JUDGMENT: "AI judgment",
  NONE: "",
};

/** History entries saved before the spectrum existed have no rating; derive one. */
export function ratingOf(c: Pick<ClaimResult, "verdict" | "reasonCode"> & { rating?: Rating }): Rating {
  if (c.rating) return c.rating;
  if (c.verdict === "TRUE" || c.verdict === "MISLEADING") return "TRUE";
  if (c.verdict === "FALSE") return "FALSE";
  if (["OPINION", "PREDICTION", "QUESTION", "AMBIGUOUS", "NOT_A_CLAIM", "NOT_PUBLIC"].includes(c.reasonCode)) return "NOT_CHECKABLE";
  if (["SEARCH_FAILED", "LLM_FAILED"].includes(c.reasonCode)) return "COULD_NOT_CHECK";
  return "UNCERTAIN";
}

export const REASON_LABEL: Record<ReasonCode, string> = {
  SUPPORTED: "Supported by evidence",
  CONTRADICTED: "Contradicted by evidence",
  MISATTRIBUTED: "Wrong source credited",
  NOT_PUBLIC: "Not publicly verifiable",
  OPINION: "Opinion",
  PREDICTION: "Prediction",
  QUESTION: "Question, not a claim",
  AMBIGUOUS: "Ambiguous",
  NOT_A_CLAIM: "No factual claim",
  INSUFFICIENT_EVIDENCE: "Not enough evidence",
  CONFLICTING_EVIDENCE: "Sources conflict",
  NO_RESULTS: "No sources found",
  SEARCH_FAILED: "Search unavailable",
  LLM_FAILED: "Analysis failed",
};

export const OPINION_KIND_LABEL: Record<OpinionKind, string> = {
  PRESCRIPTION: "What should happen",
  VALUE_JUDGMENT: "Value judgment",
  CONTESTED_LABEL: "Disputed label",
  SPECULATION: "Motive or what-if",
  TASTE: "Personal taste",
};

export const STRENGTH_LABEL: Record<EvidenceStrength, { word: string; bars: number }> = {
  STRONG: { word: "Strong evidence", bars: 3 },
  MODERATE: { word: "Moderate evidence", bars: 2 },
  LIMITED: { word: "Limited evidence", bars: 1 },
  NONE: { word: "No usable evidence", bars: 0 },
};

export const STAGE_LABEL: Record<PipelineStage, string> = {
  ANALYZING: "Analyzing claim",
  SEARCHING: "Searching sources",
  EVALUATING: "Evaluating evidence",
  GENERATING: "Generating verdict",
};

export const TIER_LABEL: Record<SourceTier, string> = {
  PRIMARY: "Official",
  GOV_POLITICAL: "Political office",
  FACT_CHECK: "Fact-checker",
  REFERENCE: "Reference",
  NEWS: "News",
  GENERAL: "General web",
  LOW: "User-generated",
};

export const STANCE_LABEL: Record<Stance, { word: string; tone: "pos" | "neg" | "neutral" | "unverified" }> = {
  SUPPORTS: { word: "Supports", tone: "pos" },
  CONTRADICTS: { word: "Contradicts", tone: "neg" },
  INSUFFICIENT: { word: "Inconclusive", tone: "unverified" },
  IRRELEVANT: { word: "Not relevant", tone: "neutral" },
  UNASSESSED: { word: "Not assessed", tone: "neutral" },
};

export const STAKES_LABEL: Record<Stakes, string> = {
  LOW: "Everyday fact",
  MEDIUM: "Medium stakes",
  HIGH: "High stakes",
};

export const CHECK_LABEL: Record<CheckLevel, string> = {
  QUICK: "Quick check",
  STANDARD: "Standard check",
  DEEP: "Deep check",
};

export const ATTRIBUTION_LABEL: Record<AttributionStatus, { word: string; tone: "pos" | "misleading" | "neutral" }> = {
  CONFIRMED: { word: "Source confirmed", tone: "pos" },
  MISATTRIBUTED: { word: "Wrong source", tone: "misleading" },
  NOT_CONFIRMED: { word: "Not confirmed", tone: "neutral" },
  UNKNOWN_SOURCE: { word: "Source not on file", tone: "neutral" },
};

export const EXAMPLES = [
  "Samsung makes MacBooks.",
  "George Washington was the first president of the United States.",
  "Today's date is October 1, 2026.",
  "According to the Census Bureau, the 2020 census counted about 331 million people in the United States.",
  "According to NASA, the 2020 census counted about 331 million people in the United States.",
  "i'm pretty sure the eiffel tower is in rome lol",
  "Paris is the capital of France and the Earth revolves around the Sun.",
  "Pineapple belongs on pizza.",
];

export function formatMs(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
