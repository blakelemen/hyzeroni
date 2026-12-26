import { BehemothEngine } from "./behemoth-engine.ts";
import type { CompetitionRepository } from "./competition-repository.ts";
import type { GameEvent, GameEventListener } from "./game-events.ts";
import { ThrowClassifier } from "./throw-classifier.ts";
import type { ThrowZone } from "./throw-classifier.ts";
import type {
  CommunityImpact,
  CompetitionId,
  DistanceFeet,
  FlightPoint,
  HyzeroniThrow,
  LeaderboardEntry,
  Player,
  PlayerId,
  Throw,
  ThrowId,
  ThrowsPerPlayer,
  ThrowsTaken,
} from "./models.ts";

export type { GameEvent, GameEventListener } from "./game-events.ts";

const COMMUNITY_IMPACT_BY_ZONE = {
  SWAMP: { landingZone: "swamp", hungerDelta: 2 },
  CIRCLE_2: { landingZone: "circle-2", hungerDelta: -1 },
  CIRCLE_1: { landingZone: "circle-1", hungerDelta: -2 },
  PARKED: { landingZone: "parked", hungerDelta: -3 },
} satisfies Record<ThrowZone, CommunityImpact>;

export interface CompetitionEngineOptions {
  competitionId: CompetitionId;
  repository: CompetitionRepository;
  behemoth?: BehemothEngine;
  classifier?: ThrowClassifier;
}

export class CompetitionEngine {
  private readonly eventListeners = new Set<GameEventListener>();
  private readonly options: CompetitionEngineOptions;
  private readonly behemoth: BehemothEngine;
  private readonly classifier: ThrowClassifier;

  constructor(options: CompetitionEngineOptions) {
    this.options = options;
    this.behemoth = options.behemoth ?? new BehemothEngine();
    this.classifier = options.classifier ?? new ThrowClassifier();
    this.restoreBehemoth();
  }

