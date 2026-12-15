import { TTLCache } from "../src/lib/veritas/cache";
import { loadEngineConfig } from "../src/lib/veritas/config";
import type { EngineDeps } from "../src/lib/veritas/engine";
import type { LlmClient, StructuredCall } from "../src/lib/veritas/llm";
import type { SearchOptions, SearchProvider } from "../src/lib/veritas/providers/webSearchProvider";
import { parseWith } from "../src/lib/veritas/schema";
import type { ClaimResult, ProviderName, RawSearchResult, VerificationEvent } from "../src/lib/veritas/types";

type Handler = (call: StructuredCall<unknown>) => unknown;

/** Scripted LLM: routes by tool name; validates output with the real validators. */
export class MockLlm implements LlmClient {
  readonly name = "mock";
  calls: Array<{ tool: string; user: string; system: string; tier: "fast" | "smart" }> = [];
  constructor(private handlers: Record<string, Handler>) {}
  async callStructured<T>(call: StructuredCall<T>) {
    this.calls.push({ tool: call.tool.name, user: call.user, system: call.system, tier: call.tier });
    const h = this.handlers[call.tool.name];
    if (!h) throw new Error(`no mock for ${call.tool.name}`);
    const raw = h(call as StructuredCall<unknown>);
    return { data: parseWith(call.validate, raw), ms: 5, model: "mock" };
  }
}

export class MockProvider implements SearchProvider {
  calls: string[] = [];
  opts: SearchOptions[] = [];
  constructor(
    readonly name: ProviderName,
    private impl: (q: string, opts: SearchOptions) => RawSearchResult[] | Promise<RawSearchResult[]>,
    readonly role: "web" | "reference" | "factcheck" = "web",
  ) {}
  async search(query: string, opts: SearchOptions) {
    this.calls.push(query);
    this.opts.push(opts);
    return this.impl(query, opts);
  }
}

export function hit(url: string, content: string, title = "Result", provider: ProviderName = "tavily"): RawSearchResult {
  return { url, content, title, publishedAt: null, score: 0.9, provider, query: "q" };
}

export interface ClaimSpec {
  original_text?: string;
  normalized_claim: string;
  category?: string;
  opinion_kind?: string | null;
  opinion_markers?: string[];
  factual_premise?: string | null;
  time_sensitivity?: string;
  clock_assertion?: { unit: string; value: string } | null;
  search_queries?: string[];
  key_entities?: string[];
  ambiguity_note?: string | null;
  domain?: string;
  stakes?: string;
  difficulty?: string;
  widely_reported_if_true?: boolean;
  prior_leaning?: string;
  prior_reason?: string;
  attributed_source?: string | null;
  attributed_domains?: string[];
  authority_sources?: string[];
  specific_reading?: string | null;
  premise?: { stakes: string; search_queries: string[]; widely_reported_if_true: boolean } | null;
}

export function claimsOutput(...specs: ClaimSpec[]) {
  return {
    claims: specs.map((s) => ({
      original_text: s.original_text ?? s.normalized_claim,
      normalized_claim: s.normalized_claim,
      category: s.category ?? "FACTUAL",
      category_reason: "test",
      domain: s.domain ?? "MISC",
      // Default LOW so older tests keep the original (all-tiers) evidence rules.
      stakes: s.stakes ?? "LOW",
      stakes_reason: "test",
      // Default STANDARD so older tests keep the original search effort.
      difficulty: s.difficulty ?? "STANDARD",
      difficulty_reason: "test",
      widely_reported_if_true: s.widely_reported_if_true ?? false,
      prior_leaning: s.prior_leaning ?? "UNCERTAIN",
      prior_reason: s.prior_reason ?? "test prior",
      attributed_source: s.attributed_source ?? null,
      attributed_domains: s.attributed_domains ?? [],
      authority_sources: s.authority_sources ?? [],
      ambiguity_note: s.ambiguity_note ?? null,
      time_sensitivity: s.time_sensitivity ?? "NONE",
      clock_assertion: s.clock_assertion ?? null,
      search_queries: s.search_queries ?? [s.normalized_claim],
      key_entities: s.key_entities ?? [],
      ...(s.opinion_kind !== undefined ? { opinion_kind: s.opinion_kind } : {}),
      ...(s.opinion_markers ? { opinion_markers: s.opinion_markers } : {}),
      ...(s.factual_premise !== undefined ? { factual_premise: s.factual_premise } : {}),
      ...(s.specific_reading !== undefined ? { specific_reading: s.specific_reading } : {}),
      ...(s.premise !== undefined ? { premise: s.premise } : {}),
    })),
  };
}

export function assessment(
  verdict: "TRUE" | "FALSE" | "UNVERIFIED",
  items: Array<{ id: string; stance: string; quote?: string | null }>,
  explanation = "Test explanation [S1].",
  leaning: "LIKELY_TRUE" | "UNCERTAIN" | "LIKELY_FALSE" = "UNCERTAIN",
) {
  return {
    verdict,
    leaning,
    leaning_reason: "test leaning",
    explanation,
    assessments: items.map((i) => ({ source_id: i.id, stance: i.stance, quote: i.quote ?? null, rationale: "r" })),
  };
}

export const FIXED_NOW = new Date("2026-10-12T16:28:00Z"); // Monday 12:28 in New York

export function makeDeps(llm: LlmClient, providers: SearchProvider[], extra: Partial<EngineDeps> = {}): EngineDeps {
  return {
    llm,
    providers,
    config: loadEngineConfig({ searchTimeoutMs: 1000, llmTimeoutMs: 1000 }),
    resultCache: new TTLCache<ClaimResult>(),
    searchCache: new TTLCache<RawSearchResult[]>(),
    clock: () => FIXED_NOW,
    ...extra,
  };
}

export function collect(): { events: VerificationEvent[]; onEvent: (e: VerificationEvent) => void } {
  const events: VerificationEvent[] = [];
  return { events, onEvent: (e) => events.push(e) };
}

/** Parse the evidence blocks the engine sent to the model: id -> text. */
export function evidenceBlocks(user: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of user.matchAll(/<evidence id="(S\d+)"[^>]*>\n([\s\S]*?)\n<\/evidence>/g)) out.set(m[1], m[2]);
  return out;
}

/**
 * Build an assessment the way a well-behaved model would: for each evidence
 * block containing `match`, assign `stance` and quote the matched text verbatim.
 */
export function judge(
  user: string,
  verdict: "TRUE" | "FALSE" | "UNVERIFIED",
  rules: Array<{ match: string; stance: string; quote?: string }>,
  explanation = "Test explanation [S1].",
  leaning: "LIKELY_TRUE" | "UNCERTAIN" | "LIKELY_FALSE" = "UNCERTAIN",
) {
  const items: Array<{ id: string; stance: string; quote: string | null }> = [];
  for (const [id, text] of evidenceBlocks(user)) {
    const rule = rules.find((r) => text.includes(r.match));
    items.push(rule ? { id, stance: rule.stance, quote: rule.quote ?? rule.match } : { id, stance: "IRRELEVANT", quote: null });
  }
  return assessment(verdict, items, explanation, leaning);
}
