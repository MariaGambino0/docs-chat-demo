import Anthropic from "@anthropic-ai/sdk";
import { Generator, ProviderError } from "./types";

/**
 * Anthropic is a generator only — there is no Anthropic embeddings endpoint.
 * That is why `getEmbedder()` never returns this module, and why the two roles
 * are configured separately in .env.local.
 *
 * Written against the official SDK rather than raw fetch: the request shape for
 * structured output and for refusal fallbacks has changed more than once, and
 * the SDK is what keeps that current.
 */

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export function anthropicGenerator(): Generator {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new ProviderError(
      "ANTHROPIC_API_KEY is not set.",
      "Add it to .env.local, or set GENERATOR=ollama to run locally for free.",
    );
  }

  const model = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
  // Answering from four short passages is not a hard reasoning problem, so the
  // default is the cheapest setting that does it well. Raise it in .env.local
  // if your documents need more careful reading.
  const effort = (process.env.ANTHROPIC_EFFORT || "low") as Effort;

  const client = new Anthropic({ apiKey });

  return {
    id: "anthropic",
    label: `${model} — Anthropic`,
    model,
    async *stream({ system, user, schema }) {
      let events;
      try {
        events = client.beta.messages.stream({
          model,
          max_tokens: 16000,
          system,
          messages: [{ role: "user", content: user }],
          output_config: {
            effort,
            ...(schema ? { format: { type: "json_schema" as const, schema } } : {}),
          },
          // A safety classifier can decline a request outright. Opting into
          // server-side fallbacks means the same request is retried on another
          // model inside the same call instead of simply stopping.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });

        for await (const event of events) {
          if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            yield event.delta.text;
          }
        }
      } catch (error) {
        throw new ProviderError(
          `Anthropic request failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      // A refusal produces no text deltas, so it surfaces here rather than as
      // an exception. Checked after the stream because stop_reason is only
      // known once the message is complete.
      const final = await events.finalMessage();
      if (final.stop_reason === "refusal") {
        throw new ProviderError(
          "Anthropic declined to answer this request.",
          "Rephrase the question, or switch the generator to a local model.",
        );
      }
    },
  };
}
