# Hyzeroni

TechDisc-powered closest-to-the-pin pizza challenge.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm run dev
```

Open <http://localhost:3000>. Enter a player name and a TechDisc Play token
with throw access. When a TechDisc throw arrives, the page displays its sensor
telemetry and asks for the measured distance to the basket. Submit that distance
to score the throw and update the Behemoth and leaderboard.

TechDisc telemetry does not include the basket distance, so distance is entered
separately. The server associates each measurement with the pending telemetry
and applies the game rules. The bearer token stays on the server for the
session and is not saved.

The current competition, sessions, and raw TechDisc responses use in-memory
stores and are lost when the server restarts. The repository and response-store
interfaces are intended to support persistent adapters.

## Validation

```sh
npm test
npm run typecheck
```

The TechDisc integration uses the v2 API: `GET /v2/time` seeds the cursor, then
`GET /v2/throws/latest/wait` receives new telemetry. See the
[TechDisc API getting-started guide](https://api.techdisc.com/v2/docs/getting-started.html)
for token access and API limits.
