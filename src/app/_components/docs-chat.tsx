"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppConfig } from "@/lib/app-config";
import { readNdjson } from "@/lib/ndjson";
import type { Answer } from "@/lib/rag";
import type { StoredDoc } from "@/lib/store";
import SourceList from "./source-list";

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
            update({ error: { message: failure.error || `Upload failed (${response.status}).`, hint: failure.hint } });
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

  /* ------------------------------------------------------------- render -- */

  const selected = config.generators.find((option) => option.id === generator);
  const ollamaDown = generator === "ollama" && !config.ollama.reachable;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 flex-none items-center gap-3.5 border-b border-line bg-panel px-4">
        <div className="flex items-center gap-2.5 font-semibold tracking-tight">
          <span className="grid size-6 place-items-center rounded-md bg-ink text-[13px] font-bold text-white">
            D
          </span>
          DocsChat
        </div>
        {docs.length > 0 && (
          <span className="rounded bg-ok-soft px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ok">
            {docs.length} document{docs.length === 1 ? "" : "s"}
          </span>
        )}

        <div className="flex-1" />

        <label className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[13px] text-ink-2">
          <span>Model</span>
          <select
            value={generator}
            onChange={(event) => setGenerator(event.target.value)}
            className="cursor-pointer border-0 bg-transparent font-medium text-ink outline-none"
          >
            {config.generators.map((option) => (
              <option key={option.id} value={option.id} disabled={!option.available}>
                {option.label}
                {option.available ? "" : " — no key"}
              </option>
            ))}
          </select>
        </label>
      </header>

      <main className="flex min-h-0 flex-1">
        {/* ---------------------------------------------------- sidebar -- */}
        <aside className="flex w-[290px] min-h-0 flex-none flex-col border-r border-line bg-panel">
          <div className="flex items-baseline justify-between px-4 pt-4 pb-2.5">
            <h2 className="text-[12px] font-medium uppercase tracking-wider text-ink-3">
              Documents
            </h2>
            {config.totals.chunks > 0 && (
              <span className="text-xs text-ink-3">{config.totals.chunks} chunks</span>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-auto px-2.5">
            {docs.map((doc) => (
              <div key={doc.id} className="group flex gap-2.5 rounded-lg p-2.5 hover:bg-canvas">
                <span className="grid h-[34px] w-7 shrink-0 place-items-center rounded border border-line bg-canvas text-[9px] font-bold tracking-wide text-ink-3">
                  {doc.kind.toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] leading-snug font-medium break-words">
                    {doc.name}
                  </div>
                  <div className="mt-0.5 text-xs text-ink-3">
                    {doc.unitCount} {doc.unitNoun}
                    {doc.unitCount === 1 ? "" : "s"} · {doc.chunkCount} chunks{" "}
                    <span className="font-bold text-ok">✓</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeDoc(doc.id)}
                  title={`Remove ${doc.name}`}
                  className="shrink-0 self-start text-ink-3 opacity-0 transition group-hover:opacity-100 hover:text-danger"
                >
                  ✕
                </button>
              </div>
            ))}

            {uploads.map((upload) => (
              <div key={upload.id} className="flex gap-2.5 p-2.5">
                <span className="grid h-[34px] w-7 shrink-0 place-items-center rounded border border-line bg-canvas text-[9px] font-bold text-ink-3">
                  …
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] leading-snug font-medium break-words">
                    {upload.name}
                  </div>
                  {upload.error ? (
                    <div className="mt-1 text-xs text-danger">
                      {upload.error.message}
                      {upload.error.hint && (
                        <span className="block text-ink-3">{upload.error.hint}</span>
                      )}
                      <button
                        type="button"
                        className="mt-1 underline"
                        onClick={() =>
                          setUploads((current) => current.filter((u) => u.id !== upload.id))
                        }
                      >
                        dismiss
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="mt-0.5 text-xs text-ink-3">
                        {upload.phase === "embedding" && upload.total > 0
                          ? `indexing… ${Math.round((upload.done / upload.total) * 100)}%`
                          : `${upload.phase}…`}
                      </div>
                      <div className="mt-1.5 h-[3px] overflow-hidden rounded-sm bg-line">
                        <div
                          className="h-full bg-accent transition-[width]"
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

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              ingest(Array.from(event.dataTransfer.files));
            }}
            onClick={() => fileInput.current?.click()}
            className={`m-2.5 cursor-pointer rounded-lg border-[1.5px] border-dashed p-4 text-center transition ${
              dragging ? "border-accent bg-accent-soft" : "border-line bg-canvas"
            }`}
          >
            <b className="block text-[13.5px]">Add documents</b>
            <small className="text-[11.5px] text-ink-3">
              PDF, DOCX, TXT, MD · drag here or click
            </small>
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
          <div className="flex-1 overflow-auto py-6">
            <div className="mx-auto max-w-[720px] px-6">
              {config.embedderError && (
                <Banner tone="danger" title="The embedder is not configured">
                  {config.embedderError}
                </Banner>
              )}
              {ollamaDown && (
                <Banner tone="warn" title="Ollama is not running">
                  Nothing is listening on {config.ollama.url}. Start it with{" "}
                  <code className="rounded bg-panel px-1">ollama serve</code>, or pick another
                  model above.
                </Banner>
              )}

              {turns.length === 0 && (
                <div className="py-12 text-center text-ink-2">
                  <h1 className="mb-2 text-[21px] tracking-tight text-ink">
                    Ask anything about your documents
                  </h1>
                  <p className="mx-auto max-w-[430px] text-sm">
                    {docs.length === 0
                      ? "Add a PDF, Word file or text file on the left to get started."
                      : "Every answer quotes the exact passage it came from, so you can check it. If the answer is not in your documents, it will say so."}
                  </p>
                </div>
              )}

              {turns.map((turn) => (
                <div key={turn.id} className="mb-6">
                  <div className="ml-auto w-fit max-w-[78%] rounded-[14px] rounded-br-sm bg-ink px-3.5 py-2.5 text-[14.5px] text-white">
                    {turn.question}
                  </div>

                  <div className="mt-3.5 flex gap-3">
                    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent-soft text-xs font-bold text-accent">
                      D
                    </span>
                    <div className="min-w-0 flex-1">
                      {!turn.answer && !turn.error && !turn.streamed && <Thinking />}

                      {!turn.answer && !turn.error && turn.streamed && (
                        <p className="text-[15px] whitespace-pre-wrap">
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
                          <p className="text-[15px] whitespace-pre-wrap">{turn.answer.answer}</p>
                          <SourceList sources={turn.answer.sources} />
                          <p className="mt-2 text-[11px] text-ink-3">
                            {turn.answer.generator} · {turn.answer.retrieved} passages read
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              <div ref={streamEnd} />
            </div>
          </div>

          {/* --------------------------------------------------- composer -- */}
          <div className="flex-none border-t border-line bg-panel py-3.5 pb-4.5">
            <div className="mx-auto max-w-[720px] px-6">
              <div className="flex items-center gap-2.5 rounded-xl border border-line bg-panel px-3 py-2.5 focus-within:border-accent">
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
                  className="flex-1 border-0 bg-transparent outline-none disabled:cursor-not-allowed"
                />
                <button
                  type="button"
                  onClick={submit}
                  disabled={asking || !question.trim()}
                  className="size-7.5 rounded-lg bg-ink text-sm text-white disabled:opacity-30"
                  aria-label="Send"
                >
                  ↑
                </button>
              </div>
              <p className="mt-2 text-center text-[11.5px] text-ink-3">
                {selected?.note ?? "Answers come from your documents only."}
              </p>
            </div>
          </div>
        </section>
      </main>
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
      : "bg-danger-soft border-danger/30 text-danger";
  return (
    <div className={`mb-3 rounded-lg border px-3.5 py-3 text-sm ${styles}`}>
      <b className="block">{title}</b>
      {children}
    </div>
  );
}
