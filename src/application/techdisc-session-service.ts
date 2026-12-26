import { CompetitionEngine } from "../domain/competition-engine.ts";
import {
  calculateDistanceToBasket,
  summarizeFlightPath,
} from "../domain/landing-distance.ts";
import { TechDiscApiError } from "../infrastructure/techdisc-adapter.ts";
import type {
  DistanceFeet,
  HyzeroniThrow,
  PlayerId,
  SimulatedFlightPath,
  ThrowId,
  ThrowsPerPlayer,
} from "../domain/models.ts";

export interface TechDiscClient {
  fetchServerTime(signal?: AbortSignal): Promise<number>;
  fetchLatestThrow(
    afterTime: number,
    signal?: AbortSignal,
  ): Promise<HyzeroniThrow | null>;
  simulateFlight(
    telemetry: HyzeroniThrow,
    signal?: AbortSignal,
  ): Promise<SimulatedFlightPath>;
}

interface TechDiscSession {
  client: TechDiscClient;
  cursor: number;
  pendingThrows: Map<ThrowId, HyzeroniThrow>;
  controller?: AbortController;
  polling: boolean;
}

export interface TechDiscSessionServiceOptions {
  competition: CompetitionEngine;
  createClient: (token: string) => TechDiscClient;
  onTelemetry: (playerId: PlayerId, telemetry: HyzeroniThrow) => void;
  onError: (playerId: PlayerId, message: string) => void;
  onThrowLimit: (playerId: PlayerId) => void;
}

export class TechDiscSessionService {
  private readonly sessions = new Map<PlayerId, TechDiscSession>();
  private readonly options: TechDiscSessionServiceOptions;

  constructor(options: TechDiscSessionServiceOptions) {
    this.options = options;
  }

  async createSession(
    displayName: string,
    token: string,
    throwsPerPlayer: ThrowsPerPlayer = 3,
  ): Promise<PlayerId> {
    const client = this.options.createClient(token);
    const cursor = await client.fetchServerTime();
    const playerId = globalThis.crypto.randomUUID() as PlayerId;
    this.options.competition.registerPlayer(
      playerId,
      displayName,
      throwsPerPlayer,
    );
    this.sessions.set(playerId, {
      client,
      cursor,
      pendingThrows: new Map(),
      polling: false,
    });
    return playerId;
  }

  addPlayer(
    previousPlayerId: PlayerId,
    displayName: string,
    throwsPerPlayer: ThrowsPerPlayer = 3,
  ): PlayerId | null {
    const session = this.sessions.get(previousPlayerId);
    const previousPlayer = this.options.competition.getPlayer(previousPlayerId);
    if (!session || !previousPlayer) return null;

    const throwsTaken = previousPlayer.throwSlots.filter(
      (throwRecord) => throwRecord !== null,
    ).length;
    if (throwsTaken < previousPlayer.throwsPerPlayer) return null;

    const playerId = globalThis.crypto.randomUUID() as PlayerId;
    this.options.competition.registerPlayer(
      playerId,
      displayName,
      throwsPerPlayer,
    );
    this.sessions.delete(previousPlayerId);
    this.sessions.set(playerId, session);
    return playerId;
  }

  startPolling(playerId: PlayerId): boolean {
    const session = this.sessions.get(playerId);
    if (!session) return false;
    for (const telemetry of session.pendingThrows.values()) {
      this.options.onTelemetry(playerId, telemetry);
    }
    if (session.polling) return true;

    const controller = new AbortController();
    session.controller = controller;
    session.polling = true;
    void this.poll(playerId, session, controller.signal);
    return true;
  }

  closeSession(playerId: PlayerId): boolean {
    const session = this.sessions.get(playerId);
    if (!session) return false;
    session.controller?.abort();
    this.sessions.delete(playerId);
    return true;
  }

  private async poll(
    playerId: PlayerId,
    session: TechDiscSession,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      for (const telemetry of session.pendingThrows.values()) {
        if (!(await this.scoreTelemetry(playerId, session, telemetry, signal))) {
          return;
        }
      }

      while (!signal.aborted) {
        const player = this.options.competition.getPlayer(playerId);
        if (!player) return;

        const throwsTaken = player.throwSlots.filter(
          (throwRecord) => throwRecord !== null,
        ).length;
        if (throwsTaken >= player.throwsPerPlayer) {
          this.options.onThrowLimit(playerId);
          return;
        }
        if (throwsTaken + session.pendingThrows.size >= player.throwsPerPlayer) {
          return;
        }

        try {
          const telemetry = await session.client.fetchLatestThrow(
            session.cursor,
            signal,
          );
          if (!telemetry) continue;

          session.cursor = telemetry.throwTime;
          this.options.onTelemetry(playerId, telemetry);
          if (telemetry.speedMph !== undefined && telemetry.speedMph < 10) {
            continue;
          }
          session.pendingThrows.set(telemetry.id, telemetry);
          if (
            !(await this.scoreTelemetry(playerId, session, telemetry, signal))
          ) {
            return;
          }
        } catch (error) {
          if (signal.aborted || isAbortError(error)) return;
          if (
            error instanceof TechDiscApiError &&
            (error.status === 400 || error.status === 404)
          ) {
            try {
              session.cursor = await session.client.fetchServerTime(signal);
              continue;
            } catch (recoveryError) {
              if (signal.aborted || isAbortError(recoveryError)) return;
              this.options.onError(playerId, errorMessage(recoveryError));
              return;
            }
          }
          this.options.onError(playerId, errorMessage(error));
          return;
        }
      }
    } finally {
      session.polling = false;
    }
  }

  private async scoreTelemetry(
    playerId: PlayerId,
    session: TechDiscSession,
    telemetry: HyzeroniThrow,
    signal: AbortSignal,
  ): Promise<boolean> {
    let distanceToBasket: DistanceFeet;
    let flight: SimulatedFlightPath;
    try {
      flight = await session.client.simulateFlight(telemetry, signal);
      distanceToBasket = calculateDistanceToBasket(flight);
    } catch (error) {
      if (!signal.aborted) {
        this.options.onError(
          playerId,
          `Unable to score this throw: ${errorMessage(error)}`,
        );
      }
      return false;
    }

    if (signal.aborted) return false;
    this.options.competition.recordThrow(
      playerId,
      distanceToBasket,
      telemetry,
      summarizeFlightPath(flight),
    );
    session.pendingThrows.delete(telemetry.id);

    const player = this.options.competition.getPlayer(playerId);
    const throwsTaken =
      player?.throwSlots.filter((slot) => slot !== null).length ?? 0;
    if (player && throwsTaken >= player.throwsPerPlayer) {
      session.controller?.abort();
      this.options.onThrowLimit(playerId);
      return false;
    }
    return true;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "TechDisc polling failed.";
}
