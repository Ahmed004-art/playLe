/**
 * Scoring shared by games in which two players take alternating attempts
 * (`playerOrder[0]` first): Penalty Shootout (ADR-027), Ice Hockey (ADR-028)
 * and Find the Marble (ADR-029).
 *
 * - Regulation: `regulationEach` attempts per player. The match ends as soon
 *   as one side cannot be caught with the attempts the other has left.
 * - Then extra pairs (sudden death / overtime), each decided only once both
 *   players have had their attempt, at most `maxExtraPairs`; still level after
 *   that is a draw.
 */
export interface AlternatingAttemptsRules {
  regulationEach: number;
  maxExtraPairs: number;
}

export interface AttemptsOutcome {
  winnerUserId: string | null;
  isDraw: boolean;
}

export function alternatingAttemptsOutcome(
  rules: AlternatingAttemptsRules,
  playerOrder: [string, string],
  attemptsTaken: number,
  goals: [number, number],
): AttemptsOutcome {
  const regulation = rules.regulationEach * 2;
  if (attemptsTaken <= regulation) {
    const takenBy = [
      Math.ceil(attemptsTaken / 2),
      Math.floor(attemptsTaken / 2),
    ];
    const left = takenBy.map((taken) => rules.regulationEach - taken);
    if (goals[0] > goals[1] + left[1]) {
      return { winnerUserId: playerOrder[0], isDraw: false };
    }
    if (goals[1] > goals[0] + left[0]) {
      return { winnerUserId: playerOrder[1], isDraw: false };
    }
    return { winnerUserId: null, isDraw: false };
  }

  // Extra pairs: decided only once a pair is complete.
  if (attemptsTaken % 2 !== 0) return { winnerUserId: null, isDraw: false };
  if (goals[0] !== goals[1]) {
    return {
      winnerUserId: goals[0] > goals[1] ? playerOrder[0] : playerOrder[1],
      isDraw: false,
    };
  }
  return {
    winnerUserId: null,
    isDraw: attemptsTaken >= regulation + rules.maxExtraPairs * 2,
  };
}
