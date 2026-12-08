import { CompetitionEngine } from "../domain/competition-engine.ts";
import { TechDiscApiError } from "../infrastructure/techdisc-adapter.ts";
import type {
  DistanceFeet,
  HyzeroniThrow,
  PlayerId,
  Throw,
  ThrowId,
} from "../domain/models.ts";

export interface TechDiscClient {
  fetchServerTime(signal?: AbortSignal): Promise<number>;
  fetchLatestThrow(
    afterTime: number,
    signal?: AbortSignal,
  ): Promise<HyzeroniThrow | null>;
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
  ): Promise<PlayerId> {
    const client = this.options.createClient(token);
    const cursor = await client.fetchServerTime();
    const playerId = globalThis.crypto.randomUUID() as PlayerId;
    this.options.competition.registerPlayer(playerId, displayName);
    this.sessions.set(playerId, {
      client,
      cursor,
      pendingThrows: new Map(),
      polling: false,
    });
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

  recordThrow(
    playerId: PlayerId,
    telemetryId: ThrowId,
    distanceToBasket: number,
  ): Throw {
    if (!Number.isFinite(distanceToBasket) || distanceToBasket < 0) {
      throw new RangeError("Distance to basket must be finite and non-negative.");
    }

    const session = this.sessions.get(playerId);
    const telemetry = session?.pendingThrows.get(telemetryId);
    if (!session || !telemetry) {
      throw new Error("The TechDisc throw is not pending for this player.");
    }

    const result = this.options.competition.recordThrow(
      playerId,
      distanceToBasket as DistanceFeet,
      telemetry,
    );
    session.pendingThrows.delete(telemetryId);

    const player = this.options.competition.getPlayer(playerId);
    if (player?.throwSlots.every((slot) => slot !== null)) {
      session.controller?.abort();
      this.sessions.delete(playerId);
      this.options.onThrowLimit(playerId);
    }

    return result;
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
      while (!signal.aborted) {
        const player = this.options.competition.getPlayer(playerId);
        if (!player) return;

        const throwsTaken = player.throwSlots.filter(
          (throwRecord) => throwRecord !== null,
        ).length;
        if (throwsTaken >= 3) {
          this.options.onThrowLimit(playerId);
          return;
        }
        if (throwsTaken + session.pendingThrows.size >= 3) return;

        try {
          const telemetry = await session.client.fetchLatestThrow(
            session.cursor,
            signal,
          );
          if (!telemetry) continue;

          session.cursor = telemetry.throwTime;
          session.pendingThrows.set(telemetry.id, telemetry);
          this.options.onTelemetry(playerId, telemetry);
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
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "TechDisc polling failed.";
}
