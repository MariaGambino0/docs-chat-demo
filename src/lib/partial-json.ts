/**
 * Reads one string property out of JSON that has not finished arriving.
 *
 * The model is constrained to return `{"found": …, "answer": "…", "used": […]}`,
 * which is what keeps citations trustworthy — but it also means the stream
 * carries JSON, not prose. A chunk can end anywhere: mid-word, mid-escape, even
 * between the backslash and the `u` of a `\uXXXX`. `JSON.parse` cannot help
 * until the last brace lands, by which point there is nothing left to stream.
 *
 * So this walks the raw buffer and decodes as much of the value as is
 * unambiguously complete, stopping at anything that might still change. It is
 * deliberately conservative: a half-read escape is withheld rather than
 * guessed, so the caller never has to un-emit a character.
 */

export interface PartialString {
  /** The decoded text so far. Only ever grows between calls. */
  text: string;
  /** True once the closing quote has arrived: the value will not change again. */
  closed: boolean;
}

const SIMPLE_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/**
 * Returns the current value of the string property `key`, or null if the
 * property has not started yet. Safe to call on every chunk.
 */
export function partialString(raw: string, key: string): PartialString | null {
  const needle = `"${key}"`;
  const at = raw.indexOf(needle);
  if (at === -1) return null;

  let i = at + needle.length;
  while (i < raw.length && isSpace(raw[i])) i++;
  if (raw[i] !== ":") return null;
  i++;
  while (i < raw.length && isSpace(raw[i])) i++;

  // The value itself has not started arriving.
  if (i >= raw.length) return null;
  // Not a string — the model emitted something that does not match the schema.
  // Report nothing rather than guess; the final JSON.parse will deal with it.
  if (raw[i] !== '"') return null;
  i++;

  let text = "";
  while (i < raw.length) {
    const character = raw[i];

    if (character === '"') return { text, closed: true };

    if (character !== "\\") {
      text += character;
      i++;
      continue;
    }

    // An escape sequence. If the whole of it has not arrived, stop here and
    // pick it up on the next chunk.
    if (i + 1 >= raw.length) break;
    const escape = raw[i + 1];

    if (escape === "u") {
      if (i + 5 >= raw.length) break;
      const hex = raw.slice(i + 2, i + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      text += String.fromCharCode(parseInt(hex, 16));
      i += 6;
      continue;
    }

    const decoded = SIMPLE_ESCAPES[escape];
    // An escape the JSON spec does not define: the buffer is not valid JSON.
    // Stop cleanly instead of inventing a character.
    if (decoded === undefined) break;
    text += decoded;
    i += 2;
  }

  return { text, closed: false };
}

function isSpace(character: string): boolean {
  return character === " " || character === "\n" || character === "\r" || character === "\t";
}
