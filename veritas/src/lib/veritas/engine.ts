import { TTLCache } from "./cache";
import { parseClaims } from "./claimParser";
import type { EngineConfig } from "./config";
import { applyRating } from "./rating";
import { evaluatorTier, effortFor, LEVEL_MIN_REMAINING_MS, nextLevel, startLevel } from "./checkEffort";
import { buildSearchPlan, retrieveEvidence, type RetrievalOptions } from "./evidenceRetriever";
import { assessCheckability } from "./factCheckabilityClassifier";
import type { LlmClient } from "./llm";
import type { SearchProvider } from "./providers/webSearchProvider";
import { clockResult, fromGate, unverifiedResult } from "./resultFormatter";
import { generateSearchQueries } from "./searchQueryGenerator";
import { officialSearchDomains, policyFor } from "./sourcePolicy";
import { checkClockClaim, localParts, resolveTimezone } from "./temporal";
import {
  type CheckLevel,
  type Leaning,
  type ClaimResult,
  type Verdict,
  type ParsedClaim,
  type Rating,
  type RawSearchResult,
  type VerificationEvent,
  type VerificationReport,
  VeritasError,
} from "./types";
import { applyEvidenceGate, assessEvidence, evaluateAttribution, isSelfContradictory, neutralize } from "./verdictEngine";
import { errorMessage, fnv1a, mapWithConcurrency, randomId } from "./util";

export interface EngineDeps {
  llm: LlmClient;
  providers: SearchProvider[];
  config: EngineConfig;
  resultCache?: TTLCache<ClaimResult>;
  searchCache?: TTLCache<RawSearchResult[]>;
  clock?: () => Date;
  warnings?: string[];
}

export interface VerifyOptions {
  timezone?: string;
  onEvent?: (e: VerificationEvent) => void;
  signal?: AbortSignal;
  /** Per-claim time budget override (e.g. a tighter one for live listening). */
  timeBudgetMs?: number;
  /** Automatically check the factual premise of an opinion (default true). */
  checkPremises?: boolean;
  /** Live listening: the sentences said just before this one, used only to resolve "they", "it", etc. */
  context?: string;
}

export function validateInput(raw: unknown, maxChars: number): string {
  if (typeof raw !== "string") throw new VeritasError("INPUT_INVALID", "Input must be text.");
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length < 3) throw new VeritasError("INPUT_INVALID", "Enter a statement to verify.");
  if (text.length > maxChars) throw new VeritasError("INPUT_INVALID", `Statements are limited to ${maxChars} characters.`);
  return text;
}

/**
 * Entry point for free text (typed input today; a transcript segment tomorrow).
 * Splits the text into claims and verifies each independently.
 */
