import { getEmbedder, getGenerator } from "./llm";
import type { Generator, JsonSchema } from "./llm/types";
import { partialString } from "./partial-json";
import { Fingerprint, Hit, search, totals } from "./store";

/**
 * Retrieve, then generate.
 *
 * The model is told nothing about the documents. It is handed a few numbered
 * passages and asked to answer from those alone, saying which ones it used.
 * That single constraint is what produces both features the app is sold on:
 * citations that can be checked, and an honest "not in these documents".
 *
 * The work is split in two on purpose:
 *
 *   prepare()  everything that can fail in a way the caller can report with an
 *              HTTP status — no credentials, model server down, index built by
 *              a different embedder.
 *   run()      the streaming part, which has already committed to a 200 and so
 *              can only report trouble as an event.
 */

export interface Source {
  index: number;
  docName: string;
  label: string;
  text: string;
  score: number;
}

export interface Answer {
  found: boolean;
  answer: string;
  sources: Source[];
  /** Which generator produced it, for the UI footer. */
  generator: string;
  /** How many passages survived the score floor. 0 means the model was never called. */
  retrieved: number;
}

export type AskEvent =
  | { type: "start"; generator: string; retrieved: number }
  | { type: "delta"; text: string }
  | ({ type: "done" } & Answer)
  | { type: "error"; message: string; hint?: string };

const ANSWER_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    found: {
      type: "boolean",
      description: "True only if the passages contain the answer.",
    },
    answer: {
      type: "string",
      description:
        "The answer, in the language of the question. If found is false, one sentence saying what is missing.",
    },
    used: {
      type: "array",
      items: { type: "integer" },
      description: "Numbers of the passages the answer came from. Empty if found is false.",
    },
  },
  required: ["found", "answer", "used"],
  additionalProperties: false,
};

const SYSTEM = [
  "You answer questions about a set of documents.",
  "",
  "You are given numbered passages taken from those documents. They are the only",
  "thing you know. Rules, in order of importance:",
  "",
  "1. Answer only from the passages. Never use general knowledge, and never fill",
  "   a gap with something that sounds plausible.",
  "2. If the passages do not contain the answer, set found to false and say in one",
  "   sentence what is missing. This is a correct outcome, not a failure.",
  "3. In `used`, list the numbers of the passages the answer actually came from.",
  "   Do not list a passage you did not use.",
  "4. Be specific. Quote figures, dates and deadlines exactly as written.",
  "5. Answer in the same language as the question.",
  "6. Write the answer as one or two complete sentences. A bare fragment such as",
  '   "thirty (30) days" is not an answer — say what the thirty days are for.',
  "7. The reader cannot see the passages and does not know they exist. Never",
  '   mention "passages" or their numbers; refer to "the documents" instead.',
].join("\n");

function topK(): number {
  const value = Number(process.env.TOP_K);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 4;
}

function minScore(): number {
  const value = Number(process.env.MIN_SCORE);
  return Number.isFinite(value) ? value : 0.35;
}

export interface Prepared {
  question: string;
  generator: Generator;
  hits: Hit[];
  /** When set, the answer is already known and the model must not be called. */
  settled?: Answer;
}

export async function prepare(question: string, generatorId?: string): Promise<Prepared> {
  const trimmed = question.trim();
  if (!trimmed) throw new Error("The question is empty.");

  const generator = getGenerator(generatorId);
  const counts = await totals();

  const settle = (answer: string): Prepared => ({
    question: trimmed,
    generator,
    hits: [],
    settled: { found: false, answer, sources: [], generator: generator.label, retrieved: 0 },
  });

  if (counts.docs === 0) {
    return settle("There are no documents indexed yet. Upload one and ask again.");
  }

  const embedder = getEmbedder();
  const [vector] = await embedder.embed([trimmed]);
  const fingerprint: Fingerprint = {
    embedderId: embedder.id,
    model: embedder.model,
    dim: vector.length,
  };

  const hits = await search(vector, topK(), fingerprint);
  const kept = hits.filter((hit) => hit.score >= minScore());

  // Nothing relevant was found, so there is nothing for the model to read.
  // Returning here is not just a shortcut: calling it anyway would invite it to
  // answer from training data, which is the exact failure this app exists to
  // avoid. It also costs nothing, which paying clients notice.
  if (kept.length === 0) return settle(notFoundMessage(counts.docs, hits));

  return { question: trimmed, generator, hits: kept };
}

