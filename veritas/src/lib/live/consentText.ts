/**
 * Consent text shown at New Debate. Mirrors the draft "Veritas Debate Consent
 * and Terms" doc; it is a draft and needs legal review before real use. When
 * this text changes, bump CONSENT_VERSION in debate.ts.
 */

export const PARTICIPANT_CONSENT = {
  title: "Before this debate starts",
  intro:
    "This debate uses Veritas, an AI tool that listens to what speakers say and checks factual claims against public sources while the debate happens.",
  points: [
    "My speech will be picked up by a microphone and turned into text during each round of this debate.",
    "Statements I make may be shown on screen as a fact check (for example True, False, Likely false or Opinion) with the sources Veritas used.",
    "Veritas is an AI and can be wrong, including mishearing what I said. Its results are information for the mediator and judges, not a ruling on me or my argument.",
    "The text of what was said and the fact checks are saved with this debate's record. Veritas does not save audio. While listening, the browser sends audio to its speech-recognition service (Google, in Chrome) to turn it into text.",
    "I can withdraw my consent at any time by telling the mediator. Veritas will then stop listening.",
    "If I am under 18, a parent or guardian has also agreed.",
  ],
  checkbox: "I have read this and agree to take part in a debate checked by Veritas.",
};

export const MEDIATOR_AFFIRMATION = {
  title: "Mediator affirmation",
  points: [
    "Every speaker has been told Veritas will listen and check claims, and has signed the participant consent before speaking.",
    "For any speaker under 18, I have consent from a parent or guardian, or my school or organization has collected it.",
    "People in the room who are not speaking (audience, judges) have been told a microphone is on.",
    "I will stop listening if anyone withdraws consent, and I will not use Veritas to record anyone who has not agreed.",
    "I understand Veritas's results are AI-generated aids for the debate, not official rulings, and I will treat them that way.",
  ],
  checkbox: "I confirm the above.",
};
