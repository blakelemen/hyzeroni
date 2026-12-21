import assert from "node:assert/strict";
import test from "node:test";
import { CompetitionEngine } from "../domain/competition-engine.ts";
import type { GameEvent } from "../domain/game-events.ts";
import { InMemoryCompetitionRepository } from "../infrastructure/in-memory-competition-repository.ts";
import type {
  CompetitionId,
  HyzeroniThrow,
  PlayerId,
  SimulatedFlightPath,
  ThrowId,
} from "../domain/models.ts";
import {
  TechDiscSessionService,
  type TechDiscClient,
} from "./techdisc-session-service.ts";

function makeTelemetry(id: string, speedMph = 54): HyzeroniThrow {
  return {
    id: id as ThrowId,
    throwTime: 1_700_000_000_000,
    thrownAt: new Date(1_700_000_000_000),
    speedMph,
    spinRpm: 1200,
    launchAngle: 8,
    releaseState: {
      releaseHyzerAngle: -4,
      releaseNoseAngle: 1.5,
      gamma: 0.1,
      wx: 2,
      wy: 1,
    },
    flightNumbers: { speed: 9, glide: 5, turn: -1, weight: 175 },
  };
}

class FakeTechDiscClient implements TechDiscClient {
  private readonly throws: HyzeroniThrow[];
  simulateFlightCalls = 0;

  constructor(throws?: HyzeroniThrow[]) {
    this.throws = throws ?? [makeTelemetry("techdisc-throw-1")];
  }

  async fetchServerTime(): Promise<number> {
    return 1_699_999_999_000;
  }

  async fetchLatestThrow(
    _afterTime: number,
    signal?: AbortSignal,
  ): Promise<HyzeroniThrow | null> {
    const telemetry = this.throws.shift();
    if (telemetry) return telemetry;

    return new Promise((resolve) => {
      signal?.addEventListener("abort", () => resolve(null), { once: true });
    });
  }

  async simulateFlight(): Promise<SimulatedFlightPath> {
    this.simulateFlightCalls += 1;
    return {
      t: [0, 5],
      p: [
        [0, 0, 1],
        [131.8 * 0.3048, 0, 0],
      ],
    };
  }
}

test("scores a received throw from its simulated landing point", async () => {
  const competition = new CompetitionEngine({
    competitionId: "competition-1" as CompetitionId,
    repository: new InMemoryCompetitionRepository(),
  });
  const client = new FakeTechDiscClient();
  let receivedPlayerId: PlayerId | undefined;
  let receiveTelemetry: ((telemetry: HyzeroniThrow) => void) | undefined;
  let resolveScoredThrow: (() => void) | undefined;
  const telemetryReceived = new Promise<HyzeroniThrow>((resolve) => {
    receiveTelemetry = resolve;
  });
  const scoredThrow = new Promise<void>((resolve) => {
    resolveScoredThrow = resolve;
  });
  competition.subscribe((event: GameEvent) => {
    if (event.type === "THROW_RECEIVED") resolveScoredThrow?.();
  });
  const service = new TechDiscSessionService({
    competition,
    createClient: () => client,
    onTelemetry: (playerId, telemetry) => {
      receivedPlayerId = playerId;
      receiveTelemetry?.(telemetry);
    },
    onError: (_playerId, message) => {
      throw new Error(message);
    },
    onThrowLimit: () => {},
  });

  const playerId = await service.createSession("Chris", "test-token");
  assert.equal(competition.getPlayer(playerId)?.displayName, "Chris");
  assert.equal(service.startPolling(playerId), true);

  const telemetry = await telemetryReceived;
  await scoredThrow;
  assert.equal(receivedPlayerId, playerId);

  const result = competition.getThrows()[0];
  assert.equal(result?.communityImpact.landingZone, "circle-1");
  assert.equal(result?.communityImpact.hungerDelta, -2);
  assert.ok(
    Math.abs((result?.competitiveScore.distanceToPin ?? 0) - 18.2) < 0.000001,
  );
  assert.equal(result?.techDiscTelemetry?.speedMph, 54);
  assert.equal(result?.thrownAt.getTime(), telemetry.thrownAt.getTime());
  assert.equal(service.closeSession(playerId), true);
});

test("stops polling when a one-throw player completes their round", async () => {
  const competition = new CompetitionEngine({
    competitionId: "competition-one-throw" as CompetitionId,
    repository: new InMemoryCompetitionRepository(),
  });
  const client = new FakeTechDiscClient([
    makeTelemetry("one-throw-limit"),
    makeTelemetry("must-not-be-scored"),
  ]);
  let resolveThrowLimit: (() => void) | undefined;
  const throwLimitReached = new Promise<void>((resolve) => {
    resolveThrowLimit = resolve;
  });
  const service = new TechDiscSessionService({
    competition,
    createClient: () => client,
    onTelemetry: () => {},
    onError: (_playerId, message) => {
      throw new Error(message);
    },
    onThrowLimit: () => resolveThrowLimit?.(),
  });

  const playerId = await service.createSession("Chris", "test-token", 1);
  service.startPolling(playerId);
  await throwLimitReached;

  assert.equal(competition.getPlayer(playerId)?.throwsPerPlayer, 1);
  assert.equal(competition.getThrows().length, 1);
  assert.equal(service.closeSession(playerId), true);
});

test("skips low-speed attempts and continues waiting for a scoreable throw", async () => {
  const competition = new CompetitionEngine({
    competitionId: "competition-2" as CompetitionId,
    repository: new InMemoryCompetitionRepository(),
  });
  const client = new FakeTechDiscClient([
    makeTelemetry("low-speed-throw", 5),
    makeTelemetry("full-speed-throw", 54),
  ]);
  const receivedTelemetries: HyzeroniThrow[] = [];
  let resolveScoreableTelemetry: (() => void) | undefined;
  let resolveScoredThrow: (() => void) | undefined;
  const scoreableTelemetryReceived = new Promise<void>((resolve) => {
    resolveScoreableTelemetry = resolve;
  });
  const scoredThrow = new Promise<void>((resolve) => {
    resolveScoredThrow = resolve;
  });
  competition.subscribe((event: GameEvent) => {
    if (event.type === "THROW_RECEIVED") resolveScoredThrow?.();
  });
  const service = new TechDiscSessionService({
    competition,
    createClient: () => client,
    onTelemetry: (_playerId, telemetry) => {
      receivedTelemetries.push(telemetry);
      if (telemetry.speedMph !== undefined && telemetry.speedMph >= 10) {
        resolveScoreableTelemetry?.();
      }
    },
    onError: (_playerId, message) => {
      throw new Error(message);
    },
    onThrowLimit: () => {},
  });

  const playerId = await service.createSession("Chris", "test-token");
  service.startPolling(playerId);
  await Promise.all([scoreableTelemetryReceived, scoredThrow]);

  assert.deepEqual(
    receivedTelemetries.map((telemetry) => telemetry.speedMph),
    [5, 54],
  );
  assert.equal(client.simulateFlightCalls, 1);
  assert.equal(competition.getThrows().length, 1);
  assert.equal(competition.getThrows()[0]?.techDiscTelemetry?.speedMph, 54);
  assert.equal(service.closeSession(playerId), true);
});
