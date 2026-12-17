"use client";

import { ArrowLeft, Loader2, Mic, MicOff, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ResultCard } from "@/components/veritas/ResultCard";
import { streamVerify } from "@/lib/client/streamVerify";
import { type Debate, type LiveCheck, type Round, type Side, SIDE_LABEL, consentStatus, newId, roundTally, updateRound } from "@/lib/live/debate";
import { CheckQueue, SentenceSegmenter, triage } from "@/lib/live/pipeline";
import { WebSpeechSource, speechRecognitionSupported } from "@/lib/live/webSpeech";
import { cn } from "@/lib/utils";
import type { ClaimResult } from "@/lib/veritas/types";

const SIDE_STYLE: Record<Side, string> = {
  AFF: "border-ice/50 bg-ice/10 text-ice",
  NEG: "border-misleading/50 bg-misleading/10 text-misleading",
};

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * One round, live: the mediator sets who is speaking, Veritas listens, splits
 * speech into sentences, and checks the ones worth checking, a few at a time.
 */
export function RoundLive({ debate, roundId, onChange, onBack }: { debate: Debate; roundId: string; onChange: (d: Debate) => void; onBack: () => void }) {
  // The latest debate, kept in a ref so async check results never write over newer changes.
  const debateRef = useRef(debate);
  const [, setVersion] = useState(0);
  const update = useCallback(
    (fn: (d: Debate) => Debate) => {
      debateRef.current = fn(debateRef.current);
      setVersion((v) => v + 1);
      onChange(debateRef.current);
    },
    [onChange],
  );
  const updateThisRound = useCallback((fn: (r: Round) => Round) => update((d) => updateRound(d, roundId, fn)), [update, roundId]);

  const d = debateRef.current;
  const round = d.rounds.find((r) => r.id === roundId);
  const consent = consentStatus(d);

  const [side, setSide] = useState<Side>("AFF");
  const sideRef = useRef<Side>("AFF");
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  const sourceRef = useRef<WebSpeechSource | null>(null);
  const segmenterRef = useRef(new SentenceSegmenter());
  const listenStartRef = useRef<number>(0);
  const controllers = useRef(new Set<AbortController>());

  useEffect(() => setSupported(speechRecognitionSupported()), []);

  const chooseSide = (s: Side) => {
    sideRef.current = s;
    setSide(s);
  };

  const setCheck = useCallback((id: string, patch: Partial<LiveCheck> | ((c: LiveCheck) => Partial<LiveCheck>)) => {
    updateThisRound((r) => ({ ...r, checks: r.checks.map((c) => (c.id === id ? { ...c, ...(typeof patch === "function" ? patch(c) : patch) } : c)) }));
  }, [updateThisRound]);

  const runCheck = useCallback(
    async (checkId: string) => {
      const r = debateRef.current.rounds.find((x) => x.id === roundId);
      const check = r?.checks.find((c) => c.id === checkId);
      if (!r || !check) return;
      // The two sentences before this one, so "they" and "it" can be understood.
      const idx = r.transcript.findIndex((l) => l.checkId === checkId);
      const context = r.transcript.slice(Math.max(0, idx - 2), idx).map((l) => l.text).join(" ");
      setCheck(checkId, { status: "checking" });
      const ctrl = new AbortController();
      controllers.current.add(ctrl);
      const upsert = (list: ClaimResult[], res: ClaimResult) => [...list.filter((x) => x.claimId !== res.claimId), res].sort((a, b) => a.claimId.localeCompare(b.claimId));
      const { report, error: err } = await streamVerify(check.heard, {
        context,
        live: true,
        signal: ctrl.signal,
        onEvent: (e) => {
          if (e.type === "claim_result") setCheck(checkId, (c) => ({ results: upsert(c.results, e.result) }));
        },
      });
      controllers.current.delete(ctrl);
      if (report) setCheck(checkId, { status: "done", results: report.claims });
      else if (!ctrl.signal.aborted) {
        setCheck(checkId, { status: "error", note: err?.code === "AUTH_REQUIRED" ? "Signed out. Sign in again from the Veritas home page." : (err?.message ?? "The check failed.") });
      }
    },
    [roundId, setCheck],
  );

  const queueRef = useRef<CheckQueue<string> | null>(null);
  if (!queueRef.current) {
    queueRef.current = new CheckQueue<string>({
      concurrency: 2,
      maxWaiting: 6,
      run: (id) => runCheck(id),
      onDrop: (id, reason) => {
        setCheck(id, { status: "skipped", note: `Not checked: ${reason}.` });
        update((x) => ({ ...x, checksUsed: Math.max(0, x.checksUsed - 1) })); // never ran, so it doesn't count
      },
    });
  }

  const handleSentence = useCallback(
    (text: string) => {
      const at = Date.now() - listenStartRef.current;
      const s = sideRef.current;
      const t = triage(text);
      const lineId = newId("l");
      if (!t.check) {
        updateThisRound((r) => ({ ...r, transcript: [...r.transcript, { id: lineId, side: s, text, at }] }));
        return;
      }
      const checkId = newId("k");
      const overCap = debateRef.current.checksUsed >= debateRef.current.checkCap;
      const check: LiveCheck = overCap
        ? { id: checkId, side: s, heard: text, at, priority: t.priority, status: "skipped", results: [], note: "Not checked: this debate's fact-check limit was reached." }
        : { id: checkId, side: s, heard: text, at, priority: t.priority, status: "queued", results: [] };
      update((x) => {
        const withRound = updateRound(x, roundId, (r) => ({ ...r, transcript: [...r.transcript, { id: lineId, side: s, text, at, checkId }], checks: [...r.checks, check] }));
        return overCap ? withRound : { ...withRound, checksUsed: withRound.checksUsed + 1 };
      });
      if (!overCap) queueRef.current!.push(checkId, t.priority);
    },
    [update, updateThisRound, roundId],
  );

  const stopListening = useCallback(() => {
    sourceRef.current?.stop();
    sourceRef.current = null;
    for (const s of segmenterRef.current.flush()) handleSentence(s);
    setInterim("");
  }, [handleSentence]);

  const startListening = () => {
    setError(null);
    if (!consentStatus(debateRef.current).ready) return setError("Consent isn't complete for this debate.");
    if (!round?.startedAt) updateThisRound((r) => ({ ...r, startedAt: new Date().toISOString(), endedAt: null }));
    else if (round.endedAt) updateThisRound((r) => ({ ...r, endedAt: null }));
    // Times in the transcript count from when this round first started listening.
    const startedAt = debateRef.current.rounds.find((r) => r.id === roundId)?.startedAt;
    listenStartRef.current = startedAt ? new Date(startedAt).getTime() : Date.now();
    const src = new WebSpeechSource({
      onFinal: (text) => {
        for (const s of segmenterRef.current.add(text, Date.now())) handleSentence(s);
      },
      onInterim: setInterim,
      onError: (msg) => {
        setError(msg);
        setListening(false);
      },
      onListeningChange: setListening,
    });
    sourceRef.current = src;
    src.start();
  };

  // Let go of short leftovers after a pause.
  useEffect(() => {
    if (!listening) return;
    const t = setInterval(() => {
      for (const s of segmenterRef.current.tick(Date.now())) handleSentence(s);
    }, 1000);
    return () => clearInterval(t);
  }, [listening, handleSentence]);

  // Stop the microphone and pending checks when leaving the page.
  useEffect(
    () => () => {
      sourceRef.current?.stop();
      queueRef.current?.clear("left the round");
      for (const c of controllers.current) c.abort();
    },
    [],
  );

  // Anyone withdrawing consent stops listening at once.
  useEffect(() => {
    if (listening && !consent.ready) {
      stopListening();
      setError("Listening stopped: consent is no longer complete for this debate.");
    }
  }, [listening, consent.ready, stopListening]);

  const endRound = () => {
    stopListening();
    updateThisRound((r) => ({ ...r, endedAt: new Date().toISOString() }));
  };

  if (!round) {
    return (
      <p className="text-sm text-muted">
        This round no longer exists. <button className="text-ice hover:underline" onClick={onBack}>Back to the debate</button>
      </p>
    );
  }

  const tally = roundTally(round);
  const feed = [...round.checks].reverse();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button type="button" onClick={() => (stopListening(), onBack())} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
            <ArrowLeft className="size-4" aria-hidden />
            {d.name}
          </button>
          <h2 className="mt-2 font-serif text-[28px] leading-tight text-fg">Round {round.number}: {round.question}</h2>
          <p className="mt-1 text-xs text-faint">
            Fact checks used: {d.checksUsed} of {d.checkCap} · Affirmative {tally.AFF.trueish} true, {tally.AFF.falseish} false, {tally.AFF.opinions} opinions · Negative {tally.NEG.trueish} true, {tally.NEG.falseish} false, {tally.NEG.opinions} opinions
          </p>
        </div>
        {round.endedAt && !listening && <Badge tone="neutral">Round finished</Badge>}
      </div>

      {!supported && (
        <p role="alert" className="rounded-lg border border-misleading/40 bg-misleading/10 px-3 py-2 text-sm text-fg/90">
          This browser doesn&apos;t support speech recognition. Open debate mode in Chrome or Edge on a laptop.
        </p>
      )}
      {!consent.ready && (
        <p role="alert" className="rounded-lg border border-misleading/40 bg-misleading/10 px-3 py-2 text-sm text-fg/90">
          Veritas won&apos;t listen: {consent.missing.join("; ")}.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-false/30 bg-false/[0.06] px-3 py-2 text-sm text-fg/90">
          {error}
        </p>
      )}

      {/* Controls: who's speaking + listen */}
      <section className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-rule bg-ink-2/95 p-3 backdrop-blur">
        <div role="radiogroup" aria-label="Who is speaking" className="flex gap-2">
          {(["AFF", "NEG"] as Side[]).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={side === s}
              onClick={() => chooseSide(s)}
              className={cn(
                "h-12 min-w-[150px] rounded-xl border px-4 text-[15px] font-medium transition-colors",
                side === s ? SIDE_STYLE[s] : "border-rule text-muted hover:text-fg",
              )}
            >
              {SIDE_LABEL[s]}
              {side === s && <span className="ml-1.5 text-xs opacity-80">speaking</span>}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {listening ? (
            <>
              <span className="inline-flex items-center gap-2 text-sm text-true" role="status">
                <span className="size-2 animate-pulse rounded-full bg-true" aria-hidden />
                Listening
              </span>
              <Button variant="outline" onClick={stopListening}>
                <MicOff />
                Pause
              </Button>
              <Button variant="ghost" onClick={endRound}>
                <Square />
                End round
              </Button>
            </>
          ) : (
            <Button size="lg" onClick={startListening} disabled={!supported || !consent.ready}>
              <Mic />
              {round.startedAt ? "Resume listening" : "Start listening"}
            </Button>
          )}
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* Transcript */}
        <section aria-label="Transcript" className="rounded-2xl border border-rule bg-ink-2/80 p-4">
          <h3 className="text-sm font-medium text-fg">Transcript</h3>
          <ol className="mt-3 max-h-[70vh] space-y-2 overflow-y-auto pr-1 text-[15px] leading-relaxed">
            {round.transcript.map((l) => {
              const check = l.checkId ? round.checks.find((c) => c.id === l.checkId) : undefined;
              return (
                <li key={l.id} className="flex gap-2">
                  <span className={cn("mt-0.5 h-fit shrink-0 rounded border px-1 text-[10px] font-medium", SIDE_STYLE[l.side])}>{l.side === "AFF" ? "AFF" : "NEG"}</span>
                  <span className={cn("text-fg/90", check && "underline decoration-ice/40 decoration-dotted underline-offset-4")}>{l.text}</span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] text-faint">{clock(l.at)}</span>
                </li>
              );
            })}
            {interim && (
              <li className="flex gap-2 text-faint italic">
                <span className={cn("mt-0.5 h-fit shrink-0 rounded border px-1 text-[10px] not-italic font-medium opacity-60", SIDE_STYLE[side])}>{side}</span>
                {interim}
              </li>
            )}
            {!round.transcript.length && !interim && <li className="text-sm text-muted">The transcript appears here as people speak.</li>}
          </ol>
        </section>

        {/* Fact checks, newest first */}
        <section aria-label="Fact checks" className="space-y-4">
          {!feed.length && (
            <p className="rounded-2xl border border-rule bg-ink-2/80 p-4 text-sm text-muted">
              Fact checks appear here, newest first. Opinions are labelled within a couple of seconds; facts usually take about 5.
            </p>
          )}
          {feed.map((c) => (
            <article key={c.id} className="rounded-2xl border border-rule bg-ink-2/60 p-3">
              <header className="flex flex-wrap items-center gap-2 px-1 text-xs">
                <span className={cn("rounded border px-1.5 py-0.5 font-medium", SIDE_STYLE[c.side])}>{SIDE_LABEL[c.side]}</span>
                <span className="font-mono text-faint">{clock(c.at)}</span>
                {c.status === "queued" && <span className="text-muted">Waiting…</span>}
                {c.status === "checking" && (
                  <span className="inline-flex items-center gap-1 text-ice">
                    <Loader2 className="size-3 animate-spin" aria-hidden />
                    Checking
                  </span>
                )}
                {(c.status === "skipped" || c.status === "error") && <span className="text-misleading">{c.note}</span>}
              </header>
              <p className="mt-1.5 px-1 text-sm text-muted">
                Heard: <span className="text-fg/90">&ldquo;{c.heard}&rdquo;</span>
              </p>
              {c.results.length > 0 && (
                <div className="mt-3 space-y-3">
                  {c.results.map((r, i) => (
                    <ResultCard
                      key={r.claimId}
                      result={r}
                      reportId={c.id}
                      index={i}
                      total={c.results.length}
                      premiseChecked={c.results.some((p) => p.premiseOf === r.claimId || (p.claimId !== r.claimId && p.claimId === r.opinion?.premiseCheck?.claimId))}
                      premisePending={c.status === "checking" && Boolean(r.opinion?.factualPremise) && !r.opinion?.premiseCheck}
                    />
                  ))}
                </div>
              )}
            </article>
          ))}
        </section>
      </div>
    </div>
  );
}
