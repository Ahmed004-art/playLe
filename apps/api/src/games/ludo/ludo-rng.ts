import { randomInt } from 'node:crypto';
import { DIE_FACES } from './ludo.types.js';

/** DI token for the injectable Ludo random source. */
export const LUDO_RNG = Symbol('LUDO_RNG');

/**
 * The only source of randomness `LudoModule` uses. Injectable so tests can
 * supply a scripted, deterministic sequence; the production binding is
 * [CryptoLudoRng].
 */
export interface LudoRng {
  /** One fair die roll: an integer in `1..6`, inclusive. */
  rollDie(): number;
  /** The index of the first player: an integer in `0..playerCount - 1`. */
  pickFirstPlayer(playerCount: number): number;
}

/**
 * Production RNG: `crypto.randomInt` draws from the operating system's CSPRNG
 * with rejection sampling, so every outcome is uniformly likely. Server-side
 * only - a client never supplies or influences a roll (ADR-025, ADR-030).
 */
export class CryptoLudoRng implements LudoRng {
  rollDie(): number {
    return randomInt(1, DIE_FACES + 1);
  }

  pickFirstPlayer(playerCount: number): number {
    return randomInt(0, playerCount);
  }
}
