import type { BehemothStage, PlayerId } from "./models.ts";

const STAGES: readonly BehemothStage[] = [
  "Sleeping",
  "Dormant",
  "Hungry",
  "Awakened",
  "Massive",
  "Legendary",
];

const STAGE_THRESHOLDS = [0, 2, 4, 6, 8, 10] as const;
const MAX_HUNGER = STAGE_THRESHOLDS[STAGE_THRESHOLDS.length - 1]!;
const PIZZA_PARTY_DELIVERIES = 3;
const PIZZA_PARTY_STAGE_POINTS = 2;

export class BehemothEngine {
  private pizzaPartyDamage = 0;
  private readonly deliveriesByPlayer = new Map<PlayerId, number>();
  private pizzaCount = 0;
  private deliveryCount = 0;
  private hungerScoreValue = 0;

  get pizzasFed(): number {
    return this.pizzaCount;
  }

  get deliveries(): number {
    return this.deliveryCount;
  }

  get hungerScore(): number {
    return this.hungerScoreValue;
  }

  /** Hunger after Pizza Party damage. This is what sets the stage. */
  get effectiveHungerScore(): number {
    return this.hungerScoreValue - this.pizzaPartyDamage;
  }

  feed(): void {
    this.pizzaCount += 1;
    this.changeHunger(2);
  }

  deliverCircle2(playerId: PlayerId): void {
    this.recordDelivery(playerId, -1);
  }

  deliverCircle1(playerId: PlayerId): void {
    this.recordDelivery(playerId, -2);
  }

  deliverParked(playerId: PlayerId): void {
    this.recordDelivery(playerId, -3);
  }

  triggerPizzaParty(playerId: PlayerId): void {
    const successfulDeliveries = this.deliveriesByPlayer.get(playerId) ?? 0;
    if (successfulDeliveries < PIZZA_PARTY_DELIVERIES) {
      throw new Error("Pizza Party requires three deliveries by the same player.");
    }

    this.deliveriesByPlayer.set(playerId, 0);

    if (this.getStageIndex() > 0) {
      this.pizzaPartyDamage += PIZZA_PARTY_STAGE_POINTS;
    }
  }

  getCurrentStage(): BehemothStage {
    return STAGES[this.getStageIndex()];
  }

  private recordDelivery(playerId: PlayerId, hungerDelta: number): void {
    this.deliveryCount += 1;
    this.changeHunger(hungerDelta);
    this.deliveriesByPlayer.set(
      playerId,
      (this.deliveriesByPlayer.get(playerId) ?? 0) + 1,
    );
  }

  /** Keep hunger, with and without party damage, between 0 and MAX_HUNGER. */
  private changeHunger(delta: number): void {
    const uncapped = this.hungerScoreValue + delta;
    this.hungerScoreValue = Math.min(MAX_HUNGER, Math.max(0, uncapped));

    // Feeding a full Behemoth heals party damage instead, so it can still
    // climb back to Legendary after a Pizza Party.
    const overflow = Math.max(0, uncapped - MAX_HUNGER);
    this.pizzaPartyDamage = Math.max(0, this.pizzaPartyDamage - overflow);

    // Damage can't outlast the hunger it was taken from.
    this.pizzaPartyDamage = Math.min(
      this.pizzaPartyDamage,
      this.hungerScoreValue,
    );
  }

  private getStageIndex(): number {
    let stageIndex = 0;

    for (let index = 1; index < STAGE_THRESHOLDS.length; index += 1) {
      if (this.effectiveHungerScore < STAGE_THRESHOLDS[index]) break;
      stageIndex = index;
    }

    return stageIndex;
  }
}
