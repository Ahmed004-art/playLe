import { describe, expect, it } from 'vitest';
import { AVATAR_PRESETS, checkDisplayName } from './profile-rules.js';

describe('checkDisplayName', () => {
  it.each([
    ['Ada Lovelace', 'Ada Lovelace'],
    ['  Ada   Lovelace  ', 'Ada Lovelace'],
    ["Mariama O'Neil", "Mariama O'Neil"],
    ['kai_2-0.x', 'kai_2-0.x'],
    ['Fátimá', 'Fátimá'],
    ['Яна', 'Яна'],
    ['李明', '李明'],
    ['ab', 'ab'],
    ['x'.repeat(30), 'x'.repeat(30)],
  ])('accepts %j as %j', (input, expected) => {
    expect(checkDisplayName(input)).toEqual({ ok: true, value: expected });
  });

  it('treats null and blank as clearing the name', () => {
    expect(checkDisplayName(null)).toEqual({ ok: true, value: null });
    expect(checkDisplayName('')).toEqual({ ok: true, value: null });
    expect(checkDisplayName('   \t ')).toEqual({ ok: true, value: null });
  });

  it.each([
    ['a', 'length'],
    ['x'.repeat(31), 'length'],
    ['-dash', 'pattern'],
    ['dash-', 'pattern'],
    ['name\u0000', 'pattern'],
    ['zero​width', 'pattern'],
    ['hi 😀', 'pattern'],
    ['<script>', 'pattern'],
    ['a@b', 'pattern'],
  ])('rejects %j (%s)', (input) => {
    const result = checkDisplayName(input);
    expect(result.ok).toBe(false);
  });

  describe('reserved terms, as whole words', () => {
    it.each([
      // Each term on its own, in any case.
      'PlayLe',
      'ADMIN',
      'Support',
      'moderator',
      'Official',
      'SYSTEM',
      // As a word among others, separated by a space, dot, underscore or
      // hyphen.
      'playle team',
      'The Admin 1',
      'admin.team',
      'PlayLe_Support',
      'my-system',
      'Ama.Official',
      'team_moderator_2',
      'Kofi - Support',
      // Look-alike full-width letters fold to the same word.
      '\uff41\uff44\uff4d\uff49\uff4e',
    ])('rejects %j', (input) => {
      expect(checkDisplayName(input)).toEqual({
        ok: false,
        reason: 'That display name is reserved',
      });
    });

    it.each([
      'Supporter',
      'Supportive Fan',
      'Administrator',
      'Systematic',
      'Officially Ama',
      'Moderators',
      'PlayLeFan',
      'Ecosystem',
      // Letters spaced out are single letters, not the word.
      'a.d.m.i.n',
      // An apostrophe is part of the word.
      "Admin's Friend",
    ])('accepts %j, which only contains a reserved term', (input) => {
      expect(checkDisplayName(input)).toEqual({ ok: true, value: input });
    });
  });

  it('accepts names in scripts that use combining marks', () => {
    for (const name of [
      '\u092a\u094d\u0930\u093f\u092f\u093e', // Devanagari "Priya"
      '\u0645\u064f\u062d\u064e\u0645\u064e\u0651\u062f', // Arabic with vowel marks
      '\u0e2a\u0e21\u0e43\u0e08', // Thai
    ]) {
      expect(checkDisplayName(name).ok).toBe(true);
    }
  });

  it('rejects stacked combining marks and a leading mark', () => {
    // "q" has no precomposed accented forms, so all five marks stay stacked.
    expect(checkDisplayName('q\u0301\u0302\u0303\u0304\u0305algo').ok).toBe(
      false,
    );
    expect(checkDisplayName('\u0301Ama').ok).toBe(false);
  });

  it('counts characters, not bytes, for the length limit', () => {
    expect(checkDisplayName('é'.repeat(30)).ok).toBe(true);
    expect(checkDisplayName('李'.repeat(31)).ok).toBe(false);
  });
});

describe('AVATAR_PRESETS', () => {
  it('is a fixed list of distinct, simple keys', () => {
    expect(AVATAR_PRESETS.length).toBe(12);
    expect(new Set(AVATAR_PRESETS).size).toBe(AVATAR_PRESETS.length);
    for (const key of AVATAR_PRESETS) expect(key).toMatch(/^[a-z]+$/);
  });
});
