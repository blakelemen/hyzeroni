import assert from "node:assert/strict";
import test from "node:test";
import { BehemothEngine } from "./behemoth-engine.ts";
import type { PlayerId } from "./models.ts";

const playerA = "player-a" as PlayerId;
const playerB = "player-b" as PlayerId;

test("tracks swamp feeds and delivery hunger impacts", () => {
  const engine = new BehemothEngine();

  engine.feed();
  engine.feed();
  engine.deliverCircle2(playerA);
  engine.deliverCircle1(playerA);
  engine.deliverParked(playerB);

  assert.equal(engine.pizzasFed, 2);
  assert.equal(engine.deliveries, 3);
  assert.equal(engine.hungerScore, 0);
});

test("never drops hunger below zero", () => {
  const engine = new BehemothEngine();
  for (let index = 0; index < 5; index += 1) engine.deliverParked(playerA);
  assert.equal(engine.hungerScore, 0);

  engine.feed();
  assert.equal(engine.getCurrentStage(), "Dormant");
});

test("stops hunger at 10 so a Pizza Party always moves a Legendary Behemoth", () => {
  const engine = new BehemothEngine();
  for (let index = 0; index < 12; index += 1) engine.feed();
  assert.equal(engine.hungerScore, 10);
  assert.equal(engine.pizzasFed, 12);
  assert.equal(engine.getCurrentStage(), "Legendary");

  for (let index = 0; index < 3; index += 1) engine.deliverCircle2(playerA);
  assert.equal(engine.getCurrentStage(), "Awakened");
  engine.triggerPizzaParty(playerA);
  assert.equal(engine.getCurrentStage(), "Hungry");
});

test("lets the Behemoth climb back to Legendary after a Pizza Party", () => {
  const engine = new BehemothEngine();
  for (let index = 0; index < 5; index += 1) engine.feed();
  for (let index = 0; index < 3; index += 1) engine.deliverCircle2(playerA);
  engine.triggerPizzaParty(playerA);
  assert.equal(engine.effectiveHungerScore, 5);

  for (const expected of [7, 9, 10, 10]) {
    engine.feed();
    assert.equal(engine.effectiveHungerScore, expected);
  }
  assert.equal(engine.hungerScore, 10);
  assert.equal(engine.getCurrentStage(), "Legendary");
});

test("drops leftover Pizza Party damage once hunger is gone", () => {
  const engine = new BehemothEngine();
  for (let index = 0; index < 4; index += 1) engine.feed();
  for (let index = 0; index < 3; index += 1) engine.deliverCircle2(playerA);
  engine.triggerPizzaParty(playerA);
  assert.equal(engine.effectiveHungerScore, 3);

  engine.deliverParked(playerB);
  engine.deliverParked(playerB);
  assert.equal(engine.effectiveHungerScore, 0);

  engine.feed();
  assert.equal(engine.getCurrentStage(), "Dormant");
});

test("advances through stages at the configured hunger thresholds", () => {
  const engine = new BehemothEngine();
  const expectedStages = [
    "Dormant",
    "Hungry",
    "Awakened",
    "Massive",
    "Legendary",
  ];

  for (const stage of expectedStages) {
    engine.feed();
    assert.equal(engine.getCurrentStage(), stage);
  }
});

test("requires three deliveries by the same player for a Pizza Party", () => {
  const engine = new BehemothEngine();
  for (let index = 0; index < 5; index += 1) engine.feed();
  engine.deliverCircle2(playerA);
  engine.deliverCircle2(playerB);
  engine.deliverCircle2(playerA);

  assert.throws(() => engine.triggerPizzaParty(playerA), /three deliveries/);

  engine.deliverCircle2(playerA);
  assert.equal(engine.getCurrentStage(), "Awakened");
  engine.triggerPizzaParty(playerA);

  assert.equal(engine.getCurrentStage(), "Hungry");
  assert.equal(engine.hungerScore, 6);
  assert.equal(engine.deliveries, 4);
  assert.throws(() => engine.triggerPizzaParty(playerA), /three deliveries/);
});
