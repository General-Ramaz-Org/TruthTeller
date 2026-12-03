import type { ClaimDomain } from "./types";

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
  { name: "U.S. Census Bureau", aliases: ["census", "census bureau", "the census"], domains: ["census.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "Bureau of Labor Statistics", aliases: ["bls", "labor department", "department of labor", "dol"], domains: ["bls.gov", "dol.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "Bureau of Economic Analysis", aliases: ["bea"], domains: ["bea.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "Congressional Budget Office", aliases: ["cbo"], domains: ["cbo.gov"], topics: ["GOVERNMENT_STATISTICS", "LAW_POLICY"] },
  { name: "Government Accountability Office", aliases: ["gao"], domains: ["gao.gov"], topics: ["GOVERNMENT_STATISTICS", "LAW_POLICY"] },
  { name: "Federal Reserve", aliases: ["the fed", "fed", "federal reserve board"], domains: ["federalreserve.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "U.S. Treasury", aliases: ["treasury", "treasury department", "irs"], domains: ["treasury.gov", "fiscaldata.treasury.gov", "irs.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "Energy Information Administration", aliases: ["eia"], domains: ["eia.gov"], topics: ["GOVERNMENT_STATISTICS", "SCIENCE_HEALTH"] },
  { name: "Social Security Administration", aliases: ["ssa", "social security"], domains: ["ssa.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "National Center for Education Statistics", aliases: ["nces", "department of education", "education department"], domains: ["nces.ed.gov", "ed.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "USDA Economic Research Service", aliases: ["usda", "ers", "agriculture department"], domains: ["ers.usda.gov", "usda.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  // Justice, immigration & security
  { name: "Federal Bureau of Investigation", aliases: ["fbi", "the fbi", "ucr"], domains: ["fbi.gov", "cde.ucr.cjis.gov", "ucr.fbi.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "Bureau of Justice Statistics", aliases: ["bjs", "justice department", "doj", "department of justice"], domains: ["bjs.ojp.gov", "justice.gov"], topics: ["GOVERNMENT_STATISTICS", "LAW_POLICY"] },
  { name: "U.S. Customs and Border Protection", aliases: ["cbp", "border patrol", "customs and border protection"], domains: ["cbp.gov"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "Department of Homeland Security", aliases: ["dhs", "homeland security", "ohss", "ice"], domains: ["dhs.gov", "ohss.dhs.gov", "ice.gov"], topics: ["GOVERNMENT_STATISTICS", "LAW_POLICY"] },
  { name: "U.S. Citizenship and Immigration Services", aliases: ["uscis"], domains: ["uscis.gov"], topics: ["GOVERNMENT_STATISTICS", "LAW_POLICY"] },
  // Health & science
  { name: "Centers for Disease Control and Prevention", aliases: ["cdc"], domains: ["cdc.gov"], topics: ["SCIENCE_HEALTH", "GOVERNMENT_STATISTICS"] },
  { name: "National Institutes of Health", aliases: ["nih", "nhlbi", "nci"], domains: ["nih.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "Food and Drug Administration", aliases: ["fda"], domains: ["fda.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "Centers for Medicare & Medicaid Services", aliases: ["cms", "medicare", "medicaid"], domains: ["cms.gov"], topics: ["SCIENCE_HEALTH", "GOVERNMENT_STATISTICS"] },
  { name: "NASA", aliases: ["nasa"], domains: ["nasa.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "NOAA", aliases: ["noaa", "national weather service", "nws"], domains: ["noaa.gov", "weather.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "Environmental Protection Agency", aliases: ["epa"], domains: ["epa.gov"], topics: ["SCIENCE_HEALTH", "LAW_POLICY"] },
  { name: "U.S. Geological Survey", aliases: ["usgs"], domains: ["usgs.gov"], topics: ["SCIENCE_HEALTH"] },
  { name: "National Science Foundation", aliases: ["nsf", "ncses"], domains: ["nsf.gov", "ncses.nsf.gov"], topics: ["SCIENCE_HEALTH", "GOVERNMENT_STATISTICS"] },
  { name: "NIST", aliases: ["nist"], domains: ["nist.gov"], topics: ["SCIENCE_HEALTH"] },
  // Law, legislation & elections
  { name: "Congress.gov (Library of Congress)", aliases: ["congress", "library of congress", "congressional record"], domains: ["congress.gov", "loc.gov"], topics: ["LAW_POLICY", "HISTORY_TRIVIA"] },
  { name: "Federal Register", aliases: ["federal register"], domains: ["federalregister.gov"], topics: ["LAW_POLICY"] },
  { name: "U.S. Code", aliases: ["us code", "united states code"], domains: ["uscode.house.gov", "govinfo.gov"], topics: ["LAW_POLICY"] },
  { name: "Supreme Court of the United States", aliases: ["supreme court", "scotus"], domains: ["supremecourt.gov"], topics: ["LAW_POLICY"] },
  { name: "U.S. Courts", aliases: ["federal courts", "uscourts"], domains: ["uscourts.gov"], topics: ["LAW_POLICY"] },
  { name: "Federal Election Commission", aliases: ["fec"], domains: ["fec.gov"], topics: ["ELECTIONS"] },
  { name: "U.S. Election Assistance Commission", aliases: ["eac"], domains: ["eac.gov"], topics: ["ELECTIONS"] },
  { name: "U.S. National Archives", aliases: ["national archives", "nara", "archives"], domains: ["archives.gov"], topics: ["HISTORY_TRIVIA", "LAW_POLICY"] },
  { name: "Office of the Historian, U.S. State Department", aliases: ["state department", "office of the historian"], domains: ["history.state.gov", "state.gov"], topics: ["HISTORY_TRIVIA"] },
  { name: "Smithsonian Institution", aliases: ["smithsonian"], domains: ["si.edu"], topics: ["HISTORY_TRIVIA", "SCIENCE_HEALTH"] },
  // International
  { name: "World Health Organization", aliases: ["who", "world health organization"], domains: ["who.int"], topics: ["SCIENCE_HEALTH", "GOVERNMENT_STATISTICS"] },
  { name: "United Nations", aliases: ["un", "united nations", "unhcr", "unicef"], domains: ["un.org", "unhcr.org", "unicef.org"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "World Bank", aliases: ["world bank"], domains: ["worldbank.org"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "International Monetary Fund", aliases: ["imf"], domains: ["imf.org"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "OECD", aliases: ["oecd"], domains: ["oecd.org"], topics: ["GOVERNMENT_STATISTICS"] },
  { name: "Eurostat", aliases: ["eurostat", "european union", "eu"], domains: ["ec.europa.eu", "europa.eu"], topics: ["GOVERNMENT_STATISTICS"] },
];
