import assert from "node:assert/strict";
import test from "node:test";
import type { ThrowId } from "../domain/models.ts";
import {
  TechDiscAdapter,
  TechDiscAuthenticationError,
  TechDiscResponseError,
  TECHDISC_API_BASE_URL,
} from "./techdisc-adapter.ts";
import { InMemoryTechDiscResponseStore } from "./in-memory-techdisc-response-store.ts";

const telemetry = {
  throwTime: 1_700_000_000_000,
  speedMph: 54.2,
  spinRpm: 1200,
  hyzerAngle: -4,
  noseAngle: 1.5,
  launchAngle: 8,
  wobble: 2,
  warningStatus: "Measured throw",
  upsideDown: false,
  releaseState: {
    releaseHyzerAngle: -4,
    releaseNoseAngle: 1.5,
    gamma: 0.1,
    wx: 2,
    wy: 1,
  },
  flightNumbers: { speed: 9, glide: 5, turn: -1, weight: 175 },
};

test("authenticates, converts telemetry, and stores the raw response", async () => {
  const responseStore = new InMemoryTechDiscResponseStore();
  const rawBody = JSON.stringify(telemetry);
  let requestedUrl = "";
  let authorization = "";
  const adapter = new TechDiscAdapter({
    token: " play-token ",
    responseStore,
    fetcher: async (input, init) => {
      requestedUrl = String(input);
      authorization = new Headers(init?.headers).get("Authorization") ?? "";
      return new Response(rawBody, { status: 200 });
    },
    createThrowId: () => "throw-1" as ThrowId,
    now: () => new Date("2026-01-01T00:00:00.000Z"),
  });

  const result = await adapter.fetchLatestThrow(123);

  assert.equal(
    requestedUrl,
    `${TECHDISC_API_BASE_URL}/v2/throws/latest/wait?after_time=123`,
  );
  assert.equal(authorization, "Bearer play-token");
  assert.equal(result?.id, "throw-1");
  assert.equal(result?.throwTime, telemetry.throwTime);
  assert.equal(result?.thrownAt.toISOString(), new Date(telemetry.throwTime).toISOString());
  assert.equal(result?.speedMph, telemetry.speedMph);
  assert.equal(result?.warningStatus, telemetry.warningStatus);
  assert.deepEqual(result?.releaseState, telemetry.releaseState);
  assert.deepEqual(result?.flightNumbers, telemetry.flightNumbers);
  assert.equal(result?.upsideDown, false);

  const [storedResponse] = responseStore.getAll();
  assert.equal(storedResponse?.body, rawBody);
  assert.equal(storedResponse?.status, 200);
});

test("retries network and transient HTTP errors with bounded backoff", async () => {
  const responseStore = new InMemoryTechDiscResponseStore();
  const delays: number[] = [];
  let attempts = 0;
  const adapter = new TechDiscAdapter({
    token: "token",
    responseStore,
    fetcher: async () => {
      attempts += 1;
      if (attempts === 1) throw new TypeError("Network unavailable");
      if (attempts === 2) return new Response("busy", { status: 503 });
      if (attempts === 3) {
        return new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "0.25" },
        });
      }
      return new Response(JSON.stringify(telemetry), { status: 200 });
    },
    sleep: async (milliseconds) => {
      delays.push(milliseconds);
    },
    retry: { maxAttempts: 4, baseDelayMs: 100, maxDelayMs: 500 },
  });

  const result = await adapter.fetchLatestThrow(0);

  assert.ok(result);
  assert.equal(attempts, 4);
  assert.deepEqual(delays, [100, 200, 250]);
  assert.equal(responseStore.getAll().length, 3);
});

test("does not retry authentication failures and preserves their raw response", async () => {
  const responseStore = new InMemoryTechDiscResponseStore();
  let attempts = 0;
  const adapter = new TechDiscAdapter({
    token: "expired-token",
    responseStore,
    fetcher: async () => {
      attempts += 1;
      return new Response("unauthorized", { status: 401 });
    },
  });

  await assert.rejects(
    adapter.fetchLatestThrow(0),
    (error: unknown) =>
      error instanceof TechDiscAuthenticationError && error.status === 401,
  );
  assert.equal(attempts, 1);
  assert.equal(responseStore.getAll()[0]?.body, "unauthorized");
});

test("stores malformed successful responses before rejecting their telemetry", async () => {
  const responseStore = new InMemoryTechDiscResponseStore();
  const adapter = new TechDiscAdapter({
    token: "token",
    responseStore,
    fetcher: async () => new Response(JSON.stringify({ throwTime: "invalid" })),
  });

  await assert.rejects(
    adapter.fetchLatestThrow(0),
    TechDiscResponseError,
  );
  assert.equal(responseStore.getAll()[0]?.body, '{"throwTime":"invalid"}');
});

test("simulates measured telemetry and returns flight positions", async () => {
  const responseStore = new InMemoryTechDiscResponseStore();
  const path = {
    t: [0, 5],
    p: [
      [0, 0, 1],
      [30, 2, 0],
    ],
  };
  let requestedUrl = "";
  let requestInit: RequestInit | undefined;
  const adapter = new TechDiscAdapter({
    token: "play-token",
    responseStore,
    fetcher: async (input, init) => {
      requestedUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify(path), { status: 200 });
    },
  });

  const result = await adapter.simulateFlight({
    id: "throw-1" as ThrowId,
    throwTime: telemetry.throwTime,
    thrownAt: new Date(telemetry.throwTime),
    speedMph: telemetry.speedMph,
    spinRpm: telemetry.spinRpm,
    launchAngle: telemetry.launchAngle,
    releaseState: telemetry.releaseState,
    flightNumbers: telemetry.flightNumbers,
    upsideDown: telemetry.upsideDown,
  });

  assert.equal(requestedUrl, `${TECHDISC_API_BASE_URL}/v2/flights`);
  assert.equal(requestInit?.method, "POST");
  assert.equal(
    new Headers(requestInit?.headers).get("Authorization"),
    "Bearer play-token",
  );
  assert.equal(
    new Headers(requestInit?.headers).get("Content-Type"),
    "application/json",
  );
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    speedMph: telemetry.speedMph,
    spinRpm: telemetry.spinRpm,
    launchAngle: telemetry.launchAngle,
    releaseState: telemetry.releaseState,
    flightNumbers: telemetry.flightNumbers,
    maxVerticalDrop: 1,
    upsideDown: false,
  });
  assert.deepEqual(result, path);
  assert.equal(responseStore.getAll()[0]?.body, JSON.stringify(path));
});
