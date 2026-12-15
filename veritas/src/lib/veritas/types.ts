/**
 * Veritas — core types for the verification engine.
 *
 * The engine is framework-agnostic: nothing in src/lib/veritas imports React,
 * Next.js, or browser APIs, so the same engine can be driven by the text form
 * today and by a streaming speech-to-text pipeline later.
 */

/**
 * What the EVIDENCE proved (internal). The user-facing result is `Rating`.
 * MISLEADING: the fact checks out but the speaker credited the wrong source.
 */
export type Verdict = "TRUE" | "FALSE" | "MISLEADING" | "UNVERIFIED";

/** Why a verdict was reached. UNVERIFIED always carries a non-SUPPORTED/CONTRADICTED code. */
export type ReasonCode =
  | "SUPPORTED"
  | "CONTRADICTED"
  | "MISATTRIBUTED"
  | "NOT_PUBLIC"
  | "OPINION"
  | "PREDICTION"
  | "QUESTION"
  | "AMBIGUOUS"
  | "NOT_A_CLAIM"
  | "INSUFFICIENT_EVIDENCE"
  | "CONFLICTING_EVIDENCE"
  | "NO_RESULTS"
  | "SEARCH_FAILED"
  | "LLM_FAILED";

/**
 * The user-facing result: a truth spectrum for factual claims, plus two
 * categories outside it.
 *  TRUE / FALSE                     proven by sources allowed for the claim's stakes
 *  LIKELY_TRUE / UNCERTAIN / LIKELY_FALSE   everything in between, with a stated basis
 *  NOT_CHECKABLE                    opinion, prediction, question, ambiguous, private
 *  COULD_NOT_CHECK                  a system problem (search or AI step failed)
 */
export type Rating = "TRUE" | "LIKELY_TRUE" | "UNCERTAIN" | "LIKELY_FALSE" | "FALSE" | "NOT_CHECKABLE" | "COULD_NOT_CHECK";

/** Why a rating was given, from strongest to weakest grounds. */
export type RatingBasis =
  | "VERIFIED" // proven by sources that meet the stakes rules
  | "EVIDENCE" // sources lean one way but can't settle it (wrong kind, too few, or conflicting)
  | "MISSING_EVIDENCE" // would be widely reported if true, and no credible source reports it
  | "AI_JUDGMENT" // no usable evidence; the AI's background judgment, clearly labelled
  | "NONE"; // not checkable, or couldn't check

export type Leaning = "LIKELY_TRUE" | "UNCERTAIN" | "LIKELY_FALSE";

/** Warnings that can sit on any rating. */
export interface ResultFlag {
  kind: "WRONG_SOURCE";
  label: string;
  note: string;
}

export type EvidenceStrength = "STRONG" | "MODERATE" | "LIMITED" | "NONE";

export type Stance = "SUPPORTS" | "CONTRADICTS" | "IRRELEVANT" | "INSUFFICIENT" | "UNASSESSED";

/**
 * PRIMARY: statistical/scientific agencies, courts, legislatures' records, universities,
 * and an organization's own site for facts about itself.
 * GOV_POLITICAL: official but political offices (White House, members' and governors' pages).
 */
export type SourceTier = "PRIMARY" | "GOV_POLITICAL" | "FACT_CHECK" | "REFERENCE" | "NEWS" | "GENERAL" | "LOW";

/**
 * How hard the information is to find. Decides search EFFORT, never the
 * amount of proof required.
 *  EASY        widely known, stated on many pages
 *  STANDARD    a specific fact on one authoritative page
 *  HARD        a precise figure narrowed by place/time/subgroup, recent data, or a total
 *  NOT_PUBLIC  not published anywhere (private people, internal data, personal experience)
 */
export type Difficulty = "EASY" | "STANDARD" | "HARD" | "NOT_PUBLIC";

/** How much searching a check does: quick (1 search) → standard → deep. */
export type CheckLevel = "QUICK" | "STANDARD" | "DEEP";

/** How much is riding on a claim; decides which sources may settle it. */
export type Stakes = "LOW" | "MEDIUM" | "HIGH";

/**
 * What kind of fact a claim is. Decides which sites are authoritative for it
 * (see claimCategories.ts). MISC uses the general stakes rules.
 */
export type ClaimDomain =
  | "GOVERNMENT_STATISTICS"
  | "LAW_POLICY"
  | "SCIENCE_HEALTH"
  | "ELECTIONS"
  | "SPORTS"
  | "HISTORY_TRIVIA"
  | "MISC";