export async function verifyText(input: unknown, deps: EngineDeps, opts: VerifyOptions = {}): Promise<VerificationReport> {
  const started = Date.now();
  const emit = opts.onEvent ?? (() => {});
  const text = validateInput(input, deps.config.maxInputChars);
  const now = (deps.clock ?? (() => new Date()))();
  const timezone = resolveTimezone(opts.timezone);

  emit({ type: "stage", stage: "ANALYZING", status: "start", detail: "Extracting and classifying claims" });
  let claims: ParsedClaim[];
  let parseMs = 0;
  try {
    const parsed = await parseClaims(deps.llm, text, { now, timezone, maxClaims: deps.config.maxClaimsPerInput, signal: opts.signal, context: opts.context });
    claims = parsed.claims;
    parseMs = parsed.ms;
  } catch (err) {
    emit({ type: "stage", stage: "ANALYZING", status: "done", detail: "Claim analysis failed" });
    const claim = fallbackClaim(text);
    const result = applyRating(unverifiedResult({
      claim,
      verifiedAt: now.toISOString(),
      reasonCode: "LLM_FAILED",
      explanation: `The language model could not analyze this statement (${errorMessage(err).slice(0, 120)}). No verdict was produced.`,
    }), claim);
    emit({ type: "claim_result", result });
    return finish([result]);
  }

  if (claims.length === 0) {
    claims = [{ ...fallbackClaim(text), category: "NOT_A_CLAIM" }];
  }
  emit({ type: "stage", stage: "ANALYZING", status: "done", detail: `Found ${claims.length} proposition${claims.length === 1 ? "" : "s"}` });
  const preview = claims.map(({ id, normalizedClaim, category }) => ({ id, normalizedClaim, category }));
  emit({ type: "claims", claims: [...preview] });

  const checkOpts = { now, timezone, emit, signal: opts.signal, timeBudgetMs: opts.timeBudgetMs };

  // A fact inside an opinion that is also stated as its own claim is checked once:
  // the opinion is linked to that claim's result instead of checking it again.
  const ready = new Map<string, { promise: Promise<ClaimResult>; resolve: (r: ClaimResult) => void }>();
  for (const c of claims) {
    let resolve!: (r: ClaimResult) => void;
    const promise = new Promise<ClaimResult>((r) => (resolve = r));
    ready.set(c.id, { promise, resolve });
  }
  const linkTo = new Map<string, string>();
  for (const c of claims) {
    const premise = c.opinion?.factualPremise;
    if (!premise || opts.checkPremises === false) continue;
    const twin = claims.find((o) => o.id !== c.id && o.category !== "OPINION" && sameFact(o.normalizedClaim, premise));
    if (twin) linkTo.set(c.id, twin.id);
  }
  const linked: Array<Promise<ClaimResult>> = [];

  const groups = await mapWithConcurrency(claims, 3, async (c) => {
    const result = await verifyClaim(c, deps, checkOpts);
    ready.get(c.id)!.resolve(result);
    const premise = result.reasonCode === "OPINION" ? result.opinion?.factualPremise : null;
    if (!premise || opts.checkPremises === false) return [result];

    const twinId = linkTo.get(c.id);
    if (twinId) {
      // Don't block a worker slot waiting for the twin; finish() collects this.
      linked.push(
        ready.get(twinId)!.promise.then((twinResult) => {
          const updated = withPremise(result, premise, twinResult, c.id, twinResult.claimId);
          emit({ type: "claim_result", result: updated });
          return updated;
        }),
      );
      return [result];
    }

    // The opinion itself gets no verdict, but a fact it rests on is checked automatically.
    preview.push({ id: `${c.id}-fact`, normalizedClaim: premise, category: "FACTUAL" as const });
    emit({ type: "claims", claims: [...preview] });
    const premiseResult = await checkPremise(premise, c, deps, checkOpts);
    const opinionResult = withPremise(result, premise, premiseResult, c.id, `${c.id}-fact`);
    emit({ type: "claim_result", result: opinionResult });
    // A separate card only when the factual part got a verdict worth showing sources for.
    const rated = premiseResult && premiseResult.rating !== "NOT_CHECKABLE" && premiseResult.rating !== "COULD_NOT_CHECK";
    if (rated) emit({ type: "claim_result", result: premiseResult });
    return rated ? [opinionResult, premiseResult] : [opinionResult];
  });
  const updates = new Map((await Promise.all(linked)).map((r) => [r.claimId, r]));
  return finish(groups.flat().map((r) => updates.get(r.claimId) ?? r));

  function finish(results: ClaimResult[]): VerificationReport {
    const totalMs = Date.now() - started;
    const report: VerificationReport = {
      id: randomId("v_"),
      mode: "LIVE",
      input: text,
      timezone,
      verifiedAt: now.toISOString(),
      durationMs: totalMs,
      timings: { parseMs, claimsMs: Math.max(0, totalMs - parseMs), totalMs },
      claims: results,
      warnings: deps.warnings ?? [],
    };
    emit({ type: "result", report });
    return report;
  }
}

