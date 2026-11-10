"use client";

import { motion } from "motion/react";
import type { Rating } from "@/lib/veritas/types";
import { cn } from "@/lib/utils";
import { RATING_STYLE, SPECTRUM } from "./labels";

/**
 * Five-step truth spectrum. The active step is filled in its colour; the rest
 * stay dim, so the position reads at a glance. Proven ends sit at the edges.
 */
export function TruthSpectrum({ rating }: { rating: Rating }) {
  const active = SPECTRUM.indexOf(rating);
  if (active < 0) return null;
  return (
    <div role="img" aria-label={`Truth spectrum: ${RATING_STYLE[rating].word}`} className="mt-5">
      <div className="grid grid-cols-5 gap-1">
        {SPECTRUM.map((r, i) => (
          <motion.div
            key={r}
            className={cn("h-2 rounded-full", i === active ? RATING_STYLE[r].rule : "bg-rule-soft")}
            initial={i === active ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4, delay: 0.1 }}
          />
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-5 gap-1 text-[11px] sm:text-xs">
        {SPECTRUM.map((r, i) => (
          <span key={r} className={cn("text-center", i === active ? cn(RATING_STYLE[r].text, "font-medium") : "text-faint")}>
            {RATING_STYLE[r].word}
          </span>
        ))}
      </div>
    </div>
  );
}
