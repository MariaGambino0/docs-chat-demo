"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppConfig } from "@/lib/app-config";
import { readNdjson } from "@/lib/ndjson";
import type { Answer } from "@/lib/rag";
import type { StoredDoc } from "@/lib/store";
import SourceList from "./source-list";
import ThemeToggle from "./theme-toggle";
import {
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  MarkIcon,
  PlusIcon,
  QuoteIcon,
  SearchIcon,
  SendIcon,
  ShieldIcon,
  UploadIcon,
} from "./icons";

interface Failure {
  message: string;
  hint?: string;
}

interface Turn {
  id: string;
  question: string;
  /** Text accumulated while the answer streams in, before `answer` arrives. */
  streamed?: string;
  answer?: Answer;
  error?: Failure;
}

interface Upload {
  id: string;
  name: string;
  phase: "reading" | "extracting" | "embedding" | "saving";
  done: number;
  total: number;
  error?: Failure;
}

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown";

export default function DocsChat({
  initialConfig,
  initialDocs,
}: {
  initialConfig: AppConfig;
  initialDocs: StoredDoc[];
}) {
  // Seeded from the server render, so there is nothing to fetch on mount and
  // no empty first paint. Refreshed only after something actually changes.
  const [config, setConfig] = useState<AppConfig>(initialConfig);
  const [docs, setDocs] = useState<StoredDoc[]>(initialDocs);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [generator, setGenerator] = useState(initialConfig.defaultGenerator);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [dragging, setDragging] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const streamEnd = useRef<HTMLDivElement>(null);
  // Drag events fire again for every child element the pointer crosses, so a
  // plain boolean flickers. Counting enter against leave does not.
  const dragDepth = useRef(0);

  const refresh = useCallback(async () => {
    const [configResponse, docsResponse] = await Promise.all([
      fetch("/api/config", { cache: "no-store" }),
      fetch("/api/documents", { cache: "no-store" }),
    ]);
    setConfig((await configResponse.json()) as AppConfig);
    const { docs: loadedDocs } = (await docsResponse.json()) as { docs: StoredDoc[] };
    setDocs(loadedDocs);
    // The generator is deliberately not re-seeded here: a refresh after every
    // upload would otherwise undo the user's choice mid-conversation.
  }, []);

  useEffect(() => {
    // "auto", not "smooth": this fires on every streamed token, and successive
    // smooth scrolls interrupt each other into a visible stutter.
    streamEnd.current?.scrollIntoView({ behavior: "auto", block: "end" });
  }, [turns, uploads]);

  /* ------------------------------------------------------------- upload -- */

  const ingest = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        const id = crypto.randomUUID();
        setUploads((current) => [
          ...current,
          { id, name: file.name, phase: "reading", done: 0, total: 0 },
        ]);

        const update = (patch: Partial<Upload>) =>
          setUploads((current) =>
            current.map((upload) => (upload.id === id ? { ...upload, ...patch } : upload)),
          );

        try {
          const body = new FormData();
          body.append("file", file);
          const response = await fetch("/api/documents", { method: "POST", body });

          // Validation failures (wrong type, too large) answer with plain JSON
          // and never open the stream.
          if (!response.ok || !response.body) {
            const failure = (await response.json().catch(() => ({}))) as {
              error?: string;
              hint?: string;
            };
            update({
              error: {
                message: failure.error || `Upload failed (${response.status}).`,
                hint: failure.hint,
              },
            });
            continue;
          }

          let failed = false;
          await readNdjson(response.body, (event) => {
            if (event.type === "phase") {
              update({
                phase: event.phase as Upload["phase"],
                total: typeof event.chunks === "number" ? event.chunks : 0,
              });
            } else if (event.type === "progress") {
              update({ done: event.done as number, total: event.total as number });
            } else if (event.type === "error") {
              failed = true;
              update({
                error: { message: event.message as string, hint: event.hint as string | undefined },
              });
            }
          });

          if (!failed) {
            setUploads((current) => current.filter((upload) => upload.id !== id));
            await refresh();
          }
        } catch (error) {
          update({ error: { message: error instanceof Error ? error.message : String(error) } });
        }
      }
    },
    [refresh],
  );

  const removeDoc = useCallback(
    async (id: string) => {
      await fetch(`/api/documents?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await refresh();
    },
    [refresh],
  );

  /* ---------------------------------------------------------------- ask -- */

  const submit = useCallback(async () => {
    const text = question.trim();
    if (!text || asking) return;

    const id = crypto.randomUUID();
    setQuestion("");
    setAsking(true);
    setTurns((current) => [...current, { id, question: text }]);

    const patch = (change: Partial<Turn>) =>
      setTurns((current) =>
        current.map((turn) => (turn.id === id ? { ...turn, ...change } : turn)),
      );

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, generator }),
      });

      // Anything that failed before the stream opened still has a real status
      // and a JSON body explaining it.
      if (!response.ok || !response.body) {
        const failure = (await response.json().catch(() => ({}))) as {
          error?: string;
          hint?: string;
        };
        patch({
          error: {
            message: failure.error || `The request failed (${response.status}).`,
            hint: failure.hint,
          },
        });
        return;
      }

      let streamed = "";
      await readNdjson(response.body, (event) => {
        if (event.type === "delta") {
          streamed += event.text as string;
          patch({ streamed });
        } else if (event.type === "done") {
          // The final event supersedes whatever streamed: same text, but now
          // with the citations and with `found` known.
          patch({ answer: event as unknown as Answer });
        } else if (event.type === "error") {
          patch({
            error: { message: event.message as string, hint: event.hint as string | undefined },
          });
        }
      });
    } catch (error) {
      patch({ error: { message: error instanceof Error ? error.message : String(error) } });
    } finally {
      setAsking(false);
    }
  }, [question, asking, generator]);

  /* --------------------------------------------------------------- drag -- */

  const hasFiles = (event: React.DragEvent) =>
    Array.from(event.dataTransfer.types).includes("Files");

  const onDragEnter = (event: React.DragEvent) => {
    if (!hasFiles(event)) return;
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragLeave = () => {
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setDragging(false);
    }
  };

  const onDrop = (event: React.DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    ingest(Array.from(event.dataTransfer.files));
  };

  /* ------------------------------------------------------------- render -- */

  const selected = config.generators.find((option) => option.id === generator);
  const ollamaDown = generator === "ollama" && !config.ollama.reachable;
  const empty = docs.length === 0 && uploads.length === 0;

  return (
    <div
      className="relative flex h-full flex-col"
      onDragEnter={onDragEnter}
      onDragOver={(event) => {
        if (hasFiles(event)) event.preventDefault();
      }}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* ------------------------------------------------------- header -- */}
      <header className="flex h-16 flex-none items-center gap-3 border-b border-line bg-panel px-5">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-[10px] bg-accent text-canvas">
            <MarkIcon className="size-[18px]" />
          </span>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-tight">DocsChat</div>
            <div className="text-[11.5px] text-ink-3">answers with the passage they came from</div>
          </div>
        </div>

        {docs.length > 0 && (
          <span className="ml-1 hidden items-center gap-1.5 rounded-full bg-ok-soft px-2.5 py-1 text-[11px] font-semibold text-ok sm:inline-flex">
            <CheckIcon className="size-3" />
            {docs.length} document{docs.length === 1 ? "" : "s"} indexed
          </span>
        )}

        <div className="flex-1" />

        <label className="flex h-9 items-center gap-2 rounded-lg border border-line pr-2 pl-3 text-[13px] text-ink-2 transition focus-within:border-accent hover:border-line-strong">
          <span className="hidden sm:inline">Model</span>
          <span className="relative flex items-center">
            <select
              value={generator}
              onChange={(event) => setGenerator(event.target.value)}
              className="cursor-pointer appearance-none border-0 bg-transparent pr-5 font-medium text-ink outline-none"
            >
              {config.generators.map((option) => (
                <option key={option.id} value={option.id} disabled={!option.available}>
                  {option.label}
                  {option.available ? "" : " — no key"}
                </option>
              ))}
            </select>
            <ChevronIcon className="pointer-events-none absolute right-1 size-2.5 rotate-90 text-ink-3" />
          </span>
        </label>

        <ThemeToggle />
      </header>

      <main className="flex min-h-0 flex-1">
        {/* ---------------------------------------------------- sidebar -- */}
        <aside className="flex min-h-0 w-[300px] flex-none flex-col border-r border-line bg-panel">
          <div className="flex items-baseline justify-between px-5 pt-5 pb-3">
            <h2 className="text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase">
              Documents
            </h2>
            {config.totals.chunks > 0 && (
              <span className="font-mono text-[11px] text-ink-3">
                {config.totals.chunks} chunks
              </span>
            )}
          </div>

          <div className="min-h-0 flex-1 space-y-1.5 overflow-auto px-3">
            {empty && (
              <p className="px-2 py-1 text-[13px] leading-relaxed text-ink-3">
                Nothing indexed yet. Everything you add stays on this machine.
              </p>
            )}

            {docs.map((doc) => (
              <div
                key={doc.id}
                className="group flex gap-3 rounded-xl border border-transparent p-2.5 transition hover:border-line hover:bg-raised"
              >
                <KindBadge kind={doc.kind} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] leading-snug font-medium break-words">
                    {doc.name}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-ink-3">
                    {doc.unitCount} {doc.unitNoun}
                    {doc.unitCount === 1 ? "" : "s"} · {doc.chunkCount} chunks
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeDoc(doc.id)}
                  title={`Remove ${doc.name}`}
                  className="grid size-6 shrink-0 self-start place-items-center rounded-md text-ink-3 opacity-0 transition group-hover:opacity-100 hover:bg-danger-soft hover:text-danger"
                >
                  <CloseIcon className="size-3.5" />
                </button>
              </div>
            ))}

            {uploads.map((upload) => (
              <div
                key={upload.id}
                className="rise flex gap-3 rounded-xl border border-line bg-raised p-2.5"
              >
                <span className="grid h-9 w-8 shrink-0 place-items-center rounded-lg border border-line bg-panel text-ink-3">
                  <UploadIcon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] leading-snug font-medium break-words">
                    {upload.name}
                  </div>
                  {upload.error ? (
                    <div className="mt-1 text-xs text-danger">
                      {upload.error.message}
                      {upload.error.hint && (
                        <span className="mt-0.5 block text-ink-3">{upload.error.hint}</span>
                      )}
                      <button
                        type="button"
                        className="mt-1 underline underline-offset-2"
                        onClick={() =>
                          setUploads((current) => current.filter((u) => u.id !== upload.id))
                        }
                      >
                        dismiss
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="mt-1 font-mono text-[11px] text-ink-3">
                        {upload.phase === "embedding" && upload.total > 0
                          ? `indexing… ${Math.round((upload.done / upload.total) * 100)}%`
                          : `${upload.phase}…`}
                      </div>
                      <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-line">
                        <div
                          className="h-full rounded-full bg-accent transition-[width] duration-300"
                          style={{
                            width:
                              upload.total > 0
                                ? `${Math.round((upload.done / upload.total) * 100)}%`
                                : "15%",
                          }}
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="p-3">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-xl border-[1.5px] border-dashed border-line px-4 py-5 text-center transition hover:border-accent hover:bg-accent-soft"
            >
              <span className="grid size-8 place-items-center rounded-full bg-accent-soft text-accent">
                <PlusIcon className="size-4" />
              </span>
              <b className="mt-1 text-[13.5px]">Add documents</b>
              <small className="text-[11.5px] text-ink-3">PDF, DOCX, TXT, MD — drag anywhere</small>
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={ACCEPT}
              className="hidden"
              onChange={(event) => {
                ingest(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
          </div>
        </aside>

        {/* ------------------------------------------------------- chat -- */}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex-1 overflow-auto py-8">
            <div className="mx-auto max-w-[760px] px-8">
              {config.embedderError && (
                <Banner tone="danger" title="The embedder is not configured">
                  {config.embedderError}
                </Banner>
              )}
              {ollamaDown && (
                <Banner tone="warn" title="Ollama is not running">
                  Nothing is listening on {config.ollama.url}. Start it with{" "}
                  <code className="rounded bg-panel px-1 font-mono text-[12.5px]">ollama serve</code>
                  , or pick another model above.
                </Banner>
              )}

              {turns.length === 0 && <EmptyState hasDocs={docs.length > 0} />}

              {turns.map((turn) => (
                <article key={turn.id} className="rise mb-8">
                  <div className="ml-auto w-fit max-w-[78%] rounded-2xl rounded-br-md bg-bubble px-4 py-2.5 text-[14.5px] leading-relaxed text-bubble-ink">
                    {turn.question}
                  </div>

                  <div className="mt-5 flex gap-3.5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-accent-soft text-accent">
                      <MarkIcon className="size-[18px]" />
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      {!turn.answer && !turn.error && !turn.streamed && <Thinking />}

                      {!turn.answer && !turn.error && turn.streamed && (
                        <p className="text-[15.5px] leading-[1.7] whitespace-pre-wrap">
                          {turn.streamed}
                          <span className="caret" aria-hidden />
                        </p>
                      )}

                      {turn.error && (
                        <Banner tone="danger" title="Something went wrong">
                          {turn.error.message}
                          {turn.error.hint && (
                            <span className="mt-1 block opacity-80">{turn.error.hint}</span>
                          )}
                        </Banner>
                      )}

                      {turn.answer && !turn.answer.found && (
                        <Banner tone="warn" title="Not in the documents">
                          {turn.answer.answer}
                        </Banner>
                      )}

                      {turn.answer && turn.answer.found && (
                        <>
                          <p className="text-[15.5px] leading-[1.7] whitespace-pre-wrap">
                            {turn.answer.answer}
                          </p>
                          <SourceList sources={turn.answer.sources} />
                          <p className="mt-2.5 font-mono text-[11px] text-ink-3">
                            {turn.answer.generator} · {turn.answer.retrieved} passages read
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              ))}

              <div ref={streamEnd} />
            </div>
          </div>

          {/* --------------------------------------------------- composer -- */}
          <div className="flex-none border-t border-line bg-panel py-4">
            <div className="mx-auto max-w-[760px] px-8">
              <div className="flex items-center gap-2 rounded-2xl border border-line bg-raised py-2 pr-2 pl-4 shadow-[var(--shadow-card)] transition focus-within:border-accent">
                <input
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      submit();
                    }
                  }}
                  placeholder={
                    docs.length === 0
                      ? "Add a document first…"
                      : "Ask a question about your documents…"
                  }
                  disabled={docs.length === 0}
                  className="min-w-0 flex-1 border-0 bg-transparent text-[14.5px] outline-none placeholder:text-ink-3 disabled:cursor-not-allowed"
                />
                <button
                  type="button"
                  onClick={submit}
                  disabled={asking || !question.trim()}
                  className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-canvas transition enabled:hover:opacity-90 disabled:opacity-25"
                  aria-label="Send"
                >
                  <SendIcon className="size-4" />
                </button>
              </div>
              <p className="mt-2.5 text-center text-[11.5px] text-ink-3">
                {selected?.note ?? "Answers come from your documents only."}
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* --------------------------------------------------- drag layer -- */}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-canvas/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-accent bg-panel px-12 py-10 shadow-[var(--shadow-float)]">
            <span className="grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
              <UploadIcon className="size-6" />
            </span>
            <b className="text-[15px]">Drop to add to the index</b>
            <small className="text-[12px] text-ink-3">PDF, DOCX, TXT or Markdown</small>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------- pieces -- */

function KindBadge({ kind }: { kind: string }) {
  const tone =
    kind === "pdf"
      ? "border-danger-line bg-danger-soft text-danger"
      : kind === "docx"
        ? "border-accent/30 bg-accent-soft text-accent"
        : "border-line bg-canvas text-ink-3";
  return (
    <span
      className={`grid h-9 w-8 shrink-0 place-items-center rounded-lg border text-[9px] font-bold tracking-wide ${tone}`}
    >
      {kind.toUpperCase()}
    </span>
  );
}

function EmptyState({ hasDocs }: { hasDocs: boolean }) {
  return (
    <div className="rise py-10">
      <div className="text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent">
          <SearchIcon className="size-7" />
        </span>
        <h1 className="mt-5 text-[26px] font-semibold tracking-tight">
          {hasDocs ? "Ask anything about your documents" : "Add a document to begin"}
        </h1>
        <p className="mx-auto mt-2.5 max-w-[460px] text-[14.5px] leading-relaxed text-ink-2">
          {hasDocs
            ? "Questions in plain language. Answers that show their working."
            : "Drop a PDF, Word file or text file anywhere on this window. It is read and indexed on this machine — nothing is uploaded."}
        </p>
      </div>

      {hasDocs && (
        <div className="mt-9 grid gap-3 sm:grid-cols-3">
          <Tip icon={<QuoteIcon className="size-4" />} title="Every answer is sourced">
            One click opens the exact passage it came from, with its page or heading.
          </Tip>
          <Tip icon={<ShieldIcon className="size-4" />} title="It says when it does not know">
            Ask something your documents do not cover and it will tell you, rather than invent.
          </Tip>
          <Tip icon={<SearchIcon className="size-4" />} title="Ask for specifics">
            Figures, deadlines and conditions work best —{" "}
            <i>&ldquo;how much notice to terminate?&rdquo;</i>
          </Tip>
        </div>
      )}
    </div>
  );
}

function Tip({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent">
        {icon}
      </span>
      <b className="mt-2.5 block text-[13.5px]">{title}</b>
      <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{children}</p>
    </div>
  );
}

function Thinking() {
  return (
    <div className="flex items-center gap-2 text-sm text-ink-3">
      <span className="dot-blink inline-block size-1.5 rounded-full bg-ink-3" />
      <span
        className="dot-blink inline-block size-1.5 rounded-full bg-ink-3"
        style={{ animationDelay: "0.18s" }}
      />
      <span
        className="dot-blink inline-block size-1.5 rounded-full bg-ink-3"
        style={{ animationDelay: "0.36s" }}
      />
      <span className="ml-1">Searching the documents…</span>
    </div>
  );
}

function Banner({
  tone,
  title,
  children,
}: {
  tone: "warn" | "danger";
  title: string;
  children: React.ReactNode;
}) {
  const styles =
    tone === "warn"
      ? "bg-warn-soft border-warn-line text-warn"
      : "bg-danger-soft border-danger-line text-danger";
  return (
    <div className={`mb-3 rounded-xl border px-4 py-3 text-[14px] leading-relaxed ${styles}`}>
      <b className="mb-0.5 block">{title}</b>
      {children}
    </div>
  );
}
