import type { CompetitionRepository } from "../domain/competition-repository.ts";
import type {
  CompetitionId,
  Player,
  PlayerId,
  Throw,
} from "../domain/models.ts";

interface StoredThrow {
  playerId: PlayerId;
  throwRecord: Throw;
}

interface CompetitionData {
  players: Map<PlayerId, Player>;
  throws: StoredThrow[];
}

export class InMemoryCompetitionRepository implements CompetitionRepository {
  private readonly competitions = new Map<CompetitionId, CompetitionData>();

  addPlayer(competitionId: CompetitionId, player: Player): void {
    const competition = this.getOrCreateCompetition(competitionId);
    if (competition.players.has(player.id)) {
      throw new Error(`Player ${player.id} is already registered.`);
    }

    competition.players.set(player.id, copyPlayer(player));
  }

  getPlayer(
    competitionId: CompetitionId,
    playerId: PlayerId,
  ): Player | undefined {
    const player = this.competitions.get(competitionId)?.players.get(playerId);
    return player ? copyPlayer(player) : undefined;
  }

  getPlayers(competitionId: CompetitionId): readonly Player[] {
    return [...(this.competitions.get(competitionId)?.players.values() ?? [])]
      .map(copyPlayer);
  }

  recordThrow(
    competitionId: CompetitionId,
    playerId: PlayerId,
    throwRecord: Throw,
  ): void {
    const competition = this.competitions.get(competitionId);
    const player = competition?.players.get(playerId);
    if (!competition || !player) {
      throw new Error(`Player ${playerId} is not registered in this competition.`);
    }

    const nextSlot = player.throwSlots.findIndex((slot) => slot === null);
    if (nextSlot === -1) {
      throw new Error(`Player ${playerId} has already used all three throws.`);
    }

    const throwSlots: [Throw | null, Throw | null, Throw | null] = [
      ...player.throwSlots,
    ];
    const storedThrow = copyThrow(throwRecord);
    throwSlots[nextSlot] = storedThrow;
    competition.players.set(playerId, { ...player, throwSlots });
    competition.throws.push({ playerId, throwRecord: storedThrow });
  }

  getThrows(competitionId: CompetitionId): readonly Throw[] {
    return (this.competitions.get(competitionId)?.throws ?? []).map(
      ({ throwRecord }) => copyThrow(throwRecord),
    );
  }

  getThrowsForPlayer(
    competitionId: CompetitionId,
    playerId: PlayerId,
  ): readonly Throw[] {
    return (this.competitions.get(competitionId)?.throws ?? [])
      .filter((storedThrow) => storedThrow.playerId === playerId)
      .map(({ throwRecord }) => copyThrow(throwRecord));
  }

  private getOrCreateCompetition(competitionId: CompetitionId): CompetitionData {
    let competition = this.competitions.get(competitionId);
    if (!competition) {
      competition = { players: new Map(), throws: [] };
      this.competitions.set(competitionId, competition);
    }
    return competition;
  }
}

function copyPlayer(player: Player): Player {
  const [first, second, third] = player.throwSlots;
  return {
    ...player,
    throwSlots: [
      first ? copyThrow(first) : null,
      second ? copyThrow(second) : null,
      third ? copyThrow(third) : null,
    ],
  };
}

function copyThrow(throwRecord: Throw): Throw {
  return {
    ...throwRecord,
    thrownAt: new Date(throwRecord.thrownAt.getTime()),
    competitiveScore: { ...throwRecord.competitiveScore },
    communityImpact: { ...throwRecord.communityImpact },
  };
}
