import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateDistanceToBasket,
  summarizeFlightPath,
} from "./landing-distance.ts";
import type { SimulatedFlightPath } from "./models.ts";

test("calculates horizontal pin distance from the simulated landing point", () => {
  const landingNorth = 131.8 * 0.3048;
  const flight: SimulatedFlightPath = {
    t: [0, 5],
    p: [
      [0, 0, 1],
      [landingNorth, 0, 0],
    ],
  };

  assert.ok(Math.abs(calculateDistanceToBasket(flight) - 18.2) < 0.000001);
});

test("includes lateral landing error when measuring distance to the basket", () => {
  const flight: SimulatedFlightPath = {
    t: [0, 5],
    p: [
      [0, 0, 1],
      [150 * 0.3048, 3 * 0.3048, 0],
    ],
  };

  assert.ok(Math.abs(calculateDistanceToBasket(flight) - 3) < 0.000001);
});

test("does not score a flight that reaches the simulation limit in the air", () => {
  const flight: SimulatedFlightPath = {
    t: [0, 15],
    p: [
      [0, 0, 1],
      [50, 0, 2],
    ],
  };

  assert.throws(
    () => calculateDistanceToBasket(flight),
    /ended before the disc landed/,
  );
});

test("summarizes a flight in feet, keeping the release and landing points", () => {
  const steps = Array.from({ length: 101 }, (_, index) => index);
  const path = summarizeFlightPath({
    t: steps.map((step) => step / 25),
    p: steps.map((step) => [step * 0.3048, step * 0.03048, 0]),
  });

  assert.equal(path.length, 24);
  assert.deepEqual(path[0]?.map(Math.abs), [0, 0, 0, 0]);
  // TechDisc reports metres west; the summary is feet to the right.
  assert.deepEqual(path.at(-1), [4, 100, -10, 0]);
});
