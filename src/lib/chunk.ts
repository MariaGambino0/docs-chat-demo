import { Unit } from "./extract";

/**
 * Cuts units into chunks small enough to embed usefully.
 *
 * Two rules, both of which show up directly in answer quality:
 *
 *  1. A chunk never spans two units. Citations stay exact — see extract.ts.
 *  2. Chunks overlap. A sentence that straddles a cut would otherwise be
 *     half-present in two chunks and fully present in neither, which is how
 *     a retriever ends up confidently returning the wrong paragraph.
 */

export interface Chunk {
  label: string;
  text: string;
}

const TARGET_CHARS = 900;
const OVERLAP_CHARS = 150;

export function chunkUnits(units: Unit[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const unit of units) {
    for (const text of splitText(unit.text)) {
      chunks.push({ label: unit.label, text });
    }
  }
  return chunks;
}

function splitText(text: string): string[] {
  const clean = text.trim();
  if (clean.length <= TARGET_CHARS) return clean ? [clean] : [];

  const sentences = toSentences(clean);
  const out: string[] = [];
  let current: string[] = [];
  let length = 0;

  for (const sentence of sentences) {
    // A single sentence longer than the target (tables, long clauses) is cut
    // on whitespace rather than dropped or left to blow past the limit.
    if (sentence.length > TARGET_CHARS) {
      if (current.length) {
        out.push(current.join(" "));
        current = [];
        length = 0;
      }
      out.push(...hardWrap(sentence));
      continue;
    }

    if (length + sentence.length > TARGET_CHARS && current.length) {
      out.push(current.join(" "));
      current = tail(current, OVERLAP_CHARS);
      length = current.reduce((sum, s) => sum + s.length + 1, 0);
    }
    current.push(sentence);
    length += sentence.length + 1;
  }

  if (current.length) out.push(current.join(" "));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** The trailing sentences of a chunk, up to `chars`, to prepend to the next one. */
function tail(sentences: string[], chars: number): string[] {
  const kept: string[] = [];
  let length = 0;
  for (let i = sentences.length - 1; i >= 0; i--) {
    if (length + sentences[i].length > chars) break;
    kept.unshift(sentences[i]);
    length += sentences[i].length + 1;
  }
  return kept;
}

function toSentences(text: string): string[] {
  // Deliberately simple. A real sentence tokenizer would handle "Art. 2105" and
  // "e.g." better, but the cost of a wrong split here is a slightly awkward
  // chunk boundary, which the overlap already covers.
  return text
    .split(/(?<=[.!?:;])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function hardWrap(sentence: string): string[] {
  const words = sentence.split(/\s+/);
  const out: string[] = [];
  let current: string[] = [];
  let length = 0;
  for (const word of words) {
    if (length + word.length > TARGET_CHARS && current.length) {
      out.push(current.join(" "));
      current = [];
      length = 0;
    }
    current.push(word);
    length += word.length + 1;
  }
  if (current.length) out.push(current.join(" "));
  return out;
}
