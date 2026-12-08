import assert from "node:assert/strict";
import test from "node:test";
import type { AddressInfo } from "node:net";
import { io, type Socket } from "socket.io-client";
import type { GameEvent } from "./domain/game-events.ts";
import type { HyzeroniThrow, PlayerId, ThrowId } from "./domain/models.ts";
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
    socket.emit("session:subscribe", playerId);
    const telemetry = await telemetryReceived;
    assert.equal(telemetry.speedMph, 54);

    const scoredThrow = waitForScoredThrow(socket);
    const scoreResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/throws`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId,
          telemetryId: telemetry.id,
          distanceToBasket: 18.2,
        }),
      },
    );
    assert.equal(scoreResponse.status, 201);
    const event = await scoredThrow;
    assert.equal(event.type, "THROW_RECEIVED");
    if (event.type === "THROW_RECEIVED") {
      assert.equal(event.throwRecord.communityImpact.landingZone, "circle-1");
      assert.equal(event.throwRecord.techDiscTelemetry?.speedMph, 54);
    }

    const stateResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/game`,
    );
    const state = (await stateResponse.json()) as {
      behemoth: { hungerScore: number };
      leaderboard: Array<{ playerName: string; bestDistanceToPin: number }>;
      recordedThrows: Array<{ playerName: string }>;
    };
    assert.equal(state.behemoth.hungerScore, -2);
    assert.equal(state.leaderboard[0]?.playerName, "Chris");
    assert.equal(state.leaderboard[0]?.bestDistanceToPin, 18.2);
    assert.equal(state.recordedThrows[0]?.playerName, "Chris");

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
