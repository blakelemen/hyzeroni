# Hyzeroni

TechDisc-powered closest-to-the-pin pizza delivery challenge.

## Gameplay

Deliver pizzas. Fight back the Behemoth.
Deliver pizzas to the Parked Rangers to fight back the swamp monster.

## The Premise

Hyzeroni is a closest-to-the-pin disc golf challenge in
which players use real TechDisc throw data to simulate flights through
creature-filled holes. Their mission is to deliver pizzas to stranded Parked
Rangers. A successful delivery helps the Rangers and brings positive
consequences; a failed attempt can feed the creature blocking the route, making
the next throw harder.

## Who Are the Parked Rangers?

In disc golf, a shot is “parked” when it lands right beneath
or very close to the basket. The Parked Rangers are fellow disc golfers with a
passion for understanding why certain holes are so difficult to park. They
travel to challenging holes, observe flight paths, study hazards, and
investigate what keeps good throws from reaching the target.

They are not conventional park rangers or professional
scientists. They are curious disc golfers doing fieldwork on the sport they
love. Pizza is simply a practical, fun way to get food to them when an
investigation leaves them stranded.

## Case File: Benbrook Ranch, Hole 4

At Hole 4 of Benbrook Ranch Disc Golf Course, a murky water
hazard reportedly claims 35–50 discs each month. What looks like an unforgiving
stretch of water is also the territory of the Benbrook Behemoth.

The Behemoth was not always enormous. A mysterious
swamp-dwelling creature began feeding on discs lost in the water. Over time,
that steady diet of plastic transformed it into the bright-green, tentacled
monster known today. The more discs it consumes, the bigger and more difficult
to navigate it becomes.

## The Benbrook Investigation

Intrigued by the difficulty of parking Hole 4 and the
extraordinary number of lost discs, a team of Parked Rangers sets up an
observation position beyond the water hazard, near the target. Their goal is to
understand the hole and the force behind its missing discs.

During the investigation, the Behemoth blocks their route
back. The Rangers can still observe the hole, but they cannot easily get
supplies across the hazard. They are stranded on the far side, hungry and still
determined to learn what makes the hole so difficult.

## Operation Pizza Delivery

Disc golfers answer the call by sending simulated pizza
deliveries toward the Rangers using their real throw data. Each attempt must
navigate the Behemoth’s territory and finish as close to the Rangers’ position
as possible.

When a delivery succeeds, the Rangers eat, celebrate, and
can continue their investigation. When a throw fails and the Behemoth
intercepts it, the creature feeds and grows, narrowing or complicating the path
for later attempts. The challenge evolves as players throw.

## The Heart of the Story

Hyzeroni turns a familiar disc golf frustration into a
living legend. Lost discs have made a monster. Passionate disc golfers want to
understand the hole. Other disc golfers use their own skills to get pizzas past
the obstacle. Every throw can help the Rangers or make the Behemoth more
formidable.

## How the Game Works

Every throw changes the battle.

Improve your standing. Choose one or three throws; your closest shot to the basket counts on the leaderboard.
Help the community. Circle 2, Circle 1, and Parked shots deliver pizzas and lower the Behemoth's hunger.
Hurt the community. Land outside Circle 2 and your shot falls into the swamp, feeding the Behemoth and raising its hunger. Hunger runs from 0 to 10, where the Behemoth turns Legendary.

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
player's name, a one-or-three throw limit, and a TechDisc Play token with throw
access. The TechDisc remains connected across players; after a player's chosen
number of throws, enter the next player's name and throw limit without
reconnecting the disc. When a TechDisc throw arrives,
the page displays its sensor telemetry while the server requests a TechDisc
flight simulation. It measures
the simulated landing point against a basket fixed 150 ft from the tee, then
automatically scores the throw and updates the Behemoth and leaderboard.
Everything happens in one full-screen pane. Pick any recorded throw, or a
player in the standings, to see its data and watch its flight again.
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

Players, throws, and standings are saved to `data/competition.json` after every
throw and come back when the server restarts. To start a fresh competition, run
`npm run new-game`; it keeps the last one in `data/` under a dated name. Set
`HYZERONI_DATA_FILE` to save somewhere else. TechDisc sessions, tokens, and raw
responses stay in memory only, so reconnect the TechDisc after a restart. A
player who was partway through their throws keeps the ones already scored.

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
