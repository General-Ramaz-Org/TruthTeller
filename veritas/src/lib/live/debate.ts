import type { ClaimResult } from "../veritas/types";

/**
 * Debate mode: a debate holds rounds; consent is given once per debate and
 * covers every round. Saved in the mediator's browser for now (no server
 * database yet), so a debate lives on the device it was created on.
 */

export type Side = "AFF" | "NEG";
export const SIDE_LABEL: Record<Side, string> = { AFF: "Affirmative", NEG: "Negative" };

/** Bump when the consent text changes; each signature records the version it agreed to. */
export const CONSENT_VERSION = "2026-12-17-draft";

export interface Participant {
  id: string;
  name: string;
  side: Side;
  under18: boolean;
  guardianName: string | null;
  signedAt: string | null;
  withdrawnAt: string | null;
}

export interface Mediator {
  name: string;
  organization: string;
  affirmedAt: string | null;
}

export interface TranscriptLine {
  id: string;
  side: Side;
  text: string;
  /** ms since the round started listening */
  at: number;
  /** set when this sentence was sent for checking */
  checkId?: string;
}

export type CheckStatus = "queued" | "checking" | "done" | "skipped" | "error";

export interface LiveCheck {
  id: string;
  side: Side;
  /** exactly what the speech recognizer heard */
  heard: string;
  at: number;
  priority: "high" | "normal";
  status: CheckStatus;
  results: ClaimResult[];
  /** why it was skipped or failed */
  note?: string;
}

export interface Round {
  id: string;
  number: number;
  question: string;
  /** what the mediator entered about the round (used by prep mode later) */
  background: string;
  startedAt: string | null;
  endedAt: string | null;
  transcript: TranscriptLine[];
  checks: LiveCheck[];
}

export interface Debate {
  id: string;
  name: string;
  topic: string;
  createdAt: string;
  consentVersion: string;
  mediator: Mediator;
  participants: Participant[];
  rounds: Round[];
  /** most fact checks this debate may run (controls API cost) */
  checkCap: number;
  checksUsed: number;
}

export const DEFAULT_CHECK_CAP = 150;

export function newId(prefix: string): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

export function createDebate(input: {
  name: string;
  topic?: string;
  mediator: Omit<Mediator, "affirmedAt">;
  participants: Array<Omit<Participant, "id" | "signedAt" | "withdrawnAt">>;
  checkCap?: number;
  now?: Date;
}): Debate {
  const now = (input.now ?? new Date()).toISOString();
  return {
    id: newId("deb"),
    name: input.name.trim(),
    topic: (input.topic ?? "").trim(),
    createdAt: now,
    consentVersion: CONSENT_VERSION,
    mediator: { ...input.mediator, affirmedAt: null },
    participants: input.participants.map((p) => ({ ...p, id: newId("p"), signedAt: null, withdrawnAt: null })),
    rounds: [],
    checkCap: input.checkCap ?? DEFAULT_CHECK_CAP,
    checksUsed: 0,
  };
}

/** Everything that must be true before Veritas may listen, and what's missing. */
export function consentStatus(d: Debate): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!d.mediator.name.trim()) missing.push("The mediator's name");
  if (!d.mediator.affirmedAt) missing.push("The mediator's affirmation");
  const active = d.participants.filter((p) => !p.withdrawnAt);
  if (!active.some((p) => p.side === "AFF")) missing.push("At least one Affirmative speaker");
  if (!active.some((p) => p.side === "NEG")) missing.push("At least one Negative speaker");
  for (const p of active) {
    if (!p.name.trim()) missing.push("A speaker's name");
    else if (!p.signedAt) missing.push(`${p.name}'s consent`);
    else if (p.under18 && !p.guardianName?.trim()) missing.push(`A parent or guardian's consent for ${p.name}`);
  }
  for (const p of d.participants.filter((x) => x.withdrawnAt)) missing.push(`${p.name} withdrew consent`);
  return { ready: missing.length === 0, missing };
}

export function signParticipant(d: Debate, id: string, guardianName: string | null, now = new Date()): Debate {
  return {
    ...d,
    participants: d.participants.map((p) => (p.id === id ? { ...p, guardianName: guardianName?.trim() || p.guardianName, signedAt: now.toISOString() } : p)),
  };
}

export function affirmMediator(d: Debate, now = new Date()): Debate {
  return { ...d, mediator: { ...d.mediator, affirmedAt: now.toISOString() } };
}

/** Withdrawing stops listening for the whole debate until the mediator removes or replaces that speaker. */
export function withdrawParticipant(d: Debate, id: string, now = new Date()): Debate {
  return { ...d, participants: d.participants.map((p) => (p.id === id ? { ...p, withdrawnAt: now.toISOString() } : p)) };
}

export function addRound(d: Debate, question: string, background: string): Debate {
  const round: Round = {
    id: newId("r"),
    number: d.rounds.length + 1,
    question: question.trim(),
    background: background.trim(),
    startedAt: null,
    endedAt: null,
    transcript: [],
    checks: [],
  };
  return { ...d, rounds: [...d.rounds, round] };
}

export function updateRound(d: Debate, roundId: string, fn: (r: Round) => Round): Debate {
  return { ...d, rounds: d.rounds.map((r) => (r.id === roundId ? fn(r) : r)) };
}

/** True/false tallies per side, for the end-of-round summary. */
export function roundTally(r: Round): Record<Side, { claims: number; trueish: number; falseish: number; opinions: number; unsettled: number }> {
  const blank = () => ({ claims: 0, trueish: 0, falseish: 0, opinions: 0, unsettled: 0 });
  const out: Record<Side, ReturnType<typeof blank>> = { AFF: blank(), NEG: blank() };
  for (const c of r.checks) {
    for (const res of c.results) {
      if (res.premiseOf) continue;
      const t = out[c.side];
      t.claims++;
      if (res.reasonCode === "OPINION") t.opinions++;
      else if (res.rating === "TRUE" || res.rating === "LIKELY_TRUE") t.trueish++;
      else if (res.rating === "FALSE" || res.rating === "LIKELY_FALSE") t.falseish++;
      else t.unsettled++;
    }
  }
  return out;
}

// ── Storage (this browser only) ──────────────────────────────────────────
const KEY = "veritas.debates.v1";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadDebates(): Debate[] {
  try {
    const raw = storage()?.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAll(list: Debate[]): boolean {
  try {
    storage()?.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // storage full or blocked; the debate still works for this session
  }
}

/** Saves (insert or replace). Returns false if the browser refused to store it. */
export function saveDebate(d: Debate): boolean {
  const list = loadDebates().filter((x) => x.id !== d.id);
  return saveAll([d, ...list]);
}

export function deleteDebate(id: string): void {
  saveAll(loadDebates().filter((x) => x.id !== id));
}
