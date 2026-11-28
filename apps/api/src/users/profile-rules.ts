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
 * Letters and digits from any script, plus single spaces, `.`, `_`, `-` and
 * `'` between them. Rules out control and zero-width characters, emoji and
 * symbols, so a name cannot be blank-looking or break a layout.
 */
const DISPLAY_NAME_PATTERN =
  /^[\p{L}\p{N}](?:[\p{L}\p{N}._' -]*[\p{L}\p{N}])?$/u;

/**
 * Words that would let a player pass as staff. Matched case-insensitively
 * anywhere in the name, ignoring spaces and punctuation.
 */
const RESERVED_WORDS = [
  'playle',
  'admin',
  'support',
  'moderator',
  'official',
  'system',
];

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
  if (!DISPLAY_NAME_PATTERN.test(value)) {
    return {
      ok: false,
      reason:
        "Display name may use letters, numbers, spaces and . _ - ' only, " +
        'and must start and end with a letter or number',
    };
  }
  const squashed = value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (RESERVED_WORDS.some((word) => squashed.includes(word))) {
    return {
      ok: false,
      reason: 'That display name is reserved',
    };
  }
  return { ok: true, value };
}
