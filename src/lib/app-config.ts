import "server-only";
import { getEmbedder, listGenerators, type GeneratorOption } from "./llm";
import { ProviderError } from "./llm/types";
import { listDocs, totals, type Fingerprint, type StoredDoc } from "./store";

/**
 * Everything the UI needs to render itself honestly on first paint: which
 * generators have credentials, which embedder built the index, and whether the
 * local model server is actually running right now.
 *
 * Read on the server, both by the page (for the first render) and by
 * /api/config (for refreshes after an upload). Keeping it in one place is what
 * stops those two drifting apart.
 */

export interface AppConfig {
  generators: GeneratorOption[];
  defaultGenerator: string;
  embedder: { id: string; label: string; model: string } | null;
  embedderError: string | null;
  fingerprint: Fingerprint | null;
  totals: { docs: number; chunks: number; units: number };
  ollama: { reachable: boolean; url: string; models: string[] };
}

export async function loadConfig(): Promise<AppConfig> {
  let embedder: AppConfig["embedder"] = null;
  let embedderError: string | null = null;
  try {
    const instance = getEmbedder();
    embedder = { id: instance.id, label: instance.label, model: instance.model };
  } catch (error) {
    embedderError = error instanceof ProviderError ? error.message : String(error);
  }

  const [{ fingerprint }, counts, ollama] = await Promise.all([
    listDocs(),
    totals(),
    probeOllama(),
  ]);

  return {
    generators: listGenerators(),
    defaultGenerator: process.env.GENERATOR || "ollama",
    embedder,
    embedderError,
    fingerprint,
    totals: counts,
    ollama,
  };
}

export async function loadDocs(): Promise<StoredDoc[]> {
  const { docs } = await listDocs();
  return docs;
}

/**
 * A one-second reachability check. Without it the first upload is where the
 * user discovers Ollama is not running, several seconds into a file they
 * already picked.
 */
async function probeOllama(): Promise<AppConfig["ollama"]> {
  const url = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
  try {
    const response = await fetch(`${url}/api/tags`, {
      signal: AbortSignal.timeout(1000),
      cache: "no-store",
    });
    if (!response.ok) return { reachable: false, url, models: [] };
    const data = (await response.json()) as { models?: Array<{ name?: string }> };
    return {
      reachable: true,
      url,
      models: (data.models || []).map((m) => m.name || "").filter(Boolean),
    };
  } catch {
    return { reachable: false, url, models: [] };
  }
}
