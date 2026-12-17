# Veritas

**Real-time intelligence. Evidence-based truth.**

Veritas is an MVP of an evidence-grounded fact checker. Type a statement; Veritas splits it into individual claims, searches the live web and Wikipedia, has Claude judge each claim *against the retrieved text only*, and then runs a deterministic evidence gate that decides whether the result may be shown as **TRUE**, **FALSE**, or must be **UNVERIFIED**.

The engine is framework-independent so the same code can later sit behind a live speech-to-text stream (see [ROADMAP.md](./ROADMAP.md)).

---

## Quick start

Requires Node.js 20.12+.

```bash
npm install
cp .env.example .env.local      # then add your keys
npm run dev                     # http://localhost:3000
```

| Variable | Needed? | What it does |
|---|---|---|
| `OPENROUTER_API_KEY` | **Required** for live mode | Claude via OpenRouter extracts claims (`anthropic/claude-haiku-5.5`) and evaluates evidence (`anthropic/claude-sonnet-5.5`). Override with `VERITAS_FAST_MODEL` / `VERITAS_SMART_MODEL`. |
| `ANTHROPIC_API_KEY` | Optional | Direct Anthropic API instead; used only if `OPENROUTER_API_KEY` is empty. |
| `TAVILY_API_KEY` | Strongly recommended | Live web search. Without it, evidence comes from Wikipedia only and many claims end UNVERIFIED. |
| `BRAVE_SEARCH_API_KEY` | Optional | Alternative web search, used only when no Tavily key is set. |
| `GOOGLE_FACTCHECK_API_KEY` | Optional | Adds published fact-checks (ClaimReview data). |
| `VERITAS_DEMO_MODE=true` | Optional | Click through the UI with **no keys**. Every result is stamped DEMO, has no links, and says no search ran. It is never used as a silent fallback. |

The header shows which sources are configured (green dot = active). If no LLM key is configured, the app tells you instead of pretending to verify.

```bash
npm test            # 207 deterministic unit tests (mocked APIs, no keys needed)
npm run eval:live   # live evaluation against real APIs (uses credits)
npm run typecheck
```

## Run with Docker

Build and run the production image from this directory:

```bash
docker build -t veritas .
docker run --rm -p 3000:3000 --env-file .env.local veritas
```

The app is available at `http://localhost:3000`. Add the required API keys to `.env.local` before starting the container.

---

## How a claim is verified

```
input text
  │
  ├─ claimParser ............ Claude (fast model): split into propositions, normalize wording
  │                           (fix spelling, drop hedges, keep meaning), classify, propose queries
  ├─ factCheckabilityClassifier  deterministic guard-rails: questions/predictions/opinions/
  │                           ambiguous → UNVERIFIED with a reason code; never upgrades a claim
  │
  ├─ (date claims) temporal ... "Today is …" is checked against the server clock in the
  │                           user's timezone at request time — no web search, no model guess
  │
  ├─ searchQueryGenerator ... ≤3 sanitized queries, falls back to the normalized claim
  ├─ webSearchProvider ...... Tavily or Brave (every query), Wikipedia (reference lookup),
  │   evidenceRetriever       Google Fact Check (optional) — all concurrent, with timeouts,
  │                           retries and caching; URLs canonicalized and de-duplicated
  ├─ sourceEvaluator ........ transparent tiers + independence groups (same site or
  │                           copied text = one source)
  ├─ verdictEngine .......... Claude (smart model) assesses every source: stance + a quote
  │                           copied verbatim from that source, then proposes a verdict
  ├─ evidence gate .......... deterministic: checks every quote really exists in the
  │                           retrieved text, weighs independent sources by tier, and
  │                           downgrades to UNVERIFIED when the evidence isn't there
  └─ resultFormatter ........ citations built only from retrieved records
```

The UI's progress track is driven by events the server emits as each step actually runs. If a step is skipped (e.g. a date claim needs no search, or a cached result is reused), it is shown as skipped with the reason.

### The evidence gate (why the model can't just "believe" something)

The model **proposes**; the gate **decides**, and can only downgrade.

