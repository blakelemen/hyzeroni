import express from "express";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { Server as SocketIOServer } from "socket.io";
import { BehemothEngine } from "./domain/behemoth-engine.ts";
import { CompetitionEngine } from "./domain/competition-engine.ts";
import type { CompetitionRepository } from "./domain/competition-repository.ts";
import type { GameEvent } from "./domain/game-events.ts";
import type {
  CompetitionId,
  HyzeroniThrow,
  PlayerId,
  Throw,
  ThrowId,
} from "./domain/models.ts";
import { TechDiscSessionService } from "./application/techdisc-session-service.ts";
import type { TechDiscClient } from "./application/techdisc-session-service.ts";
import { InMemoryCompetitionRepository } from "./infrastructure/in-memory-competition-repository.ts";
import { InMemoryTechDiscResponseStore } from "./infrastructure/in-memory-techdisc-response-store.ts";
import {
  TechDiscAdapter,
  TechDiscApiError,
  TechDiscAuthenticationError,
  TechDiscResponseError,
} from "./infrastructure/techdisc-adapter.ts";
import type { TechDiscResponseStore } from "./infrastructure/techdisc-response-store.ts";

export interface ClientToServerEvents {
  "session:subscribe": (playerId: string) => void;
  "session:close": (playerId: string) => void;
}

export interface ServerToClientEvents {
  "session:telemetry": (telemetry: HyzeroniThrow) => void;
  "session:error": (payload: { message: string }) => void;
  "session:throw-limit": () => void;
  "game:event": (event: GameEvent) => void;
}

export interface HyzeroniServerOptions {
  staticRoot?: string;
  repository?: CompetitionRepository;
  behemoth?: BehemothEngine;
  responseStore?: TechDiscResponseStore;
  createTechDiscClient?: (token: string) => TechDiscClient;
}

