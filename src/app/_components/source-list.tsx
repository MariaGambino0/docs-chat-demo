"use client";

import { useState } from "react";
import type { Source } from "@/lib/rag";
import { ChevronIcon } from "./icons";

/**
 * The citations under an answer. Collapsed by default, because the point is
 * that the evidence is *there if wanted*, not that it fills the screen.
 */
export default function SourceList({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState<number | null>(null);

  if (sources.length === 0) return null;

  return (
    <div className="mt-4">
      <h3 className="mb-2 flex items-center gap-2 text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase">
        Sources
        <span className="h-px flex-1 bg-line" />
      </h3>

      <div className="space-y-1.5">
        {sources.map((source) => {
          const isOpen = open === source.index;
          return (
            <div
              key={source.index}
              className={`overflow-hidden rounded-xl border bg-panel transition-colors ${
                isOpen ? "border-accent/40" : "border-line hover:border-line-strong"
              }`}
            >
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : source.index)}
                aria-expanded={isOpen}
                className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left"
              >
                <span className="grid size-5 shrink-0 place-items-center rounded-md bg-accent-soft text-[11px] font-bold text-accent">
                  {source.index}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">
                  {source.docName}
                </span>
                <span className="shrink-0 font-mono text-[11.5px] text-ink-3">
                  {source.label}
                </span>
                <ChevronIcon
                  className={`size-2.5 shrink-0 transition-transform duration-200 ${
                    isOpen ? "rotate-90 text-accent" : "text-ink-3"
                  }`}
                />
              </button>

              {isOpen && (
                <div className="reveal px-3 pb-3 pl-[42px]">
                  <blockquote className="border-l-2 border-accent/40 pl-3 text-[13.5px] leading-relaxed whitespace-pre-wrap text-ink-2">
                    {source.text}
                  </blockquote>
                  <div className="mt-2.5 flex items-center gap-2">
                    <span className="text-[11px] text-ink-3">relevance</span>
                    <span className="h-1 w-16 overflow-hidden rounded-full bg-line">
                      <span
                        className="block h-full rounded-full bg-accent"
                        style={{ width: `${Math.round(Math.max(0, Math.min(1, source.score)) * 100)}%` }}
                      />
                    </span>
                    <span className="font-mono text-[11px] text-ink-3">
                      {source.score.toFixed(2)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