1. A source counts as supporting/contradicting only if the model's quote is found verbatim in the text we retrieved. Fabricated or paraphrased quotes are discarded and labelled.
2. Each counted source is weighted by tier: primary or fact-checker **3**, reference or major news **2**, general web **1**, user-generated **0.5**.
3. Sources are grouped for independence (same registrable domain, or ≥50% shingle overlap = syndicated copy). Each group counts once, at its best weight.
4. **TRUE/FALSE require weight ≥ 2 on that side** and no comparable opposing evidence (opposing ≥ 2 and more than half the winning weight ⇒ `CONFLICTING_EVIDENCE`).
5. Evidence strength (Strong / Moderate / Limited) is derived from that weight and the number of independent sources. Veritas deliberately shows **no confidence percentage**: there is no calibration data to back one.

### Results: the truth spectrum

Every factual claim lands on one five-step spectrum. Only the ends are proven:

```
  TRUE ── LIKELY TRUE ── UNCERTAIN ── LIKELY FALSE ── FALSE
 proven                                              proven
```

Each in-between result states its **basis**, strongest first (`src/lib/veritas/rating.ts`):

| Basis | When | Example |
|---|---|---|
| Proven | Sources that meet the stakes rules settle it | Census.gov confirms a census figure → **True** |
| Evidence that can't settle it | Sources lean one way but aren't the kind (or number) the stakes require, or reliable sources conflict | Only news reports a high-stakes statistic → **Likely true** |
| Missing evidence | The claim would be widely documented if true, the searches worked, and no credible source reports it | "Facebook is committing a genocide" → **Likely false** |
| AI judgment | No usable evidence at all; the AI's background judgment, labelled "not verified" | An obscure, possibly invented institute → **Likely false** or **Uncertain** |

AI judgment never overrides evidence, and only the Proven basis produces True or False.

Outside the spectrum:
- **Opinion** — see below. Never rated true or false.
- **Not checkable** — prediction, question, ambiguous, not a claim, or private information.
- **Couldn't check** — a search or AI step failed; not a judgment about the claim.

**Flags** sit on top of any result. Today there is one: **Wrong source credited** (the figure is right but came from a different agency than the speaker named), shown as e.g. *True ⚠ Wrong source credited*.

### Debate mode (live listening, prototype)

Open **/debate** (or "Debate mode" in the header). It's built for formal debate: one speaker at a time, two sides.

1. **New debate:** name, topic, mediator, speakers (side, under 18), and a check limit for cost.
2. **Consent:** every speaker signs by typing their name; under-18 speakers need a parent or guardian named; the mediator affirms. Veritas won't listen until this is complete, and stops if anyone withdraws. Text is in `src/lib/live/consentText.ts` (draft, needs legal review).
3. **Rounds:** each round has its question and optional background (saved for prep mode).
4. **Listen:** the mediator taps **Affirmative / Negative** when the speaker changes and presses Start. Speech becomes a transcript; each finished sentence is triaged and checked:
   - skipped: very short bits, questions, pleasantries ("thank you, judges");
   - first in line: sentences with numbers, credited sources, agencies, studies, records and trends;
   - opinions are labelled in about 2 s with no search; facts go through the normal check;
   - the two previous sentences are sent as context so "they" and "it" are understood (never checked themselves);
   - at most 2 checks run at once; if speech outpaces checking, the oldest ordinary sentences are dropped and marked "not checked".
5. Each card shows the side, the time, and **Heard: "…"**, the exact words recognized, so a mishearing is visible.

How it hears: the browser's built-in speech recognition (Chrome or Edge; free). Chrome sends the audio to Google to transcribe it; the consent text says so. Veritas itself never stores audio. A paid service can replace it behind the same handlers (`src/lib/live/webSpeech.ts`). Debates are saved in the mediator's browser (`veritas.debates.v1`), not on a server yet. Live requests have their own rate limit (`VERITAS_LIVE_RATE_LIMIT_PER_MIN`, default 40).

### Fact vs opinion

Veritas only rates facts. If a statement carries any opinion, it comes back as **Opinion**, never True or False. The test: could neutral evidence settle it, with people on both sides agreeing on what counts as proof? If the answer depends on values, it's opinion.

