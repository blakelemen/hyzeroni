import assert from "node:assert/strict";
import test from "node:test";
import { BehemothEngine } from "./behemoth-engine.ts";
import { CompetitionEngine } from "./competition-engine.ts";
import type { GameEvent, GameEventOf } from "./game-events.ts";
import { InMemoryCompetitionRepository } from "../infrastructure/in-memory-competition-repository.ts";
import type {
  CompetitionId,
  DistanceFeet,
  PlayerId,
} from "./models.ts";

const competitionId = "competition-1" as CompetitionId;
const playerA = "player-a" as PlayerId;
const playerB = "player-b" as PlayerId;
const playerC = "player-c" as PlayerId;
const distance = (feet: number): DistanceFeet => feet as DistanceFeet;

function createEngine(
  repository = new InMemoryCompetitionRepository(),
  behemoth = new BehemothEngine(),
): CompetitionEngine {
  return new CompetitionEngine({ competitionId, repository, behemoth });
}

test("stores three throws per player and returns their closest throw", () => {
  const repository = new InMemoryCompetitionRepository();
  const engine = createEngine(repository);
  engine.registerPlayer(playerA, "Ada");

  engine.recordThrow(playerA, distance(25));
  engine.recordThrow(playerA, distance(10));
  engine.recordThrow(playerA, distance(5));

  const savedThrow = engine.getThrows()[0];
  if (!savedThrow) throw new Error("Expected a recorded throw.");
  savedThrow.competitiveScore.distanceToPin = distance(100);

  assert.throws(
    () => engine.recordThrow(playerA, distance(1)),
    /all three throws/,
  );
  assert.equal(engine.getThrows().length, 3);
  assert.equal(engine.getBestThrow(playerA)?.competitiveScore.distanceToPin, 5);
  const playerSnapshot = engine.getPlayer(playerA);
  if (!playerSnapshot) throw new Error("Expected a registered player.");
  playerSnapshot.displayName = "Changed outside the engine";
  assert.equal(engine.getPlayer(playerA)?.displayName, "Ada");
  assert.equal(playerSnapshot.throwSlots.length, 3);
  assert.equal(createEngine(repository).getThrows().length, 3);
});

test("enforces a one-throw player limit", () => {
  const engine = createEngine();
  engine.registerPlayer(playerA, "Ada", 1);

  engine.recordThrow(playerA, distance(12));

  assert.throws(
    () => engine.recordThrow(playerA, distance(8)),
    /already used their one throw/,
  );
  assert.equal(engine.getThrows().length, 1);
  assert.equal(engine.getLeaderboard()[0]?.throwsTaken, 1);
  assert.equal(engine.getLeaderboard()[0]?.throwsPerPlayer, 1);
});

test("shares ranks for equal best throws and places players without throws last", () => {
  const engine = createEngine();
  engine.registerPlayer(playerA, "Ada");
  engine.registerPlayer(playerB, "Bea");
  engine.registerPlayer(playerC, "Cal");
  assert.deepEqual(
    engine.getLeaderboard().map(({ rank }) => rank),
    [1, 1, 1],
  );
  engine.recordThrow(playerA, distance(10));
  engine.recordThrow(playerB, distance(10));

  assert.deepEqual(
    engine.getLeaderboard().map(({ playerId, rank }) => [playerId, rank]),
    [
      [playerA, 1],
      [playerB, 1],
      [playerC, 3],
    ],
  );
});

test("applies community impacts, integrates the Behemoth, and emits events", () => {
  const behemoth = new BehemothEngine();
  for (let index = 0; index < 5; index += 1) behemoth.feed();
  const engine = createEngine(undefined, behemoth);
  const events: GameEvent[] = [];
  engine.subscribe((event) => events.push(event));
  engine.registerPlayer(playerA, "Ada");
  engine.registerPlayer(playerB, "Bea");

  engine.recordThrow(playerA, distance(50));
  engine.recordThrow(playerA, distance(50));
  engine.recordThrow(playerA, distance(50));
  engine.recordThrow(playerB, distance(70));

  assert.equal(behemoth.pizzasFed, 6);
  assert.equal(behemoth.deliveries, 3);
  assert.equal(behemoth.hungerScore, 9);
  assert.equal(behemoth.getCurrentStage(), "Awakened");
  assert.equal(engine.getThrows().length, 4);
  assert.equal(
    events.filter((event) => event.type === "THROW_RECEIVED").length,
    4,
  );
  assert.equal(events.filter((event) => event.type === "PIZZA_PARTY").length, 1);
  const deliveryEvent = events.find(
    (event): event is GameEventOf<"PIZZA_DELIVERED"> =>
      event.type === "PIZZA_DELIVERED",
  );
  assert.equal(deliveryEvent?.zone, "CIRCLE_2");
  assert.equal(deliveryEvent?.impact.hungerDelta, -1);
  const fedEvent = events.find(
    (event): event is GameEventOf<"BEHEMOTH_FED"> =>
      event.type === "BEHEMOTH_FED",
  );
  assert.equal(fedEvent?.impact.hungerDelta, 2);
  assert.equal(fedEvent?.hungerScore, 9);
  assert.ok(events.some((event) => event.type === "BEHEMOTH_STAGE_CHANGED"));
  assert.ok(events.some((event) => event.type === "LEADERBOARD_UPDATED"));
  const pizzaParty = events.find((event) => event.type === "PIZZA_PARTY");
  assert.equal(pizzaParty?.successfulDeliveries, 3);
});
