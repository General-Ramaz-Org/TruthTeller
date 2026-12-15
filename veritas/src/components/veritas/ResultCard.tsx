"use client";

import { ArrowDown, ArrowRight, ChevronDown, Loader2, CircleAlert, CircleCheck, CircleHelp, CircleSlash, CircleX, Clock, Database, Gauge, Landmark, Quote, Scale, ShieldAlert, Timer, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { Fragment, useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { ClaimResult, OpinionInfo } from "@/lib/veritas/types";
import { cn } from "@/lib/utils";
import { EvidenceBalance } from "./EvidenceBalance";
import { ATTRIBUTION_LABEL, BASIS_LABEL, CHECK_LABEL, formatMs, OPINION_KIND_LABEL, RATING_STYLE, ratingOf, REASON_LABEL, STAKES_LABEL } from "./labels";
import { TruthSpectrum } from "./TruthSpectrum";
import { CATEGORIES } from "@/lib/veritas/claimCategories";
import { SourceCard } from "./SourceCard";

const ICON = {
  TRUE: CircleCheck,
  LIKELY_TRUE: CircleCheck,
  UNCERTAIN: CircleHelp,
  LIKELY_FALSE: CircleX,
  FALSE: CircleX,
  NOT_CHECKABLE: CircleSlash,
  COULD_NOT_CHECK: CircleAlert,
};

/** Render explanation text, turning [S1] references into links to the source cards. */
function Explanation({ text, anchorPrefix, ids }: { text: string; anchorPrefix: string; ids: Set<string> }) {
  const parts = text.split(/(\[S\d{1,2}(?:\s*,\s*S\d{1,2})*\])/g);
  return (
    <p className="font-serif text-lg leading-relaxed text-fg/95 sm:text-[19px]">
      {parts.map((part, i) => {
        const refs = part.match(/S\d{1,2}/g);
        if (!refs || !part.startsWith("[")) return <Fragment key={i}>{part}</Fragment>;
        return (
          <sup key={i} className="ml-0.5 space-x-0.5 font-sans">
            {refs.map((r) =>
              ids.has(r) ? (
                <a key={r} href={`#${anchorPrefix}-${r}`} className="rounded bg-ice/10 px-1 py-0.5 text-[10px] font-medium text-ice hover:bg-ice/20">
                  {r}
                </a>
              ) : null,
            )}
          </sup>
        );
      })}
    </p>
  );
}

function AttributionPanel({ attribution }: { attribution: NonNullable<ClaimResult["attribution"]> }) {
  const label = ATTRIBUTION_LABEL[attribution.status];
  const border =
    label.tone === "pos" ? "border-true/30 bg-true/[0.05]" : label.tone === "misleading" ? "border-misleading/40 bg-misleading/[0.07]" : "border-rule bg-ink/40";
  return (
    <div className={cn("mt-4 flex gap-3 rounded-xl border p-3.5 text-sm", border)}>
      <Quote className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Speaker credited</span>
          <span className="font-medium text-fg">{attribution.resolvedName ?? attribution.claimedSource}</span>
          <Badge tone={label.tone === "pos" ? "pos" : label.tone === "misleading" ? "misleading" : "neutral"}>{label.word}</Badge>
        </p>
        <p className="leading-relaxed text-fg/85">{attribution.note}</p>
      </div>
    </div>
  );
}

/** Why a statement was read as opinion, and the factual part (if any) that can be checked on its own. */
function OpinionPanel({
  opinion,
  onCheck,
  premiseChecked,
  premisePending,
}: {
  opinion: OpinionInfo;
  onCheck?: (text: string) => void;
  premiseChecked?: boolean;
  premisePending?: boolean;
}) {
  const markers = opinion.markers.filter(Boolean);
  return (
    <div className="mt-4 space-y-3">
      {markers.length > 0 && (
        <p className="flex items-start gap-2 text-sm text-muted">
          <Scale className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
          <span>
            <span className="text-fg/90">Opinion words:</span>{" "}
            {markers.map((m, i) => (
              <Fragment key={m}>
                {i > 0 && ", "}
                <mark className="rounded bg-ice/10 px-1 text-fg">{m}</mark>
              </Fragment>
            ))}
          </span>
        </p>
      )}
      {opinion.factualPremise && (
        <div className="rounded-xl border border-rule bg-ink/40 p-3.5 text-sm">
          <p className="text-muted">
            {opinion.premiseCheck || premisePending ? "It's an opinion, but it contains a factual claim:" : "The statement leans on a factual point that can be checked on its own:"}
          </p>
          <p className="mt-1.5 font-serif text-[17px] leading-snug text-fg italic">“{opinion.factualPremise}”</p>
          {opinion.premiseCheck && !RATING_STYLE[opinion.premiseCheck.rating].onSpectrum ? (
            <p className="mt-2.5 text-sm text-muted">
              <span className="font-medium text-fg/90">
                {opinion.premiseCheck.reasonCode === "OPINION" ? "That part is itself an opinion." : "That part couldn't be checked."}
              </span>{" "}
              {opinion.premiseCheck.reasonCode === "OPINION" ? "There's no factual claim left to verify." : "The reason is in the explanation below."}
            </p>
          ) : opinion.premiseCheck ? (
            <div className="mt-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-muted">That part is</span>
              <span className={cn("text-[22px] leading-none font-semibold tracking-[-0.01em]", RATING_STYLE[opinion.premiseCheck.rating].text)}>
                {RATING_STYLE[opinion.premiseCheck.rating].word}
              </span>
              {RATING_STYLE[opinion.premiseCheck.rating].onSpectrum && (
                <span className="text-xs text-faint">{BASIS_LABEL[opinion.premiseCheck.ratingBasis]}</span>
              )}
              {premiseChecked && (
                <span className="inline-flex items-center gap-1 text-sm text-ice">
                  <ArrowDown className="size-3.5" aria-hidden />
                  Sources in the full check below
                </span>
              )}
            </div>
          ) : premisePending ? (
            <p className="mt-2.5 inline-flex items-center gap-2 text-sm text-muted" role="status">
              <Loader2 className="size-3.5 animate-spin text-ice" aria-hidden />
              Checking this part against sources now…
            </p>
          ) : premiseChecked ? (
            <p className="mt-2.5 inline-flex items-center gap-1.5 text-sm text-ice">
              <ArrowDown className="size-3.5" aria-hidden />
              Checked automatically below
            </p>
          ) : onCheck && (
            <button
              type="button"
              onClick={() => onCheck(opinion.factualPremise!)}
              className="mt-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-ice hover:underline"
            >
              Check this part
              <ArrowRight className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ResultCard({
  result,
  reportId,
  index,
  total,
  onCheck,
  premiseChecked,
  premisePending,
  premiseLabel,
}: {
  /** True while this opinion's factual part is still being checked. */
  premisePending?: boolean;
  /** True when this opinion's factual premise was checked and is shown as its own result. */
  premiseChecked?: boolean;
  /** For a premise result: which claim it belongs to, e.g. "claim 1". */
  premiseLabel?: string;
  result: ClaimResult;
  reportId: string;
  index: number;
  total: number;
  /** Run a new check on a piece of text (used for an opinion's factual premise). */
  onCheck?: (text: string) => void;
}) {
  const [showOthers, setShowOthers] = useState(false);
  const [showMethod, setShowMethod] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);
  const rating = ratingOf(result);
  const v = RATING_STYLE[rating];
  const isOpinion = result.reasonCode === "OPINION";
  const Icon = isOpinion ? Scale : ICON[rating];
  const word = isOpinion ? "Opinion" : v.word;
  const flags = result.flags ?? [];
  const anchorPrefix = `${reportId}-${result.claimId}`;
  const decisive = result.sources.filter((s) => s.stance === "SUPPORTS" || s.stance === "CONTRADICTS");
  const others = result.sources.filter((s) => !(s.stance === "SUPPORTS" || s.stance === "CONTRADICTS"));
  const ids = new Set(result.sources.map((s) => s.id));
  const showOriginal = result.originalClaim.trim().toLowerCase().replace(/[^a-z0-9]/g, "") !== result.normalizedClaim.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const checkable = !["OPINION", "PREDICTION", "QUESTION", "AMBIGUOUS", "NOT_A_CLAIM", "NOT_PUBLIC"].includes(result.reasonCode);
  const checkPath = result.checkPath ?? [];
  const categoryLabel = result.domain && result.domain !== "MISC" ? CATEGORIES[result.domain]?.label : undefined;

  return (
  <article id={anchorPrefix} className={cn("relative scroll-mt-24 overflow-hidden rounded-2xl border border-rule bg-panel/70", v.glow)} aria-label={`Claim ${index + 1}: ${word}`}>
      <span className={cn("absolute inset-y-0 left-0 w-1", v.rule)} aria-hidden />
      <div className="p-5 pl-6 sm:p-7 sm:pl-8">
        {total > 1 && (
          <p className="mb-3 text-xs text-faint">
            Claim {index + 1} of {total}
            {result.premiseOf && <span className="text-muted"> · The fact behind the opinion in {premiseLabel ?? "the claim above"}, checked automatically</span>}
          </p>
        )}

        <motion.div
          className="flex flex-wrap items-center gap-x-4 gap-y-2"
          initial={{ opacity: 0, scale: 1.06 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <Icon className={cn("size-9 sm:size-10", v.text)} strokeWidth={1.75} aria-hidden />
          <h3 className={cn("text-[44px] leading-none font-semibold tracking-[-0.03em] sm:text-[56px]", v.text)}>{word}</h3>
          {!v.onSpectrum && (
            <Badge tone="neutral">{isOpinion && result.opinion ? OPINION_KIND_LABEL[result.opinion.kind] : REASON_LABEL[result.reasonCode]}</Badge>
          )}
          {flags.map((f) => (
            <Badge key={f.kind} tone="misleading">
              <TriangleAlert className="size-3" aria-hidden />
              {f.label}
            </Badge>
          ))}
        </motion.div>

        {v.onSpectrum && <TruthSpectrum rating={rating} />}
        {result.ratingNote && result.ratingBasis && result.ratingBasis !== "NONE" && (
          <p className="mt-3 text-sm leading-relaxed text-muted">
            <span className={cn("font-medium", result.ratingBasis === "AI_JUDGMENT" ? "text-fg/80" : "text-fg/90")}>{BASIS_LABEL[result.ratingBasis]}.</span>{" "}
            {result.ratingBasis === "AI_JUDGMENT" ? result.ratingNote.replace(/^AI judgment, not verified:?\s*/, "Not verified. ") : result.ratingNote}
          </p>
        )}

        <blockquote className="mt-5 font-serif text-2xl leading-snug text-fg italic sm:text-[26px]">“{result.normalizedClaim}”</blockquote>
        {showOriginal && <p className="mt-1.5 text-sm text-faint">You wrote: “{result.originalClaim}”</p>}
        {result.refining && (
          <p role="status" className="mt-3 inline-flex items-center gap-2 rounded-lg border border-ice/25 bg-ice/[0.06] px-3 py-1.5 text-sm text-fg/90">
            <Loader2 className="size-3.5 animate-spin text-ice" aria-hidden />
            Early answer. The first search wasn&apos;t conclusive, so Veritas is looking deeper…
          </p>
        )}

        {checkable && result.sourcePolicy && result.sources[0]?.provider !== "clock" && (
          <p className="mt-3 flex items-start gap-2 text-sm text-muted">
            <Landmark className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
            <span>
              <span className="text-fg/90">
                {categoryLabel ? `${categoryLabel}, ${STAKES_LABEL[result.stakes].toLowerCase()}` : STAKES_LABEL[result.stakes]}.
              </span>{" "}
              {result.sourcePolicy.description}
            </span>
          </p>
        )}

        {checkPath.length > 0 && (
          <p className="mt-1.5 flex items-start gap-2 text-sm text-muted">
            <Gauge className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
            <span>
              <span className="text-fg/90">{CHECK_LABEL[checkPath[checkPath.length - 1]]}.</span>{" "}
              {checkPath.length > 1
                ? `Started with a ${CHECK_LABEL[checkPath[0]].toLowerCase()} and searched deeper because the first pass didn't find enough evidence.`
                : checkPath[0] === "QUICK"
                  ? "Widely documented, so one search was enough."
                  : checkPath[0] === "DEEP"
                    ? "Hard-to-find information, so Veritas searched more thoroughly."
                    : "A specific fact, checked with a few targeted searches."}
            </span>
          </p>
        )}

        {result.attribution && <AttributionPanel attribution={result.attribution} />}
        {isOpinion && result.opinion && <OpinionPanel opinion={result.opinion} onCheck={onCheck} premiseChecked={premiseChecked} premisePending={premisePending} />}

        <div className="mt-5 max-w-[68ch]">
          <Explanation text={result.explanation} anchorPrefix={anchorPrefix} ids={ids} />
        </div>

        {result.gateNote && (
          <div className="mt-4 flex gap-2.5 rounded-xl border border-unverified/25 bg-unverified/[0.06] p-3 text-sm text-fg/90">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-unverified" aria-hidden />
            <p>
              <span className="font-medium">Verdict held back by the evidence check.</span> {result.gateNote}
            </p>
          </div>
        )}
        {result.ambiguityNote && result.reasonCode !== "AMBIGUOUS" && <p className="mt-3 text-sm text-muted">Note: {result.ambiguityNote}</p>}

        {checkable && result.stats.sourcesConsidered > 0 && (
          <div className="mt-6">
            <EvidenceBalance result={result} />
          </div>
        )}

        <dl className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
          <div className="flex items-center gap-1.5">
            <Clock className="size-3.5 text-faint" aria-hidden />
            <dt className="sr-only">Verified at</dt>
            <dd>{new Date(result.verifiedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</dd>
          </div>
          {result.timings.totalMs > 0 && (
            <div className="flex items-center gap-1.5">
              <Timer className="size-3.5 text-faint" aria-hidden />
              <dt className="sr-only">Processing time</dt>
              <dd>{formatMs(result.timings.totalMs)}</dd>
            </div>
          )}
          {result.cached && (
            <div className="flex items-center gap-1.5">
              <Database className="size-3.5 text-faint" aria-hidden />
              <dd>Reused a recent verification</dd>
            </div>
          )}
        </dl>

        {decisive.length > 0 && (
          <section className="mt-6 border-t border-rule-soft pt-4">
            <button
              type="button"
              onClick={() => setShowEvidence((x) => !x)}
              aria-expanded={showEvidence}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <span>
                <span className="block text-sm font-medium text-fg">Evidence</span>
                <span className="mt-0.5 block text-xs text-muted">
                  {decisive.length} source{decisive.length === 1 ? "" : "s"} supporting or contradicting this verdict
                </span>
              </span>
              <ChevronDown className={cn("size-4 shrink-0 text-faint transition-transform", showEvidence && "rotate-180")} aria-hidden />
            </button>
            {showEvidence && (
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {decisive.map((s) => (
                  <SourceCard key={s.id} source={s} anchorPrefix={anchorPrefix} compact />
                ))}
              </div>
            )}
          </section>
        )}

        {others.length > 0 && (
          <section className="mt-4">
            <button
              type="button"
              onClick={() => setShowOthers((x) => !x)}
              aria-expanded={showOthers}
              className="flex items-center gap-1.5 text-sm text-muted hover:text-fg"
            >
              <ChevronDown className={cn("size-4 transition-transform", showOthers && "rotate-180")} aria-hidden />
              {decisive.length > 0 ? `${others.length} other source${others.length === 1 ? "" : "s"} reviewed` : `${others.length} source${others.length === 1 ? "" : "s"} reviewed`}
            </button>
            {showOthers && (
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {others.map((s) => (
                  <SourceCard key={s.id} source={s} anchorPrefix={anchorPrefix} />
                ))}
              </div>
            )}
          </section>
        )}

        {(result.searchQueries.length > 0 || result.providerErrors.length > 0) && (
          <section className="mt-4 border-t border-rule-soft pt-4">
            <button
              type="button"
              onClick={() => setShowMethod((x) => !x)}
              aria-expanded={showMethod}
              className="flex items-center gap-1.5 text-sm text-muted hover:text-fg"
            >
              <ChevronDown className={cn("size-4 transition-transform", showMethod && "rotate-180")} aria-hidden />
              How this was checked
            </button>
            {showMethod && (
              <div className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <p className="mb-1.5 text-xs text-faint">Searches run</p>
                  <ul className="space-y-1">
                    {result.searchQueries.map((q) => (
                      <li key={q} className="font-mono text-xs text-fg/85">
                        {q}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 mb-1 text-xs text-faint">Providers that answered</p>
                  <p className="text-xs text-fg/85">{result.providersUsed.join(", ") || "none"}</p>
                  {result.providerErrors.length > 0 && (
                    <>
                      <p className="mt-3 mb-1 text-xs text-faint">Provider errors</p>
                      <ul className="space-y-1 text-xs text-false/90">
                        {result.providerErrors.map((e) => (
                          <li key={e}>{e}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
                <div>
                  <p className="mb-1.5 text-xs text-faint">Timings</p>
                  <table className="w-full text-xs">
                    <tbody className="[&_td]:py-0.5">
                      <tr>
                        <td className="text-muted">Evidence search</td>
                        <td className="text-right tabular-nums">{formatMs(result.timings.searchMs)}</td>
                      </tr>
                      <tr>
                        <td className="text-muted">Evidence evaluation (LLM)</td>
                        <td className="text-right tabular-nums">{formatMs(result.timings.evaluateMs)}</td>
                      </tr>
                      <tr>
                        <td className="text-muted">This claim, total</td>
                        <td className="text-right tabular-nums">{formatMs(result.timings.totalMs)}</td>
                      </tr>
                    </tbody>
                  </table>
                  {result.modelProposedVerdict && (
                    <p className="mt-3 text-xs text-muted">
                      Model proposed <span className="text-fg">{result.modelProposedVerdict}</span>; evidence check returned{" "}
                      <span className="text-fg">{result.verdict}</span>.
                    </p>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </article>
  );
}
