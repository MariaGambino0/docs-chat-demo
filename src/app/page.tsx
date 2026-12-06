import { loadConfig, loadDocs } from "@/lib/app-config";
import DocsChat from "./_components/docs-chat";

// Which models have keys, and whether Ollama is up, is true at request time —
// not at build time. Without this the page would be prerendered once and then
// cheerfully report a model server that has since stopped.
export const dynamic = "force-dynamic";

/**
 * A Server Component that reads the configuration and hands it to the one
 * Client Component below it.
 *
 * Doing it here rather than from a useEffect in the browser is not a
 * micro-optimisation. It means the first paint is already correct — no flash of
 * an empty document list, no second round trip — and it keeps the client from
 * calling setState during an effect just to learn things the server already
 * knew. (That pattern is what `react-hooks/set-state-in-effect` exists to
 * catch.)
 */
export default async function Page() {
  const [config, docs] = await Promise.all([loadConfig(), loadDocs()]);
  return <DocsChat initialConfig={config} initialDocs={docs} />;
}
