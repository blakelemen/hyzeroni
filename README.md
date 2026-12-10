# Hyzeroni

TechDisc-powered closest-to-the-pin pizza challenge.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm run dev
```

Open <http://localhost:8000>. Port 3000 may be occupied by another local
static-file server; set `PORT` to override Hyzeroni's default. Enter a player
name and a TechDisc Play token with throw access. When a TechDisc throw arrives,
the page displays its sensor telemetry while the server requests a TechDisc
flight simulation. It measures
the simulated landing point against a basket fixed 200 ft from the tee, then
automatically scores the throw and updates the Behemoth and leaderboard.
The Behemoth artwork follows its hunger stage, changing as scored throws move
the hunger score across the Sleeping, Dormant, Hungry, Awakened, Massive, and
Legendary thresholds.

The basket is placed along the simulator's forward axis. The scored pin distance
is the horizontal radius from the basket to the simulated landing point, so it
is an estimate from TechDisc's flight model rather than a measured GPS landing
point. Parked is within a 5 ft radius, Circle 1 within 33 ft, and Circle 2 within
66 ft of the basket.
Simulation requires complete throw telemetry and disc flight numbers; if the
API cannot produce a landing point, the UI reports the error and allows retry.
The bearer token stays on the server for the session and is not saved.

The current competition, sessions, and raw TechDisc responses use in-memory
stores and are lost when the server restarts. The repository and response-store
interfaces are intended to support persistent adapters.

## Validation

```sh
npm test
npm run typecheck
```

The TechDisc integration uses the v2 API: `GET /v2/time` seeds the cursor,
`GET /v2/throws/latest/wait` receives telemetry, and `POST /v2/flights`
simulates its flight. See the
[TechDisc API getting-started guide](https://api.techdisc.com/v2/docs/getting-started.html)
for token access and API limits.
