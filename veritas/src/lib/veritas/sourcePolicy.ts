import type { ClaimDomain, ParsedClaim, SourcePolicy, SourceTier, Stakes } from "./types";

/**
 * Official sources Veritas knows by name. Used to:
 *  - resolve "according to the FBI" to fbi.gov and its data portals,
 *  - aim searches at the right agencies for a kind of fact,
 *  - label publishers in the UI.
 *
 * Deliberately limited to non-partisan statistical, scientific, legal and
 * international bodies. Political offices (White House, members of Congress,
 * governors) are tiered separately as GOV_POLITICAL and never settle
 * high-stakes claims. Think tanks, advocacy groups and news outlets are not here.
 */
export interface Agency {
  name: string;
  aliases: string[];
  domains: string[];
  topics: ClaimDomain[];
}

export const AGENCIES: Agency[] = [
  // Statistics & economy
  { name: "U.S. Census Bureau", aliases: ["census", "census bureau", "the census"], domains: ["census.gov"], topics: ["STATISTICS"] },
  { name: "Bureau of Labor Statistics", aliases: ["bls", "labor department", "department of labor", "dol"], domains: ["bls.gov", "dol.gov"], topics: ["STATISTICS"] },
  { name: "Bureau of Economic Analysis", aliases: ["bea"], domains: ["bea.gov"], topics: ["STATISTICS"] },
  { name: "Congressional Budget Office", aliases: ["cbo"], domains: ["cbo.gov"], topics: ["STATISTICS", "LAW_POLICY"] },
  { name: "Government Accountability Office", aliases: ["gao"], domains: ["gao.gov"], topics: ["STATISTICS", "LAW_POLICY"] },
  { name: "Federal Reserve", aliases: ["the fed", "fed", "federal reserve board"], domains: ["federalreserve.gov"], topics: ["STATISTICS"] },
  { name: "U.S. Treasury", aliases: ["treasury", "treasury department", "irs"], domains: ["treasury.gov", "fiscaldata.treasury.gov", "irs.gov"], topics: ["STATISTICS"] },
  { name: "Energy Information Administration", aliases: ["eia"], domains: ["eia.gov"], topics: ["STATISTICS", "SCIENCE_HEALTH"] },
  { name: "Social Security Administration", aliases: ["ssa", "social security"], domains: ["ssa.gov"], topics: ["STATISTICS"] },
  { name: "National Center for Education Statistics", aliases: ["nces", "department of education", "education department"], domains: ["nces.ed.gov", "ed.gov"], topics: ["STATISTICS"] },
  { name: "USDA Economic Research Service", aliases: ["usda", "ers", "agriculture department"], domains: ["ers.usda.gov", "usda.gov"], topics: ["STATISTICS"] },
  // Justice, immigration & security
  { name: "Federal Bureau of Investigation", aliases: ["fbi", "the fbi", "ucr"], domains: ["fbi.gov", "cde.ucr.cjis.gov", "ucr.fbi.gov"], topics: ["STATISTICS"] },
  { name: "Bureau of Justice Statistics", aliases: ["bjs", "justice department", "doj", "department of justice"], domains: ["bjs.ojp.gov", "justice.gov"], topics: ["STATISTICS", "LAW_POLICY"] },
  { name: "U.S. Customs and Border Protection", aliases: ["cbp", "border patrol", "customs and border protection"], domains: ["cbp.gov"], topics: ["STATISTICS"] },
  { name: "Department of Homeland Security", aliases: ["dhs", "homeland security", "ohss", "ice"], domains: ["dhs.gov", "ohss.dhs.gov", "ice.gov"], topics: ["STATISTICS", "LAW_POLICY"] },
  { name: "U.S. Citizenship and Immigration Services", aliases: ["uscis"], domains: ["uscis.gov"], topics: ["STATISTICS", "LAW_POLICY"] },
  // Health & science
  { name: "Centers for Disease Control and Prevention", aliases: ["cdc"], domains: ["cdc.gov"], topics: ["SCIENCE_HEALTH", "STATISTICS"] },
  { name: "National Institutes of Health", aliases: ["nih", "nhlbi", "nci"], domains: ["nih.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "Food and Drug Administration", aliases: ["fda"], domains: ["fda.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "Centers for Medicare & Medicaid Services", aliases: ["cms", "medicare", "medicaid"], domains: ["cms.gov"], topics: ["SCIENCE_HEALTH", "STATISTICS"] },
  { name: "NASA", aliases: ["nasa"], domains: ["nasa.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "NOAA", aliases: ["noaa", "national weather service", "nws"], domains: ["noaa.gov", "weather.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "Environmental Protection Agency", aliases: ["epa"], domains: ["epa.gov"], topics: ["SCIENCE_HEALTH", "LAW_POLICY"] },
  { name: "U.S. Geological Survey", aliases: ["usgs"], domains: ["usgs.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "National Science Foundation", aliases: ["nsf", "ncses"], domains: ["nsf.gov", "ncses.nsf.gov"], topics: ["SCIENCE_HEALTH", "STATISTICS"] },
  { name: "NIST", aliases: ["nist"], domains: ["nist.gov"], topics: ["SCIENCE_HEALTH"] },
  // Law, legislation & elections
  { name: "Congress.gov (Library of Congress)", aliases: ["congress", "library of congress", "congressional record"], domains: ["congress.gov", "loc.gov"], topics: ["LAW_POLICY", "HISTORY_GEOGRAPHY"] },
  { name: "Federal Register", aliases: ["federal register"], domains: ["federalregister.gov"], topics: ["LAW_POLICY"] },
  { name: "U.S. Code", aliases: ["us code", "united states code"], domains: ["uscode.house.gov", "govinfo.gov"], topics: ["LAW_POLICY"] },
  { name: "Supreme Court of the United States", aliases: ["supreme court", "scotus"], domains: ["supremecourt.gov"], topics: ["LAW_POLICY"] },
  { name: "U.S. Courts", aliases: ["federal courts", "uscourts"], domains: ["uscourts.gov"], topics: ["LAW_POLICY"] },
  { name: "Federal Election Commission", aliases: ["fec"], domains: ["fec.gov"], topics: ["ELECTIONS"] },
  { name: "U.S. Election Assistance Commission", aliases: ["eac"], domains: ["eac.gov"], topics: ["ELECTIONS"] },
  { name: "U.S. National Archives", aliases: ["national archives", "nara", "archives"], domains: ["archives.gov"], topics: ["HISTORY_GEOGRAPHY", "LAW_POLICY"] },
  { name: "Office of the Historian, U.S. State Department", aliases: ["state department", "office of the historian"], domains: ["history.state.gov", "state.gov"], topics: ["HISTORY_GEOGRAPHY"] },
  { name: "Smithsonian Institution", aliases: ["smithsonian"], domains: ["si.edu"], topics: ["HISTORY_GEOGRAPHY", "SCIENCE_HEALTH"] },
  // International
  { name: "World Health Organization", aliases: ["who", "world health organization"], domains: ["who.int"], topics: ["SCIENCE_HEALTH", "STATISTICS"] },
  { name: "United Nations", aliases: ["un", "united nations", "unhcr", "unicef"], domains: ["un.org", "unhcr.org", "unicef.org"], topics: ["STATISTICS"] },
  { name: "World Bank", aliases: ["world bank"], domains: ["worldbank.org"], topics: ["STATISTICS"] },
  { name: "International Monetary Fund", aliases: ["imf"], domains: ["imf.org"], topics: ["STATISTICS"] },
  { name: "OECD", aliases: ["oecd"], domains: ["oecd.org"], topics: ["STATISTICS"] },
  { name: "Eurostat", aliases: ["eurostat", "european union", "eu"], domains: ["ec.europa.eu", "europa.eu"], topics: ["STATISTICS"] },
];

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

export function policyFor(stakes: Stakes): SourcePolicy {
  return POLICIES[stakes];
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
  // Fall back to agencies registered for this kind of fact, so a statistic always reaches statistical agencies.
  if (authority.length === 0) for (const a of AGENCIES) if (a.topics.includes(claim.domain)) authority.push(a.domains[0]);
  return { attributionDomains: attributionDomains.slice(0, 6), authorityDomains: uniq([...authority, ...attributionDomains]).slice(0, 12) };
}

function cleanDomain(d: string) {
  return d.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}
function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
