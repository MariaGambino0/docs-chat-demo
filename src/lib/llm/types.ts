/**
 * The app needs two different things from a model vendor, and most codebases
 * conflate them into one "AI client". They are kept apart here because they
 * genuinely are separate capabilities:
 *
 *   Embedder  — turns text into a vector so passages can be searched by meaning.
 *   Generator — writes the answer, given the passages that were retrieved.
 *
 * Anthropic ships no embeddings API at all, so it can be a Generator and never
 * an Embedder. A single combined interface would have forced a fake method.
 *
 * Swapping either one is a change to .env.local, not to application code.
 */

/** A JSON Schema object. Loosely typed on purpose: it is passed through to the vendor. */
export type JsonSchema = Record<string, unknown>;

export interface Embedder {
  /** Stable id used in config and stored alongside the vectors. */
  id: string;
  /** Human label for the UI. */
  label: string;
  /** Model name, e.g. "nomic-embed-text". */
  model: string;
  /**
   * Embeds a batch of texts, returning one vector per input, in order.
   * Implementations must preserve order: retrieval depends on it.
   */
  embed(texts: string[]): Promise<number[][]>;
}

export interface CompletionRequest {
  system: string;
  user: string;
  schema?: JsonSchema;
}

export interface Generator {
  id: string;
  label: string;
  model: string;
  /**
   * Yields the model's raw output as it arrives, in whatever pieces the vendor
   * sends. Concatenating everything yields the complete response.
   *
   * When `schema` is given, the implementation must use whatever that vendor
   * offers to constrain the output to it — Ollama takes the schema in `format`,
   * Anthropic in `output_config.format`, OpenAI in `response_format`. All three
   * can do it; only the field name differs.
   *
   * Note that the pieces are raw *JSON* text, not prose: a chunk may well be
   * `{"found": tr`. Turning that back into readable text as it streams is
   * `partialString()` in src/lib/partial-json.ts.
   */
  stream(input: CompletionRequest): AsyncIterable<string>;
}

/** Raised when a vendor is reachable but refuses, or is not reachable at all. */
export class ProviderError extends Error {
  constructor(
    message: string,
    /** Something the user can actually act on, shown in the UI. */
    readonly hint?: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
