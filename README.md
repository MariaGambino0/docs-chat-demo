# DocsChat — ask your own documents

[![tests](https://github.com/MariaGambino0/docs-chat-demo/actions/workflows/tests.yml/badge.svg)](https://github.com/MariaGambino0/docs-chat-demo/actions/workflows/tests.yml)

Upload PDFs, Word files or text files, ask questions in plain language, and get
answers that **quote the exact passage they came from** — or say, plainly, that
the answer is not in your documents.

It runs on a model on your own machine by default: no account, no API key, and
nothing you upload leaves the host.

![The app answering a question about payment terms, with the cited clause open below the answer](docs/answer-with-source.png)

The answer streams in as it is written, then the citations land with the final
event:

![The same app mid-answer, text still arriving, cursor blinking at the end](docs/answer-streaming.png)

Light and dark are both first-class. The theme follows the operating system
unless you pick one, and it is applied before the first paint rather than after
hydration, so there is no flash of the wrong palette:

![The opening screen in the light theme](docs/start-light.png)

---

## The two things it guarantees

Most "chat with your documents" demos are impressive right up to the moment
someone checks the answer. These two properties are what make the difference
between a toy and something a business will actually use:

**1. Every answer is attributable.** The answer names the document and the exact
place — `p. 12`, `§ 7.2 Paternity leave` — and one click shows the passage
itself. Nobody has to trust it; they can check it in two seconds.

**2. "I don't know" is a valid answer.** Ask about something the documents do
not cover and it says so, instead of producing a confident, plausible, invented
figure. For a contract or a safety procedure, that is the whole ballgame.

Both come from the same design: the model is told nothing about your documents.
It is handed a few retrieved passages and asked to answer from those alone.

---

## How it works

```
upload → extract → chunk → embed → store
                                      ↓
question → embed → search → [passages] → generate → answer + citations
```

1. **Extract.** Text is pulled out per *unit* — a page for a PDF, a heading
   section for a Word file, a run of lines for plain text.
2. **Chunk.** Units are cut into ~900-character chunks with overlap. **A chunk
   never spans two units**, which is why a citation can always name one exact
   place.
3. **Embed.** Each chunk becomes a vector — a list of numbers that encodes its
   meaning, so "how do we end the contract" can match "notice of termination"
   with no words in common.
4. **Search.** The question is embedded the same way, and the closest chunks win
   by cosine similarity.
5. **Generate.** The top passages go to the model with a strict instruction:
   answer only from these, and list which ones you used.

Step 5 is one HTTP call. Steps 1–4 are ordinary application code, and they are
where nearly all of the quality lives.

---

## Running it

Needs [Node.js](https://nodejs.org) 20 and [Ollama](https://ollama.com).

```bash
ollama pull nomic-embed-text   # 274 MB — turns text into vectors
ollama pull llama3.1:8b        # 4.7 GB — writes the answers

npm install
cp .env.example .env.local
npm run dev
```

Then open <http://localhost:3000> and drop a document on the left panel.

A sample contract is included at
`samples/Supplier Agreement - Northwind Ltd.pdf` (generated, not a real
agreement) if you want something to try immediately. Questions it answers well:

- *How much notice do we need to give to terminate the contract?*
- *When do we have to pay an invoice, and what happens if we pay late?*
- *What is the marketing budget for 2027?* — to watch it decline to guess.

The first question after starting is slow: Ollama is loading several gigabytes
of model into memory. Later ones take a few seconds.

---

## Switching model vendors

The app has **two** independent model jobs, and they are configured separately
in `.env.local`:

| Setting | Does what | Valid values |
|---|---|---|
| `EMBEDDER` | turns text into searchable vectors | `ollama`, `openai` |
| `GENERATOR` | writes the answer from the passages | `ollama`, `anthropic`, `openai` |

They are separate because Anthropic publishes no embeddings API — it is a
perfectly good generator and cannot be an embedder at all. Collapsing both into
one "AI provider" setting, as most examples do, makes that combination
unrepresentable.

Changing `GENERATOR` is safe at any time, and the picker in the top right does
it per question. **Changing `EMBEDDER` invalidates every stored vector**:
vectors from two different models are not comparable, and comparing them does
not fail loudly, it just returns nonsense. So the index records which embedder
built it, and refuses to mix. Delete the documents and re-upload to switch.

Adding a vendor means writing one file in `src/lib/llm/` and one `case` in
`src/lib/llm/index.ts`. Nothing else in the app knows which vendor is in use.

---

## Decisions worth explaining

**A JSON file, not a vector database.** Up to a few thousand chunks, scanning
them all in memory takes single-digit milliseconds — far less than the embedding
call that precedes it. A vector database here would be a service to install, run
and back up in exchange for nothing measurable. Past that size this stops being
true, so `src/lib/store.ts` is written as a swappable unit: replace it with
pgvector or Qdrant and the rest of the app does not change.

**A relevance floor before the model is called.** If nothing retrieved is close
enough to the question, the app answers "not found" without calling the model at
all. That is not only cheaper — handing a model irrelevant passages and asking a
question is an open invitation for it to answer from memory instead, which is
the exact failure this app exists to prevent.

**Structured output on all three vendors.** The model must return
`{found, answer, used}`, enforced by a JSON schema. Each vendor spells this
differently — Ollama takes the schema in `format`, Anthropic in
`output_config.format`, OpenAI in `response_format` — and the provider layer
hides that. The response is *still* parsed defensively: a small local model
under memory pressure is exactly the one that will wrap its JSON in a sentence,
and crashing there would be a bad look in front of a client.

**Streaming a structured answer, in one call.** Those two features fight each
other: schema-constrained output is what makes citations trustworthy, but the
stream then carries JSON, not prose — a chunk can arrive as `{"found": tr`, and
`JSON.parse` is no use until the last brace lands, by which point there is
nothing left to stream. The usual workaround is two calls, one for prose and one
for citations, which doubles the latency and the bill.

Instead, `src/lib/partial-json.ts` decodes the `answer` string *out of the
half-finished object* on every chunk, emitting only what is unambiguously
complete. A `\u00e` at the end of the buffer is withheld rather than guessed, so
the text on screen never has to be taken back. It is the one piece of this
codebase where a subtle bug would be visible to the user as garbled text, so it
is the one piece with unit tests: `npm test`, including a property that the
decoded value can only ever grow as more bytes arrive.

**The first render comes from the server.** `page.tsx` reads the configuration
and document list directly and passes them down, instead of the client fetching
them from a `useEffect` on mount. No flash of an empty document list, no second
round trip — and no `setState` inside an effect, which React's
`react-hooks/set-state-in-effect` rule exists to discourage.

**The theme is decided before the first paint.** A tiny synchronous script in
the document head reads the stored choice, falls back to the system setting, and
writes `data-theme` on `<html>` — so the correct palette is already in place
when the page appears. Doing it in a React effect instead would paint light,
then repaint dark, every single load. The switch itself holds no React state:
which icon shows is decided in CSS from that attribute, so the server and the
browser render identical markup and there is nothing to hydrate.

**Word files cite headings, not pages.** A `.docx` has no pages until something
renders it, so "page 4" would be an invention. Headings are what the format
actually contains.

**Indexing streams its progress.** A 140-page PDF is tens of seconds of
embedding calls. The upload endpoint returns newline-delimited JSON as each
batch finishes, so the progress bar is real rather than decorative — and a slow
file looks different from a hung one.

---

## What it is not

- **No token ceiling and no rate limiting.** On a deployment somebody pays for,
  both are needed — controlling the bill is half the job. Locally, against a
  free model, they would be code nobody exercises, so they are not here.
- **No OCR.** A scanned PDF with no text layer indexes to nothing, and the app
  says so rather than silently storing an empty document.
- **No access control.** Anyone who can reach the port can read every indexed
  document. It is a local tool as written; putting it on a network means adding
  authentication and per-user indexes first.
- **No table or image understanding.** Text only.
- **English prompt, any language in.** The model is instructed to answer in the
  language of the question; the system prompt itself is English.

---

## Notes on the build

- `tailwindcss` is pinned to `4.3.3`. From `4.3.5` it needs Node 20.19+ to load
  one of its own dependencies; this project was built on Node 20.17. Unpin it
  once the toolchain is on a newer Node.
- `pdfjs-dist` runs with the worker, `eval` and remote font loading all turned
  off — it is parsing files from strangers on a server.
- `next.config.ts` sets `turbopack.root` explicitly. Without it, Next walks up
  looking for a lockfile and can decide that your home directory is the project.

Stack: Next.js 16, React 19, TypeScript, Tailwind 4. `npm run build`,
`npm run lint` and `npm test` are all clean.

## License

MIT — see [LICENSE](LICENSE). Read it, run it, reuse it.
