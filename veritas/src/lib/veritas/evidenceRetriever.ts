import type { SearchProvider } from "./providers/webSearchProvider";
import { assessSource, assignIndependenceGroups, TIER_WEIGHT } from "./sourceEvaluator";
import { domainMatches } from "./sourcePolicy";
import type { TTLCache } from "./cache";
import type { ClaimDomain, EvidenceRecord, ProviderName, RawSearchResult } from "./types";
import { canonicalUrl, errorMessage, hostOf, sanitizeText } from "./util";

/** One planned web search. `includeDomains` restricts it to official sites. */
export interface SearchStep {
  query: string;
  includeDomains?: string[];
  purpose: "general" | "official" | "attribution";
}

export interface RetrievalResult {
  records: EvidenceRecord[];
  providersUsed: ProviderName[];
  providerErrors: string[];
  callsAttempted: number;
  callsFailed: number;
  /** Searches still running when Veritas stopped waiting for them (see graceMs). Not failures. */
  callsSkipped: number;
  rawResultCount: number;
  ms: number;
}

export interface RetrievalOptions {
  plan: SearchStep[];
  primaryQuery: string;
  entities: string[];
  /** Whether to consult the reference provider (Wikipedia). Skipped for high-stakes claims. */
  useReference: boolean;
  /** The claim's category, used to recognise sites that are authoritative for it. */
  category?: ClaimDomain;
  /** Domains belonging to the source the speaker credited. */
  attributionDomains?: string[];
  resultsPerQuery: number;
  /** Search thoroughness passed to web providers. */
  searchDepth?: "basic" | "advanced";
  maxSources: number;
  maxExcerptChars: number;
  signal?: AbortSignal;
  searchCache?: TTLCache<RawSearchResult[]>;
  searchCacheTtlMs?: number;
  now?: () => Date;
  /**
   * Once a search has returned results, how much longer to wait for slower ones
   * before going ahead without them. Credited-source searches are always awaited,
   * and so are official-site searches until at least one has returned results.
   * Undefined or 0: wait for every search.
   */
  graceMs?: number;
}

interface Task {
  provider: SearchProvider;
  step: SearchStep;
}

/**
 * Runs the search plan concurrently across providers, then canonicalizes, de-duplicates,
 * sanitizes and tiers the results. Only the provider APIs' fixed hosts are
 * contacted — result URLs are never fetched server-side (no SSRF surface).
 */
export async function retrieveEvidence(providers: SearchProvider[], opts: RetrievalOptions): Promise<RetrievalResult> {
  const started = Date.now();
  const firstGeneral = opts.plan.find((p) => p.purpose === "general")?.query ?? opts.plan[0]?.query ?? opts.primaryQuery;
  const tasks: Task[] = [];
  for (const p of providers) {
    if (p.role === "web") for (const step of opts.plan) tasks.push({ provider: p, step });
    else if (p.role === "reference" && opts.useReference) tasks.push({ provider: p, step: { query: firstGeneral, purpose: "general" } });
    else if (p.role === "factcheck") tasks.push({ provider: p, step: { query: opts.primaryQuery, purpose: "general" } });
  }

  const settled = await settleWithGrace(tasks, opts);

  const providerErrors: string[] = [];
  const used = new Set<ProviderName>();
  const raw: RawSearchResult[] = [];
  let failed = 0;
  let skipped = 0;
  settled.forEach((s, i) => {
    if (!s) {
      skipped++;
    } else if (s.status === "fulfilled") {
      used.add(tasks[i].provider.name);
      raw.push(...s.value);
    } else {
      failed++;
      providerErrors.push(`${tasks[i].provider.name}: ${errorMessage(s.reason).slice(0, 160)}`);
    }
  });

  const retrievedAt = (opts.now?.() ?? new Date()).toISOString();
  const byUrl = new Map<string, Omit<EvidenceRecord, "id" | "independenceGroup">>();
  for (const r of raw) {
    const canon = canonicalUrl(r.url);
    const host = hostOf(r.url);
    if (!canon || !host) continue; // reject non-http(s) / malformed URLs
    const excerpt = sanitizeText(r.content, opts.maxExcerptChars);
    if (excerpt.length < 20) continue;
    const { tier, tierReason, publisher } = assessSource(host, opts.entities, r.publisherHint, opts.category);
    const prev = byUrl.get(canon);
    if (prev && prev.excerpt.length >= excerpt.length) continue;
    byUrl.set(canon, {
      title: r.title || publisher,
      url: canon,
      publisher,
      domain: host,
      excerpt,
      publishedAt: r.publishedAt,
      retrievedAt,
      provider: r.provider,
      query: r.query,
      tier,
      tierReason,
      matchesAttribution: (opts.attributionDomains ?? []).some((d) => domainMatches(host, d)),
    });
  }

  // Keep the credited source's pages, then prefer higher tiers, then provider order (stable sort).
  const ranked = [...byUrl.values()]
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Number(b.r.matchesAttribution) - Number(a.r.matchesAttribution) || TIER_WEIGHT[b.r.tier] - TIER_WEIGHT[a.r.tier] || a.i - b.i)
    .slice(0, opts.maxSources)
    .map(({ r }) => r);

  const groups = assignIndependenceGroups(ranked);
  const records: EvidenceRecord[] = ranked.map((r, i) => ({ ...r, id: `S${i + 1}`, independenceGroup: groups[i] }));

  return {
    records,
    providersUsed: [...used],
    providerErrors,
    callsAttempted: tasks.length,
    callsFailed: failed,
    callsSkipped: skipped,
    rawResultCount: raw.length,
    ms: Date.now() - started,
  };
}

