import { policyFor } from "./sourcePolicy";
import type { AssessedSource, GateOutcome } from "./verdictEngine";
import type {
  AttributionResult,
  CheckLevel,
  ClaimResult,
  EvidenceRecord,
  EvidenceStrength,
  OpinionKind,
  ParsedClaim,
  ProviderName,
  ReasonCode,
  SourceCitation,
  Verdict,
  VerificationReport,
} from "./types";

const STANCE_ORDER: Record<string, number> = { SUPPORTS: 0, CONTRADICTS: 0, INSUFFICIENT: 1, UNASSESSED: 2, IRRELEVANT: 3 };

/** Whether a source is shown in the main evidence list: decisive stances first, then context stances. */
const rank = (c: SourceCitation) => (STANCE_ORDER[c.stance] ?? 9) * 2 + (c.countsTowardVerdict ? 0 : 1);

/** Build citations strictly from retrieved records. Model text can only choose a stance and a verified quote. */
export function toCitations(sources: AssessedSource[], explanation: string): SourceCitation[] {
  const cited = new Set((explanation.match(/\bS\d{1,2}\b/g) ?? []).map((x) => x.toUpperCase()));
  return sources
    .map(({ record, stance, quote, quoteVerified, rationale, countsTowardVerdict }) => ({
      id: record.id,
      title: record.title,
      url: record.url,
      publisher: record.publisher,
      domain: record.domain,
      excerpt: quoteVerified && quote ? quote : record.excerpt.length > 320 ? record.excerpt.slice(0, 320).replace(/\s+\S*$/, "") + "…" : record.excerpt,
      excerptIsVerifiedQuote: Boolean(quoteVerified && quote),
      stance,
      rationale,
      tier: record.tier,
      tierReason: record.tierReason,
      publishedAt: record.publishedAt,
      retrievedAt: record.retrievedAt,
      provider: record.provider,
      independenceGroup: record.independenceGroup,
      cited: cited.has(record.id) && (stance === "SUPPORTS" || stance === "CONTRADICTS"),
      countsTowardVerdict,
      matchesAttribution: record.matchesAttribution,
    }))
    .sort((a, b) => rank(a) - rank(b) || Number(b.matchesAttribution) - Number(a.matchesAttribution) || Number(b.cited) - Number(a.cited));
}

interface Common {
  claim: ParsedClaim;
  verifiedAt: string;
  searchQueries?: string[];
  providersUsed?: ProviderName[];
  providerErrors?: string[];
  timings?: { searchMs: number; evaluateMs: number; totalMs: number };
  attribution?: AttributionResult | null;
  checkPath?: CheckLevel[];
}

function base(c: Common) {
  return {
    claimId: c.claim.id,
    originalClaim: c.claim.originalText,
    normalizedClaim: c.claim.normalizedClaim,
    category: c.claim.category,
    domain: c.claim.domain,
    stakes: c.claim.stakes,
    stakesReason: c.claim.stakesReason,
    difficulty: c.claim.difficulty,
    checkPath: c.checkPath ?? [],
    sourcePolicy: policyFor(c.claim.stakes, c.claim.domain),
    // Placeholder; the engine places every result on the spectrum before returning it (see rating.ts).
    rating: "UNCERTAIN" as const,
    ratingBasis: "NONE" as const,
    ratingNote: "",
    flags: [],
    modelLeaning: null as ClaimResult["modelLeaning"],
    attribution: c.attribution ?? null,
    ambiguityNote: c.claim.ambiguityNote,
    opinion: c.claim.category === "OPINION" ? (c.claim.opinion ?? null) : null,
    searchQueries: c.searchQueries ?? [],
    providersUsed: c.providersUsed ?? [],
    providerErrors: c.providerErrors ?? [],
    timeSensitivity: c.claim.timeSensitivity,
    cached: false,
    verifiedAt: c.verifiedAt,
    timings: c.timings ?? { searchMs: 0, evaluateMs: 0, totalMs: 0 },
  };
}

export function fromGate(c: Common & { gate: GateOutcome; modelProposed: Verdict; leaning?: ClaimResult["modelLeaning"] }): ClaimResult {
  // The fact checks out but the speaker credited the wrong source: flag it.
  const misattributed = c.gate.verdict === "TRUE" && c.attribution?.status === "MISATTRIBUTED";
  return {
    ...base(c),
    verdict: misattributed ? "MISLEADING" : c.gate.verdict,
    reasonCode: misattributed ? "MISATTRIBUTED" : c.gate.reasonCode,
    evidenceStrength: c.gate.evidenceStrength,
    explanation: misattributed ? `${c.gate.explanation} However, the speaker credited the wrong source: ${c.attribution!.note}` : c.gate.explanation,
    modelLeaning: c.gate.verdict === "UNVERIFIED" ? (c.leaning ?? null) : null,
    gateNote: c.gate.gateNote,
    modelProposedVerdict: c.modelProposed,
    sources: toCitations(c.gate.sources, c.gate.explanation),
    stats: {
      sourcesConsidered: c.gate.sources.length,
      independentSupporting: c.gate.supportGroups,
      independentContradicting: c.gate.contradictGroups,
      supportWeight: c.gate.supportWeight,
      contradictWeight: c.gate.contradictWeight,
    },
  };
}

