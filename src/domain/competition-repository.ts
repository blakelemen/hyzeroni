import type {
  CompetitionId,
  Player,
  PlayerId,
  Throw,
} from "./models.ts";

export interface CompetitionRepository {
  addPlayer(competitionId: CompetitionId, player: Player): void;
  getPlayer(competitionId: CompetitionId, playerId: PlayerId): Player | undefined;
  getPlayers(competitionId: CompetitionId): readonly Player[];
  recordThrow(
    competitionId: CompetitionId,
    playerId: PlayerId,
    throwRecord: Throw,
  ): void;
  getThrows(competitionId: CompetitionId): readonly Throw[];
  getThrowsForPlayer(
    competitionId: CompetitionId,
    playerId: PlayerId,
  ): readonly Throw[];
}
