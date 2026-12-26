# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Hyzeroni is a closest-to-the-pin disc golf game driven by real TechDisc throw data. Players' throws are run through TechDisc's flight simulator, scored by distance to a basket 150 ft from the tee, and each throw either delivers a pizza to the "Parked Rangers" or feeds the swamp monster (the Behemoth), whose hunger stage changes the artwork shown. See README.md for the game lore and rules.

## Commands

Requires Node.js 20+. TypeScript runs directly through `tsx`; there is no build step (`tsconfig.json` is `noEmit`, and imports use explicit `.ts` extensions).

```sh
npm install
npm run dev          # start server on http://localhost:8000 (override with PORT)
npm test             # node:test via tsx, all src/**/*.test.ts
npm run typecheck    # tsc --noEmit
npm run new-game     # archive the saved standings and start the server fresh
```

Run a single test file or a single test:

```sh
npx tsx --test src/domain/behemoth-engine.test.ts
npx tsx --test --test-name-pattern="Pizza Party" src/domain/behemoth-engine.test.ts
```

Environment: `HYZERONI_DATA_FILE` (optional) moves the saved standings. `TECHDISC_TOKEN` (optional) is a server-side TechDisc token. When it is set, the UI hides the token field (`/api/config` reports `techDiscTokenConfigured`).

## Architecture

Layered TypeScript backend under `src/`, plus a plain-JS frontend at the repo root (`index.html`, `app.js`, `styles.css`, `images/`, `ui/`). The server serves those files directly, and `app.js` is untyped browser JS that talks to the server over REST and Socket.IO.

- **`src/domain/`**: pure game logic, no I/O.
  - `models.ts`: branded ID and unit types (`PlayerId`, `ThrowId`, `DistanceFeet` …). Cast with `as PlayerId` and similar at the boundaries.
  - `throw-classifier.ts`: distance → zone (Parked ≤5 ft, Circle 1 ≤33, Circle 2 ≤66, else Swamp).
  - `landing-distance.ts`: turns a TechDisc simulated flight path (`p` = [north, west, up] meters) into feet from the basket, which sits on the forward (north) axis.
  - `behemoth-engine.ts`: hunger score (Swamp +2, C2 −1, C1 −2, Parked −3) mapped to six stages. Hunger stays between 0 and 10, where Legendary starts. Pizza Parties (3 deliveries by one player) lower the *stage* through separate party damage and leave the reported hunger score unchanged; `effectiveHungerScore` is hunger minus that damage. Feeding a full Behemoth heals the damage.
  - `competition-engine.ts`: registers players, records throws into fixed 1- or 3-slot `throwSlots`, drives the Behemoth, builds the leaderboard (best distance per player), and emits typed `GameEvent`s (`game-events.ts`) to subscribers.
  - `competition-repository.ts`: persistence interface.
- **`src/application/techdisc-session-service.ts`**: one session per active player, holding a `TechDiscClient`. It long-polls `fetchLatestThrow` from a time cursor, ignores throws under 10 mph, simulates each throw, and records it through `CompetitionEngine`. It stops at the player's throw limit. `addPlayer` hands the same session/client (and so the same connected disc) to the next player once the previous player has finished.
- **`src/infrastructure/`**: `TechDiscAdapter` (TechDisc v2 API: `GET /v2/time`, `GET /v2/throws/latest/wait`, `POST /v2/flights`, with retries and typed errors) plus the raw-response store (in memory) and two repositories. `main.ts` uses `FileCompetitionRepository`, which saves players and throws to `data/competition.json`; tests and `createHyzeroniServer` default to `InMemoryCompetitionRepository`. On startup `CompetitionEngine` replays the saved throws to rebuild the Behemoth. TechDisc sessions and tokens are never saved.
- **`src/server.ts`**: `createHyzeroniServer(options)` wires everything with Express 5 and Socket.IO. Every dependency (repository, behemoth, TechDisc client factory, token, static root) can be injected, and that is how `server.test.ts` runs end to end with a fixture `TechDiscClient`. The socket contract is typed by `ClientToServerEvents` / `ServerToClientEvents`. Per-player events go to the room `player:<id>`, and `game:event` is broadcast to all clients. `src/main.ts` is only the entry point that starts listening.

REST endpoints: `GET /api/config`, `GET /api/game` (full state snapshot), `POST /api/sessions` (first player plus token), `POST /api/sessions/:playerId/players` (next player on the same disc), `POST /api/sessions/:playerId/close`.

The Behemoth stage controls in `app.js` (increase, decrease, reset) are a client-side preview only and never change server state.

The game is one full-screen pane (`.game` in `index.html`, laid out by `ui/game/game.css`): sign-in, scene, throw card, standings and throw log. Story and rules follow below it. From 1000 px wide the pane is exactly one viewport tall, the scene fills the left two thirds, and only the standings and throw log scroll.

`app.js` owns the state those parts share: `recordedThrows`, `leaderboardEntries`, and `selectedThrowId`. Selecting a throw (from the log, or a player's best from the standings) shows it in the card, marks it in both lists and replays its flight; live activity clears the selection. `ui/game/throw-card.js`, `ui/game/throw-log.js` and `ui/leaderboard/leaderboard.js` only render; ranks, zones and distances come from the server.

`ui/scene/` draws the effects over the Behemoth artwork on a 384-unit canvas (the artwork is 768 px). The square artwork covers whatever shape the scene has, and `fitView` trims the canvas to match (`VIEW_Y` mirrors `object-position` in `scene.css`). `createScene` plays effects one at a time; `app.js` queues `game:event`s so a throw's score, standings and new stage wait for its pizza to land. The flight follows `throwRecord.flightPath`, the simulator's real path in feet.

Tests sit next to their sources as `*.test.ts` and use `node:test` with `node:assert/strict`. Inject fakes such as `TechDiscClient`; tests never make real network calls.