| Kind of opinion | Example | Result |
|---|---|---|
| What should happen | "Slavery should never have been abolished because it helped the economy" | **Opinion** (the reason doesn't make it a fact) |
| Value judgment | "Israel's conduct in Gaza after October 7 was justified" · "Hamas's actions were justified" | **Opinion** |
| Disputed label | A label like genocide or war crime applied where credible experts and institutions genuinely disagree and no ruling settles it | **Opinion** |
| Motive or what-if | "Congress passed the bill just to help corporations" | **Opinion** |
| Personal taste | "LeBron is the greatest of all time" | **Opinion** |

These stay facts and are checked:
- **Events, even on contested topics**: "Israel started the war on October 7" → checked (and false). "Hamas attacked Israel on October 7" → checked.
- **Measurable superlatives**: "LeBron is the NBA's all-time leading scorer."
- **Reports of someone's opinion**: "The CDC recommends a yearly flu shot" is a fact about what the CDC says.
- **Hedged facts**: "I think unemployment is 4%" is still a factual claim; "I think" is about certainty, not values.
- **Labels that are settled or baseless**: "The Holocaust was a genocide" (settled), "Facebook is committing a genocide" (no credible source says so, so it can be shown false).

When a sentence mixes a fact and an opinion joined by "and" or as separate sentences, they're split: the fact is checked and the opinion is labelled. **Facts inside opinions are checked automatically.** "Slavery positively affected the American economy" is an opinion, but it asserts something factual: that slavery contributed to the economy. Veritas pulls that fact out (keeping the speaker's own subject and scope, dropping only the judgment words), checks it like any other claim, and reports both on the opinion card: *"Opinion. But it contains a factual claim, "…", which is true / false / likely false…"*. The fact's full check, with its sources, appears as its own result right below. If nothing factual is left once the judgment is removed ("Blue is the prettiest color"), there's nothing to check. Premise checks can be turned off with `checkPremises: false` (the quiz does this, since it only scores fact vs opinion).

Two layers decide this: the extraction prompt (`claimParser.ts`) classifies each proposition and records the opinion words, and a deterministic safety net (`factCheckabilityClassifier.ts`) turns any "factual" statement containing words like *should*, *deserves*, *immoral* or *justified* into an opinion, unless it's reporting what someone else said. The safety net can only make a statement less checkable, never more.

### "Not checkable" is a last resort

A statement only comes back **Not checkable** when there's truly nothing to check:

| Stays not checkable | Why |
|---|---|
| Opinion with no factual part ("Blue is the prettiest color") | Values, not facts. If an opinion contains a fact, the fact is checked. |
| Prediction, question | Nothing has been asserted about the world yet. |
| Private information ("my cousin earns $90k") | No public source could confirm it. |
| A claim with no identifiable subject ("He won the election") | It's unknown who or what it's about. |

Everything else gets checked. **Vague wording doesn't block a check**: "There was overpopulation in Europe during WWII" is checked against what historians and population data say, with a note about the vague word. If a claim is ambiguous but has a clear most-common reading, Veritas checks that reading and says so on the card: *"Checked using the most common reading: "…"."* When the factual part of an opinion can't be checked, the opinion card always says why instead of dropping it.

### Source rules by stakes (debate mode)

Each claim is classified as **low**, **medium** or **high** stakes when it is extracted. The stakes decide which sources may settle it (`src/lib/veritas/sourcePolicy.ts`):

| Stakes | Typical claims | Sources that can decide | Minimum |
|---|---|---|---|
| Low | Trivia, sports results, obvious facts | Any, as before (reference works, reputable sites) | weight 2 |
| Medium | Historical or scientific facts used in an argument | Official sources, political offices, reference works | weight 3 (one official source or two reference works) |
| High | Statistics, laws, policy, elections, public health, contested topics | **Official non-partisan sources only**: statistical and scientific agencies, courts, legislative records | weight 3 (one official source) |

- High-stakes searches are limited to official sites (Tavily `include_domains`), using a registry of agencies (Census, BLS, CBP, FBI, CDC, NIH, courts, congress.gov and more). Wikipedia is skipped.
- News outlets, fact-check sites and political offices (White House, members' and governors' pages) are shown **for context only** on medium and high-stakes claims. Think tanks and advocacy groups are never treated as official.
- **Credited sources are checked.** If the speaker says "according to the FBI", Veritas also searches the FBI's own sites. If the number is right but only a different agency published it, the verdict is **MISLEADING** (reason `MISATTRIBUTED`). If the credited source can't be found publishing it, the result says so without claiming they didn't.

### Claim categories: which sites count for which claims