export function unverifiedResult(
  c: Common & { reasonCode: ReasonCode; explanation: string; records?: EvidenceRecord[]; strength?: EvidenceStrength },
): ClaimResult {
  const sources = (c.records ?? []).map((record) => ({
    record,
    stance: "UNASSESSED" as const,
    quote: null,
    quoteVerified: false,
    rationale: null,
    countsTowardVerdict: false,
  }));
  return {
    ...base(c),
    verdict: "UNVERIFIED",
    reasonCode: c.reasonCode,
    evidenceStrength: c.strength ?? "NONE",
    explanation: c.explanation,
    gateNote: null,
    modelProposedVerdict: null,
    sources: toCitations(sources, ""),
    stats: { sourcesConsidered: sources.length, independentSupporting: 0, independentContradicting: 0, supportWeight: 0, contradictWeight: 0 },
  };
}

export function clockResult(c: Common & { verdict: Verdict; explanation: string; evidence: EvidenceRecord }): ClaimResult {
  const stance = c.verdict === "TRUE" ? "SUPPORTS" : c.verdict === "FALSE" ? "CONTRADICTS" : "INSUFFICIENT";
  return {
    ...base(c),
    verdict: c.verdict,
    reasonCode: c.verdict === "TRUE" ? "SUPPORTED" : c.verdict === "FALSE" ? "CONTRADICTED" : "AMBIGUOUS",
    evidenceStrength: c.verdict === "UNVERIFIED" ? "NONE" : "STRONG",
    explanation: c.explanation,
    gateNote: null,
    modelProposedVerdict: null,
    sources: toCitations(
      [{ record: c.evidence, stance, quote: c.evidence.excerpt, quoteVerified: true, rationale: "Checked against the runtime clock.", countsTowardVerdict: stance !== "INSUFFICIENT" }],
      "S1",
    ),
    stats: {
      sourcesConsidered: 1,
      independentSupporting: stance === "SUPPORTS" ? 1 : 0,
      independentContradicting: stance === "CONTRADICTS" ? 1 : 0,
      supportWeight: stance === "SUPPORTS" ? 3 : 0,
      contradictWeight: stance === "CONTRADICTS" ? 3 : 0,
    },
  };
}

const RATING_TEXT: Record<ClaimResult["rating"], string> = {
  TRUE: "True",
  LIKELY_TRUE: "Likely true",
  UNCERTAIN: "Uncertain",
  LIKELY_FALSE: "Likely false",
  FALSE: "False",
  NOT_CHECKABLE: "Not checkable",
  COULD_NOT_CHECK: "Couldn't check",
};

const OPINION_TEXT: Record<OpinionKind, string> = {
  PRESCRIPTION: "what should happen",
  VALUE_JUDGMENT: "value judgment",
  CONTESTED_LABEL: "disputed label",
  SPECULATION: "motive or what-if",
  TASTE: "personal taste",
};

/** Plain-text rendering used for "Copy result". */
export function reportToText(report: VerificationReport): string {
  const lines: string[] = [`Veritas verification — ${new Date(report.verifiedAt).toLocaleString("en-US", { timeZone: report.timezone })} (${report.timezone})`];
  if (report.mode === "DEMO") lines.push("⚠ DEMO MODE — sample data, not a live verification.");
  lines.push(`Input: "${report.input}"`, "");
  for (const c of report.claims) {
    if (c.opinion) {
      // Opinions: say so first, then what the factual part turned out to be.
      lines.push(`Claim: ${c.normalizedClaim}`);
      lines.push(`Result: Opinion (${OPINION_TEXT[c.opinion.kind]})`);
      if (c.opinion.markers.length) lines.push(`Opinion words: ${c.opinion.markers.join(", ")}`);
      if (c.opinion.factualPremise) {
        const pc = c.opinion.premiseCheck;
        const verdict = !pc ? "not checked" : pc.reasonCode === "OPINION" ? "itself an opinion" : pc.rating === "NOT_CHECKABLE" || pc.rating === "COULD_NOT_CHECK" ? "couldn't be checked (see Why)" : RATING_TEXT[pc.rating];
        lines.push(`Factual part: "${c.opinion.factualPremise.replace(/[.\s]+$/, "")}" — ${verdict}`);
      }
      lines.push(`Why: ${c.explanation}`, "");
      continue;
    }
    lines.push(`Claim: ${c.normalizedClaim}${c.premiseOf ? " (the factual part of the opinion above)" : ""}`);
    lines.push(`Result: ${RATING_TEXT[c.rating]}${c.flags.length ? ` (${c.flags.map((f) => f.label).join(", ")})` : ""}, ${c.stakes.toLowerCase()} stakes`);
    lines.push(`Basis: ${c.ratingNote}`);
    lines.push(`Why: ${c.explanation}`);
    if (c.attribution) lines.push(`Source cited by speaker: ${c.attribution.claimedSource} (${c.attribution.status.replace("_", " ").toLowerCase()})`);
    const relevant = c.sources.filter((s) => s.stance === "SUPPORTS" || s.stance === "CONTRADICTS");
    for (const s of relevant) lines.push(`  [${s.id}] ${s.stance} — ${s.publisher}: ${s.title}${s.url ? ` <${s.url}>` : ""}`);
    lines.push("");
  }
  lines.push(`Total time: ${(report.durationMs / 1000).toFixed(1)}s`);
  return lines.join("\n");
}
