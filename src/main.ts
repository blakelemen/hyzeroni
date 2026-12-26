import {
  archiveCompetition,
  FileCompetitionRepository,
} from "./infrastructure/file-competition-repository.ts";
import { createHyzeroniServer } from "./server.ts";

const port = Number(process.env.PORT ?? 8000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new RangeError("PORT must be an integer between 1 and 65535.");
}

const dataFile = process.env.HYZERONI_DATA_FILE ?? "data/competition.json";
if (process.argv.includes("--new-game")) {
  const archivePath = archiveCompetition(dataFile);
  console.log(
    archivePath
      ? `Starting a new competition. The last one is kept in ${archivePath}`
      : "Starting a new competition.",
  );
}

const { httpServer } = createHyzeroniServer({
  repository: new FileCompetitionRepository(dataFile),
});
httpServer.listen(port, () => {
  console.log(`Hyzeroni server listening on http://localhost:${port}`);
});
