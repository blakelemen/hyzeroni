import assert from "node:assert/strict";
import test from "node:test";
import type { AddressInfo } from "node:net";
import { io, type Socket } from "socket.io-client";
import type { GameEvent } from "./domain/game-events.ts";
import type {
  HyzeroniThrow,
  PlayerId,
  SimulatedFlightPath,
  ThrowId,
} from "./domain/models.ts";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "./server.ts";
import type { TechDiscClient } from "./application/techdisc-session-service.ts";
import { createHyzeroniServer } from "./server.ts";

class FixtureTechDiscClient implements TechDiscClient {
  private nextThrow: HyzeroniThrow | null = {
    id: "00000000-0000-4000-8000-000000000001" as ThrowId,
    throwTime: 1_700_000_000_000,
    thrownAt: new Date(1_700_000_000_000),
    speedMph: 54,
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
      if (signal?.aborted) {
        resolve(null);
        return;
      }
      signal?.addEventListener("abort", () => resolve(null), { once: true });
    });
  }

  async simulateFlight(): Promise<SimulatedFlightPath> {
    return {
      t: [0, 5],
      p: [
        [0, 0, 1],
        [181.8 * 0.3048, 0, 0],
      ],
    };
  }
}

test("connects telemetry to a scored throw and streams game results", async () => {
  const server = createHyzeroniServer({
    createTechDiscClient: () => new FixtureTechDiscClient(),
  });
  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const address = server.httpServer.address() as AddressInfo;
  const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(
    `http://127.0.0.1:${address.port}`,
    { transports: ["websocket"], reconnection: false },
  );

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    const sessionResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/sessions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: "Chris", token: "fixture-token" }),
      },
    );
    assert.equal(sessionResponse.status, 201);
    const { playerId } = (await sessionResponse.json()) as {
      playerId: PlayerId;
    };

    const telemetryReceived = new Promise<HyzeroniThrow>((resolve) => {
      socket.once("session:telemetry", resolve);
    });
    const scoredThrow = waitForScoredThrow(socket);
    const leaderboardUpdated = waitForLeaderboardUpdate(socket);
    socket.emit("session:subscribe", playerId);
    const telemetry = await telemetryReceived;
    assert.equal(telemetry.speedMph, 54);

    const event = await scoredThrow;
    const leaderboardEvent = await leaderboardUpdated;
    assert.equal(event.type, "THROW_RECEIVED");
    if (event.type === "THROW_RECEIVED") {
      assert.equal(event.throwRecord.communityImpact.landingZone, "circle-1");
      assert.equal(event.throwRecord.techDiscTelemetry?.speedMph, 54);
    }
    assert.equal(leaderboardEvent.entries[0]?.playerName, "Chris");
    assert.ok(
      Math.abs(
        (leaderboardEvent.entries[0]?.bestDistanceToPin ?? 0) - 18.2,
      ) < 0.000001,
    );

    const stateResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/game`,
    );
    assert.equal(stateResponse.headers.get("cache-control"), "no-store");
    const state = (await stateResponse.json()) as {
      basketDistanceFromTeeFeet: number;
      behemoth: {
        stage: string;
        hungerScore: number;
        deliveries: number;
        pizzasFed: number;
      };
      leaderboard: Array<{ playerName: string; bestDistanceToPin: number }>;
      recordedThrows: Array<{ playerName: string }>;
    };
    assert.equal(state.basketDistanceFromTeeFeet, 200);
    assert.equal(state.behemoth.hungerScore, -2);
    assert.equal(state.behemoth.deliveries, 1);
    assert.equal(state.behemoth.pizzasFed, 0);
    assert.equal(state.behemoth.stage, "Sleeping");
    assert.equal(state.leaderboard[0]?.playerName, "Chris");
    assert.ok(
      Math.abs((state.leaderboard[0]?.bestDistanceToPin ?? 0) - 18.2) <
        0.000001,
    );
    assert.equal(state.recordedThrows[0]?.playerName, "Chris");

    for (const stage of [
      "sleeping",
      "dormant",
      "hungry",
      "awakened",
      "massive",
      "legendary",
    ]) {
      const behemothImageResponse = await fetch(
        `http://127.0.0.1:${address.port}/images/behemoth/${stage}.png`,
      );
      assert.equal(behemothImageResponse.status, 200, `${stage} image is served`);
      assert.match(
        behemothImageResponse.headers.get("content-type") ?? "",
        /^image\/png/,
        `${stage} image has the PNG content type`,
      );
    }

    const closeResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/sessions/${playerId}/close`,
      { method: "POST" },
    );
    assert.equal(closeResponse.status, 204);
  } finally {
    socket.disconnect();
    await new Promise<void>((resolve) => server.io.close(() => resolve()));
  }
});

function waitForScoredThrow(
  socket: Socket<ServerToClientEvents, ClientToServerEvents>,
): Promise<Extract<GameEvent, { type: "THROW_RECEIVED" }>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("game:event", onGameEvent);
      reject(new Error("Timed out waiting for the scored throw event."));
    }, 3000);
    const onGameEvent = (event: GameEvent) => {
      if (event.type !== "THROW_RECEIVED") return;
      clearTimeout(timeout);
      socket.off("game:event", onGameEvent);
      resolve(event);
    };
    socket.on("game:event", onGameEvent);
  });
}

function waitForLeaderboardUpdate(
  socket: Socket<ServerToClientEvents, ClientToServerEvents>,
): Promise<Extract<GameEvent, { type: "LEADERBOARD_UPDATED" }>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("game:event", onGameEvent);
      reject(new Error("Timed out waiting for the leaderboard update event."));
    }, 3000);
    const onGameEvent = (event: GameEvent) => {
      if (event.type !== "LEADERBOARD_UPDATED") return;
      clearTimeout(timeout);
      socket.off("game:event", onGameEvent);
      resolve(event);
    };
    socket.on("game:event", onGameEvent);
  });
}