Each claim is sorted into a category, and each category has its own list of authoritative sites (`src/lib/veritas/claimCategories.ts`, edit the lists there). Authoritative sites count as **official** evidence for that category and are searched first:

| Category | Authoritative sites | Also counts | Minimum stakes |
|---|---|---|---|
| Government statistics | The agency that produces the data: Census, BLS, BEA, CBO, Federal Reserve, FBI crime data, CBP, DHS, CDC, NCES, World Bank, IMF, OECD | | High |
| Law and policy | congress.gov, govinfo.gov, Federal Register, U.S. Code, Supreme Court, federal and state courts, state legislatures | | High |
| Science and health | NASA, NIH, CDC, FDA, NOAA, WHO; peer-reviewed journals (Nature, Science, NEJM, Lancet, JAMA); universities | Britannica, Mayo Clinic, Cleveland Clinic as reference works below high stakes | Medium |
| Elections | State and county election offices, FEC, EAC, National Archives | | High |
| Sports | Official league sites (NBA, NFL, MLB, NHL, FIFA, Olympics) | Sports Reference sites, ESPN; major news | |
| History and general knowledge | National Archives, Library of Congress, Smithsonian, State Dept. historian | Britannica, Wikipedia, National Geographic; major news | |
| Misc | General stakes rules | | |

"Minimum stakes" means the claim is always held to at least those rules: a government statistic is never treated as trivia. Political offices (White House, members' pages) are never authoritative in any category.

### Speed lanes: each kind of claim is handled its own way

Every claim is sorted (fact or opinion, category, stakes, difficulty) and that decides its lane. A lane changes how hard Veritas searches, **never what counts as proof**: if a faster lane doesn't find enough, the result is "Likely" or "Uncertain", never a wrong True/False. Lanes live in `src/lib/veritas/checkEffort.ts`.

| Lane | Which claims | How it's handled | Target |
|---|---|---|---|
| Instant | Opinions with nothing factual, questions, predictions, private information, today's date | No search | ≤ 2 s |
| Common knowledge (Quick) | Easy, low or medium stakes | 1 search, up to 5 sources, fast AI judge | ≤ 3 s |
| Standard | Ordinary facts: history, science, sports | 2 searches, up to 6 sources, fast AI judge | ≤ 5 s |
| Official record | High stakes: statistics, law, elections | Official sites only, stronger AI judge | ≤ 8 s |
| Deep | Hard and important ("X border encounters in Texas 2019–2025") | Advanced search, 4 queries, more and longer sources, stronger AI judge | early answer first |

- **Answer first, refine after.** If a check comes back without enough evidence and a deeper one is worth running, the first result is shown immediately, marked *"Early answer… looking deeper"*, and replaced when the deeper check finishes.
- **No waiting on stragglers.** Searches run in parallel; once one has returned results, Veritas waits at most 1.5 s more for the slower ones (`VERITAS_SEARCH_GRACE_MS`, 0 = wait for all). Searches on the credited source's own site are always awaited, and so are official-site searches until one has results.
- **Nothing is checked twice.** If the fact inside an opinion is also stated as its own claim ("…because Costa Rica did it in 1948"), it's checked once and both cards point to that result. The fact inside an opinion is planned in the first analysis, so it goes straight to searching without a second AI read.
- **Escalation** only happens within the per-claim time budget (`VERITAS_CLAIM_TIME_BUDGET_MS`, default 25 s). Low-stakes claims never go deep.
- **Measuring:** `npm run eval:speed` runs a fixed set of debate statements one at a time and reports time to first answer, first verdict and done, with every AI and search call timed.

UNVERIFIED always carries a reason code: `OPINION`, `PREDICTION`, `QUESTION`, `AMBIGUOUS`, `NOT_A_CLAIM`, `INSUFFICIENT_EVIDENCE`, `CONFLICTING_EVIDENCE`, `NO_RESULTS`, `SEARCH_FAILED`, `LLM_FAILED`.

---

## Where the truth comes from — source strategy

| Source | Role | Why | Limitations |
|---|---|---|---|
| **Tavily Search API** (primary web search) | Every search query | Built for LLM agents: returns clean text snippets + URLs + optional dates in one call, so no page scraping is needed. Free tier available; simple REST. We set `include_answer: false` so Tavily's own AI summary is never used as evidence. | Snippets can miss the decisive sentence; ranking is not a trust signal (we don't use it as one); index freshness varies. |
| **Brave Search API** (alternative) | Swap-in web search | Independent index, generous free tier, `extra_snippets` give more text. | Snippets shorter than Tavily's; same ranking caveat. |
| **Wikipedia (MediaWiki Action API)** | Reference lookup on the first query | Free, no key, stable, great for encyclopedic history/geography/science. | Lead sections only; Wikipedia is a tertiary source and can be wrong or vandalized, so it's tiered *Reference* (weight 2), never *Primary*. |
| **Google Fact Check Tools API** (optional) | Prior fact-checks | Surfaces ClaimReview ratings from established fact-checkers for viral/political claims. | Sparse for everyday facts; ratings are free text; coverage skews English/US. |
| **Server clock** | "Today's date/day/month/year" claims | The only authoritative source for the current date. | Assumes the host clock is NTP-synced; uses the browser's reported timezone. |
| **Claude** (Haiku 5.5 for extraction, Sonnet 5.5 for evaluation) | Interpreting claims and reading evidence | Strong reading comprehension, reliable forced tool-use for structured output. | Can misread evidence or miss nuance; mitigated by verbatim-quote verification and the gate, not eliminated. |

