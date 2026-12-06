import OpenAI from "openai";
import { Embedder, Generator, ProviderError } from "./types";

/** OpenAI can do both jobs, so it appears in both factories. */

function client(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new ProviderError(
      "OPENAI_API_KEY is not set.",
      "Add it to .env.local, or set GENERATOR/EMBEDDER to ollama to run locally for free.",
    );
  }
  return new OpenAI({ apiKey });
}

function wrap(error: unknown): never {
  throw new ProviderError(
    `OpenAI request failed: ${error instanceof Error ? error.message : String(error)}`,
  );
}

export function openaiEmbedder(): Embedder {
  const model = process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small";
  return {
    id: "openai",
    label: `${model} — OpenAI`,
    model,
    async embed(texts) {
      if (texts.length === 0) return [];
      try {
        const response = await client().embeddings.create({ model, input: texts });
        // The API documents that results come back in input order, but it also
        // returns an explicit index. Sorting by it costs nothing and removes
        // the assumption.
        return [...response.data]
          .sort((a, b) => a.index - b.index)
          .map((item) => item.embedding);
      } catch (error) {
        wrap(error);
      }
    },
  };
}

export function openaiGenerator(): Generator {
  const model = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";
  return {
    id: "openai",
    label: `${model} — OpenAI`,
    model,
    async *stream({ system, user, schema }) {
      let produced = false;
      try {
        const chunks = await client().chat.completions.create({
          model,
          temperature: 0,
          stream: true,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          ...(schema
            ? {
                response_format: {
                  type: "json_schema" as const,
                  json_schema: { name: "grounded_answer", strict: true, schema },
                },
              }
            : {}),
        });

        for await (const chunk of chunks) {
          const piece = chunk.choices[0]?.delta?.content;
          if (piece) {
            produced = true;
            yield piece;
          }
        }
      } catch (error) {
        wrap(error);
      }
      if (!produced) throw new ProviderError("OpenAI returned no text.");
    },
  };
}
