import {
  QUICK_CHAT_CATEGORIES,
  QUICK_CHAT_ID_PATTERN,
  QUICK_CHAT_MESSAGES,
  lookupQuickChat,
} from './quick-chat-catalog.js';

describe('quick-chat catalog (ADR-036)', () => {
  it('has unique ids in the format the database CHECK allows', () => {
    const ids = QUICK_CHAT_MESSAGES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(QUICK_CHAT_ID_PATTERN);
  });

  it('covers every category, with short non-empty texts', () => {
    expect(new Set(QUICK_CHAT_MESSAGES.map((m) => m.category))).toEqual(
      new Set(QUICK_CHAT_CATEGORIES),
    );
    for (const m of QUICK_CHAT_MESSAGES) {
      expect(m.text.trim()).toBe(m.text);
      expect(m.text.length).toBeGreaterThan(0);
      expect(m.text.length).toBeLessThanOrEqual(24);
    }
  });

  it('cannot be changed at runtime', () => {
    expect(Object.isFrozen(QUICK_CHAT_MESSAGES)).toBe(true);
  });

  it('looks up approved ids only', () => {
    expect(lookupQuickChat('good_luck')?.text).toBe('Good luck!');
    for (const id of [
      'unknown',
      'constructor',
      '__proto__',
      'toString',
      'hasOwnProperty',
      'GOOD_LUCK',
      ' good_luck',
      '',
    ]) {
      expect(lookupQuickChat(id)).toBeUndefined();
    }
  });
});
