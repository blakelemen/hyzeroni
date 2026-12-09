import type { DistanceFeet } from "./models.ts";

export type ThrowZone = "SWAMP" | "CIRCLE_2" | "CIRCLE_1" | "PARKED";

const PARKED_RADIUS_FEET = 5;
const CIRCLE_1_RADIUS_FEET = 33;
const CIRCLE_2_RADIUS_FEET = 66;

export class ThrowClassifier {
  classify(distanceToBasket: DistanceFeet): ThrowZone {
    if (!Number.isFinite(distanceToBasket) || distanceToBasket < 0) {
      throw new RangeError("Distance to basket must be a finite, non-negative value.");
    }

    if (distanceToBasket <= PARKED_RADIUS_FEET) return "PARKED";
    if (distanceToBasket <= CIRCLE_1_RADIUS_FEET) return "CIRCLE_1";
    if (distanceToBasket <= CIRCLE_2_RADIUS_FEET) return "CIRCLE_2";
    return "SWAMP";
  }
}
