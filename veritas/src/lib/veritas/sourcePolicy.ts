import type { ClaimDomain, ParsedClaim, SourcePolicy, SourceTier, Stakes } from "./types";

import { AGENCIES, type Agency } from "./agencies";
import { CATEGORIES, categorySearchDomains } from "./claimCategories";

export { AGENCIES, type Agency };


const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/^(according to|per|says|said)\s+/, "")
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9 .&]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function domainMatches(host: string | null, domain: string): boolean {
  if (!host) return false;
  const h = host.toLowerCase().replace(/^www\./, "");
  const d = domain.toLowerCase().replace(/^www\./, "");
  return h === d || h.endsWith(`.${d}`);
}

export function agencyForHost(host: string | null): Agency | null {
  if (!host) return null;
  // Longest domain wins (ohss.dhs.gov before dhs.gov).
  let best: { a: Agency; len: number } | null = null;
  for (const a of AGENCIES) for (const d of a.domains) if (domainMatches(host, d) && (!best || d.length > best.len)) best = { a, len: d.length };
  return best?.a ?? null;
}

/** Resolve a spoken source ("the FBI", "Federal Bureau of Investigation", "fbi.gov") to a known agency. */
export function resolveAgency(spoken: string | null | undefined): Agency | null {
  if (!spoken) return null;
  const n = norm(spoken);
  if (!n) return null;
  for (const a of AGENCIES) {
    if (norm(a.name) === n || a.aliases.some((al) => norm(al) === n)) return a;
    if (a.domains.some((d) => n === d || n.endsWith(`.${d}`))) return a;
  }
  // Partial: "the FBI's crime data" → contains alias as a whole word.
  for (const a of AGENCIES) {
    const words = ` ${n} `;
    if ([a.name, ...a.aliases].some((al) => norm(al).length >= 3 && words.includes(` ${norm(al)} `))) return a;
  }
  return null;
}

/** Official-looking domains the model may propose; anything else is ignored (no invented or partisan sites). */
export function isOfficialDomain(domain: string): boolean {
  const d = domain.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return false;
  if (/\.(gov|mil|int)$/.test(d) || /\.gov\.[a-z]{2}$/.test(d) || /\.gouv\.[a-z]{2}$/.test(d) || /\.gc\.ca$/.test(d) || /\.edu$/.test(d)) return true;
  return AGENCIES.some((a) => a.domains.some((x) => domainMatches(d, x)));
}

const POLITICAL_EXACT = new Set(["whitehouse.gov", "obamawhitehouse.archives.gov", "trumpwhitehouse.archives.gov"]);
const LEGISLATIVE_RECORD = new Set(["congress.gov", "uscode.house.gov", "clerk.house.gov", "history.house.gov", "senate.gov", "house.gov"]);

/** Political offices: official, but they speak for an administration or a politician. */
export function isPoliticalOffice(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  if (POLITICAL_EXACT.has(h) || [...POLITICAL_EXACT].some((d) => h.endsWith(`.${d}`))) return true;
  if (LEGISLATIVE_RECORD.has(h)) return false;
  if (/\.(house|senate)\.gov$/.test(h)) return true; // individual members' sites
  if (/^(gov|governor|ltgov|lieutenantgovernor)\./.test(h)) return true; // e.g. gov.texas.gov
  if (/\.governor\./.test(h)) return true;
  return false;
}

export const POLICIES: Record<Stakes, SourcePolicy> = {
  LOW: {
    stakes: "LOW",
    decisiveTiers: ["PRIMARY", "GOV_POLITICAL", "FACT_CHECK", "REFERENCE", "NEWS", "GENERAL", "LOW"],
    minWeight: 2,
    description: "Everyday fact: reference works like Wikipedia and reputable websites can decide it.",
  },
  MEDIUM: {
    stakes: "MEDIUM",
    decisiveTiers: ["PRIMARY", "GOV_POLITICAL", "REFERENCE"],
    minWeight: 3,
    description: "Needs an official source, or two independent reference works. News and fact-check sites are shown for context only.",
  },
  HIGH: {
    stakes: "HIGH",
    decisiveTiers: ["PRIMARY"],
    minWeight: 3,
    description:
      "Only official non-partisan sources (statistical and scientific agencies, courts, legislative records) can decide it. News, Wikipedia and political offices are shown for context only.",
  },
};

/**
 * The evidence rules for a claim: its stakes set how strict to be, and its
 * category can allow extra source types below high stakes (e.g. major news for
 * sports) and supplies the plain-language rule shown to the user.
 */
export function policyFor(stakes: Stakes, category: ClaimDomain = "MISC"): SourcePolicy {
  const base = POLICIES[stakes];
  const profile = CATEGORIES[category];
  if (!profile || category === "MISC") return base;
  const extra = stakes !== "HIGH" ? profile.extraDecisiveBelowHigh.filter((t) => !base.decisiveTiers.includes(t)) : [];
  return { ...base, decisiveTiers: [...base.decisiveTiers, ...extra], description: profile.rule(stakes) || base.description };
}

export function isDecisive(policy: SourcePolicy, tier: SourceTier): boolean {
  return policy.decisiveTiers.includes(tier);
}

/** Official domains to aim searches at, from the attributed source and the authorities the model suggested. */
export function officialSearchDomains(claim: Pick<ParsedClaim, "attributedSource" | "attributedDomains" | "authoritySources" | "domain">): {
  attributionDomains: string[];
  authorityDomains: string[];
} {
  const attributed = resolveAgency(claim.attributedSource);
  const attributionDomains = uniq([...(attributed?.domains ?? []), ...claim.attributedDomains.filter(isOfficialDomain).map(cleanDomain)]);

  const authority: string[] = [];
  for (const s of claim.authoritySources) {
    const a = resolveAgency(s);
    if (a) authority.push(...a.domains);
    else if (isOfficialDomain(s)) authority.push(cleanDomain(s));
  }
  // Then the category's own authoritative sites, so e.g. a statistic always reaches statistical agencies.
  authority.push(...categorySearchDomains(claim.domain));
  return { attributionDomains: attributionDomains.slice(0, 6), authorityDomains: uniq([...authority, ...attributionDomains]).slice(0, 12) };
}

function cleanDomain(d: string) {
  return d.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}
function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
