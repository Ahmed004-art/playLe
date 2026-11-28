import { Module } from '@nestjs/common';
import { GamesService } from './games.service.js';
import { GamesController } from './games.controller.js';
import { GameRegistry } from './game-registry.service.js';
import { GAME_MODULES } from './contracts/game-module.interface.js';
import { TicTacToeModule } from './tic-tac-toe/tic-tac-toe.module-impl.js';
import { CheckersModule } from './checkers/checkers.module-impl.js';
import { DiceModule } from './dice/dice.module-impl.js';
import { CryptoDiceRng, DICE_RNG } from './dice/dice-rng.js';
import { PenaltyShootoutModule } from './penalty-shootout/penalty-shootout.module-impl.js';
import { IceHockeyModule } from './ice-hockey/ice-hockey.module-impl.js';
import { FindTheMarbleModule } from './find-the-marble/find-the-marble.module-impl.js';
import { AuthModule } from '../auth/auth.module.js';

/**
 * Registering a future game means adding it to this `useFactory` array —
 * no change to `GameRegistry`, `MatchesService`, or any other generic
 * platform code. See docs/decisions/ADR-015-game-module-architecture.md.
 */
@Module({
  imports: [AuthModule],
  controllers: [GamesController],
  providers: [
    GamesService,
    TicTacToeModule,
    CheckersModule,
    { provide: DICE_RNG, useClass: CryptoDiceRng },
    DiceModule,
    PenaltyShootoutModule,
    IceHockeyModule,
    FindTheMarbleModule,
    {
      provide: GAME_MODULES,
      inject: [
        TicTacToeModule,
        CheckersModule,
        DiceModule,
        PenaltyShootoutModule,
        IceHockeyModule,
        FindTheMarbleModule,
      ],
      useFactory: (
        ticTacToe: TicTacToeModule,
        checkers: CheckersModule,
        dice: DiceModule,
        penaltyShootout: PenaltyShootoutModule,
        iceHockey: IceHockeyModule,
        findTheMarble: FindTheMarbleModule,
      ) => [
        ticTacToe,
        checkers,
        dice,
        penaltyShootout,
        iceHockey,
        findTheMarble,
      ],
    },
    GameRegistry,
  ],
  exports: [GamesService, GameRegistry],
})
export class GamesModule {}
