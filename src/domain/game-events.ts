import type {
  BehemothStage,
  CommunityImpact,
  CompetitionId,
  LeaderboardEntry,
  PlayerId,
  Throw,
} from "./models.ts";
import type { ThrowZone } from "./throw-classifier.ts";

interface CompetitionGameEvent {
  competitionId: CompetitionId;
}

export interface ThrowReceivedEvent extends CompetitionGameEvent {
  type: "THROW_RECEIVED";
  playerId: PlayerId;
  throwRecord: Throw;
  zone: ThrowZone;
}

export interface PizzaDeliveredEvent extends CompetitionGameEvent {
  type: "PIZZA_DELIVERED";
  playerId: PlayerId;
  throwRecord: Throw;
  zone: Exclude<ThrowZone, "SWAMP">;
  impact: Exclude<CommunityImpact, { landingZone: "swamp" }>;
}

export interface BehemothFedEvent extends CompetitionGameEvent {
  type: "BEHEMOTH_FED";
  playerId: PlayerId;
  throwRecord: Throw;
  zone: "SWAMP";
  impact: Extract<CommunityImpact, { landingZone: "swamp" }>;
  pizzasFed: number;
  hungerScore: number;
}

export interface PizzaPartyEvent extends CompetitionGameEvent {
  type: "PIZZA_PARTY";
  playerId: PlayerId;
  successfulDeliveries: 3;
  behemothStage: BehemothStage;
}

export interface BehemothStageChangedEvent extends CompetitionGameEvent {
  type: "BEHEMOTH_STAGE_CHANGED";
  previousStage: BehemothStage;
  currentStage: BehemothStage;
}

export interface LeaderboardUpdatedEvent extends CompetitionGameEvent {
  type: "LEADERBOARD_UPDATED";
  entries: readonly LeaderboardEntry[];
}

export type GameEvent =
  | ThrowReceivedEvent
  | PizzaDeliveredEvent
  | BehemothFedEvent
  | PizzaPartyEvent
  | BehemothStageChangedEvent
  | LeaderboardUpdatedEvent;

export type GameEventType = GameEvent["type"];
export type GameEventOf<Type extends GameEventType> = Extract<
  GameEvent,
  { type: Type }
>;
export type GameEventListener = (event: GameEvent) => void;
