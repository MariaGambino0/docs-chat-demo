import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DocKind } from "./extract";

/**
 * The index: documents, their chunks, and one vector per chunk, in a JSON file
 * under /data.
 *
 * This is a deliberate choice, not a placeholder. Up to a few thousand chunks a
 * brute-force scan in memory takes single-digit milliseconds — far less than
 * the embedding call that precedes it — so a vector database here would be
 * infrastructure to install, run and back up in exchange for nothing
 * measurable. Past that size it stops being true: swap this file for pgvector
 * or Qdrant, keep the exported functions, and nothing else in the app changes.
 */

export interface StoredDoc {
  id: string;
  name: string;
  kind: DocKind;
  /** "page" | "section" | "block" — what this document's citations refer to. */
  unitNoun: string;
  bytes: number;
  unitCount: number;
  chunkCount: number;
  addedAt: string;
}

export interface StoredChunk {
  id: string;
  docId: string;
  label: string;
  text: string;
  vector: number[];
}

export interface Fingerprint {
  embedderId: string;
  model: string;
  dim: number;
}

interface StoreFile {
  /**
   * Which embedder produced the vectors in this file.
   *
   * Vectors from two models are not comparable — different dimensions, and even
   * at equal size, different meaning per axis. Mixing them does not throw; it
   * silently returns nonsense. So the fingerprint is checked on every write and
   * every search, and a mismatch is a loud error telling the user to re-index.
   */
  fingerprint: Fingerprint | null;
  docs: StoredDoc[];
  chunks: StoredChunk[];
}

const EMPTY: StoreFile = { fingerprint: null, docs: [], chunks: [] };

const DATA_DIR = path.join(process.cwd(), "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");

let cache: StoreFile | null = null;
/** Serialises writes. The dev server is one process, but it is not one request. */
let queue: Promise<unknown> = Promise.resolve();

async function load(): Promise<StoreFile> {
  if (cache) return cache;
  try {
    const raw = await fs.readFile(STORE_PATH, "utf8");
    cache = JSON.parse(raw) as StoreFile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    cache = { ...EMPTY };
  }
  return cache;
}

async function save(next: StoreFile): Promise<void> {
  cache = next;
  await fs.mkdir(DATA_DIR, { recursive: true });
  // Write to a temporary file and rename, so an interrupted write cannot leave
  // a half-written index behind: rename is atomic on the same filesystem.
  const temporary = `${STORE_PATH}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(next), "utf8");
  await fs.rename(temporary, STORE_PATH);
}

function serialise<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work, work);
  queue = result.catch(() => undefined);
  return result;
}

export class IndexMismatchError extends Error {
  constructor(readonly stored: Fingerprint, readonly current: Fingerprint) {
    super(
      `The index was built with ${stored.embedderId}/${stored.model} ` +
        `(${stored.dim} dimensions) but the app is now configured for ` +
        `${current.embedderId}/${current.model} (${current.dim}). ` +
        `Those vectors are not comparable.`,
    );
    this.name = "IndexMismatchError";
  }
}

export async function listDocs(): Promise<{ docs: StoredDoc[]; fingerprint: Fingerprint | null }> {
  const store = await load();
  return { docs: store.docs, fingerprint: store.fingerprint };
}

export async function totals(): Promise<{ docs: number; chunks: number; units: number }> {
  const store = await load();
  return {
    docs: store.docs.length,
    chunks: store.chunks.length,
    units: store.docs.reduce((sum, doc) => sum + doc.unitCount, 0),
  };
}

export async function addDocument(
  doc: Omit<StoredDoc, "id" | "addedAt" | "chunkCount">,
  chunks: Array<{ label: string; text: string; vector: number[] }>,
  fingerprint: Fingerprint,
): Promise<StoredDoc> {
  return serialise(async () => {
    const store = await load();

    if (store.fingerprint && !sameFingerprint(store.fingerprint, fingerprint)) {
      throw new IndexMismatchError(store.fingerprint, fingerprint);
    }

    const stored: StoredDoc = {
      ...doc,
      id: randomUUID(),
      addedAt: new Date().toISOString(),
      chunkCount: chunks.length,
    };

    await save({
      fingerprint,
      docs: [...store.docs, stored],
      chunks: [
        ...store.chunks,
        ...chunks.map((chunk) => ({ ...chunk, id: randomUUID(), docId: stored.id })),
      ],
    });

    return stored;
  });
}

export async function removeDocument(id: string): Promise<boolean> {
  return serialise(async () => {
    const store = await load();
    if (!store.docs.some((doc) => doc.id === id)) return false;

    const docs = store.docs.filter((doc) => doc.id !== id);
    const chunks = store.chunks.filter((chunk) => chunk.docId !== id);
    // With no documents left, drop the fingerprint too: an empty index has no
    // vectors to be incompatible with, so the embedder is free to change.
    await save({ fingerprint: docs.length ? store.fingerprint : null, docs, chunks });
    return true;
  });
}

export interface Hit {
  chunk: StoredChunk;
  doc: StoredDoc;
  score: number;
}

export async function search(
  vector: number[],
  topK: number,
  fingerprint: Fingerprint,
): Promise<Hit[]> {
  const store = await load();
  if (store.chunks.length === 0) return [];
  if (store.fingerprint && !sameFingerprint(store.fingerprint, fingerprint)) {
    throw new IndexMismatchError(store.fingerprint, fingerprint);
  }

  const byId = new Map(store.docs.map((doc) => [doc.id, doc]));
  const queryNorm = norm(vector);
  if (queryNorm === 0) return [];

  const scored: Hit[] = [];
  for (const chunk of store.chunks) {
    const doc = byId.get(chunk.docId);
    if (!doc) continue;
    const chunkNorm = norm(chunk.vector);
    if (chunkNorm === 0) continue;
    scored.push({ chunk, doc, score: dot(vector, chunk.vector) / (queryNorm * chunkNorm) });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

function sameFingerprint(a: Fingerprint, b: Fingerprint): boolean {
  return a.embedderId === b.embedderId && a.model === b.model && a.dim === b.dim;
}

function dot(a: number[], b: number[]): number {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) sum += a[i] * b[i];
  return sum;
}

function norm(a: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * a[i];
  return Math.sqrt(sum);
}
