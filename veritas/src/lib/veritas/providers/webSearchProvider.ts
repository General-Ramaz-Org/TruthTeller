import type { ProviderName, RawSearchResult } from "../types";
import { HttpError, fetchWithTimeout, sanitizeText, withRetry } from "../util";

export interface SearchOptions {
  limit: number;
  signal?: AbortSignal;
  /** Restrict results to these sites (and their subdomains). */
  includeDomains?: string[];
  /** "advanced" = slower, more thorough search (Tavily only). */
  depth?: "basic" | "advanced";
}

export function hostMatchesAny(url: string, domains: string[] | undefined): boolean {
  if (!domains || domains.length === 0) return true;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

export interface SearchProvider {
  readonly name: ProviderName;
  /** "web" providers run for every query; "reference" providers run for the primary query only. */
  readonly role: "web" | "reference" | "factcheck";
  search(query: string, opts: SearchOptions): Promise<RawSearchResult[]>;
}

interface HttpProviderOptions {
  apiKey: string;
  timeoutMs: number;
  retries?: number;
  fetchImpl?: typeof fetch;
}

/** Tavily: search API built for LLM agents; returns clean content snippets per result. */
export class TavilyProvider implements SearchProvider {
  readonly name = "tavily" as const;
  readonly role = "web" as const;
  constructor(private opts: HttpProviderOptions) {}

  async search(query: string, { limit, signal, includeDomains, depth }: SearchOptions): Promise<RawSearchResult[]> {
    const json = await withRetry(async () => {
      const res = await fetchWithTimeout("https://api.tavily.com/search", {
        method: "POST",
        timeoutMs: this.opts.timeoutMs,
        signal,
        fetchImpl: this.opts.fetchImpl,
        headers: { "content-type": "application/json", authorization: `Bearer ${this.opts.apiKey}` },
        body: JSON.stringify({
          query,
          search_depth: depth ?? "basic",
          topic: "general",
          max_results: limit,
          include_answer: false, // never use a pre-digested answer as evidence
          include_raw_content: false,
          include_published_date: true,
          ...(includeDomains?.length ? { include_domains: includeDomains } : {}),
        }),
      });
      if (!res.ok) throw new HttpError(res.status, `Tavily ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      return res.json();
    }, this.opts.retries ?? 1);

    const results: unknown[] = Array.isArray(json?.results) ? json.results : [];
    return results.flatMap((r) => {
      const o = r as Record<string, unknown>;
      if (typeof o.url !== "string" || typeof o.content !== "string") return [];
      if (!hostMatchesAny(o.url, includeDomains)) return [];
      return [
        {
          title: sanitizeText(String(o.title ?? ""), 200),
          url: o.url,
          content: String(o.content),
          publishedAt: typeof o.published_date === "string" ? o.published_date : null,
          score: typeof o.score === "number" ? o.score : null,
          provider: "tavily" as const,
          query,
        },
      ];
    });
  }
}

/** Brave Search API: independent index; snippets via description + extra_snippets. */
export class BraveProvider implements SearchProvider {
  readonly name = "brave" as const;
  readonly role = "web" as const;
  constructor(private opts: HttpProviderOptions) {}

  async search(query: string, { limit, signal, includeDomains }: SearchOptions): Promise<RawSearchResult[]> {
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    // Brave has no domain parameter; use site: operators (best effort) and filter results below.
    const sites = (includeDomains ?? []).slice(0, 6).map((d) => `site:${d}`).join(" OR ");
    url.searchParams.set("q", sites ? `${query} (${sites})` : query);
    url.searchParams.set("count", String(limit));
    url.searchParams.set("extra_snippets", "true");
    const json = await withRetry(async () => {
      const res = await fetchWithTimeout(url.toString(), {
        timeoutMs: this.opts.timeoutMs,
        signal,
        fetchImpl: this.opts.fetchImpl,
        headers: { accept: "application/json", "x-subscription-token": this.opts.apiKey },
      });
      if (!res.ok) throw new HttpError(res.status, `Brave ${res.status}`);
      return res.json();
    }, this.opts.retries ?? 1);

    const results: unknown[] = Array.isArray(json?.web?.results) ? json.web.results : [];
    return results.flatMap((r) => {
      const o = r as Record<string, unknown>;
      if (typeof o.url !== "string" || !hostMatchesAny(o.url, includeDomains)) return [];
      const extra = Array.isArray(o.extra_snippets) ? (o.extra_snippets as unknown[]).map(String).join(" … ") : "";
      return [
        {
          title: sanitizeText(String(o.title ?? ""), 200),
          url: o.url,
          content: [String(o.description ?? ""), extra].filter(Boolean).join(" … "),
          publishedAt: typeof o.page_age === "string" ? o.page_age : null,
          score: null,
          provider: "brave" as const,
          query,
        },
      ];
    });
  }
}
