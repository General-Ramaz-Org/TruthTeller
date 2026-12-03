import { AGENCIES } from "./agencies";
import type { ClaimDomain, SourceTier, Stakes } from "./types";

/**
 * Which websites are authoritative for each kind of claim.
 *
 *  - `authority`: sites that count as PRIMARY (official) evidence for this category,
 *    and are searched first for medium- and high-stakes claims.
 *  - `reference`: sites that count as established reference works for this category.
 *  - `minStakes`: the strictest rules always apply to this category (a government
 *    statistic is never treated as trivia).
 *  - `extraDecisiveBelowHigh`: source types that may also decide claims in this
 *    category unless the claim is high stakes (major news for sports and history).
 *
 * Edit the lists here; nothing else needs to change.
 */
export interface CategoryProfile {
  id: ClaimDomain;
  label: string;
  authority: SiteList;
  reference: SiteList;
  minStakes: Stakes | null;
  extraDecisiveBelowHigh: SourceTier[];
  /** Plain-language rule shown on the result card. */
  rule: (stakes: Stakes) => string;
}

interface SiteList {
  domains: string[];
  /** Hostname patterns, e.g. any state election office. */
  patterns?: RegExp[];
  /** Display names for publishers not in the agency registry. */
  names?: Record<string, string>;
}

const agencyDomains = (...topics: ClaimDomain[]) => AGENCIES.filter((a) => a.topics.some((t) => topics.includes(t))).flatMap((a) => a.domains);

const NEWS_CONTEXT = "News, Wikipedia and political offices are shown for context only.";

export const CATEGORIES: Record<ClaimDomain, CategoryProfile> = {
  GOVERNMENT_STATISTICS: {
    id: "GOVERNMENT_STATISTICS",
    label: "Government statistics",
    authority: { domains: [...agencyDomains("GOVERNMENT_STATISTICS"), "data.gov"] },
    reference: { domains: [] },
    minStakes: "HIGH",
    extraDecisiveBelowHigh: [],
    rule: () => `Only the agency that produces the data, or another official statistical body, can decide it. ${NEWS_CONTEXT}`,
  },

  LAW_POLICY: {
    id: "LAW_POLICY",
    label: "Law and policy",
    authority: {
      domains: ["congress.gov", "govinfo.gov", "federalregister.gov", "uscode.house.gov", "supremecourt.gov", "uscourts.gov", "justice.gov", "law.cornell.edu", "cbo.gov", "gao.gov"],
      // State legislatures and courts, e.g. capitol.texas.gov, leginfo.legislature.ca.gov, courts.state.ny.us
      patterns: [/(^|\.)(legis\w*|legislature|capitol|leginfo|courts?|judiciary|supremecourt)\.([a-z0-9-]+\.)*(gov|us)$/],
      names: { "law.cornell.edu": "Cornell Law School (Legal Information Institute)" },
    },
    reference: { domains: [] },
    minStakes: "HIGH",
    extraDecisiveBelowHigh: [],
    rule: () => `Only legislative records, the Federal Register and court websites can decide it. ${NEWS_CONTEXT}`,
  },

  SCIENCE_HEALTH: {
    id: "SCIENCE_HEALTH",
    label: "Science and health",
    authority: {
      domains: [
        ...agencyDomains("SCIENCE_HEALTH"),
        "nature.com",
        "science.org",
        "nejm.org",
        "thelancet.com",
        "jamanetwork.com",
        "bmj.com",
        "cell.com",
        "pnas.org",
        "cochranelibrary.com",
        "journals.plos.org",
      ],
      names: {
        "nejm.org": "New England Journal of Medicine",
        "thelancet.com": "The Lancet",
        "jamanetwork.com": "JAMA Network",
        "bmj.com": "The BMJ",
        "cell.com": "Cell Press",
        "pnas.org": "PNAS",
        "cochranelibrary.com": "Cochrane Library",
        "journals.plos.org": "PLOS",
      },
    },
    reference: { domains: ["britannica.com", "mayoclinic.org", "clevelandclinic.org", "wikipedia.org"] },
    minStakes: "MEDIUM",
    extraDecisiveBelowHigh: [],
    rule: (stakes) =>
      stakes === "HIGH"
        ? `Only scientific and health agencies, peer-reviewed journals and universities can decide it. ${NEWS_CONTEXT}`
        : "Scientific and health agencies, peer-reviewed journals and universities decide it; two independent reference works can also settle it. News is shown for context only.",
  },

  ELECTIONS: {
    id: "ELECTIONS",
    label: "Elections",
    authority: {
      domains: ["fec.gov", "eac.gov", "archives.gov", "electionlab.mit.edu"],
      // State and county election offices, e.g. sos.ca.gov, elections.ny.gov
      patterns: [/(^|\.)(sos|elections?|vote|votes|voting|electionresults|results|enr)\.([a-z0-9-]+\.)*(gov|us)$/],
      names: { "electionlab.mit.edu": "MIT Election Data and Science Lab" },
    },
    reference: { domains: [] },
    minStakes: "HIGH",
    extraDecisiveBelowHigh: [],
    rule: () => `Only official election offices (state and county election sites, the FEC) and certified records can decide it. ${NEWS_CONTEXT}`,
  },

  SPORTS: {
    id: "SPORTS",
    label: "Sports",
    authority: {
      domains: [
        "nba.com",
        "wnba.com",
        "nfl.com",
        "mlb.com",
        "nhl.com",
        "mlssoccer.com",
        "premierleague.com",
        "fifa.com",
        "uefa.com",
        "olympics.com",
        "ncaa.com",
        "pgatour.com",
        "atptour.com",
        "wtatennis.com",
        "formula1.com",
      ],
      names: {
        "nba.com": "NBA",
        "wnba.com": "WNBA",
        "nfl.com": "NFL",
        "mlb.com": "MLB",
        "nhl.com": "NHL",
        "mlssoccer.com": "MLS",
        "premierleague.com": "Premier League",
        "fifa.com": "FIFA",
        "uefa.com": "UEFA",
        "olympics.com": "International Olympic Committee",
        "ncaa.com": "NCAA",
        "pgatour.com": "PGA Tour",
        "atptour.com": "ATP Tour",
        "wtatennis.com": "WTA",
        "formula1.com": "Formula 1",
      },
    },
    reference: {
      domains: ["sports-reference.com", "basketball-reference.com", "pro-football-reference.com", "baseball-reference.com", "hockey-reference.com", "fbref.com", "espn.com"],
      names: {
        "sports-reference.com": "Sports Reference",
        "basketball-reference.com": "Basketball Reference",
        "pro-football-reference.com": "Pro Football Reference",
        "baseball-reference.com": "Baseball Reference",
        "hockey-reference.com": "Hockey Reference",
        "fbref.com": "FBref",
        "espn.com": "ESPN",
      },
    },
    minStakes: null,
    extraDecisiveBelowHigh: ["NEWS"],
    rule: () => "Official league sites, sports reference sites and major news can decide it.",
  },

  HISTORY_TRIVIA: {
    id: "HISTORY_TRIVIA",
    label: "History and general knowledge",
    authority: { domains: ["archives.gov", "loc.gov", "si.edu", "history.state.gov", "nps.gov"], names: { "nps.gov": "National Park Service" } },
    reference: { domains: ["britannica.com", "wikipedia.org", "nationalgeographic.com", "history.com"] },
    minStakes: null,
    extraDecisiveBelowHigh: ["NEWS"],
    rule: () => "Britannica, Wikipedia, national archives and museums, and major news can decide it.",
  },

  MISC: {
    id: "MISC",
    label: "Other",
    authority: { domains: [] },
    reference: { domains: [] },
    minStakes: null,
    extraDecisiveBelowHigh: [],
    rule: () => "", // falls back to the general stakes rules
  },
};

