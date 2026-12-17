"use client";

import { Plus, Trash2 } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { MEDIATOR_AFFIRMATION, PARTICIPANT_CONSENT } from "@/lib/live/consentText";
import { type Debate, type Side, SIDE_LABEL, affirmMediator, consentStatus, createDebate, DEFAULT_CHECK_CAP, signParticipant } from "@/lib/live/debate";

interface Row {
  key: number;
  name: string;
  side: Side;
  under18: boolean;
  /** typed signature; must match the name */
  signature: string;
  agreed: boolean;
  guardianName: string;
}

const input = "h-10 w-full rounded-lg border border-rule bg-ink/60 px-3 text-[15px] text-fg placeholder:text-faint focus:border-ice/50 focus:outline-none";
const label = "mb-1.5 block text-sm text-muted";

/** True when a typed signature matches the speaker's name (case and extra spaces ignored). */
const matches = (sig: string, name: string) => sig.trim().replace(/\s+/g, " ").toLowerCase() === name.trim().replace(/\s+/g, " ").toLowerCase() && name.trim() !== "";

/**
 * New Debate: details and speakers, then the consent step. The debate can only
 * be created once the mediator has affirmed and every speaker has signed.
 */
export function NewDebate({ onCreated, onCancel }: { onCreated: (d: Debate) => void; onCancel: () => void }) {
  const [step, setStep] = useState<"details" | "consent">("details");
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [mediatorName, setMediatorName] = useState("");
  const [organization, setOrganization] = useState("");
  const [checkCap, setCheckCap] = useState(DEFAULT_CHECK_CAP);
  const [rows, setRows] = useState<Row[]>([
    { key: 1, name: "", side: "AFF", under18: false, signature: "", agreed: false, guardianName: "" },
    { key: 2, name: "", side: "NEG", under18: false, signature: "", agreed: false, guardianName: "" },
  ]);
  const [mediatorAgreed, setMediatorAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setRow = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const detailsProblem = useMemo(() => {
    if (!name.trim()) return "Give the debate a name.";
    if (!mediatorName.trim()) return "Enter the mediator's name.";
    if (rows.some((r) => !r.name.trim())) return "Every speaker needs a name.";
    if (!rows.some((r) => r.side === "AFF") || !rows.some((r) => r.side === "NEG")) return "Add at least one speaker on each side.";
    return null;
  }, [name, mediatorName, rows]);

  /** The debate as it would be created from the form, signatures included. */
  const draft = useMemo(() => {
    let d = createDebate({
      name,
      topic,
      mediator: { name: mediatorName, organization },
      participants: rows.map((r) => ({ name: r.name.trim(), side: r.side, under18: r.under18, guardianName: null })),
      checkCap,
    });
    rows.forEach((r, i) => {
      if (r.agreed && matches(r.signature, r.name)) d = signParticipant(d, d.participants[i].id, r.under18 ? r.guardianName : null);
    });
    if (mediatorAgreed) d = affirmMediator(d);
    return d;
  }, [name, topic, mediatorName, organization, rows, checkCap, mediatorAgreed]);
  const status = consentStatus(draft);

  const next = (e: FormEvent) => {
    e.preventDefault();
    if (detailsProblem) return setError(detailsProblem);
    setError(null);
    setStep("consent");
  };

  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!status.ready) return setError(`Still needed: ${status.missing.join("; ")}.`);
    onCreated(draft);
  };

  if (step === "details") {
    return (
      <form onSubmit={next} className="max-w-3xl space-y-6 rounded-2xl border border-rule bg-ink-2/80 p-6 sm:p-7">
        <h2 className="font-serif text-[28px] leading-tight text-fg">New debate</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={label} htmlFor="d-name">Debate name</label>
            <input id="d-name" className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Spring practice tournament" autoFocus />
          </div>
          <div className="sm:col-span-2">
            <label className={label} htmlFor="d-topic">What it&apos;s about (optional)</label>
            <input id="d-topic" className={input} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Resolved: The U.S. should abolish the penny" />
          </div>
          <div>
            <label className={label} htmlFor="d-mediator">Mediator&apos;s name</label>
            <input id="d-mediator" className={input} value={mediatorName} onChange={(e) => setMediatorName(e.target.value)} />
          </div>
          <div>
            <label className={label} htmlFor="d-org">School or organization (optional)</label>
            <input id="d-org" className={input} value={organization} onChange={(e) => setOrganization(e.target.value)} />
          </div>
          <div>
            <label className={label} htmlFor="d-cap">Most fact checks for this debate</label>
            <input id="d-cap" type="number" min={10} max={1000} className={input} value={checkCap} onChange={(e) => setCheckCap(Math.max(10, Math.min(1000, Number(e.target.value) || DEFAULT_CHECK_CAP)))} />
            <p className="mt-1 text-xs text-faint">Limits API cost. Opinions don&apos;t search, so they cost little.</p>
          </div>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm text-muted">Speakers</legend>
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={r.key} className="flex flex-wrap items-center gap-2">
                <input aria-label={`Speaker ${i + 1} name`} className={`${input} min-w-[180px] flex-1`} value={r.name} placeholder={`Speaker ${i + 1}`} onChange={(e) => setRow(r.key, { name: e.target.value })} />
                <select aria-label={`Speaker ${i + 1} side`} className={`${input} w-auto`} value={r.side} onChange={(e) => setRow(r.key, { side: e.target.value as Side })}>
                  <option value="AFF">{SIDE_LABEL.AFF}</option>
                  <option value="NEG">{SIDE_LABEL.NEG}</option>
                </select>
                <label className="flex items-center gap-1.5 text-sm text-muted">
                  <input type="checkbox" checked={r.under18} onChange={(e) => setRow(r.key, { under18: e.target.checked })} />
                  Under 18
                </label>
                {rows.length > 2 && (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove speaker ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => setRows((rs) => [...rs, { key: Date.now(), name: "", side: rs.filter((x) => x.side === "AFF").length <= rs.filter((x) => x.side === "NEG").length ? "AFF" : "NEG", under18: false, signature: "", agreed: false, guardianName: "" }])}
          >
            <Plus />
            Add speaker
          </Button>
        </fieldset>

        {error && <p role="alert" className="rounded-lg border border-false/30 bg-false/[0.06] px-3 py-2 text-sm text-fg/90">{error}</p>}
        <div className="flex gap-3">
          <Button type="submit">Next: consent</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={create} className="max-w-3xl space-y-6 rounded-2xl border border-rule bg-ink-2/80 p-6 sm:p-7">
      <div>
        <h2 className="font-serif text-[28px] leading-tight text-fg">Consent</h2>
        <p className="mt-1.5 text-sm text-muted">Each speaker reads this and signs by typing their name. Consent covers every round of this debate.</p>
      </div>

      <section className="rounded-xl border border-rule bg-ink/40 p-4 text-sm">
        <p className="font-medium text-fg">{PARTICIPANT_CONSENT.title}</p>
        <p className="mt-2 text-fg/85">{PARTICIPANT_CONSENT.intro}</p>
        <p className="mt-3 text-muted">By signing, I understand and agree that:</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-fg/85">
          {PARTICIPANT_CONSENT.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
      </section>

      <ul className="space-y-3">
        {rows.map((r) => {
          const signedOk = r.agreed && matches(r.signature, r.name);
          return (
            <li key={r.key} className="rounded-xl border border-rule p-4">
              <p className="text-sm text-fg">
                <span className="font-medium">{r.name}</span> <span className="text-muted">· {SIDE_LABEL[r.side]}{r.under18 ? " · under 18" : ""}</span>
                {signedOk && <span className="ml-2 text-true">Signed</span>}
              </p>
              <label className="mt-2.5 flex items-start gap-2 text-sm text-fg/90">
                <input type="checkbox" className="mt-1" checked={r.agreed} onChange={(e) => setRow(r.key, { agreed: e.target.checked })} />
                {PARTICIPANT_CONSENT.checkbox}
              </label>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                <div>
                  <label className={label} htmlFor={`sig-${r.key}`}>Type your full name to sign</label>
                  <input id={`sig-${r.key}`} className={input} value={r.signature} onChange={(e) => setRow(r.key, { signature: e.target.value })} placeholder={r.name} autoComplete="off" />
                  {r.signature && !matches(r.signature, r.name) && <p className="mt-1 text-xs text-misleading">Must match the name above.</p>}
                </div>
                {r.under18 && (
                  <div>
                    <label className={label} htmlFor={`g-${r.key}`}>Parent or guardian who agreed</label>
                    <input id={`g-${r.key}`} className={input} value={r.guardianName} onChange={(e) => setRow(r.key, { guardianName: e.target.value })} autoComplete="off" />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <section className="rounded-xl border border-rule bg-ink/40 p-4 text-sm">
        <p className="font-medium text-fg">{MEDIATOR_AFFIRMATION.title}</p>
        <p className="mt-2 text-muted">As the mediator of this debate, I confirm that:</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-fg/85">
          {MEDIATOR_AFFIRMATION.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
        <label className="mt-3 flex items-start gap-2 text-fg/90">
          <input type="checkbox" className="mt-1" checked={mediatorAgreed} onChange={(e) => setMediatorAgreed(e.target.checked)} />
          {MEDIATOR_AFFIRMATION.checkbox} ({mediatorName})
        </label>
      </section>

      {!status.ready && <p className="text-sm text-muted">Still needed: {status.missing.join("; ")}.</p>}
      {error && <p role="alert" className="rounded-lg border border-false/30 bg-false/[0.06] px-3 py-2 text-sm text-fg/90">{error}</p>}
      <p className="text-xs text-faint">Draft consent text, not yet reviewed by a lawyer.</p>
      <div className="flex gap-3">
        <Button type="submit" disabled={!status.ready}>Create debate</Button>
        <Button type="button" variant="ghost" onClick={() => setStep("details")}>Back</Button>
      </div>
    </form>
  );
}
