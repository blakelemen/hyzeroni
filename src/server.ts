import express from "express";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { Server as SocketIOServer } from "socket.io";
import { BehemothEngine } from "./domain/behemoth-engine.ts";
import { CompetitionEngine } from "./domain/competition-engine.ts";
import { BASKET_DISTANCE_FROM_TEE_FEET } from "./domain/landing-distance.ts";
import type { CompetitionRepository } from "./domain/competition-repository.ts";
import type { GameEvent } from "./domain/game-events.ts";
import type {
  CompetitionId,
  HyzeroniThrow,
  PlayerId,
  ThrowsPerPlayer,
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
  techDiscToken?: string;
}

// Fixed, so a persistent repository finds the same competition after a restart.
const COMPETITION_ID = "benbrook-ranch-hole-4" as CompetitionId;

export function createHyzeroniServer(options: HyzeroniServerOptions = {}) {
  const configuredTechDiscToken =
    options.techDiscToken?.trim() || process.env.TECHDISC_TOKEN?.trim() || null;
  const competitionId = COMPETITION_ID;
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
  app.use("/images", express.static(resolve(staticRoot, "images")));
  app.use("/ui", express.static(resolve(staticRoot, "ui")));

  app.get("/api/config", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.json({
      techDiscTokenConfigured: configuredTechDiscToken !== null,
    });
  });

  app.get("/api/game", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const players = competition.getPlayers();
    response.json({
      basketDistanceFromTeeFeet: BASKET_DISTANCE_FROM_TEE_FEET,
      players: players.map((player) => ({
        id: player.id,
        displayName: player.displayName,
        throwsTaken: player.throwSlots.filter((slot) => slot !== null).length,
        throwsPerPlayer: player.throwsPerPlayer,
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
        effectiveHungerScore: behemoth.effectiveHungerScore,
        pizzasFed: behemoth.pizzasFed,
        deliveries: behemoth.deliveries,
      },
    });
  });

  app.post("/api/sessions", async (request, response, next) => {
    const body = asRecord(request.body);
    const throwsPerPlayer = body
      ? asThrowsPerPlayer(body.throwsPerPlayer)
      : null;
    if (
      !body ||
      typeof body.displayName !== "string" ||
      !body.displayName.trim()
    ) {
      response.status(400).json({ error: "A player name is required." });
      return;
    }
    const token =
      typeof body.token === "string" && body.token.trim()
        ? body.token.trim()
        : configuredTechDiscToken;
    if (!token) {
      response.status(400).json({
        error:
          "A TechDisc token is required. Enter one or configure TECHDISC_TOKEN on the server.",
      });
      return;
    }
    if (throwsPerPlayer === null) {
      response.status(400).json({ error: "Throw limit must be 1 or 3." });
      return;
    }

    try {
      const playerId = await sessionService.createSession(
        body.displayName,
        token,
        throwsPerPlayer,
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

  app.post("/api/sessions/:playerId/close", (request, response) => {
    const playerId = asPlayerId(request.params.playerId);
    if (!playerId || !sessionService.closeSession(playerId)) {
      response.status(404).json({ error: "TechDisc session was not found." });
      return;
    }
    response.status(204).end();
  });

  app.post("/api/sessions/:playerId/players", (request, response) => {
    const previousPlayerId = asPlayerId(request.params.playerId);
    const body = asRecord(request.body);
    const throwsPerPlayer = body
      ? asThrowsPerPlayer(body.throwsPerPlayer)
      : null;
    if (
      !previousPlayerId ||
      !body ||
      typeof body.displayName !== "string" ||
      !body.displayName.trim() ||
      throwsPerPlayer === null
    ) {
      response.status(400).json({
        error: "A player name and a throw limit of 1 or 3 are required.",
      });
      return;
    }

    const playerId = sessionService.addPlayer(
      previousPlayerId,
      body.displayName,
      throwsPerPlayer,
    );
    if (!playerId) {
      response.status(409).json({
        error: "The previous player must finish their selected throws first.",
      });
      return;
    }
    response.status(201).json({ playerId });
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

function isUuid(value: string): boolean {
  return /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(
    value,
  );
}

function asThrowsPerPlayer(value: unknown): ThrowsPerPlayer | null {
  if (value === undefined) return 3;
  return value === 1 || value === 3 ? value : null;
}
