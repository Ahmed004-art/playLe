/**
 * Player identity rules (Phase 14.1 - ADR-031). The one place that decides
 * which avatars exist and what a display name may be, so the endpoint, its
 * tests and the docs cannot drift apart.
 */

/**
 * Preset avatars only (owner decision): no uploads, no storage. The mobile
 * app draws each key as a built-in icon and colour; the server only ever
 * stores one of these keys.
 */
export const AVATAR_PRESETS = [
  'star',
  'bolt',
  'rocket',
  'crown',
  'football',
  'fire',
  'diamond',
  'leaf',
  'moon',
  'sun',
  'music',
  'controller',
] as const;

export type AvatarPreset = (typeof AVATAR_PRESETS)[number];

export const DISPLAY_NAME_MIN = 2;
export const DISPLAY_NAME_MAX = 30;

/**
 * Letters (with their combining marks, so names in scripts such as Devanagari
 * or Arabic are accepted) and digits from any script, plus spaces, `.`, `_`,
 * `-` and `'` between them. Rules out control, format and zero-width
 * characters, emoji and symbols, so a name cannot be blank-looking or break a
 * layout.
 */
const DISPLAY_NAME_PATTERN =
  /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}._' -]*[\p{L}\p{M}\p{N}])?$/u;

/** A run of stacked combining marks ("Zalgo" text) that would break layouts. */
const STACKED_MARKS = /\p{M}{4,}/u;

/**
 * Terms that would let a player pass as staff. A name is reserved when any of
 * its words *is* one of these, case-insensitively, where words are separated
 * by spaces, dots, underscores or hyphens ("PlayLe Support", "admin.team",
 * "the_moderator"). A longer word that merely contains a term ("Supporter",
 * "Administrator", "Systematic") is not reserved.
 */
const RESERVED_WORDS: ReadonlySet<string> = new Set([
  'playle',
  'admin',
  'support',
  'moderator',
  'official',
  'system',
]);

/** The words of a name, for the reserved-term check. */
function wordsOf(value: string): string[] {
  // NFKC folds look-alike forms (e.g. full-width "ａｄｍｉｎ") to plain letters.
  return value
    .normalize('NFKC')
    .toLowerCase()
    .split(/[\s._-]+/u)
    .filter((w) => w !== '');
}

export type DisplayNameCheck =
  { ok: true; value: string | null } | { ok: false; reason: string };

/**
 * Normalises and checks a requested display name. `null` or a blank string
 * clears it (the username is shown instead). Whitespace runs collapse to one
 * space and the ends are trimmed before checking.
 */
export function checkDisplayName(input: string | null): DisplayNameCheck {
  if (input === null) return { ok: true, value: null };
  const value = input.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (value === '') return { ok: true, value: null };

  const length = [...value].length;
  if (length < DISPLAY_NAME_MIN || length > DISPLAY_NAME_MAX) {
    return {
      ok: false,
      reason: `Display name must be ${DISPLAY_NAME_MIN} to ${DISPLAY_NAME_MAX} characters`,
    };
  }
  if (!DISPLAY_NAME_PATTERN.test(value) || STACKED_MARKS.test(value)) {
    return {
      ok: false,
      reason:
        "Display name may use letters, numbers, spaces and . _ - ' only, " +
        'and must start and end with a letter or number',
    };
  }
  if (wordsOf(value).some((word) => RESERVED_WORDS.has(word))) {
    return {
      ok: false,
      reason: 'That display name is reserved',
    };
  }
  return { ok: true, value };
}