export interface SourcePolicy {
  stakes: Stakes;
  /** Tiers whose evidence can decide TRUE/FALSE. Other sources are shown as context only. */
  decisiveTiers: SourceTier[];
  /** Minimum independent decisive weight needed for TRUE or FALSE. */
  minWeight: number;
  /** Plain-language summary shown in the UI. */
  description: string;
}

export type AttributionStatus = "CONFIRMED" | "MISATTRIBUTED" | "NOT_CONFIRMED" | "UNKNOWN_SOURCE";

export interface AttributionResult {
  /** The source as the speaker named it, e.g. "the FBI". */
  claimedSource: string;
  /** Official name when Veritas recognises the source. */
  resolvedName: string | null;
  claimedDomains: string[];
  status: AttributionStatus;
  /** Publishers whose official pages actually supported the claim. */
  actualSources: string[];
  note: string;
}

export type ClaimCategory =
  | "FACTUAL"
  | "OPINION"
  | "PREDICTION"
  | "QUESTION"
  | "AMBIGUOUS"
  | "NOT_A_CLAIM";

/**
 * Why a statement is an opinion rather than a fact.
 *  PRESCRIPTION     what should or shouldn't happen ("X should be banned")
 *  VALUE_JUDGMENT   good/bad, right/wrong, moral or immoral
 *  CONTESTED_LABEL  a label credible experts and institutions genuinely dispute for this case
 *  SPECULATION      motives, intentions, or what would have happened otherwise
 *  TASTE            personal preference ("best food")
 */
export type OpinionKind = "PRESCRIPTION" | "VALUE_JUDGMENT" | "CONTESTED_LABEL" | "SPECULATION" | "TASTE";

export interface OpinionInfo {
  kind: OpinionKind;
  /** The speaker's own words that make it an opinion, e.g. ["should have never been abolished"]. */
  markers: string[];
  /** A separate factual premise inside the opinion that could be checked on its own, if there is one. */
  factualPremise: string | null;
  /** How to check the premise, planned in the first analysis so it needs no second one. */
  premisePlan?: { stakes: Stakes; searchQueries: string[]; widelyReportedIfTrue: boolean } | null;
  /** The outcome of checking that premise automatically (its full result is listed separately). */
  premiseCheck?: { claimId: string; rating: Rating; ratingBasis: RatingBasis; reasonCode?: ReasonCode; summary: string } | null;
}

export type TimeSensitivity = "NONE" | "TIME_SENSITIVE" | "CURRENT_CLOCK";

export type ClockUnit = "DATE" | "WEEKDAY" | "MONTH" | "YEAR";

export interface ClockAssertion {
  unit: ClockUnit;
  /** DATE: YYYY-MM-DD, WEEKDAY: Monday…Sunday, MONTH: 01…12, YEAR: YYYY */
  value: string;
}

/** Output of claim extraction + normalization (one per proposition). */
export interface ParsedClaim {
  id: string;
  originalText: string;
  normalizedClaim: string;
  category: ClaimCategory;
  domain: ClaimDomain;
  stakes: Stakes;
  stakesReason: string;
  difficulty: Difficulty;
  difficultyReason: string;
  /** Would this certainly be widely reported if true (genocide, war, a head of state arrested…)? */
  widelyReportedIfTrue: boolean;
  /** The extraction model's background leaning — a labelled last resort when nothing else is available. */
  priorLeaning: Leaning;
  priorReason: string;
  /** The source the speaker credited ("according to the FBI"), if any. */
  attributedSource: string | null;
  /** Official domains the model associates with the attributed source (validated later). */
  attributedDomains: string[];
  /** Agencies or official domains that would be authoritative for this fact. */
  authoritySources: string[];
  categoryReason: string;
  /** Set for OPINION claims: what kind of opinion, and which words make it one. */
  opinion?: OpinionInfo | null;
  ambiguityNote: string | null;
  /** For an AMBIGUOUS claim: its most common specific reading, which is checked instead of giving up. */
  specificReading?: string | null;
  timeSensitivity: TimeSensitivity;
  clockAssertion: ClockAssertion | null;
  searchQueries: string[];
  keyEntities: string[];
}

export type ProviderName = "tavily" | "brave" | "wikipedia" | "google_factcheck" | "clock";

/** A single search hit as returned by a provider, before evaluation. */
export interface RawSearchResult {
  title: string;
  url: string;
  content: string;
  publishedAt: string | null;
  score: number | null;
  provider: ProviderName;
  query: string;
  /** Provider-specific extra, e.g. fact-check rating. */
  publisherHint?: string;
}

