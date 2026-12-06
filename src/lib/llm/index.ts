import { ollamaEmbedder, ollamaGenerator } from "./ollama";
import { anthropicGenerator } from "./anthropic";
import { openaiEmbedder, openaiGenerator } from "./openai";
import { Embedder, Generator, ProviderError } from "./types";

export type GeneratorId = "ollama" | "anthropic" | "openai";
export type EmbedderId = "ollama" | "openai";

/** What the UI needs to render the model picker without trying each vendor. */
export interface GeneratorOption {
  id: GeneratorId;
  label: string;
  /** False when the vendor has no credentials configured. */
  available: boolean;
  note?: string;
}

/**
 * The embedder is deliberately NOT selectable at runtime.
 *
 * Vectors from two different embedding models are not comparable — they do not
 * even have the same number of dimensions. Changing the embedder means every
 * stored vector is meaningless and the documents must be re-indexed, so it is a
 * deployment-time decision that lives in .env.local. The generator, by
 * contrast, reads plain text and can be switched per question.
 */
export function getEmbedder(): Embedder {
  const id = (process.env.EMBEDDER || "ollama") as EmbedderId;
  switch (id) {
    case "openai":
      return openaiEmbedder();
    case "ollama":
      return ollamaEmbedder();
    default:
      throw new ProviderError(
        `Unknown EMBEDDER "${id}".`,
        "Valid values are: ollama, openai.",
      );
  }
}

export function getGenerator(requested?: string): Generator {
  const id = (requested || process.env.GENERATOR || "ollama") as GeneratorId;
  switch (id) {
    case "anthropic":
      return anthropicGenerator();
    case "openai":
      return openaiGenerator();
    case "ollama":
      return ollamaGenerator();
    default:
      throw new ProviderError(
        `Unknown GENERATOR "${id}".`,
        "Valid values are: ollama, anthropic, openai.",
      );
  }
}

export function listGenerators(): GeneratorOption[] {
  const options: GeneratorOption[] = [
    {
      id: "ollama",
      label: `${process.env.OLLAMA_CHAT_MODEL || "llama3.1:8b"} — local (free)`,
      available: true,
      note: "Runs on this machine. Nothing is sent anywhere.",
    },
    {
      id: "anthropic",
      label: `${process.env.ANTHROPIC_MODEL || "claude-opus-5-5"} — Anthropic`,
      available: Boolean(process.env.ANTHROPIC_API_KEY),
      note: process.env.ANTHROPIC_API_KEY ? undefined : "No ANTHROPIC_API_KEY in .env.local",
    },
    {
      id: "openai",
      label: `${process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini"} — OpenAI`,
      available: Boolean(process.env.OPENAI_API_KEY),
      note: process.env.OPENAI_API_KEY ? undefined : "No OPENAI_API_KEY in .env.local",
    },
  ];
  return options;
}

export { ProviderError };
export type { Embedder, Generator };
