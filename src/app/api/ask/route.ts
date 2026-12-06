import { NextResponse } from "next/server";
import { ProviderError } from "@/lib/llm/types";
import { prepare, run } from "@/lib/rag";
import { IndexMismatchError } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Answers a question, streaming the answer as newline-delimited JSON.
 *
 * Retrieval happens *before* the response starts, so anything that can be
 * blamed on configuration — no API key, Ollama not running, an index built by a
 * different embedder — still comes back as a real HTTP status. Once the first
 * byte of the stream is out, the status is 200 for good, and the only way left
 * to report trouble is an error event.
 */
export async function POST(request: Request) {
  let body: { question?: unknown; generator?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body." }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) {
    return NextResponse.json({ error: "A question is required." }, { status: 400 });
  }
  if (question.length > 1000) {
    return NextResponse.json({ error: "That question is too long." }, { status: 400 });
  }

  const generator = typeof body.generator === "string" ? body.generator : undefined;

  let prepared;
  try {
    prepared = await prepare(question, generator);
  } catch (error) {
    if (error instanceof IndexMismatchError) {
      return NextResponse.json(
        {
          error: error.message,
          hint: "Delete the documents and upload them again, or restore the previous embedder in .env.local.",
        },
        { status: 409 },
      );
    }
    if (error instanceof ProviderError) {
      // 502: the app is fine, the model vendor is not. Worth distinguishing —
      // it is the difference between "my code is broken" and "ollama is not
      // running", and the UI shows the hint that says which.
      return NextResponse.json({ error: error.message, hint: error.hint }, { status: 502 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of run(prepared)) {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        }
      } catch (error) {
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({
              type: "error",
              message: error instanceof Error ? error.message : String(error),
            })}\n`,
          ),
        );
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