/** A retrieved, sanitized, tiered piece of evidence. IDs are S1, S2, … per claim. */
export interface EvidenceRecord {
  id: string;
  title: string;
  url: string | null;
  publisher: string;
  domain: string | null;
  excerpt: string;
  publishedAt: string | null;
  retrievedAt: string;
  provider: ProviderName;
  query: string | null;
  tier: SourceTier;
  tierReason: string;
  /** True when this page belongs to the source the speaker credited. */
  matchesAttribution: boolean;
  /** Records sharing a group are NOT independent corroboration (same site or copied text). */
  independenceGroup: string;
}

/** What the UI shows per source. Built only from EvidenceRecords — never from LLM text. */
export interface SourceCitation {
  id: string;
  title: string;
  url: string | null;
  publisher: string;
  domain: string | null;
  /** A verified verbatim quote from the retrieved text when one exists, else the start of the excerpt. */
  excerpt: string;
  excerptIsVerifiedQuote: boolean;
  stance: Stance;
  rationale: string | null;
  tier: SourceTier;
  tierReason: string;
  publishedAt: string | null;
  retrievedAt: string;
  provider: ProviderName;
  independenceGroup: string;
  cited: boolean;
  /** False when the source's stance is shown for context but its tier can't decide this claim. */
  countsTowardVerdict: boolean;
  matchesAttribution: boolean;
}

export interface ClaimTimings {
  searchMs: number;
  evaluateMs: number;
  totalMs: number;
}

export interface ClaimResult {
  claimId: string;
  originalClaim: string;
  normalizedClaim: string;
  category: ClaimCategory;
  domain: ClaimDomain;
  stakes: Stakes;
  stakesReason: string;
  difficulty: Difficulty;
  /** Levels tried in order, e.g. ["QUICK", "STANDARD"] when the quick check escalated. Empty if no search ran. */
  checkPath: CheckLevel[];
  sourcePolicy: SourcePolicy;
  attribution: AttributionResult | null;
  /** User-facing spectrum position. */
  rating: Rating;
  ratingBasis: RatingBasis;
  /** One plain-language sentence explaining the basis. */
  ratingNote: string;
  flags: ResultFlag[];
  /** The evaluator's leaning when evidence couldn't settle the claim (AI judgment). */
  modelLeaning: { leaning: Leaning; reason: string } | null;
  /** What the evidence proved (internal; drives `rating`). */
  verdict: Verdict;
  reasonCode: ReasonCode;
  evidenceStrength: EvidenceStrength;
  explanation: string;
  /** Present when the deterministic gate overrode the model's proposed verdict. */
  gateNote: string | null;
  modelProposedVerdict: Verdict | null;
  ambiguityNote: string | null;
  /** Present when the statement is an opinion (rating NOT_CHECKABLE, reason OPINION). */
  opinion: OpinionInfo | null;
  /** Set when this result is the factual premise of an opinion, checked automatically: the opinion's claimId. */
  premiseOf?: string;
  /** True on an early result that is shown while a deeper search is still running; the final result replaces it. */
  refining?: boolean;
  sources: SourceCitation[];
  stats: {
    sourcesConsidered: number;
    independentSupporting: number;
    independentContradicting: number;
    supportWeight: number;
    contradictWeight: number;
  };
  searchQueries: string[];
  providersUsed: ProviderName[];
  providerErrors: string[];
  timeSensitivity: TimeSensitivity;
  cached: boolean;
  verifiedAt: string;
  timings: ClaimTimings;
}

export interface VerificationReport {
  id: string;
  mode: "LIVE" | "DEMO";
  input: string;
  timezone: string;
  verifiedAt: string;
  durationMs: number;
  timings: { parseMs: number; claimsMs: number; totalMs: number };
  claims: ClaimResult[];
  warnings: string[];
}

export type PipelineStage = "ANALYZING" | "SEARCHING" | "EVALUATING" | "GENERATING";

/** Progress events emitted by the engine. These are only emitted when the work actually happens. */
export type VerificationEvent =
  | { type: "stage"; stage: PipelineStage; status: "start" | "done" | "skipped"; claimId?: string; detail?: string }
  | { type: "claims"; claims: Array<Pick<ParsedClaim, "id" | "normalizedClaim" | "category">> }
  | { type: "claim_result"; result: ClaimResult }
  | { type: "result"; report: VerificationReport }
  | { type: "error"; code: string; message: string };

export class VeritasError extends Error {
  constructor(
    public code:
      | "INPUT_INVALID"
      | "NOT_CONFIGURED"
      | "LLM_FAILED"
      | "SEARCH_FAILED"
      | "TIMEOUT"
      | "RATE_LIMITED",
    message: string,
  ) {
    super(message);
    this.name = "VeritasError";
  }
}
