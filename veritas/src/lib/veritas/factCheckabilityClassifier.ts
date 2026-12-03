import type { ClaimCategory, OpinionInfo, OpinionKind, ParsedClaim, ReasonCode } from "./types";

export interface CheckabilityDecision {
  checkable: boolean;
  category: ClaimCategory;
  reasonCode: ReasonCode | null;
  explanation: string | null;
  /** Set when the statement is an opinion. */
  opinion?: OpinionInfo | null;
}

/**
 * Words that put a statement in opinion territory no matter how factual the rest sounds.
 * Deliberately narrow: words like "best", "worst" or "disproportionately" are often
 * measurable ("the worst drought since 1950"), so those are left to the model.
 */
const OPINION_PATTERNS: Array<{ kind: OpinionKind; re: RegExp }> = [
  { kind: "PRESCRIPTION", re: /\b(should(?:n'?t| not| never| have| have never| never have)?|ought(?:n'?t)? to|deserved?s?|(?:has|have|had) no (?:right|business) to)\b(?:\s+(?:never|not|have|been|be))*(?:\s+\w+)?/i },
  { kind: "VALUE_JUDGMENT", re: /\b(immoral|morally (?:wrong|right|justified|acceptable|unacceptable)|evil|unjust|unjustified|unjustifiable|justifiable|disgraceful|shameful|despicable|heroic|admirable|(?:a|an) (?:good|bad|great|terrible|horrible|wonderful) thing|(?:is|was|are|were) (?:right|wrong) to)\b/i },
];

/**
 * "The CDC says adults should…", "Polls show most voters think…": a report of
 * someone else's opinion is a checkable fact about what they said.
 * First-person versions ("I think it should…") are not reports.
 */
const REPORTED = /(?<!\b(?:i|we)\s)\b(says|said|say|stated|states|argued|argues|claimed|claims|wrote|writes|tweeted|announced|recommends?|recommended|advises|advised|according to|ruled|found|finds|shows?|showed|believes?|believed|thinks?|thought|support(?:s|ed)?|oppose[sd]?|polls?|surveys?|voted)\b/i;

/** The opinion words in a statement, if it has any that aren't part of a report. */
export function detectOpinion(text: string): { kind: OpinionKind; marker: string } | null {
  if (REPORTED.test(text)) return null;
  for (const { kind, re } of OPINION_PATTERNS) {
    const m = text.match(re);
    if (m) return { kind, marker: m[0].trim() };
  }
  return null;
}

/** The speaker describing their own feelings or preferences: "I find silence comforting", "Autumn is my favorite season". */
const FIRST_PERSON_TASTE =
  /^(?:honestly,?\s+|personally,?\s+)?(?:i|we)\s+(?:really\s+|honestly\s+|just\s+|personally\s+|absolutely\s+)?(?:find(?!\s+that\b)|like|love|hate|dislike|prefer|enjoy|adore|would rather|'d rather|can't stand|cannot stand)\b|\b(?:my|our)\s+(?:all-time\s+)?favou?rite\b|\bi'?m\s+(?:a\s+)?(?:big\s+)?fan of\b/i;

export function isFirstPersonTaste(text: string): boolean {
  return FIRST_PERSON_TASTE.test(text.trim());
}

const OPINION_EXPLANATION: Record<OpinionKind, string> = {
  PRESCRIPTION: "This says what should or shouldn't happen. That's a judgment about values, so evidence can't make it true or false.",
  VALUE_JUDGMENT: "This judges something as good or bad, right or wrong. That's a matter of values, so evidence can't make it true or false.",
  CONTESTED_LABEL:
    "This applies a label that credible experts and institutions genuinely dispute in this case, with no authoritative ruling to settle it. That makes it a matter of interpretation rather than a checkable fact.",
  SPECULATION: "This is about motives, intentions or what would have happened otherwise. Evidence can't settle that directly.",
  TASTE: "This is a matter of personal taste, so evidence can't make it true or false.",
};

