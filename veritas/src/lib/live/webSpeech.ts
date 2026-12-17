/**
 * Transcript source using the browser's built-in speech recognition
 * (Chrome and Edge). Free, no server work. Note: Chrome sends the audio to
 * Google's speech service to transcribe it, so the consent screen says so.
 * A paid service (AssemblyAI, OpenRouter) can replace this behind the same
 * handlers without changing the rest of debate mode.
 */

export interface SpeechHandlers {
  /** A finished piece of speech (the recognizer won't change it again). */
  onFinal: (text: string) => void;
  /** Words still being recognized, for live display only. */
  onInterim: (text: string) => void;
  /** A problem that stops listening, in plain words. */
  onError: (message: string) => void;
  onListeningChange: (listening: boolean) => void;
}

// The Web Speech API isn't in TypeScript's standard DOM types.
interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  isFinal: boolean;
  0: RecognitionAlternative;
}
interface RecognitionEvent {
  resultIndex: number;
  results: { length: number; [i: number]: RecognitionResult };
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function ctor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechRecognitionSupported(): boolean {
  return ctor() !== null;
}

const FATAL: Record<string, string> = {
  "not-allowed": "Microphone access was blocked. Allow the microphone for this site in the browser's address bar, then start again.",
  "service-not-allowed": "This browser won't allow speech recognition here. Use Chrome or Edge.",
  "audio-capture": "No microphone was found. Plug one in or check the computer's sound settings.",
  "language-not-supported": "Speech recognition doesn't support this language setting.",
};

export class WebSpeechSource {
  readonly name = "web-speech";
  private rec: Recognition | null = null;
  private active = false;
  private networkErrors = 0;

  constructor(
    private handlers: SpeechHandlers,
    private lang = "en-US",
  ) {}

  start(): void {
    const C = ctor();
    if (!C) {
      this.handlers.onError("This browser doesn't support speech recognition. Use Chrome or Edge on a laptop.");
      return;
    }
    this.active = true;
    this.networkErrors = 0;
    const rec = new C();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = this.lang;
    rec.maxAlternatives = 1;
    rec.onstart = () => this.handlers.onListeningChange(true);
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = r[0]?.transcript ?? "";
        if (r.isFinal) this.handlers.onFinal(text);
        else interim += text;
      }
      this.handlers.onInterim(interim.trim());
      this.networkErrors = 0;
    };
    rec.onerror = (e) => {
      if (FATAL[e.error]) {
        this.active = false;
        this.handlers.onError(FATAL[e.error]);
      } else if (e.error === "network" && ++this.networkErrors >= 3) {
        this.active = false;
        this.handlers.onError("Speech recognition can't reach its service. Check the internet connection, then start again.");
      }
      // "no-speech" and "aborted" are normal pauses: onend restarts below.
    };
    // Chrome stops after a stretch of silence; keep going until the mediator stops.
    rec.onend = () => {
      this.handlers.onInterim("");
      if (this.active) {
        try {
          rec.start();
          return;
        } catch {
          /* fall through */
        }
      }
      this.handlers.onListeningChange(false);
    };
    this.rec = rec;
    try {
      rec.start();
    } catch (err) {
      this.active = false;
      this.handlers.onError(`Couldn't start listening (${(err as Error).message}).`);
    }
  }

  stop(): void {
    this.active = false;
    try {
      this.rec?.stop();
    } catch {
      /* already stopped */
    }
  }
}
