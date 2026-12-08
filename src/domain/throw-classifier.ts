import type { DistanceFeet } from "./models.ts";

export type ThrowZone = "SWAMP" | "CIRCLE_2" | "CIRCLE_1" | "PARKED";

export class ThrowClassifier {
  classify(distanceToBasket: DistanceFeet): ThrowZone {
    if (!Number.isFinite(distanceToBasket) || distanceToBasket < 0) {
      throw new RangeError("Distance to basket must be a finite, non-negative value.");
    }

    if (distanceToBasket <= 5) return "PARKED";
    if (distanceToBasket <= 33) return "CIRCLE_1";
    if (distanceToBasket <= 66) return "CIRCLE_2";
    return "SWAMP";
  }
}
