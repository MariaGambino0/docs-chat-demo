/**
 * Reads a newline-delimited JSON response, one object at a time.
 *
 * Both streaming endpoints in this app — indexing progress and the answer
 * itself — speak NDJSON, and the fiddly part is the same for both: a network
 * chunk has no reason to end on a newline, so the tail of the buffer is
 * usually half an object and must wait for the next chunk.
 */
export async function readNdjson(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: Record<string, unknown>) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    // Whatever follows the last newline is incomplete: keep it for next time.
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.trim()) continue;
      onEvent(JSON.parse(line) as Record<string, unknown>);
    }
  }

  // A final object with no trailing newline.
  const rest = buffer.trim();
  if (rest) onEvent(JSON.parse(rest) as Record<string, unknown>);
}