  subscribe(listener: GameEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  registerPlayer(
    id: PlayerId,
    displayName: string,
    throwsPerPlayer: ThrowsPerPlayer = 3,
  ): Player {
    const normalizedName = displayName.trim();
    if (!normalizedName) {
      throw new Error("Player display name cannot be empty.");
    }
    if (this.getPlayer(id)) {
      throw new Error(`Player ${id} is already registered.`);
    }

    const player: Player = {
      id,
      displayName: normalizedName,
      throwsPerPlayer,
      throwSlots: [null, null, null],
    };
    this.options.repository.addPlayer(this.options.competitionId, player);
    this.emit({
      type: "LEADERBOARD_UPDATED",
      competitionId: this.options.competitionId,
      entries: this.getLeaderboard(),
    });
    return player;
  }

  getPlayer(playerId: PlayerId): Player | undefined {
    return this.options.repository.getPlayer(
      this.options.competitionId,
      playerId,
    );
  }

  getPlayers(): readonly Player[] {
    return this.options.repository.getPlayers(this.options.competitionId);
  }

  getThrows(): readonly Throw[] {
    return this.options.repository.getThrows(this.options.competitionId);
  }

  recordThrow(
    playerId: PlayerId,
    distanceToBasket: DistanceFeet,
    techDiscTelemetry?: HyzeroniThrow,
    flightPath?: readonly FlightPoint[],
  ): Throw {
    const player = this.getPlayer(playerId);
    if (!player) {
      throw new Error(`Player ${playerId} is not registered in this competition.`);
    }
    const throwsTaken = player.throwSlots.filter((slot) => slot !== null).length;
    if (throwsTaken >= player.throwsPerPlayer) {
      const throwLimit =
        player.throwsPerPlayer === 3 ? "all three throws" : "their one throw";
      throw new Error(
        `Player ${playerId} has already used ${throwLimit}.`,
      );
    }
    const thrownAt = techDiscTelemetry?.thrownAt ?? new Date();
    if (!Number.isFinite(thrownAt.getTime())) {
      throw new RangeError("Throw timestamp must be a valid date.");
    }

    const zone = this.classifier.classify(distanceToBasket);
    const communityImpact = COMMUNITY_IMPACT_BY_ZONE[zone];
    const throwRecord: Throw = {
      id: globalThis.crypto.randomUUID() as ThrowId,
      thrownAt,
      competitiveScore: { distanceToPin: distanceToBasket },
      communityImpact,
      ...(techDiscTelemetry ? { techDiscTelemetry } : {}),
      ...(flightPath ? { flightPath } : {}),
    };
    const previousStage = this.behemoth.getCurrentStage();

    this.options.repository.recordThrow(
      this.options.competitionId,
      playerId,
      throwRecord,
    );
    this.applyBehemothImpact(playerId, zone);

    const updatedPlayer = this.getPlayer(playerId);
    if (!updatedPlayer) {
      throw new Error(`Player ${playerId} disappeared after recording a throw.`);
    }

    const triggeredPizzaParty =
      this.getSuccessfulDeliveries(updatedPlayer) === 3;
    if (triggeredPizzaParty) {
      this.behemoth.triggerPizzaParty(playerId);
    }

    this.emit({
      type: "THROW_RECEIVED",
      competitionId: this.options.competitionId,
      playerId,
      throwRecord,
      zone,
    });
    if (zone === "SWAMP") {
      this.emit({
        type: "BEHEMOTH_FED",
        competitionId: this.options.competitionId,
        playerId,
        throwRecord,
        zone,
        impact: COMMUNITY_IMPACT_BY_ZONE.SWAMP,
        pizzasFed: this.behemoth.pizzasFed,
        hungerScore: this.behemoth.hungerScore,
      });
    } else {
      this.emit({
        type: "PIZZA_DELIVERED",
        competitionId: this.options.competitionId,
        playerId,
        throwRecord,
        zone,
        impact: COMMUNITY_IMPACT_BY_ZONE[zone],
      });
    }
    if (triggeredPizzaParty) {
      this.emit({
        type: "PIZZA_PARTY",
        competitionId: this.options.competitionId,
        playerId,
        successfulDeliveries: 3,
        behemothStage: this.behemoth.getCurrentStage(),
      });
    }

    const currentStage = this.behemoth.getCurrentStage();
    if (currentStage !== previousStage) {
      this.emit({
        type: "BEHEMOTH_STAGE_CHANGED",
        competitionId: this.options.competitionId,
        previousStage,
        currentStage,
      });
    }
    this.emit({
      type: "LEADERBOARD_UPDATED",
      competitionId: this.options.competitionId,
      entries: this.getLeaderboard(),
    });

    return throwRecord;
  }

  getBestThrow(playerId: PlayerId): Throw | null {
    if (!this.getPlayer(playerId)) {
      throw new Error(`Player ${playerId} is not registered in this competition.`);
    }

    let bestThrow: Throw | null = null;
    for (const throwRecord of this.options.repository.getThrowsForPlayer(
      this.options.competitionId,
      playerId,
    )) {
      if (
        bestThrow === null ||
        throwRecord.competitiveScore.distanceToPin <
          bestThrow.competitiveScore.distanceToPin
      ) {
        bestThrow = throwRecord;
      }
    }
    return bestThrow;
  }

  getLeaderboard(): readonly LeaderboardEntry[] {
    const entries = this.getPlayers().map((player) => {
      const playerThrows = this.options.repository.getThrowsForPlayer(
        this.options.competitionId,
        player.id,
      );
      const bestThrow = this.getBestThrow(player.id);

      return {
        rank: 0,
        playerId: player.id,
        playerName: player.displayName,
        throwsTaken: playerThrows.length as ThrowsTaken,
        throwsPerPlayer: player.throwsPerPlayer,
        bestThrowId: bestThrow?.id ?? null,
        bestDistanceToPin:
          bestThrow?.competitiveScore.distanceToPin ?? null,
      };
    });

    entries.sort((left, right) => {
      if (left.bestDistanceToPin === null) {
        return right.bestDistanceToPin === null
          ? left.playerName.localeCompare(right.playerName)
          : 1;
      }
      if (right.bestDistanceToPin === null) return -1;
      return (
        left.bestDistanceToPin - right.bestDistanceToPin ||
        left.playerName.localeCompare(right.playerName)
      );
    });

    let currentRank = 0;
    let previousDistance: DistanceFeet | null | undefined;
    entries.forEach((entry, index) => {
      if (entry.bestDistanceToPin !== previousDistance) {
        currentRank = index + 1;
      }
      entry.rank = currentRank;
      previousDistance = entry.bestDistanceToPin;
    });

    return entries;
  }

  /** Replay throws already in the repository so hunger matches them. */
  private restoreBehemoth(): void {
    const throwerById = new Map<ThrowId, PlayerId>();
    for (const player of this.getPlayers()) {
      for (const throwRecord of player.throwSlots) {
        if (throwRecord) throwerById.set(throwRecord.id, player.id);
      }
    }

    const deliveriesByPlayer = new Map<PlayerId, number>();
    for (const throwRecord of this.getThrows()) {
      const playerId = throwerById.get(throwRecord.id);
      if (!playerId) continue;
      const zone = this.classifier.classify(
        throwRecord.competitiveScore.distanceToPin,
      );
      this.applyBehemothImpact(playerId, zone);
      if (zone === "SWAMP") continue;

      const deliveries = (deliveriesByPlayer.get(playerId) ?? 0) + 1;
      deliveriesByPlayer.set(playerId, deliveries);
      if (deliveries === 3) this.behemoth.triggerPizzaParty(playerId);
    }
  }

  private applyBehemothImpact(playerId: PlayerId, zone: ThrowZone): void {
    switch (zone) {
      case "SWAMP":
        this.behemoth.feed();
        return;
      case "CIRCLE_2":
        this.behemoth.deliverCircle2(playerId);
        return;
      case "CIRCLE_1":
        this.behemoth.deliverCircle1(playerId);
        return;
      case "PARKED":
        this.behemoth.deliverParked(playerId);
    }
  }

  private getSuccessfulDeliveries(player: Player): number {
    return player.throwSlots.filter(
      (throwRecord) =>
        throwRecord !== null &&
        throwRecord.communityImpact.landingZone !== "swamp",
    ).length;
  }

  private emit(event: GameEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }
}
