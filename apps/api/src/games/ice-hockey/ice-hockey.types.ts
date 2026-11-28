/**
 * Ice Hockey - approved rules (owner decisions, see
 * docs/decisions/ADR-028-ice-hockey-game-module.md):
 * - a turn-based attack/defend duel; players alternate attacks,
 *   `playerOrder[0]` first;
 * - each attack: the defender secretly positions the goalie (1-4, covering
 *   lanes n and n+1), then the attacker shoots into one of 5 lanes; a goal
 *   unless the shot lane is covered;
 * - three periods of 4 attacks (2 each per period); the match ends as soon as
 *   one side cannot be caught;
 * - level after 3 periods: overtime pairs, decided after a full pair, at most
 *   3; still level is a draw;
 * - a player who does not choose in time forfeits (platform turn timer).
 */

export const LANES = 5;
export const GOALIE_POSITIONS = LANES - 1;

export const PERIODS = 3;
export const ATTACKS_PER_PERIOD = 4;
/** Attacks per player in regulation (3 periods x 2 each). */
export const REGULATION_ATTACKS_EACH = (PERIODS * ATTACKS_PER_PERIOD) / 2;
export const MAX_OVERTIME_PAIRS = 3;

/** The lanes a goalie position covers. */
export function coveredLanes(goalie: number): [number, number] {
  return [goalie, goalie + 1];
}

/** One resolved attack; both choices recorded only once it is resolved. */
export interface IceHockeyAttack {
  /** 1-based number of the attack in the match. */
  number: number;
  /** 1-based period; regulation periods are 1-3, overtime is 4. */
  period: number;
  attackerUserId: string;
  defenderUserId: string;
  lane: number;
  goalie: number;
  scored: boolean;
}

/**
 * Server-authoritative state, persisted opaquely in `Match.state`. The one
 * secret is `pendingGoalie`: the defender's choice for the attack in progress,
 * shown only to that defender (`viewStateFor`).
 */
export interface IceHockeyState {
  playerOrder: [string, string];
  attacks: IceHockeyAttack[];
  pendingGoalie: number | null;
  goals: [number, number];
  winnerUserId: string | null;
  isDraw: boolean;
}

/** The attacker's move. */
export interface IceHockeyShot {
  lane: number;
}

/** The defender's move. */
export interface IceHockeyGoalie {
  goalie: number;
}

export type IceHockeyMove = IceHockeyShot | IceHockeyGoalie;

/** What a player (or the room) is shown. */
export interface IceHockeyView extends Omit<IceHockeyState, 'pendingGoalie'> {
  attackerUserId: string | null;
  defenderUserId: string | null;
  defenderHasChosen: boolean;
  /** 1-3 in regulation, 4 for overtime; the last period once finished. */
  period: number;
  inOvertime: boolean;
  pendingGoalie?: number;
}
