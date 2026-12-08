import assert from "node:assert/strict";
import test from "node:test";
import { CompetitionEngine } from "../domain/competition-engine.ts";
import { InMemoryCompetitionRepository } from "../infrastructure/in-memory-competition-repository.ts";
import type {
  CompetitionId,
  HyzeroniThrow,
  PlayerId,
  ThrowId,
} from "../domain/models.ts";
import {
  TechDiscSessionService,
  type TechDiscClient,
} from "./techdisc-session-service.ts";

class FakeTechDiscClient implements TechDiscClient {
  private nextThrow: HyzeroniThrow | null = {
    id: "techdisc-throw-1" as ThrowId,
    throwTime: 1_700_000_000_000,
    thrownAt: new Date(1_700_000_000_000),
    speedMph: 54,
  };

  async fetchServerTime(): Promise<number> {
    return 1_699_999_999_000;
  }

  async fetchLatestThrow(
    _afterTime: number,
    signal?: AbortSignal,
  ): Promise<HyzeroniThrow | null> {
    if (this.nextThrow) {
      const throwRecord = this.nextThrow;
      this.nextThrow = null;
      return throwRecord;
    }

    return new Promise((resolve) => {
      signal?.addEventListener("abort", () => resolve(null), { once: true });
    });
  }
}

test("associates telemetry with a player and records the classified result", async () => {
  const competition = new CompetitionEngine({
    competitionId: "competition-1" as CompetitionId,
    repository: new InMemoryCompetitionRepository(),
  });
  const client = new FakeTechDiscClient();
  let receivedPlayerId: PlayerId | undefined;
  let receiveTelemetry: ((telemetry: HyzeroniThrow) => void) | undefined;
  const telemetryReceived = new Promise<HyzeroniThrow>((resolve) => {
    receiveTelemetry = resolve;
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
  assert.equal(receivedPlayerId, playerId);
  const result = service.recordThrow(
    playerId,
    telemetry.id,
    18.2,
  );

  assert.equal(result.communityImpact.landingZone, "circle-1");
  assert.equal(result.communityImpact.hungerDelta, -2);
  assert.equal(result.techDiscTelemetry?.speedMph, 54);
  assert.equal(result.thrownAt.getTime(), telemetry.thrownAt.getTime());
  assert.equal(service.closeSession(playerId), true);
});
