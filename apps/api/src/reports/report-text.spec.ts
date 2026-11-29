import { describe, expect, it } from 'vitest';
import { cleanReportDescription } from './report-text.js';

// Invisible characters, spelled by code point so the source stays readable.
const RLO = String.fromCodePoint(0x202e); // right-to-left override
const PDF = String.fromCodePoint(0x202c); // pop directional formatting
const LRI = String.fromCodePoint(0x2066); // left-to-right isolate
const PDI = String.fromCodePoint(0x2069); // pop directional isolate

describe('cleanReportDescription (Phase 14.5)', () => {
  it('trims and keeps ordinary text as written', () => {
    expect(cleanReportDescription('  He kept stalling.  ')).toBe(
      'He kept stalling.',
    );
  });

  it('removes control characters but keeps single line breaks', () => {
    expect(cleanReportDescription('a\u0000b\u0007c\u007f\u0085d\ne')).toBe(
      'abcd\ne',
    );
  });

  it('removes bidi overrides and isolates', () => {
    expect(cleanReportDescription(`${RLO}abc${PDF} ${LRI}x${PDI}`)).toBe(
      'abc x',
    );
  });

  it('normalises line breaks and limits blank lines to one', () => {
    expect(cleanReportDescription('a\r\nb\rc\n\n\n\nd')).toBe('a\nb\nc\n\nd');
  });

  it('collapses runs of spaces and tabs inside a line', () => {
    expect(cleanReportDescription('a \t  b\t\tc')).toBe('a b c');
  });

  it('normalises to NFC', () => {
    expect(cleanReportDescription('é')).toBe('é');
  });

  it('turns an empty or whitespace-only description into null', () => {
    expect(cleanReportDescription('')).toBeNull();
    expect(cleanReportDescription(' \n\t\u0000 ')).toBeNull();
  });

  it('leaves non-strings to validation', () => {
    expect(cleanReportDescription(42)).toBe(42);
    expect(cleanReportDescription(undefined)).toBeUndefined();
  });

  it('keeps markup as plain text (rendered escaped, never interpreted)', () => {
    expect(cleanReportDescription('<b>hi</b>')).toBe('<b>hi</b>');
  });
});
