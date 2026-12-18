# Hyzeroni

TechDisc-powered closest-to-the-pin pizza delivery challenge.

## Gameplay

Deliver pizzas. Fight back the Behemoth.
Deliver pizzas to disc golfers with the munchies while fighting back a swamp monster together.

HOW THE GAME WORKS
Every throw changes the battle

Improve your standing. You get three throws; your closest shot to the basket counts on the leaderboard.
Help the community. Circle 2, Circle 1, and Parked shots deliver pizzas and lower the Behemoth's hunger.
Hurt the community. Land outside Circle 2 and your shot falls into the swamp, feeding the Behemoth and raising its hunger.

Trigger Behemoth events.
Three deliveries by one player spark a Pizza Party, pushing the monster back once it has awakened.

<img width="400" height="412" alt="20261207_213237945_iOS" src="https://github.com/user-attachments/assets/c13c454d-e88e-4448-80a9-92dd7f56be1d" />

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm run dev
```

Open <http://localhost:8000>. Port 3000 may be occupied by another local
static-file server; set `PORT` to override Hyzeroni's default. Enter the first
player's name and a TechDisc Play token with throw access. The TechDisc remains
connected across players; after each player's three throws, enter the next
player's name without reconnecting the disc. When a TechDisc throw arrives,
the page displays its sensor telemetry while the server requests a TechDisc
flight simulation. It measures
the simulated landing point against a basket fixed 150 ft from the tee, then
automatically scores the throw and updates the Behemoth and leaderboard.
The interactive Three.js course reflects the current Behemoth artwork and shows
the basket's scoring circles and recorded landing zones. Drag to orbit, scroll
to zoom, or use the reset control to return to the tee-side view.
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
