type Brand<Value, Name extends string> = Value & {
  readonly __brand: Name;
};

export type PlayerId = Brand<string, "PlayerId">;
export type ThrowId = Brand<string, "ThrowId">;
export type CompetitionId = Brand<string, "CompetitionId">;
export type DistanceFeet = Brand<number, "DistanceFeet">;

export type ThrowSlots = readonly [
  Throw | null,
  Throw | null,
  Throw | null,
];
export type ThrowsPerPlayer = 1 | 3;

export type CommunityImpact =
  | { landingZone: "swamp"; hungerDelta: 2 }
  | { landingZone: "fairway"; hungerDelta: 0 }
  | { landingZone: "circle-2"; hungerDelta: -1 }
  | { landingZone: "circle-1"; hungerDelta: -2 }
  | { landingZone: "parked"; hungerDelta: -3 };

export interface CompetitiveScore {
  distanceToPin: DistanceFeet;
}

export interface Throw {
  id: ThrowId;
  thrownAt: Date;
  competitiveScore: CompetitiveScore;
  communityImpact: CommunityImpact;
  techDiscTelemetry?: HyzeroniThrow;
  flightPath?: readonly FlightPoint[];
}

/** [seconds, feet forward of the tee, feet right, feet up] */
export type FlightPoint = readonly [
  time: number,
  forward: number,
  right: number,
  up: number,
];

export interface HyzeroniThrow {
  id: ThrowId;
  throwTime: number;
  thrownAt: Date;
  speedMph?: number;
  spinRpm?: number;
  hyzerAngle?: number;
  noseAngle?: number;
  launchAngle?: number;
  wobble?: number;
  warningStatus?: string;
  upsideDown?: boolean;
  releaseState?: TechDiscReleaseState;
  flightNumbers?: Partial<TechDiscFlightNumbers>;
}

export interface TechDiscReleaseState {
  releaseHyzerAngle: number;
  releaseNoseAngle: number;
  gamma: number;
  wx: number;
  wy: number;
}

export interface TechDiscFlightNumbers {
  speed: number;
  glide: number;
  turn: number;
  weight: number;
}

export interface SimulatedFlightPath {
  t: readonly number[];
  p: readonly (readonly [number, number, number])[];
}

export interface Player {
  id: PlayerId;
  displayName: string;
  throwsPerPlayer: ThrowsPerPlayer;
  throwSlots: ThrowSlots;
}

export type CompetitionStatus = "scheduled" | "active" | "completed";

export interface Competition {
  id: CompetitionId;
  name: string;
  status: CompetitionStatus;
  startsAt: Date;
  endsAt: Date | null;
  players: readonly Player[];
  behemoth: BehemothState;
}

export type BehemothStage =
  | "Sleeping"
  | "Dormant"
  | "Hungry"
  | "Awakened"
  | "Massive"
  | "Legendary";

export type PizzaPartyDeliveryCount = 0 | 1 | 2;

export interface PizzaPartyProgress {
  playerId: PlayerId;
  successfulDeliveries: PizzaPartyDeliveryCount;
}

export interface BehemothState {
  stage: BehemothStage;
  pizzaPartyProgress: readonly PizzaPartyProgress[];
}

export type ThrowsTaken = 0 | 1 | 2 | 3;

export interface LeaderboardEntry {
  rank: number;
  playerId: PlayerId;
  playerName: string;
  throwsTaken: ThrowsTaken;
  throwsPerPlayer: ThrowsPerPlayer;
  bestThrowId: ThrowId | null;
  bestDistanceToPin: DistanceFeet | null;
}
