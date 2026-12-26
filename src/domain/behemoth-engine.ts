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
const PIZZA_PARTY_DELIVERIES = 3;
const PIZZA_PARTY_STAGE_POINTS = 2;

export class BehemothEngine {
  private pizzaPartyStageReductions = 0;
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
    return (
      this.hungerScoreValue -
      this.pizzaPartyStageReductions * PIZZA_PARTY_STAGE_POINTS
    );
  }

  feed(): void {
    this.pizzaCount += 1;
    this.hungerScoreValue += 2;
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
      this.pizzaPartyStageReductions += 1;
    }
  }

  getCurrentStage(): BehemothStage {
    return STAGES[this.getStageIndex()];
  }

  private recordDelivery(playerId: PlayerId, hungerDelta: number): void {
    this.deliveryCount += 1;
    this.hungerScoreValue = Math.max(0, this.hungerScoreValue + hungerDelta);
    // Party damage can't outlast the hunger it was taken from; otherwise the
    // Behemoth would still be buried below zero.
    this.pizzaPartyStageReductions = Math.min(
      this.pizzaPartyStageReductions,
      Math.floor(this.hungerScoreValue / PIZZA_PARTY_STAGE_POINTS),
    );
    this.deliveriesByPlayer.set(
      playerId,
      (this.deliveriesByPlayer.get(playerId) ?? 0) + 1,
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