const QUESTION_START = /^(is|are|was|were|do|does|did|can|could|will|would|should|has|have|had|who|what|when|where|why|how|which)\b/i;
const FUTURE_MARKERS = /\b(will|is going to|are going to|gonna)\b.*\b(next|tomorrow|in \d{4}|someday|eventually|soon)\b/i;
// A statement about the speaker or someone in their life ("my brother earns $90,000", "I was born in Ohio").
const PERSONAL_SUBJECT = /^(i|i'm|i've|i'd|we|we're)\b|\b(my|our)\s+([\w'-]+\s+){0,3}?(brother|sister|sibling|mom|mother|dad|father|parents?|son|daughter|kids?|children|wife|husband|spouse|partner|boyfriend|girlfriend|friend|cousin|uncle|aunt|niece|nephew|grand\w+|neighbou?r|roommate|classmate|teammate|coworker|co-worker|colleague|boss|manager|teacher|coach|family)\b/i;

/**
 * Deterministic guard-rails on top of the model's classification.
 * The model proposes a category; this module can only make a claim LESS
 * checkable (e.g. catch a question or an opinion mislabelled as FACTUAL), never more.
 */
export function assessCheckability(claim: ParsedClaim): CheckabilityDecision {
  let category = claim.category;
  const text = claim.normalizedClaim.trim();
  const original = claim.originalText.trim();

  // A statement the model called factual but that carries opinion words is an opinion:
  // Veritas never gives a true/false verdict to a value judgment.
  let opinion: OpinionInfo | null = claim.opinion ?? null;
  if (category === "FACTUAL") {
    const found = detectOpinion(original) ?? detectOpinion(text);
    if (found) {
      category = "OPINION";
      opinion = { kind: found.kind, markers: [found.marker], factualPremise: null };
    }
  }

  // "I find silence comforting" is taste, not a private fact about the speaker.
  if ((category === "FACTUAL" || category === "NOT_A_CLAIM") && isFirstPersonTaste(original)) {
    category = "OPINION";
    opinion = { kind: "TASTE", markers: [original.match(FIRST_PERSON_TASTE)![0].trim()], factualPremise: null };
  }

  if (!text || text.split(/\s+/).length < 2) category = "NOT_A_CLAIM";
  else if (category === "FACTUAL" && (original.endsWith("?") || text.endsWith("?")) && QUESTION_START.test(original)) category = "QUESTION";
  else if (category === "FACTUAL" && FUTURE_MARKERS.test(text)) category = "PREDICTION";
  else if (category === "FACTUAL" && claim.timeSensitivity === "CURRENT_CLOCK" && !claim.clockAssertion) category = "AMBIGUOUS";

  // A statement the model marked as private information is a claim, just not a checkable one.
  if ((category === "NOT_A_CLAIM" || category === "FACTUAL") && claim.difficulty === "NOT_PUBLIC" && claim.stakes !== "HIGH" && !claim.attributedSource) {
    return {
      checkable: false,
      category: "FACTUAL",
      reasonCode: "NOT_PUBLIC",
      explanation:
        (claim.difficultyReason ? `${claim.difficultyReason} ` : "") +
        "This isn't the kind of information that's published publicly, so Veritas can't check it against evidence.",
    };
  }

  // The model sometimes labels a statement about a private person NOT_A_CLAIM (or extracts nothing).
  // It is still a claim, just not a public one.
  if (category === "NOT_A_CLAIM" && !claim.attributedSource && text.split(/\s+/).length >= 3 && !text.endsWith("?") && PERSONAL_SUBJECT.test(text)) {
    return {
      checkable: false,
      category: "FACTUAL",
      reasonCode: "NOT_PUBLIC",
      explanation: "This is a claim about a private person. That isn't the kind of information that's published publicly, so Veritas can't check it against evidence.",
    };
  }

  switch (category) {
    case "FACTUAL":
      return { checkable: true, category, reasonCode: null, explanation: null };
    case "OPINION": {
      const info: OpinionInfo = opinion ?? { kind: "VALUE_JUDGMENT", markers: [], factualPremise: null };
      return {
        checkable: false,
        category,
        reasonCode: "OPINION",
        explanation: OPINION_EXPLANATION[info.kind],
        opinion: info,
      };
    }
    case "PREDICTION":
      return {
        checkable: false,
        category,
        reasonCode: "PREDICTION",
        explanation: "This is a prediction about the future, which can't be verified against current evidence.",
      };
    case "QUESTION":
      return {
        checkable: false,
        category,
        reasonCode: "QUESTION",
        explanation: "This is a question rather than an assertion. Rephrase it as a statement to check it.",
      };
    case "AMBIGUOUS":
      return {
        checkable: false,
        category,
        reasonCode: "AMBIGUOUS",
        explanation:
          (claim.ambiguityNote ? `${claim.ambiguityNote} ` : "") +
          "Because the statement can reasonably be read more than one way, Veritas won't force a verdict.",
      };
    default:
      return {
        checkable: false,
        category: "NOT_A_CLAIM",
        reasonCode: "NOT_A_CLAIM",
        explanation: "No checkable factual assertion was found in this text.",
      };
  }
}
