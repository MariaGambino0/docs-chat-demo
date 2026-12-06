import { NextResponse } from "next/server";
import { chunkUnits } from "@/lib/chunk";
import { extract, kindFromName } from "@/lib/extract";
import { getEmbedder } from "@/lib/llm";
import { ProviderError } from "@/lib/llm/types";
import { addDocument, IndexMismatchError, listDocs, removeDocument } from "@/lib/store";

export const dynamic = "force-dynamic";

const MAX_BYTES = 25 * 1024 * 1024;
/** Embedding is the slow part. Batching keeps the HTTP round trips down. */
const EMBED_BATCH = 24;

export async function GET() {
  const { docs, fingerprint } = await listDocs();
  return NextResponse.json({ docs, fingerprint });
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const removed = await removeDocument(id);
  if (!removed) return NextResponse.json({ error: "No such document." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

/**
 * Ingests one file and streams its progress as newline-delimited JSON.
 *
 * Indexing a 140-page PDF is tens of seconds of embedding calls. A plain
 * request/response would leave the browser with a spinner and no way to tell a
 * slow file from a hung one, so each batch reports as it completes.
 */
export async function POST(request: Request) {
  let file: File;
  try {
    const form = await request.formData();
    const candidate = form.get("file");
    if (!(candidate instanceof File)) {
      return NextResponse.json({ error: "No file in the request." }, { status: 400 });
    }
    file = candidate;
  } catch {
    return NextResponse.json({ error: "Malformed upload." }, { status: 400 });
  }

  if (!kindFromName(file.name)) {
    return NextResponse.json(
      { error: `Unsupported file type: ${file.name}`, hint: "Accepted: PDF, DOCX, TXT, MD." },
      { status: 415 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: `${file.name} is ${(file.size / 1024 / 1024).toFixed(1)} MB.`, hint: "The limit is 25 MB." },
      { status: 413 },
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      try {
        send({ type: "phase", phase: "reading" });
        const bytes = Buffer.from(await file.arrayBuffer());

        send({ type: "phase", phase: "extracting" });
        const extracted = await extract(file.name, bytes);
        if (extracted.units.length === 0) {
          throw new ProviderError(
            `No text could be read from ${file.name}.`,
            "If it is a scanned PDF, it needs OCR first — there is no text layer to extract.",
          );
        }

        const chunks = chunkUnits(extracted.units);
        send({
          type: "phase",
          phase: "embedding",
          units: extracted.units.length,
          unitNoun: extracted.unitNoun,
          chunks: chunks.length,
        });

        const embedder = getEmbedder();
        const vectors: number[][] = [];
        for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
          const batch = chunks.slice(i, i + EMBED_BATCH);
          const embedded = await embedder.embed(batch.map((chunk) => chunk.text));
          vectors.push(...embedded);
          send({ type: "progress", done: vectors.length, total: chunks.length });
        }

        if (vectors.length !== chunks.length || vectors[0].length === 0) {
          throw new ProviderError("The embedder returned no usable vectors.");
        }

        send({ type: "phase", phase: "saving" });
        const doc = await addDocument(
          {
            name: file.name,
            kind: extracted.kind,
            unitNoun: extracted.unitNoun,
            bytes: file.size,
            unitCount: extracted.units.length,
          },
          chunks.map((chunk, i) => ({ ...chunk, vector: vectors[i] })),
          { embedderId: embedder.id, model: embedder.model, dim: vectors[0].length },
        );

        send({ type: "done", doc });
      } catch (error) {
        send({ type: "error", ...describe(error) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      // Without this, a proxy that buffers the response defeats the point of
      // streaming it in the first place.
      "X-Accel-Buffering": "no",
    },
  });
}

function describe(error: unknown): { message: string; hint?: string } {
  if (error instanceof IndexMismatchError) {
    return {
      message: error.message,
      hint: "Delete the existing documents and upload them again, or put the previous embedder back in .env.local.",
    };
  }
  if (error instanceof ProviderError) {
    return { message: error.message, hint: error.hint };
  }
  return { message: error instanceof Error ? error.message : String(error) };
}