const PREMISE_VERDICT: Record<Rating, string> = {
  TRUE: "is true",
  FALSE: "is false",
  LIKELY_TRUE: "is likely true, though the evidence doesn't prove it",
  LIKELY_FALSE: "is likely false, though the evidence doesn't prove it",
  UNCERTAIN: "couldn't be settled either way from the evidence",
  NOT_CHECKABLE: "couldn't be checked",
  COULD_NOT_CHECK: "couldn't be checked because a search or AI step failed",
};

/** One or two sentences for the opinion card: "But it contains a factual claim, "…", which is false." */
export function premiseSummary(premise: string, r: ClaimResult | null): string {
  const claim = `“${premise.replace(/[.\s]+$/, "")}”`;
  if (!r) return `It also contains a factual claim, ${claim}, but checking it failed. Try again.`;
  if (r.reasonCode === "OPINION") return `The reason it gives, ${claim}, is itself an opinion, so there's no factual part to check.`;
  if (r.rating === "NOT_CHECKABLE" || r.rating === "COULD_NOT_CHECK") {
    return `It also contains a factual claim, ${claim}, which couldn't be checked. ${r.explanation}`;
  }
  return `But it contains a factual claim, ${claim}, which ${PREMISE_VERDICT[r.rating]}.`;
}

/**
 * Check the factual premise of an opinion as its own claim. The premise is
 * analyzed fresh (so it gets its own category, stakes and searches) and only
 * checked if it really is a fact; premises of premises are never followed.
 */
/** The opinion's result, updated with what happened to its factual part. */
function withPremise(result: ClaimResult, premise: string, premiseResult: ClaimResult | null, opinionId: string, premiseClaimId: string): ClaimResult {
  const summary = premiseSummary(premise, premiseResult);
  return {
    ...result,
    opinion: {
      ...result.opinion!,
      premiseCheck: {
        claimId: premiseResult?.claimId ?? premiseClaimId,
        rating: premiseResult?.rating ?? "COULD_NOT_CHECK",
        ratingBasis: premiseResult?.ratingBasis ?? "NONE",
        reasonCode: premiseResult?.reasonCode ?? "LLM_FAILED",
        summary,
      },
    },
    explanation: `${result.explanation} ${summary}`,
  };
}

const STOPWORDS = new Set(["the", "a", "an", "of", "in", "on", "its", "it", "is", "was", "were", "are", "to", "and", "that", "this", "by", "for"]);
const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !STOPWORDS.has(w)));

/** True when two sentences state the same fact (same key words, ignoring small words and punctuation). */
export function sameFact(a: string, b: string): boolean {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return false;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / (A.size + B.size - shared) >= 0.75;
}

/**
 * Check the factual premise of an opinion as its own claim. The first analysis
 * already planned it (stakes, searches), so it goes straight to searching; only
 * if that plan is missing is the premise analyzed again. Premises of premises
 * are never followed.
 */
async function checkPremise(
  premise: string,
  opinion: ParsedClaim,
  deps: EngineDeps,
  o: { now: Date; timezone: string; emit: (e: VerificationEvent) => void; signal?: AbortSignal; timeBudgetMs?: number },
): Promise<ClaimResult | null> {
  const id = `${opinion.id}-fact`;
  const plan = opinion.opinion?.premisePlan;
  let parsed: ParsedClaim | undefined;
  if (plan) {
    parsed = {
      ...fallbackClaim(premise),
      id,
      category: "FACTUAL",
      domain: opinion.domain,
      stakes: plan.stakes,
      widelyReportedIfTrue: plan.widelyReportedIfTrue,
      authoritySources: opinion.authoritySources,
      keyEntities: opinion.keyEntities,
      searchQueries: plan.searchQueries.length ? plan.searchQueries : [premise],
    };
  } else {
    try {
      parsed = (await parseClaims(deps.llm, premise, { now: o.now, timezone: o.timezone, maxClaims: 1, signal: o.signal })).claims[0];
    } catch {
      return null;
    }
  }
  if (!parsed) return null;
  // The caller decides whether to show this result, so its own claim_result event is held back.
  const quiet = (e: VerificationEvent) => {
    if (e.type !== "claim_result") o.emit(e);
  };
  const result = await verifyClaim({ ...parsed, id }, deps, { ...o, emit: quiet });
  return { ...result, premiseOf: opinion.id };
}

