import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BehemothEngine } from "../domain/behemoth-engine.ts";
import { CompetitionEngine } from "../domain/competition-engine.ts";
import type {
  CompetitionId,
  DistanceFeet,
  PlayerId,
} from "../domain/models.ts";
import {
  archiveCompetition,
  FileCompetitionRepository,
} from "./file-competition-repository.ts";

const competitionId = "competition-1" as CompetitionId;
const playerA = "player-a" as PlayerId;
const playerB = "player-b" as PlayerId;
const playerC = "player-c" as PlayerId;

function start(path: string) {
  const behemoth = new BehemothEngine();
  const engine = new CompetitionEngine({
    competitionId,
    repository: new FileCompetitionRepository(path),
    behemoth,
  });
  const snapshot = () => ({
    leaderboard: engine.getLeaderboard(),
    throws: engine.getThrows(),
    stage: behemoth.getCurrentStage(),
    hunger: behemoth.hungerScore,
    effectiveHunger: behemoth.effectiveHungerScore,
    fed: behemoth.pizzasFed,
    deliveries: behemoth.deliveries,
  });
  return { engine, snapshot };
}

function withDirectory(run: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "hyzeroni-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("restores standings and the Behemoth after a restart", () => {
  withDirectory((directory) => {
    const path = join(directory, "data", "competition.json");
    const { engine, snapshot } = start(path);
    engine.registerPlayer(playerA, "Ada");
    engine.registerPlayer(playerB, "Bea");
    engine.registerPlayer(playerC, "Cal", 1);
    for (const [player, feet] of [
      [playerB, 90],
      [playerB, 80],
      [playerB, 100],
      [playerA, 50],
      [playerA, 60],
      [playerC, 70],
      [playerA, 40],
    ] as const) {
      engine.recordThrow(player, feet as DistanceFeet);
    }
    const before = snapshot();
    assert.equal(before.hunger, 5);
    assert.equal(before.effectiveHunger, 3);

    const restarted = start(path);
    assert.deepEqual(restarted.snapshot(), before);

    // The restored game keeps playing by the same rules.
    assert.throws(
      () => restarted.engine.recordThrow(playerA, 5 as DistanceFeet),
      /all three throws/,
    );
  });
});

test("sets a finished competition aside without deleting it", () => {
  withDirectory((directory) => {
    const path = join(directory, "competition.json");
    assert.equal(archiveCompetition(path), null);
    start(path).engine.registerPlayer(playerA, "Ada");
    const contents = readFileSync(path, "utf8");

    const archivePath = archiveCompetition(path);
    assert.ok(archivePath);
    assert.equal(existsSync(path), false);
    assert.equal(readFileSync(archivePath, "utf8"), contents);
    assert.equal(start(path).snapshot().leaderboard.length, 0);
  });
});

test("refuses to overwrite standings it cannot read", () => {
  withDirectory((directory) => {
    const path = join(directory, "competition.json");
    writeFileSync(path, "{ damaged");
    assert.throws(() => start(path), /could not be read/);
    assert.equal(readFileSync(path, "utf8"), "{ damaged");
  });
});
