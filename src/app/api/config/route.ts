import { NextResponse } from "next/server";
import { loadConfig } from "@/lib/app-config";

export const dynamic = "force-dynamic";

/** The same configuration the page renders with, for refreshes after an upload. */
export async function GET() {
  return NextResponse.json(await loadConfig());
}