function fallbackClaim(text: string): ParsedClaim {
  return {
    id: "c1",
    originalText: text,
    normalizedClaim: text,
    category: "AMBIGUOUS",
    domain: "MISC",
    stakes: "MEDIUM",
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
  };
}

interface ClaimContext {
  now: Date;
  timezone: string;
  emit: (e: VerificationEvent) => void;
  signal?: AbortSignal;
  timeBudgetMs?: number;
}

/**
 * "Not checkable" is a last resort. A vague claim with a clear most-common
 * reading is checked under that reading, and the result says which reading
 * was used. Only claims with no pickable reading ("He won the election")
 * stay AMBIGUOUS.
 */
export function resolveVagueness(claim: ParsedClaim): ParsedClaim {
  if (claim.category !== "AMBIGUOUS" || !claim.specificReading) return claim;
  const reading = claim.specificReading.replace(/\s+/g, " ").trim();
  return {
    ...claim,
    category: "FACTUAL",
    normalizedClaim: reading,
    ambiguityNote: `Checked using the most common reading: “${reading.replace(/[.\s]+$/, "")}”.${claim.ambiguityNote ? ` ${claim.ambiguityNote}` : ""}`,
    specificReading: null,
    // Search for the specific reading first; queries written for the vague wording come after.
    searchQueries: [reading, ...claim.searchQueries.filter((q) => q.trim().toLowerCase() !== claim.normalizedClaim.trim().toLowerCase())].slice(0, 3),
  };
}

