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
  private readonly throws: HyzeroniThrow[];

  constructor(throws = [makeFixtureThrow(1)]) {
    this.throws = [...throws];
  }

  async fetchServerTime(): Promise<number> {
    return 1_699_999_999_000;
  }

  async fetchLatestThrow(
    _afterTime: number,
    signal?: AbortSignal,
  ): Promise<HyzeroniThrow | null> {
    const throwRecord = this.throws.shift();
    if (throwRecord) return throwRecord;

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
        [131.8 * 0.3048, 0, 0],
      ],
    };
  }
}

function makeFixtureThrow(number: number): HyzeroniThrow {
  const throwTime = 1_700_000_000_000 + number * 1000;
  return {
    id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}` as ThrowId,
    throwTime,
    thrownAt: new Date(throwTime),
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
    assert.equal(state.basketDistanceFromTeeFeet, 150);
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

    for (const removedAssetPath of [
      "/scene.js",
      "/vendor/three/three.module.js",
      "/vendor/three/three.core.js",
    ]) {
      const removedAssetResponse = await fetch(
        `http://127.0.0.1:${address.port}${removedAssetPath}`,
      );
      assert.equal(
        removedAssetResponse.status,
        404,
        `${removedAssetPath} is removed`,
      );
    }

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
      // Drain the body so the connection closes and io.close() can finish.
      await behemothImageResponse.arrayBuffer();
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

test("registers the selected throw limit for a new leaderboard player", async () => {
  const server = createHyzeroniServer({
    createTechDiscClient: () =>
      new FixtureTechDiscClient([makeFixtureThrow(1)]),
  });
  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const address = server.httpServer.address() as AddressInfo;

  try {
    const sessionResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/sessions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: "One Throw",
          token: "fixture-token",
          throwsPerPlayer: 1,
        }),
      },
    );
    assert.equal(sessionResponse.status, 201);
    const { playerId } = (await sessionResponse.json()) as {
      playerId: PlayerId;
    };

    const stateResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/game`,
    );
    const state = (await stateResponse.json()) as {
      players: Array<{ id: PlayerId; throwsPerPlayer: number }>;
      leaderboard: Array<{
        playerId: PlayerId;
        throwsTaken: number;
        throwsPerPlayer: number;
      }>;
    };
    assert.equal(
      state.players.find((player) => player.id === playerId)?.throwsPerPlayer,
      1,
    );
    assert.deepEqual(
      state.leaderboard.find((entry) => entry.playerId === playerId),
      {
        rank: 1,
        playerId,
        playerName: "One Throw",
        throwsTaken: 0,
        throwsPerPlayer: 1,
        bestThrowId: null,
        bestDistanceToPin: null,
      },
    );

    const closeResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/sessions/${playerId}/close`,
      { method: "POST" },
    );
    assert.equal(closeResponse.status, 204);
  } finally {
    await new Promise<void>((resolve) => server.io.close(() => resolve()));
  }
});

test("adds a new player after three throws without creating another TechDisc client", async () => {
  const client = new FixtureTechDiscClient([
    makeFixtureThrow(1),
    makeFixtureThrow(2),
    makeFixtureThrow(3),
    makeFixtureThrow(4),
  ]);
  let clientCreations = 0;
  const server = createHyzeroniServer({
    createTechDiscClient: () => {
      clientCreations += 1;
      return client;
    },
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
    const { playerId: firstPlayerId } = (await sessionResponse.json()) as {
      playerId: PlayerId;
    };

    const threeThrows = waitForScoredThrows(socket, 3);
    const throwLimit = waitForThrowLimit(socket);
    socket.emit("session:subscribe", firstPlayerId);
    await Promise.all([threeThrows, throwLimit]);

    const nextPlayerResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/sessions/${firstPlayerId}/players`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: "Sam" }),
      },
    );
    assert.equal(nextPlayerResponse.status, 201);
    const { playerId: nextPlayerId } = (await nextPlayerResponse.json()) as {
      playerId: PlayerId;
    };
    const fourthThrow = waitForScoredThrow(socket);
    socket.emit("session:subscribe", nextPlayerId);
    const event = await fourthThrow;

    assert.equal(event.playerId, nextPlayerId);
    assert.equal(clientCreations, 1);
    assert.equal(server.competition.getPlayers().length, 2);
    assert.equal(server.competition.getPlayer(firstPlayerId)?.displayName, "Chris");
    assert.equal(server.competition.getPlayer(nextPlayerId)?.displayName, "Sam");
    assert.equal(server.competition.getPlayer(nextPlayerId)?.throwSlots.filter(Boolean).length, 1);
  } finally {
    socket.disconnect();
    await new Promise<void>((resolve) => server.io.close(() => resolve()));
  }
});

function waitForScoredThrows(
  socket: Socket<ServerToClientEvents, ClientToServerEvents>,
  count: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let scoredThrows = 0;
    const timeout = setTimeout(() => {
      socket.off("game:event", onGameEvent);
      reject(new Error(`Timed out waiting for ${count} scored throws.`));
    }, 3000);
    const onGameEvent = (event: GameEvent) => {
      if (event.type !== "THROW_RECEIVED") return;
      scoredThrows += 1;
      if (scoredThrows !== count) return;
      clearTimeout(timeout);
      socket.off("game:event", onGameEvent);
      resolve();
    };
    socket.on("game:event", onGameEvent);
  });
}

function waitForThrowLimit(
  socket: Socket<ServerToClientEvents, ClientToServerEvents>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("session:throw-limit", onThrowLimit);
      reject(new Error("Timed out waiting for the three-throw limit."));
    }, 3000);
    const onThrowLimit = () => {
      clearTimeout(timeout);
      socket.off("session:throw-limit", onThrowLimit);
      resolve();
    };
    socket.on("session:throw-limit", onThrowLimit);
  });
}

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

test("serves the leaderboard module and artwork", async () => {
  const server = createHyzeroniServer();
  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const { port } = server.httpServer.address() as AddressInfo;
  try {
    for (const [file, type] of [
      ["leaderboard.js", "javascript"],
      ["leaderboard.css", "css"],
      ["frame.png", "image/png"],
    ]) {
      const response = await fetch(
        `http://127.0.0.1:${port}/ui/leaderboard/${file}`,
      );
      await response.arrayBuffer();
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", new RegExp(type));
    }
  } finally {
    await new Promise<void>((resolve) => server.io.close(() => resolve()));
  }
});