const STAKES_ORDER: Stakes[] = ["LOW", "MEDIUM", "HIGH"];

/** Apply the category's minimum stakes (e.g. statistics are always high stakes). */
export function effectiveStakes(stakes: Stakes, category: ClaimDomain): Stakes {
  const min = CATEGORIES[category]?.minStakes;
  if (!min) return stakes;
  return STAKES_ORDER.indexOf(stakes) >= STAKES_ORDER.indexOf(min) ? stakes : min;
}

function inList(host: string, list: SiteList): string | null {
  const h = host.toLowerCase().replace(/^www\./, "");
  const d = list.domains.find((x) => h === x || h.endsWith(`.${x}`));
  if (d) return d;
  return list.patterns?.some((p) => p.test(h)) ? h : null;
}

/** How a site counts for a given category, or null if the category says nothing about it. */
export function categoryTier(host: string, category: ClaimDomain | undefined): { tier: SourceTier; reason: string; name: string | null } | null {
  if (!category) return null;
  const profile = CATEGORIES[category];
  if (!profile) return null;
  const a = inList(host, profile.authority);
  if (a) return { tier: "PRIMARY", reason: `Authoritative source for ${profile.label.toLowerCase()}`, name: profile.authority.names?.[a] ?? null };
  const r = inList(host, profile.reference);
  if (r) return { tier: "REFERENCE", reason: `Established reference for ${profile.label.toLowerCase()}`, name: profile.reference.names?.[r] ?? null };
  return null;
}

/** Sites to aim official searches at for this category (authority first, then reference works). */
export function categorySearchDomains(category: ClaimDomain): string[] {
  const p = CATEGORIES[category];
  if (!p) return [];
  return [...p.authority.domains, ...p.reference.domains];
}