export function createHyzeroniServer(options: HyzeroniServerOptions = {}) {
  const competitionId = globalThis.crypto.randomUUID() as CompetitionId;
  const behemoth = options.behemoth ?? new BehemothEngine();
  const competition = new CompetitionEngine({
    competitionId,
    repository: options.repository ?? new InMemoryCompetitionRepository(),
    behemoth,
  });
  const responseStore =
    options.responseStore ?? new InMemoryTechDiscResponseStore();
  const app = express();
  const httpServer = createServer(app);
  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(
    httpServer,
  );
  const sessionService = new TechDiscSessionService({
    competition,
    createClient:
      options.createTechDiscClient ??
      ((token) =>
        new TechDiscAdapter({
          token,
          responseStore,
        })),
    onTelemetry: (playerId, telemetry) => {
      io.to(playerRoom(playerId)).emit("session:telemetry", telemetry);
    },
    onError: (playerId, message) => {
      io.to(playerRoom(playerId)).emit("session:error", { message });
    },
    onThrowLimit: (playerId) => {
      io.to(playerRoom(playerId)).emit("session:throw-limit");
    },
  });

  competition.subscribe((event) => {
    io.emit("game:event", event);
  });

  app.use(express.json({ limit: "16kb" }));
  const staticRoot = resolve(options.staticRoot ?? process.cwd());
  app.get("/", (_request, response) => {
    response.sendFile(resolve(staticRoot, "index.html"));
  });
  app.get("/app.js", (_request, response) => {
    response.sendFile(resolve(staticRoot, "app.js"));
  });
  app.get("/styles.css", (_request, response) => {
    response.sendFile(resolve(staticRoot, "styles.css"));
  });

  app.get("/api/game", (_request, response) => {
    const players = competition.getPlayers();
    response.json({
      players: players.map((player) => ({
        id: player.id,
        displayName: player.displayName,
        throwsTaken: player.throwSlots.filter((slot) => slot !== null).length,
      })),
      recordedThrows: players.flatMap((player) =>
        player.throwSlots.flatMap((throwRecord) =>
          throwRecord
            ? [{ playerId: player.id, playerName: player.displayName, throwRecord }]
            : [],
        ),
      ).sort(
        (left, right) =>
          new Date(left.throwRecord.thrownAt).getTime() -
          new Date(right.throwRecord.thrownAt).getTime(),
      ),
      leaderboard: competition.getLeaderboard(),
      behemoth: {
        stage: behemoth.getCurrentStage(),
        hungerScore: behemoth.hungerScore,
        pizzasFed: behemoth.pizzasFed,
        deliveries: behemoth.deliveries,
      },
    });
  });

  app.post("/api/sessions", async (request, response, next) => {
    const body = asRecord(request.body);
    if (
      !body ||
      typeof body.displayName !== "string" ||
      typeof body.token !== "string" ||
      !body.displayName.trim() ||
      !body.token.trim()
    ) {
      response.status(400).json({ error: "Display name and TechDisc token are required." });
      return;
    }

    try {
      const playerId = await sessionService.createSession(
        body.displayName,
        body.token,
      );
      response.status(201).json({ playerId });
    } catch (error) {
      if (error instanceof TechDiscAuthenticationError) {
        response.status(error.status).json({ error: error.message });
        return;
      }
      if (
        error instanceof TechDiscApiError ||
        error instanceof TechDiscResponseError ||
        error instanceof TypeError
      ) {
        response.status(502).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.post("/api/throws", (request, response) => {
    const body = asRecord(request.body);
    const playerId = asPlayerId(body?.playerId);
    const telemetryId = asThrowId(body?.telemetryId);
    if (
      !playerId ||
      !telemetryId ||
      typeof body?.distanceToBasket !== "number" ||
      !Number.isFinite(body.distanceToBasket) ||
      body.distanceToBasket < 0
    ) {
      response.status(400).json({
        error: "Player, pending telemetry, and a non-negative basket distance are required.",
      });
      return;
    }

    try {
      const throwRecord: Throw = sessionService.recordThrow(
        playerId,
        telemetryId,
        body.distanceToBasket,
      );
      response.status(201).json({ throwRecord });
    } catch (error) {
      response.status(409).json({
        error: error instanceof Error ? error.message : "The throw could not be recorded.",
      });
    }
  });

  app.post("/api/sessions/:playerId/close", (request, response) => {
    const playerId = asPlayerId(request.params.playerId);
    if (!playerId || !sessionService.closeSession(playerId)) {
      response.status(404).json({ error: "TechDisc session was not found." });
      return;
    }
    response.status(204).end();
  });

  io.on("connection", (socket) => {
    socket.on("session:subscribe", async (rawPlayerId) => {
      const playerId = asPlayerId(rawPlayerId);
      if (!playerId) {
        socket.emit("session:error", { message: "TechDisc session was not found." });
        return;
      }
      await socket.join(playerRoom(playerId));
      if (!sessionService.startPolling(playerId)) {
        socket.emit("session:error", { message: "TechDisc session was not found." });
        await socket.leave(playerRoom(playerId));
      }
    });

    socket.on("session:close", (rawPlayerId) => {
      const playerId = asPlayerId(rawPlayerId);
      if (playerId) {
        sessionService.closeSession(playerId);
        void socket.leave(playerRoom(playerId));
      }
    });
  });

  app.use(
    (
      error: unknown,
      _request: express.Request,
      response: express.Response,
      _next: express.NextFunction,
    ) => {
      console.error(error);
      response.status(500).json({ error: "An unexpected server error occurred." });
    },
  );

  return {
    app,
    httpServer,
    io,
    competition,
    behemoth,
    sessionService,
    responseStore,
  };
}

function playerRoom(playerId: PlayerId): string {
  return `player:${playerId}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asPlayerId(value: unknown): PlayerId | null {
  return typeof value === "string" && isUuid(value)
    ? (value as PlayerId)
    : null;
}

function asThrowId(value: unknown): ThrowId | null {
  return typeof value === "string" && isUuid(value)
    ? (value as ThrowId)
    : null;
}

function isUuid(value: string): boolean {
  return /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(
    value,
  );
}
