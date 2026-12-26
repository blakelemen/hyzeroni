import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname } from "node:path";
import type { CompetitionId, Player, PlayerId, Throw } from "../domain/models.ts";
import { InMemoryCompetitionRepository } from "./in-memory-competition-repository.ts";

interface SavedCompetitions {
  version: 1;
  players: { competitionId: CompetitionId; player: Player }[];
  throws: {
    competitionId: CompetitionId;
    playerId: PlayerId;
    throwRecord: Throw;
  }[];
}

/**
 * Keeps players and throws in a JSON file so standings survive a restart.
 * TechDisc tokens and sessions are never written.
 */
export class FileCompetitionRepository extends InMemoryCompetitionRepository {
  private readonly path: string;
  private readonly saved: SavedCompetitions = {
    version: 1,
    players: [],
    throws: [],
  };

  constructor(path: string) {
    super();
    this.path = path;
    if (!existsSync(path)) return;

    const loaded = readSavedCompetitions(path);
    for (const { competitionId, player } of loaded.players) {
      super.addPlayer(competitionId, player);
    }
    for (const { competitionId, playerId, throwRecord } of loaded.throws) {
      super.recordThrow(competitionId, playerId, throwRecord);
    }
    this.saved = loaded;
  }

  override addPlayer(competitionId: CompetitionId, player: Player): void {
    super.addPlayer(competitionId, player);
    this.saved.players.push({ competitionId, player });
    this.save();
  }

  override recordThrow(
    competitionId: CompetitionId,
    playerId: PlayerId,
    throwRecord: Throw,
  ): void {
    super.recordThrow(competitionId, playerId, throwRecord);
    this.saved.throws.push({ competitionId, playerId, throwRecord });
    this.save();
  }

  /** Write a full copy, then swap it in, so a crash cannot leave half a file. */
  private save(): void {
    const temporaryPath = `${this.path}.tmp`;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      writeFileSync(temporaryPath, JSON.stringify(this.saved));
      renameSync(temporaryPath, this.path);
    } catch (error) {
      // Play goes on from memory; the next throw writes everything again.
      console.error(`Standings could not be saved to ${this.path}.`, error);
    }
  }
}

/** Set the saved competition aside under a dated name. Nothing is deleted. */
export function archiveCompetition(path: string): string | null {
  if (!existsSync(path)) return null;
  const extension = extname(path);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const archivePath = `${path.slice(0, path.length - extension.length)}-${stamp}${extension}`;
  renameSync(path, archivePath);
  return archivePath;
}

function readSavedCompetitions(path: string): SavedCompetitions {
  let saved: SavedCompetitions;
  try {
    saved = JSON.parse(readFileSync(path, "utf8")) as SavedCompetitions;
    if (
      saved.version !== 1 ||
      !Array.isArray(saved.players) ||
      !Array.isArray(saved.throws)
    ) {
      throw new Error("Unrecognized format.");
    }
  } catch (error) {
    throw new Error(
      `Saved standings in ${path} could not be read. Fix the file, or run "npm run new-game" to set it aside and start fresh.`,
      { cause: error },
    );
  }

  for (const { throwRecord } of saved.throws) {
    throwRecord.thrownAt = new Date(throwRecord.thrownAt);
    if (throwRecord.techDiscTelemetry) {
      throwRecord.techDiscTelemetry.thrownAt = new Date(
        throwRecord.techDiscTelemetry.thrownAt,
      );
    }
  }
  return saved;
}