/** Verify one already-extracted claim. Reusable by a streaming/live pipeline. */
export async function verifyClaim(claimArg: ParsedClaim, deps: EngineDeps, ctx: ClaimContext): Promise<ClaimResult> {
  const t0 = Date.now();
  const claimIn = resolveVagueness(claimArg);
  const { emit, now, timezone } = ctx;
  const verifiedAt = now.toISOString();
  const decision = assessCheckability(claimIn);
  const claim: ParsedClaim = { ...claimIn, category: decision.category, opinion: decision.category === "OPINION" ? (decision.opinion ?? claimIn.opinion ?? null) : null };
  const done = (raw: ClaimResult) => {
    const r = applyRating(raw, claim);
    r.timings = { ...r.timings, totalMs: Date.now() - t0 };
    emit({ type: "claim_result", result: r });
    return r;
  };

  if (!decision.checkable) {
    emit({ type: "stage", stage: "SEARCHING", status: "skipped", claimId: claim.id, detail: `Not fact-checkable (${decision.reasonCode}) — no search run` });
    return done(unverifiedResult({ claim, verifiedAt, reasonCode: decision.reasonCode!, explanation: decision.explanation! }));
  }

  if (claim.timeSensitivity === "CURRENT_CLOCK" && claim.clockAssertion) {
    emit({ type: "stage", stage: "SEARCHING", status: "skipped", claimId: claim.id, detail: "Date claim — checked against the live server clock instead of the web" });
    const r = checkClockClaim(claim.clockAssertion, now, timezone);
    emit({ type: "stage", stage: "EVALUATING", status: "done", claimId: claim.id, detail: `Compared with current date in ${timezone}` });
    return done(clockResult({ claim, verifiedAt, verdict: r.verdict ?? "UNVERIFIED", explanation: r.explanation, evidence: r.evidence }));
  }

  const cacheKey = `${fnv1a(claim.normalizedClaim.toLowerCase().replace(/[^a-z0-9 ]/g, ""))}|${claim.stakes}|${(claim.attributedSource ?? "").toLowerCase()}|${claim.timeSensitivity === "TIME_SENSITIVE" ? timezone : ""}`;
  const hit = deps.resultCache?.get(cacheKey);
  if (hit) {
    emit({ type: "stage", stage: "SEARCHING", status: "skipped", claimId: claim.id, detail: `Reused a verification from ${new Date(hit.verifiedAt).toLocaleTimeString("en-US", { timeZone: timezone })} (cache)` });
    return done({ ...hit, claimId: claim.id, originalClaim: claim.originalText, cached: true, timings: { ...hit.timings } });
  }

  if (claim.difficulty === "NOT_PUBLIC") {
    emit({ type: "stage", stage: "SEARCHING", status: "skipped", claimId: claim.id, detail: "Not publicly available information — no search run" });
    return done(
      unverifiedResult({
        claim,
        verifiedAt,
        reasonCode: "NOT_PUBLIC",
        explanation:
          (claim.difficultyReason ? `${claim.difficultyReason} ` : "") +
          "This isn't the kind of information that's published publicly, so Veritas can't check it against evidence.",
      }),
    );
  }

  if (deps.providers.length === 0) {
    emit({ type: "stage", stage: "SEARCHING", status: "skipped", claimId: claim.id, detail: "No search provider configured" });
    return done(unverifiedResult({ claim, verifiedAt, reasonCode: "SEARCH_FAILED", explanation: "No evidence source is configured, so this claim can't be checked." }));
  }

  // Start at the level the difficulty suggests; step up while evidence falls short and time allows.
  const budget = ctx.timeBudgetMs ?? deps.config.claimTimeBudgetMs;
  const checkPath: CheckLevel[] = [];
  let level: CheckLevel | null = startLevel(claim.difficulty, claim.stakes);
  let result: ClaimResult | null = null;
  const totals = { searchMs: 0, evaluateMs: 0 };
  const errors: string[] = [];

  while (level) {
    checkPath.push(level);
    const attempt = await runCheck(claim, level, deps, ctx);
    totals.searchMs += attempt.result.timings.searchMs;
    totals.evaluateMs += attempt.result.timings.evaluateMs;
    errors.push(...attempt.result.providerErrors);
    result = attempt.result;

    const shortOfEvidence = result.verdict === "UNVERIFIED" && (result.reasonCode === "INSUFFICIENT_EVIDENCE" || result.reasonCode === "NO_RESULTS");
    const next: CheckLevel | null = shortOfEvidence ? nextLevel(level, claim.stakes) : null;
    if (!next) break;
    const remaining = budget - (Date.now() - t0);
    if (remaining < LEVEL_MIN_REMAINING_MS[next]) {
      emit({ type: "stage", stage: "SEARCHING", status: "skipped", claimId: claim.id, detail: `Time limit reached, no ${LEVEL_LABEL[next].toLowerCase()}` });
      break;
    }
    // Answer first, refine after: show what the first check found while the deeper one runs.
    const early = applyRating({ ...result, checkPath: [...checkPath], providerErrors: [...new Set(errors)], refining: true }, claim);
    early.timings = { searchMs: totals.searchMs, evaluateMs: totals.evaluateMs, totalMs: Date.now() - t0 };
    emit({ type: "claim_result", result: early });
    emit({ type: "stage", stage: "SEARCHING", status: "start", claimId: claim.id, detail: `Not enough evidence yet, escalating to a ${LEVEL_LABEL[next].toLowerCase()}` });
    level = next;
  }

  const final: ClaimResult = {
    ...result!,
    checkPath,
    providerErrors: [...new Set(errors)],
    timings: { searchMs: totals.searchMs, evaluateMs: totals.evaluateMs, totalMs: 0 },
  };
  if (final.reasonCode !== "LLM_FAILED" && final.reasonCode !== "SEARCH_FAILED") {
    const ttl = claim.timeSensitivity === "TIME_SENSITIVE" ? deps.config.cacheTtlTimeSensitiveMs : deps.config.cacheTtlStableMs;
    deps.resultCache?.set(cacheKey, final, ttl);
  }
  return done(final);
}

const LEVEL_LABEL: Record<CheckLevel, string> = { QUICK: "Quick check", STANDARD: "Standard check", DEEP: "Deep check" };

