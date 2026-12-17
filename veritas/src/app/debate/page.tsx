import type { Metadata } from "next";
import { DebateApp } from "@/components/live/DebateApp";

export const metadata: Metadata = {
  title: "Debate mode — Veritas",
  description: "Live fact checking for formal debates.",
};

export default function DebatePage() {
  return <DebateApp />;
}
