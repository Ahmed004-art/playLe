import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateReportDto } from './dto/report.dto.js';
import { codePointLength, MAX_REPORT_DESCRIPTION } from './report-text.js';

/**
 * Review M1: the description limit is counted in Unicode code points, the
 * unit of PostgreSQL's `char_length()` in the CHECK constraint, so text the
 * API accepts can never break the CHECK. Characters are spelled by code
 * point so the source stays readable.
 */
const HEART = String.fromCodePoint(0x2764); // ❤, one code point
const VS16 = String.fromCodePoint(0xfe0f); // variation selector-16
const HEART_EMOJI = HEART + VS16; // "heart+VS16": two code points
const GRIN = String.fromCodePoint(0x1f600); // 😀: one code point, two UTF-16 units
const ZWJ = String.fromCodePoint(0x200d);
const MAN = String.fromCodePoint(0x1f468);
const WOMAN = String.fromCodePoint(0x1f469);
const GIRL = String.fromCodePoint(0x1f467);
const FAMILY = [MAN, WOMAN, GIRL].join(ZWJ); // one glyph, five code points

async function descriptionErrors(description: string): Promise<string[]> {
  const dto = plainToInstance(CreateReportDto, {
    reportedUserId: '11111111-1111-4111-8111-111111111111',
    reason: 'OTHER',
    description,
  });
  const errors = await validate(dto);
  return errors
    .filter((e) => e.property === 'description')
    .flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('codePointLength (review M1)', () => {
  it('counts what PostgreSQL char_length() counts', () => {
    expect(codePointLength('abc')).toBe(3);
    expect(codePointLength(HEART_EMOJI)).toBe(2); // not 1 (class-validator)
    expect(codePointLength(GRIN)).toBe(1); // not 2 (String.length)
    expect(codePointLength(FAMILY)).toBe(5); // not 1 (one glyph)
    expect(codePointLength('')).toBe(0);
  });
});

describe('CreateReportDto description length (review M1)', () => {
  it('accepts exactly 500 code points of plain text, rejects 501', async () => {
    expect(await descriptionErrors('a'.repeat(500))).toEqual([]);
    expect(await descriptionErrors('a'.repeat(501))).toEqual([
      `description must be at most ${MAX_REPORT_DESCRIPTION} characters`,
    ]);
  });

  it('counts an emoji with a variation selector as two characters', async () => {
    // 250 x "heart+VS16" = 500 code points: the most the database stores.
    expect(await descriptionErrors(HEART_EMOJI.repeat(250))).toEqual([]);
    // 250 x "heart+VS16" + "a" = 501: rejected with a 400 (was: passed, then a 500).
    expect(
      (await descriptionErrors(HEART_EMOJI.repeat(250) + 'a')).length,
    ).toBe(1);
    // 300 x "heart+VS16" = 600 code points but only 300 by class-validator's count.
    expect((await descriptionErrors(HEART_EMOJI.repeat(300))).length).toBe(1);
  });

  it('counts an astral emoji as one character, not two UTF-16 units', async () => {
    expect(await descriptionErrors(GRIN.repeat(500))).toEqual([]); // 1000 units
    expect((await descriptionErrors(GRIN.repeat(501))).length).toBe(1);
  });

  it('counts every code point of a joined emoji sequence', async () => {
    // 100 families = 100 glyphs but 500 code points.
    expect(await descriptionErrors(FAMILY.repeat(100))).toEqual([]);
    expect((await descriptionErrors(FAMILY.repeat(100) + 'a')).length).toBe(1);
  });

  it('measures after cleaning: surrounding whitespace does not count', async () => {
    expect(await descriptionErrors(`   ${'a'.repeat(500)}   \n\n\n`)).toEqual(
      [],
    );
  });

  it('measures after NFC: a decomposed accent counts once composed', async () => {
    // "e" + combining acute = 2 code points, NFC "é" = 1.
    const decomposed = ('e' + String.fromCodePoint(0x301)).repeat(500);
    expect(codePointLength(decomposed)).toBe(1000);
    expect(await descriptionErrors(decomposed)).toEqual([]);
  });
});
