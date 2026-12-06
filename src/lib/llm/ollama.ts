import { Embedder, Generator, ProviderError } from "./types";

/**
 * Ollama runs a model on this machine. No account, no key, no network call
 * leaving the host — which is the whole reason it is the default here: a
 * prospect can try the app on their own contracts without sending them anywhere.
 */

const BASE = () => process.env.OLLAMA_URL || "http://127.0.0.1:11434";

async function post(path: string, body: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${BASE()}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ProviderError(
      `Cannot reach Ollama at ${BASE()}.`,
      "Start it with `ollama serve`, or set GENERATOR/EMBEDDER to a hosted vendor in .env.local.",
    );
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    // A missing model is the single most common failure, and the fix is one
    // command, so it gets its own message instead of a raw 404 body.
    if (response.status === 404) {
      throw new ProviderError(
        `Ollama does not have that model installed.`,
        detail.includes("model")
          ? `Run: ollama pull ${modelFromDetail(detail)}`
          : "Run `ollama list` to see what is installed.",
      );
    }
    throw new ProviderError(`Ollama returned ${response.status}. ${detail.slice(0, 300)}`);
  }

  return response;
}

async function call<T>(path: string, body: unknown): Promise<T> {
  const response = await post(path, body);
  return (await response.json()) as T;
}

function modelFromDetail(detail: string): string {
  const match = detail.match(/model "([^"]+)"/);
  return match ? match[1] : "<model>";
}

export function ollamaEmbedder(): Embedder {
  const model = process.env.OLLAMA_EMBED_MODEL || "nomic-embed-text";
  return {
    id: "ollama",
    label: `${model} — local`,
    model,
    async embed(texts) {
      if (texts.length === 0) return [];
      const data = await call<{ embeddings: number[][] }>("/api/embed", {
        model,
        input: texts,
      });
      if (!data.embeddings || data.embeddings.length !== texts.length) {
        throw new ProviderError(
          "Ollama returned a different number of embeddings than texts sent.",
        );
      }
      return data.embeddings;
    },
  };
}

export function ollamaGenerator(): Generator {
  const model = process.env.OLLAMA_CHAT_MODEL || "llama3.1:8b";
  return {
    id: "ollama",
    label: `${model} — local (free)`,
    model,
    async *stream({ system, user, schema }) {
      const response = await post("/api/chat", {
        model,
        stream: true,
        // Grounded answering is not a creative task: the same passages should
        // give the same answer twice.
        options: { temperature: 0 },
        // Ollama constrains decoding to a JSON Schema passed in `format`. This
        // matters more for a small local model than for a frontier one: without
        // it, an 8B model will happily wrap the JSON in prose.
        ...(schema ? { format: schema } : {}),
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      });

      if (!response.body) throw new ProviderError("Ollama returned an empty response.");

      // Ollama streams newline-delimited JSON, one object per token-ish piece.
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let produced = false;

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        // Whatever follows the last newline is an incomplete line: keep it.
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as {
            message?: { content?: string };
            error?: string;
          };
          if (event.error) throw new ProviderError(`Ollama: ${event.error}`);
          const piece = event.message?.content;
          if (piece) {
            produced = true;
            yield piece;
          }
        }
      }

      if (!produced) throw new ProviderError("Ollama returned an empty answer.");
    },
  };
}
