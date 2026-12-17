"use client";

import { ArrowLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type Debate, SIDE_LABEL, addRound, consentStatus, roundTally, withdrawParticipant } from "@/lib/live/debate";

const input = "w-full rounded-lg border border-rule bg-ink/60 px-3 py-2 text-[15px] text-fg placeholder:text-faint focus:border-ice/50 focus:outline-none";

export function DebateView({
  debate,
  onChange,
  onBack,
  onOpenRound,
  onDelete,
}: {
  debate: Debate;
  onChange: (d: Debate) => void;
  onBack: () => void;
  onOpenRound: (roundId: string) => void;
  onDelete: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [background, setBackground] = useState("");
  const [adding, setAdding] = useState(debate.rounds.length === 0);
  const [confirmWithdraw, setConfirmWithdraw] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const status = consentStatus(debate);

  const submitRound = (e: FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    const next = addRound(debate, question, background);
    onChange(next);
    setQuestion("");
    setBackground("");
    setAdding(false);
    onOpenRound(next.rounds[next.rounds.length - 1].id);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
            <ArrowLeft className="size-4" aria-hidden />
            All debates
          </button>
          <h2 className="mt-2 font-serif text-[30px] leading-tight text-fg">{debate.name}</h2>
          {debate.topic && <p className="mt-1 text-muted">{debate.topic}</p>}
          <p className="mt-1 text-xs text-faint">
            Mediator: {debate.mediator.name}
            {debate.mediator.organization ? `, ${debate.mediator.organization}` : ""} · Fact checks used: {debate.checksUsed} of {debate.checkCap}
          </p>
        </div>
        {confirmDelete ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted">Delete this debate, its transcripts and consents?</span>
            <Button variant="outline" size="sm" onClick={onDelete}>Delete</Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Keep</Button>
          </div>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>
            <Trash2 />
            Delete debate
          </Button>
        )}
      </div>

      {!status.ready && (
        <p role="alert" className="rounded-lg border border-misleading/40 bg-misleading/10 px-3 py-2 text-sm text-fg/90">
          Veritas won&apos;t listen in this debate: {status.missing.join("; ")}.
        </p>
      )}

      <section className="rounded-2xl border border-rule bg-ink-2/80 p-5">
        <h3 className="text-sm font-medium text-fg">Speakers</h3>
        <ul className="mt-3 divide-y divide-rule-soft">
          {debate.participants.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span className="text-fg">
                {p.name} <span className="text-muted">· {SIDE_LABEL[p.side]}</span>
              </span>
              <span className="flex items-center gap-2">
                {p.withdrawnAt ? (
                  <Badge tone="neg">Withdrew consent</Badge>
                ) : p.signedAt ? (
                  <Badge tone="pos">Signed {new Date(p.signedAt).toLocaleDateString()}</Badge>
                ) : (
                  <Badge tone="misleading">Not signed</Badge>
                )}
                {!p.withdrawnAt &&
                  (confirmWithdraw === p.id ? (
                    <>
                      <Button variant="outline" size="sm" onClick={() => (onChange(withdrawParticipant(debate, p.id)), setConfirmWithdraw(null))}>
                        Confirm withdrawal
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirmWithdraw(null)}>Cancel</Button>
                    </>
                  ) : (
                    <Button variant="ghost" size="sm" onClick={() => setConfirmWithdraw(p.id)}>Withdraws consent</Button>
                  ))}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-rule bg-ink-2/80 p-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium text-fg">Rounds</h3>
          {!adding && (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)} disabled={!status.ready}>
              <Plus />
              New round
            </Button>
          )}
        </div>

        {adding && status.ready && (
          <form onSubmit={submitRound} className="mt-4 space-y-3 rounded-xl border border-rule p-4">
            <div>
              <label htmlFor="r-q" className="mb-1.5 block text-sm text-muted">Question or resolution for this round</label>
              <input id="r-q" className={input} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Should the U.S. abolish its military?" autoFocus />
            </div>
            <div>
              <label htmlFor="r-bg" className="mb-1.5 block text-sm text-muted">Background (optional): what this round is about, key terms, sources the debaters will use</label>
              <textarea id="r-bg" rows={3} className={input} value={background} onChange={(e) => setBackground(e.target.value)} />
              <p className="mt-1 text-xs text-faint">Saved with the round. Prep mode will use it to gather statistics before the round starts.</p>
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={!question.trim()}>Start round</Button>
              {debate.rounds.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>Cancel</Button>
              )}
            </div>
          </form>
        )}

        {debate.rounds.length > 0 && (
          <ul className="mt-3 divide-y divide-rule-soft">
            {[...debate.rounds].reverse().map((r) => {
              const t = roundTally(r);
              return (
                <li key={r.id}>
                  <button type="button" onClick={() => onOpenRound(r.id)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:text-ice">
                    <span>
                      <span className="text-sm text-fg">Round {r.number}: {r.question}</span>
                      <span className="mt-0.5 block text-xs text-faint">
                        {r.endedAt ? "Finished" : r.startedAt ? "In progress" : "Not started"} · Affirmative {t.AFF.trueish} true, {t.AFF.falseish} false · Negative {t.NEG.trueish} true, {t.NEG.falseish} false
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
