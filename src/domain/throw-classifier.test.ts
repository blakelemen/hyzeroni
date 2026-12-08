import assert from "node:assert/strict";
import test from "node:test";
import { ThrowClassifier, type ThrowZone } from "./throw-classifier.ts";
import type { DistanceFeet } from "./models.ts";

const distance = (feet: number): DistanceFeet => feet as DistanceFeet;

test("classifies throws at each zone boundary", () => {
  const classifier = new ThrowClassifier();
  const cases: readonly (readonly [number, ThrowZone])[] = [
    [0, "PARKED"],
    [5, "PARKED"],
    [5.01, "CIRCLE_1"],
    [33, "CIRCLE_1"],
    [33.01, "CIRCLE_2"],
    [66, "CIRCLE_2"],
    [66.01, "SWAMP"],
  ];

  for (const [feet, expectedZone] of cases) {
    assert.equal(classifier.classify(distance(feet)), expectedZone);
  }
});

test("rejects negative and non-finite distances", () => {
  const classifier = new ThrowClassifier();

  for (const feet of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => classifier.classify(distance(feet)), RangeError);
  }
});
