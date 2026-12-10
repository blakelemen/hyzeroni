import assert from "node:assert/strict";
import test from "node:test";
import { calculateDistanceToBasket } from "./landing-distance.ts";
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
