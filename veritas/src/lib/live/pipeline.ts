/**
 * Live listening, between the microphone and the fact checker:
 *   speech-to-text pieces → SentenceSegmenter → triage() → CheckQueue → /api/verify
 * Pure logic, no browser APIs, so it can be unit tested.
 */

// ── Sentences ────────────────────────────────────────────────────────────

/** Words ending in a period that don't end a sentence ("U.S.", "Dr.", "No. 1"). */
const ABBREVIATIONS = new Set(["u.s", "u.k", "u.n", "dr", "mr", "mrs", "ms", "st", "vs", "no", "jr", "sr", "e.g", "i.e", "etc", "inc", "co", "gov", "sen", "rep", "gen", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"]);

const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const clean = (t: string) => t.replace(/\s+/g, " ").trim();

/** Split text into complete sentences plus the unfinished remainder. */
export function splitSentences(text: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    const next = text[i + 1];
    if (next !== undefined && next !== " " && next !== '"' && next !== "”") continue; // "4.5", "U.S.A"
    if (ch === ".") {
      const before = text.slice(start, i).split(/\s+/).pop() ?? "";
      const token = before.toLowerCase().replace(/^["“(]/, "");
      if (ABBREVIATIONS.has(token) || /^[a-z]$/i.test(token)) continue; // "U.S." ends with "s", "J. Smith"
    }
    const s = clean(text.slice(start, i + 1));
    if (s) sentences.push(s);
    start = i + 1;
  }
  return { sentences, rest: clean(text.slice(start)) };
}

/**
 * Turns the speech recognizer's final pieces into sentences worth checking.
 * Browser speech recognition often gives no punctuation, so a pause-delimited
 * piece of six or more words counts as a sentence; shorter bits wait to join
 * the next piece, and are let go after a few seconds of silence.
 */
export class SentenceSegmenter {
  private buf = "";
  private bufSince = 0;

  constructor(
    private minWords = 6,
    private flushAfterMs = 3500,
    private maxWords = 45,
  ) {}

  /** Add a final transcript piece. Returns the sentences that are now complete. */
  add(piece: string, now: number): string[] {
    const t = clean(piece);
    if (!t) return [];
    if (!this.buf) this.bufSince = now;
    this.buf = this.buf ? `${this.buf} ${t}` : t;

    const out: string[] = [];
    const { sentences, rest } = splitSentences(this.buf);
    let carry = "";
    for (const s of sentences) {
      const joined = carry ? `${carry} ${s}` : s;
      if (wordCount(joined) >= this.minWords) {
        out.push(...this.chunk(joined));
        carry = "";
      } else carry = joined; // "That's false." joins the next sentence
    }
    this.buf = clean(carry ? `${carry} ${rest}` : rest);
    // A pause-delimited piece without punctuation is one utterance.
    if (this.buf && !/[.!?]/.test(t) && wordCount(this.buf) >= this.minWords) {
      out.push(...this.chunk(this.buf));
      this.buf = "";
    }
    if (!this.buf) this.bufSince = 0;
    return out;
  }

  /** Call regularly: lets go of a short leftover after a few seconds of silence. */
  tick(now: number): string[] {
    if (!this.buf || now - this.bufSince < this.flushAfterMs) return [];
    return this.flush();
  }

  flush(): string[] {
    const b = this.buf;
    this.buf = "";
    this.bufSince = 0;
    return wordCount(b) >= 3 ? this.chunk(b) : [];
  }

  /** Very long run-ons are cut so each check stays focused. */
  private chunk(s: string): string[] {
    const words = s.split(/\s+/);
    if (words.length <= this.maxWords) return [s];
    const out: string[] = [];
    for (let i = 0; i < words.length; i += this.maxWords) out.push(words.slice(i, i + this.maxWords).join(" "));
    return out;
  }
}

// ── What to check ────────────────────────────────────────────────────────

const QUESTION_START = /^(who|what|when|where|why|how|is|are|was|were|do|does|did|can|could|would|will|should|isn't|aren't|don't|doesn't)\b/i;
const FILLER = /^(thank you|thanks|good (morning|afternoon|evening)|ladies and gentlemen|i yield|i('ll| will) now|let me (begin|start|turn)|my (partner|time)|we('re| are) out of time|okay|alright|first of all)\b/i;
/**
 * Signs that a sentence makes a checkable, debate-relevant claim: numbers,
 * credited sources, agencies, studies, records and trends.
 */
const BUZZ = new RegExp(
  [
    "\\d",
    "\\b(percent|per cent|million|billion|trillion|thousand|hundred|half|a third|a quarter|twice|double[ds]?|triple[ds]?)\\b",
    "\\baccording to\\b",
    "\\b(the )?(fbi|cdc|bls|census|cbo|gao|epa|fda|nih|nasa|noaa|who|un|imf|world bank|federal reserve|fed|pentagon|congress|senate|supreme court|white house|department of \\w+)\\b",
    "\\b(study|studies|report|data|statistics|survey|poll|research|records?)\\b",
    "\\b(most|least|largest|biggest|smallest|highest|lowest|first|only|never|always|every|all-time)\\b",
    "\\b(increased?|decreased?|rose|risen|fell|fallen|dropped|grew|grown|declined|doubled|tripled|cut|raised)\\b",
  ].join("|"),
  "i",
);

export interface Triage {
  check: boolean;
  priority: "high" | "normal";
  reason?: string;
}

/**
 * Decides whether a spoken sentence is worth a fact check. Opinions still get
 * checked here: the claim reader labels them instantly without searching, so
 * they cost little. Skipped: very short bits, questions and pleasantries.
 */
export function triage(sentence: string): Triage {
  const s = clean(sentence);
  const buzz = BUZZ.test(s);
  if (wordCount(s) < 4) return { check: false, priority: "normal", reason: "too short" };
  if (s.endsWith("?") || (QUESTION_START.test(s) && !/[.!]$/.test(s) && !buzz)) return { check: false, priority: "normal", reason: "question" };
  if (FILLER.test(s) && !buzz) return { check: false, priority: "normal", reason: "not a claim" };
  return { check: true, priority: buzz ? "high" : "normal" };
}

// ── Check queue ──────────────────────────────────────────────────────────

/**
 * Runs checks a few at a time, statistics and credited sources first. If
 * speech outpaces checking, the oldest ordinary sentences are dropped (and
 * reported) rather than letting the feed fall minutes behind the debate.
 */
export class CheckQueue<T> {
  private waiting: Array<{ item: T; priority: "high" | "normal"; seq: number }> = [];
  private running = 0;
  private seq = 0;

  constructor(
    private opts: {
      run: (item: T) => Promise<void>;
      onDrop?: (item: T, reason: string) => void;
      concurrency?: number;
      maxWaiting?: number;
    },
  ) {}

  push(item: T, priority: "high" | "normal"): void {
    this.waiting.push({ item, priority, seq: this.seq++ });
    const max = this.opts.maxWaiting ?? 6;
    while (this.waiting.length > max) {
      const normal = this.waiting.filter((w) => w.priority === "normal");
      const victim = (normal.length ? normal : this.waiting).reduce((a, b) => (a.seq < b.seq ? a : b));
      this.waiting = this.waiting.filter((w) => w !== victim);
      this.opts.onDrop?.(victim.item, "the debate moved faster than checks could run");
    }
    this.pump();
  }

  get pending(): number {
    return this.waiting.length + this.running;
  }

  /** Drop everything still waiting (e.g. the round ended). */
  clear(reason = "listening stopped"): void {
    for (const w of this.waiting) this.opts.onDrop?.(w.item, reason);
    this.waiting = [];
  }

  private pump(): void {
    const limit = this.opts.concurrency ?? 2;
    while (this.running < limit && this.waiting.length) {
      this.waiting.sort((a, b) => (a.priority === b.priority ? a.seq - b.seq : a.priority === "high" ? -1 : 1));
      const next = this.waiting.shift()!;
      this.running++;
      this.opts
        .run(next.item)
        .catch(() => undefined)
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }
}
