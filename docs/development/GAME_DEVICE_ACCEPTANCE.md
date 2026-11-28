# Game & Device Acceptance

Acceptance of the three existing games (Tic-Tac-Toe, Checkers, Dice) and the
mobile app's game journey, on `main` after Phase 13. No new game was added.

## Automated checks

| Area | How it is checked | Result |
|---|---|---|
| Game rules, turns, scoring, results | Backend e2e against PostgreSQL: `matches` (Tic-Tac-Toe, challenges), `checkers`, `dice`, `match-lifecycle` (timeouts, resign, draws), `match-stakes` (settlement) | 121/121 locally; full suite in CI |
| Multiplayer sync | Backend `realtime` e2e (Socket.IO rooms and pushes); `matchmaking` e2e needs Redis (CI only). Mobile: a server push re-renders the board, a push for another match is ignored, a tap sends the move | Passing |
| Main journey | `test/acceptance/game_journey_test.dart`: catalog → lobby → find opponent → the right game screen, for each game; staked match opens stake confirmation; unknown game handled | Passing |
| Device configurations | `test/acceptance/game_device_matrix_test.dart`: every game screen, in play (staked) and finished (settled), on 7 configurations × text scale 1.0/1.5/2.0. No layout error, board fully on screen, cells ≥ 48 px (Tic-Tac-Toe) / ≥ 32 px (Checkers), a real tap reaches the game, "Back to account" reachable. Stake confirmation and the catalog also checked on 4 configurations at 1.0 and 2.0 | 154 new tests passing |
| Regressions | Whole mobile suite, backend unit + e2e, admin | Mobile 671/671 locally; all in CI |

Configurations (logical pixels): 320×568, 360×640, 390×844, 430×932 phones;
844×390 phone landscape; 768×1024 and 1024×768 tablet.

## Defects found and fixed

1. **Tic-Tac-Toe and Checkers screens overflowed** at the bottom on small
   phones, in landscape and at large text sizes - mostly once a match finished
   and the result/settlement banner appeared, pushing "Back to account" off
   screen. The board was also squeezed into the space left over (Checkers
   squares down to 22 px on a 320-wide phone). Fixed with a shared
   `BoardMatchLayout`: portrait keeps the board full width and scrolls when
   needed; landscape puts the board beside a scrollable panel.
2. **Dice overflowed once finished** on small phones, landscape and large
   text. The final rolls now get a fixed height and the page scrolls; play is
   unchanged.
3. **Stake confirmation rows overflowed sideways** (28-74 px) on a standard
   390-wide phone. Label and amount now share the row and wrap.
4. **Game catalog cards** were too short on a 320-wide phone and taller than
   the screen in landscape (a game's name could not be tapped). Cards now have
   a maximum width and a height that follows the text size.

## Not tested automatically (owner action)

Nothing here ran on a physical device or an emulator: this machine has no
Android system images (and no Visual Studio, so no Windows build; the app has
no web target). CI builds the debug APK. Widget tests use logical sizes, the
test font and no real GPU, so they do not prove what a phone shows.

On at least one small (≈5") and one large Android phone, with the debug APK,
two accounts on two phones:

1. Install, register, log in; stays logged in after reopening the app.
2. For each game: challenge the other account, accept, play to a finish; both
   phones show each move within a second or two; the result is the same on
   both.
3. Matchmaking ("Find Opponent") on both phones pairs them.
4. Rotate to landscape mid-game; the board stays usable; rotate back.
5. Phone settings → largest font size: game, stake confirmation and catalog
   still usable, "Back to account" reachable after a finish.
6. Turn the network off mid-game and back on: the game resumes; the opponent
   sees "disconnected" then reconnected.
7. Let a turn time out; the match ends as the server decides on both phones.
8. Dice: animation looks right; with "Remove animations" on, rolls still show.
9. Note the phone models, Android versions and anything that looks wrong.

Staked matches need real-money gaming enabled on the test server, which stays
off; play them with stakes off unless a test-only server is configured.