/** One search + evaluation pass at a given check level. Emits real progress events. */
async function runCheck(claim: ParsedClaim, level: CheckLevel, deps: EngineDeps, ctx: ClaimContext): Promise<{ result: ClaimResult }> {
  const { emit, now, timezone } = ctx;
  const verifiedAt = now.toISOString();
  const effort = effortFor(level, deps.config);
  const queries = generateSearchQueries(claim, effort.maxQueries, effort.includeClaimQuery);
  const policy = policyFor(claim.stakes, claim.domain);
  const { attributionDomains, authorityDomains } = officialSearchDomains(claim);
  const plan = buildSearchPlan({ queries, stakes: claim.stakes, authorityDomains, attributionDomains });
  const officialSteps = plan.filter((p) => p.includeDomains).length;
  emit({
    type: "stage",
    stage: "SEARCHING",
    status: "start",
    claimId: claim.id,
    detail:
      `${LEVEL_LABEL[level]}: ${plan.length} search${plan.length === 1 ? "" : "es"}` +
      (officialSteps ? `, ${officialSteps} limited to official sites` : "") +
      (claim.attributedSource ? `, checking ${claim.attributedSource}` : ""),
  });
  const baseOpts: Omit<RetrievalOptions, "plan"> = {
    primaryQuery: claim.normalizedClaim,
    entities: claim.keyEntities,
    category: claim.domain,
    useReference: claim.stakes !== "HIGH",
    attributionDomains,
    resultsPerQuery: effort.resultsPerQuery,
    searchDepth: effort.searchDepth,
    maxSources: effort.maxSources,
    maxExcerptChars: effort.maxExcerptChars,
    signal: ctx.signal,
    searchCache: deps.searchCache,
    searchCacheTtlMs: deps.config.searchCacheTtlMs,
    now: () => new Date(),
    graceMs: deps.config.searchGraceMs,
  };
  let retrieval = await retrieveEvidence(deps.providers, { ...baseOpts, plan });
  // Official-only searches found nothing: widen once. Only official pages in the wider results can still decide.
  if (retrieval.records.length === 0 && officialSteps > 0 && retrieval.callsFailed < retrieval.callsAttempted) {
    const wider = await retrieveEvidence(deps.providers, { ...baseOpts, useReference: true, plan: queries.slice(0, 2).map((query) => ({ query, purpose: "general" as const })) });
    retrieval = { ...wider, ms: retrieval.ms + wider.ms, providerErrors: [...retrieval.providerErrors, ...wider.providerErrors], callsSkipped: retrieval.callsSkipped + wider.callsSkipped };
  }
  emit({
    type: "stage",
    stage: "SEARCHING",
    status: "done",
    claimId: claim.id,
    detail: `${retrieval.records.length} unique source${retrieval.records.length === 1 ? "" : "s"} from ${retrieval.rawResultCount} results${retrieval.callsFailed ? `, ${retrieval.callsFailed} of ${retrieval.callsAttempted} searches failed` : ""}${retrieval.callsSkipped ? `, didn't wait for ${retrieval.callsSkipped} slow search${retrieval.callsSkipped === 1 ? "" : "es"}` : ""}`,
  });
  const common = {
    claim,
    verifiedAt,
    searchQueries: plan.map((p) => (p.includeDomains ? `${p.query}  [${p.purpose === "attribution" ? "credited source" : "official sites"}: ${p.includeDomains.slice(0, 4).join(", ")}${p.includeDomains.length > 4 ? ", …" : ""}]` : p.query)),
    providersUsed: retrieval.providersUsed,
    providerErrors: retrieval.providerErrors,
    timings: { searchMs: retrieval.ms, evaluateMs: 0, totalMs: 0 },
  };

  if (retrieval.callsAttempted > 0 && retrieval.callsFailed === retrieval.callsAttempted) {
    return { result: unverifiedResult({ ...common, reasonCode: "SEARCH_FAILED", explanation: "Every evidence search failed (network or API error), so no verdict was produced." }) };
  }
  if (retrieval.records.length === 0) {
    return { result: unverifiedResult({ ...common, reasonCode: "NO_RESULTS", explanation: "The searches returned no usable sources for this claim, so it can't be verified." }) };
  }

  emit({ type: "stage", stage: "EVALUATING", status: "start", claimId: claim.id, detail: `Comparing ${retrieval.records.length} sources against the claim` });
  try {
    const evalOpts = { currentDate: localParts(now, timezone).long, attributedSource: claim.attributedSource, signal: ctx.signal };
    const tier = evaluatorTier(level, claim.stakes);
    let { assessment, ms } = await assessEvidence(deps.llm, claim.normalizedClaim, retrieval.records, { ...evalOpts, tier });
    let gate = applyEvidenceGate(retrieval.records, assessment, policy);

    // When does a reading need a second look from the stronger model?
    //  - it disagrees with itself (explains the claim is false but tags every source as supporting);
    //  - the faster model says the claim is false: calling a speaker wrong is the costliest
    //    mistake in a debate, so a False is never final on the faster model alone;
    //  - the faster model's verdict clashes with its own source tags ("sources disagree"
    //    while its verdict says True or False).
    const secondLook = isSelfContradictory(assessment)
      ? "The first reading disagreed with itself; re-checking with the stronger model"
      : tier === "fast" && (assessment.verdict === "FALSE" || assessment.leaning === "LIKELY_FALSE" || gate.verdict === "FALSE")
        ? "Confirming a False verdict with the stronger model"
        : tier === "fast" && gate.reasonCode === "CONFLICTING_EVIDENCE" && assessment.verdict !== "UNVERIFIED"
          ? "The sources looked split; re-checking with the stronger model"
          : null;
    if (secondLook) {
      // Answer first, refine after: show what the first reading found while the stronger model checks it.
      if (!isSelfContradictory(assessment)) {
        const early = fromGate({
          ...common,
          gate,
          attribution: evaluateAttribution(claim.attributedSource, attributionDomains, gate),
          modelProposed: assessment.verdict as Verdict,
          leaning: { leaning: assessment.leaning as Leaning, reason: assessment.leaning_reason },
        });
        early.timings = { ...common.timings, evaluateMs: ms, totalMs: 0 };
        emit({ type: "claim_result", result: applyRating({ ...early, refining: true }, claim) });
      }
      emit({ type: "stage", stage: "EVALUATING", status: "start", claimId: claim.id, detail: secondLook });
      const second = await assessEvidence(deps.llm, claim.normalizedClaim, retrieval.records, { ...evalOpts, tier: "smart" });
      ms += second.ms;
      assessment = isSelfContradictory(second.assessment) ? neutralize(second.assessment) : second.assessment;
      gate = applyEvidenceGate(retrieval.records, assessment, policy);
    }
    common.timings.evaluateMs = ms;
    const attribution = evaluateAttribution(claim.attributedSource, attributionDomains, gate);
    emit({
      type: "stage",
      stage: "EVALUATING",
      status: "done",
      claimId: claim.id,
      detail: `${gate.supportGroups} supporting and ${gate.contradictGroups} contradicting independent sources`,
    });
    emit({ type: "stage", stage: "GENERATING", status: "start", claimId: claim.id });
    const result = fromGate({
      ...common,
      gate,
      attribution,
      modelProposed: assessment.verdict as Verdict,
      leaning: { leaning: assessment.leaning as Leaning, reason: assessment.leaning_reason },
    });
    emit({ type: "stage", stage: "GENERATING", status: "done", claimId: claim.id, detail: result.verdict });
    return { result };
  } catch (err) {
    emit({ type: "stage", stage: "EVALUATING", status: "done", claimId: claim.id, detail: "Evidence evaluation failed" });
    return {
      result: unverifiedResult({
        ...common,
        records: retrieval.records,
        reasonCode: "LLM_FAILED",
        explanation: `Sources were retrieved, but the evaluation step failed (${errorMessage(err).slice(0, 120)}). No verdict was produced.`,
      }),
    };
  }
}