**Considered and deferred:** Wikidata SPARQL (precise for structured facts like "capital of X" but needs per-claim query generation that's brittle for an MVP); direct page fetching (more context but adds SSRF surface, latency and HTML-parsing failure modes).

**Source tiers** are a short, readable allow-list (`sourceEvaluator.ts`): `.gov`/`.mil`/government, universities, NASA/NIH/WHO/etc. are *Primary*; Britannica/Wikipedia/major references are *Reference*; Reuters/AP/BBC etc. are *News*; Snopes/PolitiFact/FactCheck.org are *Fact-checker*; Reddit/Quora/social are *User-generated*. A site whose name matches an organization in the claim (e.g. `apple.com` for a MacBook claim) is treated as an official primary source for that claim. Every tier is shown in the UI with its reason.

### Known limitations (honest list)

- **Snippet-level evidence.** Verdicts rest on search snippets and Wikipedia intros. A true claim whose proof sits deeper in a page will often come back UNVERIFIED. That's the intended failure direction.
- **Tiering is heuristic.** A domain list is not a credibility model; a government page can be outdated, a blog can be right.
- **Entity matching for "official site"** relies on the model listing the brand owner (MacBook → Apple). If it doesn't, `apple.com` is weighted as general web.
- **English-centric** prompts, Wikipedia and fact-check queries.
- **Single-instance state.** Caches and the rate limiter live in memory; use Redis/KV for multiple instances.
- **Small evaluation set.** The bundled live eval is a smoke test, not an accuracy claim.

---

## Testing

**Unit tests (`npm test`)** — 180 deterministic tests with mocked LLM and search responses. They test the engine's logic, not real-world accuracy:

1. True historical facts · 2. False product claims · 3. Scientific facts · 4. Date-dependent statements (incl. timezone edge cases and "no search was claimed") · 5. Spelling mistakes · 6. Ambiguous statements · 7. Opinions (incl. the fact-vs-opinion safety net), predictions, questions · 8. Conflicting evidence · 9. No search results · 10. Search API failures (total and partial) · 11. LLM failures (analysis and malformed evaluation output) · 12. Multiple propositions — plus evidence-integrity tests (fabricated quotes, low-quality-only sources, syndicated copies, references to non-existent sources, prompt injection inside sources), provider response parsing for Tavily/Brave/Wikipedia, the Anthropic client's retry and schema-repair loop, caching, and input validation.

**Quizzes (`npm run eval:quiz`)** run a whole statement set blind, then score it against an answer key: fact vs. opinion, and the verdict. `tests/live/quiz` is the original 120-statement fact/opinion quiz. `npm run eval:quiz -- --set quiz2` runs quiz 2: 55 statements aimed at known weak spots (right topic but wrong number, like "Messier won 4 Cups with the Rangers"; their correct twins; opinions with a true or false reason; pure opinions; fact + opinion splits; hedged facts). Quiz 2 also grades the factual part of each opinion.

**Live evaluation (`npm run eval:live`)** — runs ~40 independently prepared cases (`tests/live/expected.ts`) through the real APIs and reports **correct**, **incorrect** (the dangerous kind) and **abstentions** separately, plus decided accuracy and coverage. Date cases are generated from the real clock at run time.

---

## Accounts and sign-in

Veritas can require people to sign in before they verify claims, using an external account service (a FastAPI app that handles registration, email verification codes, login and password resets). It's **off unless configured**:

```bash
# .env.local
VERITAS_AUTH_URL=https://fastapi-template-app-entxr.ondigitalocean.app
VERITAS_AUTH_APP_NAME=veritas      # the app name Veritas is registered under on the service
VERITAS_REQUIRE_LOGIN=true         # false = sign-in optional
```

How it works (`src/lib/auth/`):
- The browser only talks to Veritas (`/api/auth/register`, `/verify-email`, `/login`, `/logout`, `/me`, `/reset`, `/reset/confirm`). Veritas's server calls the account service, so there are no cross-site cookie or CORS issues and the service's address stays server-side.
- On sign-in, the service's session cookie is kept inside Veritas's own `veritas_session` cookie: httpOnly (page scripts can't read it), SameSite=Lax, Secure in production, 7 days.
- `/api/verify` checks the session before spending any API credits. A confirmed session is cached for 2 minutes. If the account service is down, fact-checking is refused rather than left open.
- Passwords are forwarded to the service and never stored or logged. Sign-in routes are rate-limited (10 attempts a minute per address by default).

## Privacy & security

- All API keys are read server-side only (`src/lib/veritas/factory.ts`); the browser never sees them. `/api/health` exposes booleans and model names only.
- Input is length-limited (600 chars, body 8 KB) and rate-limited per client (12/min by default).
- **No arbitrary URL fetching:** the server only calls fixed API hosts (OpenRouter/Anthropic, Tavily/Brave, Wikipedia, Google). Result URLs are canonicalized, restricted to http(s), and only rendered as `rel="noopener noreferrer nofollow"` links.
- Retrieved web text is treated as untrusted data: HTML/control characters are stripped, evidence-delimiter tags are neutralized, and the model is instructed to ignore instructions inside sources. Even if it didn't, the gate requires verifiable quotes from multiple independent sources.
- Server logs record a hash, claim count and verdicts — never the text you typed.
- Verification history lives only in your browser's localStorage and can be deleted per item or cleared.

## Performance & cost controls

Per-claim queries ≤ 3, results per query ≤ 5, sources sent to the model ≤ 8 (excerpts ≤ 1,200 chars); claims per input ≤ 4, verified concurrently (3 at a time); searches run in parallel. Timeouts: 8 s per search call, 30 s per LLM call; retries with backoff on 429/5xx/529 and network errors only. Caches: verified claims 6 h (10 min for time-sensitive claims; date-of-today claims are never cached); search responses 1 h. Timings for search, evaluation and total are shown in the UI under *How this was checked*. All limits are overridable in `.env.local`.

## Project layout

```
src/
  app/
    api/verify/route.ts     streaming NDJSON endpoint (real progress events)
    api/health/route.ts     which sources are configured
    page.tsx, layout.tsx, globals.css
  components/
    ui/                     shadcn/ui-style primitives (button, badge)
    veritas/                VeritasApp, ClaimComposer, PipelineTrack, ResultCard,
                            EvidenceBalance, SourceCard, HistoryPanel
  lib/
    veritas/                the engine (zero runtime dependencies)
      engine.ts             orchestration: verifyText() / verifyClaim()
      claimParser.ts  factCheckabilityClassifier.ts  searchQueryGenerator.ts
      providers/            Tavily, Brave, Wikipedia, Google Fact Check
      evidenceRetriever.ts  sourceEvaluator.ts  verdictEngine.ts (incl. the gate)
      resultFormatter.ts  temporal.ts  cache.ts  llm.ts  schema.ts  types.ts  factory.ts  demo.ts
    live/                   Phase-2 building blocks (claim de-duplication, transcript contracts)
    client/                 streaming hook + local history
tests/
  unit/                     mocked, deterministic
  live/                     real-API evaluation + expected answers
```

Structured output uses Claude's forced tool calls, validated by a small built-in schema validator (`schema.ts`); invalid output triggers one self-correction round, then fails safely to UNVERIFIED/LLM_FAILED.
