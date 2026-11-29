/**
 * Phase 14.5 (ADR-035): server-side cleaning of a report's free-text
 * description, applied before validation and storage.
 *
 * - Unicode NFC normalisation, so the same text is stored the same way.
 * - Line breaks normalised to `\n`, and at most two in a row.
 * - Every other control character removed (C0, DEL, C1), as are the
 *   bidirectional override and isolate characters, which could make the text
 *   read differently in the admin screen than it was written.
 * - Spaces and tabs inside a line collapsed to a single space; the result
 *   trimmed. Nothing left means no description (`null`).
 *
 * Plain text only: the admin app renders it as text (React escapes it), so
 * no HTML is interpreted anywhere.
 */
export const MAX_REPORT_DESCRIPTION = 500;

// Control characters other than \n, plus DEL and the C1 range.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g;
// Bidi embeddings/overrides (U+202A-U+202E) and isolates (U+2066-U+2069).
// Built from an escaped string so the source never contains the invisible
// characters themselves (a regex literal's escapes get rewritten by tooling).
const BIDI = new RegExp('[\\u202A-\\u202E\\u2066-\\u2069]', 'g');

export function cleanReportDescription(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const cleaned = value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(CONTROL, '')
    .replace(BIDI, '')
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned.length === 0 ? null : cleaned;
}
