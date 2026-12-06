"use client";

import { useState } from "react";
import type { Source } from "@/lib/rag";

/**
 * The citations under an answer. Collapsed by default, because the point is
 * that the evidence is *there if wanted*, not that it fills the screen.
 */
export default function SourceList({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState<number | null>(null);

  if (sources.length === 0) return null;

  return (
    <div className="mt-3.5">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-3">
        Sources
      </h3>

      {sources.map((source) => {
        const isOpen = open === source.index;
        return (
          <div
            key={source.index}
            className="mb-2 overflow-hidden rounded-lg border border-line bg-panel"
          >
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : source.index)}
              aria-expanded={isOpen}
              className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-canvas"
            >
              <span className="grid size-5 shrink-0 place-items-center rounded bg-accent-soft text-[11px] font-bold text-accent">
                {source.index}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">
                {source.docName}
              </span>
              <span className="shrink-0 text-xs text-ink-3">{source.label}</span>
              {/* Drawn rather than typed: the ▶ character falls back to an
                  emoji font on Windows and renders as a coloured box. */}
              <svg
                viewBox="0 0 10 10"
                className="size-2.5 shrink-0 text-ink-3 transition-transform"
                style={{ transform: isOpen ? "rotate(90deg)" : undefined }}
                aria-hidden
              >
                <path d="M3 1 L7 5 L3 9" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>

            {isOpen && (
              <div className="px-3 pb-3 pl-[42px]">
                <blockquote className="border-l-2 border-line pl-3 text-[13.5px] leading-relaxed whitespace-pre-wrap text-ink-2">
                  {source.text}
                </blockquote>
                <p className="mt-2 text-[11px] text-ink-3">
                  relevance {source.score.toFixed(2)}
                </p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