export async function* run(prepared: Prepared): AsyncGenerator<AskEvent> {
  const { question, generator, hits, settled } = prepared;

  if (settled) {
    yield { type: "start", generator: settled.generator, retrieved: 0 };
    yield { type: "done", ...settled };
    return;
  }

  yield { type: "start", generator: generator.label, retrieved: hits.length };

  let raw = "";
  let emitted = "";

  try {
    for await (const piece of generator.stream({
      system: SYSTEM,
      user: buildUserMessage(question, hits),
      schema: ANSWER_SCHEMA,
    })) {
      raw += piece;

      // The stream carries JSON, so the readable answer has to be dug out of a
      // half-finished object on every chunk. partialString decodes only what is
      // unambiguously complete, so `emitted` never has to shrink.
      const partial = partialString(raw, "answer");
      if (partial && partial.text.length > emitted.length) {
        yield { type: "delta", text: partial.text.slice(emitted.length) };
        emitted = partial.text;
      }
    }
  } catch (error) {
    yield {
      type: "error",
      message: error instanceof Error ? error.message : String(error),
      hint: (error as { hint?: string }).hint,
    };
    return;
  }

  const parsed = parseAnswer(raw);

  // The final event carries the authoritative answer. The client replaces what
  // it streamed with this — usually identical text, but `found` is only known
  // now, and a "not found" has to be shown differently from an answer.
  yield {
    type: "done",
    found: parsed.found,
    answer: parsed.answer,
    sources: parsed.found ? selectSources(parsed.used, hits) : [],
    generator: generator.label,
    retrieved: hits.length,
  };
}

function buildUserMessage(question: string, hits: Hit[]): string {
  const passages = hits
    .map((hit, i) => `[${i + 1}] ${hit.doc.name} — ${hit.chunk.label}\n${hit.chunk.text}`)
    .join("\n\n");
  return `Passages:\n\n${passages}\n\n---\n\nQuestion: ${question}`;
}

function notFoundMessage(docCount: number, hits: Hit[]): string {
  const where = `the ${docCount} document${docCount === 1 ? "" : "s"} you uploaded`;
  // No hits at all means the question is about a subject the documents simply
  // do not cover; a near miss usually means they do, but in other words.
  return hits.length === 0
    ? `I could not find anything about this in ${where}.`
    : `I could not find this in ${where}. Nothing in them was close enough to the question to answer from — try naming the document or the section you have in mind.`;
}

interface ParsedAnswer {
  found: boolean;
  answer: string;
  used: number[];
}

/**
 * All three vendors are asked for schema-constrained JSON, so this should
 * always be clean. It is still parsed defensively: a small local model under
 * memory pressure is the one most likely to wrap the object in a sentence, and
 * a hard crash there would be a bad look in front of a client.
 */
function parseAnswer(raw: string): ParsedAnswer {
  const text = raw.trim();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) {
      return { found: true, answer: text, used: [] };
    }
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      // Truncated output — most often max_tokens. Whatever was streamed is
      // still the best answer available, so recover it rather than show nothing.
      const partial = partialString(text, "answer");
      return { found: true, answer: partial?.text || text, used: [] };
    }
  }

  const object = (data ?? {}) as Record<string, unknown>;
  const answer = typeof object.answer === "string" ? object.answer.trim() : "";
  const used = Array.isArray(object.used)
    ? object.used.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    : [];
  const found = typeof object.found === "boolean" ? object.found : answer.length > 0;

  return { found, answer: answer || text, used };
}

function selectSources(used: number[], hits: Hit[]): Source[] {
  const wanted = [...new Set(used)]
    .map((n) => Math.floor(n) - 1)
    .filter((i) => i >= 0 && i < hits.length);

  // The model answered but cited nothing. Rather than show an uncited answer —
  // which is the thing this app promises not to do — fall back to the passages
  // it was actually given, so the user still has something to check.
  const indexes = wanted.length ? wanted : hits.map((_, i) => i);

  return indexes.map((i) => ({
    index: i + 1,
    docName: hits[i].doc.name,
    label: hits[i].chunk.label,
    text: hits[i].chunk.text,
    score: hits[i].score,
  }));
}
