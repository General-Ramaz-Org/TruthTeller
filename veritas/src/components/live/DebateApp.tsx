"use client";

import { ArrowLeft, Mic, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AuthPanel } from "@/components/veritas/AuthPanel";
import { useAuth } from "@/lib/client/useAuth";
import { type Debate, consentStatus, deleteDebate, loadDebates, saveDebate } from "@/lib/live/debate";
import { DebateView } from "./DebateView";
import { NewDebate } from "./NewDebate";
import { RoundLive } from "./RoundLive";

type View = { kind: "list" } | { kind: "new" } | { kind: "debate"; id: string } | { kind: "round"; id: string; roundId: string };

/**
 * Debate mode: New Debate (with consent) → rounds → live listening.
 * Debates are saved in this browser, so they stay on the mediator's device.
 */
export function DebateApp() {
  const { auth, signedIn } = useAuth();
  const [debates, setDebates] = useState<Debate[]>([]);
  const [view, setView] = useState<View>({ kind: "list" });
  const [storageWarning, setStorageWarning] = useState(false);

  useEffect(() => setDebates(loadDebates()), []);

  const persist = useCallback((d: Debate) => {
    if (!saveDebate(d)) setStorageWarning(true);
    setDebates((prev) => (prev.some((x) => x.id === d.id) ? prev.map((x) => (x.id === d.id ? d : x)) : [d, ...prev]));
  }, []);

  const remove = useCallback((id: string) => {
    deleteDebate(id);
    setDebates((prev) => prev.filter((x) => x.id !== id));
    setView({ kind: "list" });
  }, []);

  const current = view.kind === "debate" || view.kind === "round" ? debates.find((d) => d.id === view.id) : undefined;
  const needsSignIn = auth.enabled && auth.requireLogin && !auth.user;

  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-24 sm:px-6 sm:pt-12">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
            <ArrowLeft className="size-4" aria-hidden />
            Veritas
          </Link>
          <h1 className="mt-2 flex items-center gap-2.5 font-serif text-[34px] leading-none text-fg sm:text-[40px]">
            <Mic className="size-7 text-ice" aria-hidden />
            Debate mode
          </h1>
          <p className="mt-2 text-sm text-muted">Live fact checking for formal debates. One speaker at a time, consent first.</p>
        </div>
        {view.kind === "list" && !needsSignIn && (
          <Button onClick={() => setView({ kind: "new" })}>
            <Plus />
            New debate
          </Button>
        )}
      </header>

      {storageWarning && (
        <p role="alert" className="mb-6 rounded-lg border border-misleading/40 bg-misleading/10 px-3 py-2 text-sm text-fg/90">
          This browser wouldn&apos;t save the debate (storage is full or blocked). It still works until you close the page.
        </p>
      )}

      {auth.loading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : needsSignIn ? (
        <AuthPanel onSignedIn={signedIn} />
      ) : view.kind === "new" ? (
        <NewDebate
          onCancel={() => setView({ kind: "list" })}
          onCreated={(d) => {
            persist(d);
            setView({ kind: "debate", id: d.id });
          }}
        />
      ) : view.kind === "debate" && current ? (
        <DebateView
          debate={current}
          onChange={persist}
          onBack={() => setView({ kind: "list" })}
          onOpenRound={(roundId) => setView({ kind: "round", id: current.id, roundId })}
          onDelete={() => remove(current.id)}
        />
      ) : view.kind === "round" && current ? (
        <RoundLive key={view.roundId} debate={current} roundId={view.roundId} onChange={persist} onBack={() => setView({ kind: "debate", id: current.id })} />
      ) : (
        <DebateList debates={debates} onOpen={(id) => setView({ kind: "debate", id })} onNew={() => setView({ kind: "new" })} />
      )}
    </main>
  );
}

function DebateList({ debates, onOpen, onNew }: { debates: Debate[]; onOpen: (id: string) => void; onNew: () => void }) {
  if (!debates.length) {
    return (
      <section className="rounded-2xl border border-rule bg-ink-2/80 p-8 text-center">
        <p className="font-serif text-2xl text-fg">No debates yet</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          Start a debate, add the speakers, and collect everyone&apos;s consent. Then add rounds and let Veritas listen.
        </p>
        <Button className="mt-5" onClick={onNew}>
          <Plus />
          New debate
        </Button>
      </section>
    );
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {debates.map((d) => {
        const ready = consentStatus(d).ready;
        return (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => onOpen(d.id)}
              className="w-full rounded-2xl border border-rule bg-ink-2/80 p-5 text-left transition-colors hover:border-ice/40"
            >
              <p className="font-serif text-xl text-fg">{d.name}</p>
              {d.topic && <p className="mt-1 line-clamp-2 text-sm text-muted">{d.topic}</p>}
              <p className="mt-3 text-xs text-faint">
                {new Date(d.createdAt).toLocaleDateString()} · {d.participants.length} speakers · {d.rounds.length} round{d.rounds.length === 1 ? "" : "s"} ·{" "}
                {ready ? "consent complete" : "consent incomplete"}
              </p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
