/**
 * Turns an uploaded file into labelled units of text.
 *
 * A "unit" is the smallest thing worth citing: a page in a PDF, a heading
 * section in a Word file, a run of lines in a plain text file. Chunks are later
 * cut inside units and never across them, so every citation points at exactly
 * one place and never says "somewhere between page 11 and page 13".
 *
 * Note that the three formats cite differently, and this is not a shortcut:
 * a .docx has no pages at all until something renders it, so "page 4" would be
 * an invention. Headings are what that format actually has.
 */

export type DocKind = "pdf" | "docx" | "text";

export interface Unit {
  /** Citation label shown to the user, e.g. "p. 12" or "§ 7.2 Paternity leave". */
  label: string;
  text: string;
}

export interface Extracted {
  kind: DocKind;
  /** What the labels refer to — shown in the UI as "24 pages" / "31 sections". */
  unitNoun: "page" | "section" | "block";
  units: Unit[];
}

export function kindFromName(name: string): DocKind | null {
  const ext = name.toLowerCase().split(".").pop() || "";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "txt" || ext === "md" || ext === "markdown") return "text";
  return null;
}

export async function extract(name: string, bytes: Buffer): Promise<Extracted> {
  const kind = kindFromName(name);
  if (!kind) {
    throw new Error(`Unsupported file type: ${name}. Accepted: PDF, DOCX, TXT, MD.`);
  }
  if (kind === "pdf") return { kind, unitNoun: "page", units: await extractPdf(bytes) };
  if (kind === "docx") return { kind, unitNoun: "section", units: await extractDocx(bytes) };
  return { kind, unitNoun: "block", units: extractText(bytes.toString("utf8")) };
}

/* ------------------------------------------------------------------ PDF -- */

// Minimal shape of the bits of pdfjs-dist this file uses. Typing it here keeps
// the import from depending on which type entry points pdfjs ships this week.
interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
}
interface PdfPage {
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
}
interface PdfDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  destroy(): Promise<void>;
}
interface PdfjsModule {
  getDocument(options: Record<string, unknown>): { promise: Promise<PdfDocument> };
}

async function extractPdf(bytes: Buffer): Promise<Unit[]> {
  const pdfjs = (await import(
    /* webpackIgnore: true */ "pdfjs-dist/legacy/build/pdf.mjs"
  )) as unknown as PdfjsModule;

  const document = await pdfjs.getDocument({
    // A copy, because pdfjs takes ownership of the buffer it is handed and
    // Node may be reusing the underlying memory for the next upload.
    data: new Uint8Array(bytes),
    // No worker thread, no eval, no network font fetching: this runs on a
    // server, handling files from strangers.
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: false,
  }).promise;

  try {
    const units: Unit[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => (item.str || "") + (item.hasEOL ? "\n" : " "))
        .join("")
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      // Scanned pages with no text layer produce nothing. Skipping them keeps
      // empty vectors out of the index; the README says what to do instead.
      if (text.length > 0) units.push({ label: `p. ${pageNumber}`, text });
    }
    return units;
  } finally {
    await document.destroy();
  }
}

/* ----------------------------------------------------------------- DOCX -- */

async function extractDocx(bytes: Buffer): Promise<Unit[]> {
  const mammoth = await import("mammoth");
  const { value: html } = await mammoth.convertToHtml({ buffer: bytes });

  // Split on headings, so each unit is "the text under this heading".
  const parts = html.split(/<h[1-6][^>]*>/i);
  const units: Unit[] = [];

  // Anything before the first heading still belongs to the document.
  const preamble = stripTags(parts[0] || "");
  if (preamble) units.push({ label: "opening", text: preamble });

  for (let i = 1; i < parts.length; i++) {
    const closing = parts[i].match(/^([\s\S]*?)<\/h[1-6]>([\s\S]*)$/i);
    const heading = stripTags(closing ? closing[1] : "").slice(0, 70) || `section ${i}`;
    const body = stripTags(closing ? closing[2] : parts[i]);
    if (body) units.push({ label: `§ ${heading}`, text: body });
  }

  // A Word file with no headings at all is one long run of paragraphs. Fall
  // back to the plain-text splitter rather than returning a single huge unit.
  if (units.length <= 1) return extractText(stripTags(html));
  return units;
}

function stripTags(html: string): string {
  return html
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ----------------------------------------------------------- plain text -- */

const TEXT_UNIT_CHARS = 1200;

function extractText(raw: string): Unit[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const units: Unit[] = [];

  let buffer: string[] = [];
  let startLine = 1;
  let length = 0;

  const flush = (endLine: number) => {
    const text = buffer.join("\n").trim();
    if (text) {
      const label = startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`;
      units.push({ label, text });
    }
    buffer = [];
    length = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (buffer.length === 0) startLine = i + 1;
    buffer.push(line);
    length += line.length + 1;

    // Break on a blank line once the unit is big enough: paragraph boundaries
    // are better split points than a character count on its own.
    const atBlankLine = line.trim() === "";
    if (length >= TEXT_UNIT_CHARS && atBlankLine) flush(i + 1);
    // Hard stop for text with no blank lines at all (minified data, logs).
    else if (length >= TEXT_UNIT_CHARS * 3) flush(i + 1);
  }
  flush(lines.length);

  return units;
}
