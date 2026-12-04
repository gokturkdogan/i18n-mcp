import { createHash } from "node:crypto";
import { splitLines } from "./line-diff.js";

/**
 * Source decoding without normalization (GIT_SCOPE_POLICY §7).
 * Hashes are computed over the RAW bytes. Text is decoded as strict UTF-8;
 * a UTF-8 BOM is recorded and excluded from the decoded text, so text
 * offsets are relative to the first character after the BOM.
 */

export interface DecodedSource {
  ok: true;
  text: string;
  lines: string[];
  bom: boolean;
  eol: "lf" | "crlf" | "mixed" | "none";
  finalNewline: boolean;
  sha256: string;
  byteSize: number;
}

export type DecodeResult = DecodedSource | { ok: false; reason: "BINARY" | "UNSUPPORTED_ENCODING" };

export function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function decodeSource(bytes: Buffer): DecodeResult {
  if (bytes.includes(0)) return { ok: false, reason: "BINARY" };
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes);
  } catch {
    return { ok: false, reason: "UNSUPPORTED_ENCODING" };
  }
  const lines = splitLines(text);
  let lf = 0;
  let crlf = 0;
  for (const line of lines) {
    if (line.endsWith("\r\n")) crlf += 1;
    else if (line.endsWith("\n")) lf += 1;
  }
  const eol = lf === 0 && crlf === 0 ? "none" : lf > 0 && crlf > 0 ? "mixed" : crlf > 0 ? "crlf" : "lf";
  return { ok: true, text, lines, bom, eol, finalNewline: text.endsWith("\n"), sha256: sha256(bytes), byteSize: bytes.length };
}

/** UTF-16 offsets of each line start, plus the text length as the final sentinel. */
export function lineStartOffsets(lines: readonly string[]): number[] {
  const offsets = [0];
  for (const line of lines) offsets.push((offsets[offsets.length - 1] as number) + line.length);
  return offsets;
}
