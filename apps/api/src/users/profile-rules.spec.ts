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

  it.each([
    'PlayLe',
    'playle team',
    'Admin',
    'The Admin 1',
    'a.d.m.i.n',
    'Support Desk',
    'moderator',
    'Official Bot',
    'SYSTEM',
  ])('rejects the staff-like name %j as reserved', (input) => {
    expect(checkDisplayName(input)).toEqual({
      ok: false,
      reason: 'That display name is reserved',
    });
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
