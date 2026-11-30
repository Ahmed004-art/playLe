/**
 * Phase 14.6 (ADR-036): the server-approved quick-chat catalog.
 *
 * Players can only send one of these messages, by id. Clients never send
 * text, and only `messageKey` (the id) is ever stored; the text is looked up
 * here whenever a message is delivered or read. Changing a message's text
 * therefore changes it everywhere, including history. Removing an entry hides
 * old messages that used it (see `lookupQuickChat`).
 *
 * Ids must match `QUICK_CHAT_ID_PATTERN`, which the database's
 * `match_chat_messages_key_format` CHECK enforces too.
 */

export const QUICK_CHAT_CATEGORIES = [
  'FRIENDLY',
  'COMPETITIVE',
  'NEUTRAL',
  'REACTION',
] as const;
export type QuickChatCategory = (typeof QUICK_CHAT_CATEGORIES)[number];

export interface QuickChatMessage {
  id: string;
  category: QuickChatCategory;
  text: string;
}

/** The same format as the database CHECK `match_chat_messages_key_format`. */
export const QUICK_CHAT_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const QUICK_CHAT_MESSAGES: readonly QuickChatMessage[] = Object.freeze([
  { id: 'hello', category: 'FRIENDLY', text: 'Hello!' },
  { id: 'good_luck', category: 'FRIENDLY', text: 'Good luck!' },
  { id: 'have_fun', category: 'FRIENDLY', text: 'Have fun!' },
  { id: 'good_game', category: 'FRIENDLY', text: 'Good game!' },
  { id: 'thanks', category: 'FRIENDLY', text: 'Thanks!' },

  { id: 'bring_it_on', category: 'COMPETITIVE', text: 'Bring it on!' },
  { id: 'watch_this', category: 'COMPETITIVE', text: 'Watch this!' },
  { id: 'not_over_yet', category: 'COMPETITIVE', text: "It's not over yet!" },
  { id: 'my_game_now', category: 'COMPETITIVE', text: "I'm on a roll!" },

  { id: 'your_turn', category: 'NEUTRAL', text: 'Your turn.' },
  { id: 'thinking', category: 'NEUTRAL', text: 'Let me think...' },
  { id: 'one_moment', category: 'NEUTRAL', text: 'One moment, please.' },
  { id: 'ok', category: 'NEUTRAL', text: 'OK' },

  { id: 'nice_move', category: 'REACTION', text: 'Nice move!' },
  { id: 'wow', category: 'REACTION', text: 'Wow!' },
  { id: 'oops', category: 'REACTION', text: 'Oops!' },
  { id: 'so_close', category: 'REACTION', text: 'So close!' },
  { id: 'well_played', category: 'REACTION', text: 'Well played!' },
] satisfies QuickChatMessage[]);

const BY_ID: ReadonlyMap<string, QuickChatMessage> = new Map(
  QUICK_CHAT_MESSAGES.map((m) => [m.id, m]),
);

/** The catalog entry for `id`, or `undefined` if it is not an approved message. */
export function lookupQuickChat(id: string): QuickChatMessage | undefined {
  // `Map.get`, not an object index, so ids such as `__proto__` or
  // `constructor` can never resolve to anything.
  return BY_ID.get(id);
}