/**
 * Run every search, but don't let one slow search hold up the rest: once any
 * search has returned results, wait at most graceMs more. A search still
 * running then is left out (undefined). Credited-source searches are always
 * awaited, and so are official-site searches until one of them has results,
 * because those decide what may count as proof.
 */
async function settleWithGrace(tasks: Task[], opts: RetrievalOptions): Promise<Array<PromiseSettledResult<RawSearchResult[]> | undefined>> {
  const promises = tasks.map((t) => runTask(t, opts));
  const grace = opts.graceMs ?? 0;
  if (grace <= 0 || tasks.length <= 1) return Promise.allSettled(promises);

  const out: Array<PromiseSettledResult<RawSearchResult[]> | undefined> = new Array(tasks.length).fill(undefined);
  let pending = tasks.length;
  let firstResultsAt: number | null = null;
  let officialHasResults = false;
  return new Promise((resolve) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      resolve(out);
    };
    const check = () => {
      if (pending === 0) return finish();
      if (firstResultsAt === null || Date.now() - firstResultsAt < grace) return;
      const mustWait = tasks.some((t, i) => out[i] === undefined && (t.step.purpose === "attribution" || (t.step.purpose === "official" && !officialHasResults)));
      if (!mustWait) finish();
    };
    promises.forEach((p, i) =>
      p.then(
        (value) => {
          out[i] = { status: "fulfilled", value };
          pending--;
          if (value.length > 0) {
            if (tasks[i].step.purpose === "official") officialHasResults = true;
            if (firstResultsAt === null) {
              firstResultsAt = Date.now();
              timer = setTimeout(check, grace);
            }
          }
          check();
        },
        (reason) => {
          out[i] = { status: "rejected", reason };
          pending--;
          check();
        },
      ),
    );
  });
}

async function runTask({ provider, step }: Task, opts: RetrievalOptions): Promise<RawSearchResult[]> {
  const domains = provider.role === "web" ? step.includeDomains : undefined;
  const depth = provider.role === "web" ? (opts.searchDepth ?? "basic") : "basic";
  const key = `${provider.name}::${depth}::${step.query.toLowerCase()}::${(domains ?? []).join(",")}`;
  const hit = opts.searchCache?.get(key);
  if (hit) return hit;
  const res = await provider.search(step.query, { limit: opts.resultsPerQuery, signal: opts.signal, includeDomains: domains, depth });
  opts.searchCache?.set(key, res, opts.searchCacheTtlMs ?? 3600_000);
  return res;
}

/**
 * Build the search plan for a claim.
 *  LOW:    ordinary searches (as before).
 *  MEDIUM: first query restricted to official sites, the rest open.
 *  HIGH:   every query restricted to official sites.
 * If the speaker credited a source, one extra search looks only at that source's sites.
 */
export function buildSearchPlan(args: {
  queries: string[];
  stakes: "LOW" | "MEDIUM" | "HIGH";
  authorityDomains: string[];
  attributionDomains: string[];
}): SearchStep[] {
  const { queries, stakes, authorityDomains, attributionDomains } = args;
  const plan: SearchStep[] = [];
  const official = authorityDomains.length > 0;
  queries.forEach((query, i) => {
    if (official && (stakes === "HIGH" || (stakes === "MEDIUM" && i === 0))) plan.push({ query, includeDomains: authorityDomains, purpose: "official" });
    else plan.push({ query, purpose: "general" });
  });
  if (attributionDomains.length > 0 && queries[0]) plan.push({ query: queries[0], includeDomains: attributionDomains, purpose: "attribution" });
  return plan;
}
