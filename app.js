import { createThrowCard } from "/ui/game/throw-card.js";
import { createThrowLog } from "/ui/game/throw-log.js";
import { zoneLabel } from "/ui/game/throws.js";
import { createLeaderboard } from "/ui/leaderboard/leaderboard.js";
import { createScene } from "/ui/scene/scene.js";

const form = document.querySelector("#connection-form");
const playerNameInput = document.querySelector("#player-name");
const throwsPerPlayerInput = document.querySelector("#throws-per-player");
const tokenField = document.querySelector("#token-field");
const tokenInput = document.querySelector("#token");
const connectButton = document.querySelector("#connect-button");
const disconnectButton = document.querySelector("#disconnect-button");
const connectionIndicator = document.querySelector("#connection-indicator");
const connectionStatus = document.querySelector("#connection-status");
const basketDistance = document.querySelector("#basket-distance-from-tee");
const throwCount = document.querySelector("#throw-count");
const gameMessage = document.querySelector("#game-message");
const behemothStage = document.querySelector("#behemoth-stage");
const behemothImage = document.querySelector("#behemoth-image");
const behemothPreviewLabel = document.querySelector("#behemoth-preview-label");
const decreaseBehemothButton = document.querySelector("#behemoth-decrease-button");
const increaseBehemothButton = document.querySelector("#behemoth-increase-button");
const resetBehemothButton = document.querySelector("#behemoth-reset-button");
const hungerScore = document.querySelector("#hunger-score");
const pizzasFed = document.querySelector("#pizzas-fed");
const topShot = document.querySelector("#top-shot");
const topShotPlayer = document.querySelector("#top-shot-player");
const deliveryCount = document.querySelector("#delivery-count");
const fullscreenButton = document.querySelector("#fullscreen-button");

const BEHEMOTH_IMAGE_BY_STAGE = {
  Sleeping: "sleeping",
  Dormant: "dormant",
  Hungry: "hungry",
  Awakened: "awakened",
  Massive: "massive",
  Legendary: "legendary",
};
const BEHEMOTH_STAGES = Object.keys(BEHEMOTH_IMAGE_BY_STAGE);

const socket = io();
let activePlayerId = null;
let completedPlayerId = null;
let latestTelemetry = null;
let serverTokenConfigured = false;
let gameStateRequest;
let refreshQueued = false;
let liveBehemothStage = "Sleeping";
let liveEffectiveHunger = 0;
let previewStageIndex = null;
let shownBehemothStage = "Sleeping";
let gameEventQueue = Promise.resolve();
let pendingGameEvents = 0;
let refreshAfterEvents = false;
const scene = createScene(document.querySelector("#scene-effects"));
const leaderboard = createLeaderboard({
  list: document.querySelector("#leaderboard-list"),
  onSelect: selectBestThrow,
});
const throwLog = createThrowLog({
  list: document.querySelector("#throw-list"),
  onSelect: selectThrow,
});
const throwCard = createThrowCard({
  root: document.querySelector("#throw-card"),
  onRetry: retryScoring,
  onShowLatest: clearSelection,
});
/** Every scored throw, oldest first, as { playerId, playerName, throwRecord }. */
let recordedThrows = [];
let leaderboardEntries = [];
let latestThrowId = null;
let selectedThrowId = null;

form.addEventListener("submit", connect);
disconnectButton.addEventListener("click", () => void disconnect());
decreaseBehemothButton.addEventListener("click", () => changePreviewStage(-1));
increaseBehemothButton.addEventListener("click", () => changePreviewStage(1));
resetBehemothButton.addEventListener("click", resetBehemothPreview);
fullscreenButton.hidden = !document.fullscreenEnabled;
fullscreenButton.addEventListener("click", () => void toggleFullscreen());
document.addEventListener("fullscreenchange", () => {
  fullscreenButton.textContent = document.fullscreenElement
    ? "Exit full screen"
    : "Full screen";
});

socket.on("connect", () => {
  if (activePlayerId) {
    socket.emit("session:subscribe", activePlayerId);
    setStatus("Connected. Make a throw to score it automatically.");
  }
  void refreshGameState();
});

socket.on("disconnect", () => {
  if (activePlayerId) {
    setStatus("Live connection lost. Reconnecting…", true);
  }
});

socket.on("connect_error", (error) => {
  if (activePlayerId) {
    setStatus(`Live connection failed: ${error.message}`, true);
  }
});

socket.on("session:telemetry", (telemetry) => {
  latestTelemetry = telemetry;
  clearSelection();
  const isLowSpeed =
    Number.isFinite(telemetry.speedMph) && telemetry.speedMph < 10;
  const message = isLowSpeed
    ? "Low-speed attempt received; it will not be scored."
    : "Telemetry received; simulating flight to the 150 ft basket…";
  if (isLowSpeed) throwCard.showLowSpeed(telemetry);
  else throwCard.showSimulating(telemetry);
  gameMessage.textContent = message;
  gameMessage.classList.remove("error");
  setStatus(
    isLowSpeed
      ? "Low-speed attempt received. Make a full-speed throw to score it."
      : "Throw received. Simulating its flight to the fixed 150 ft basket…",
  );
});

socket.on("session:error", ({ message }) => {
  if (message === "TechDisc session was not found.") {
    activePlayerId = null;
    completedPlayerId = null;
    sessionStorage.removeItem("hyzeroniPlayerId");
    setSessionActive(false);
    setSessionAvailable(false);
  } else if (activePlayerId) {
    clearSelection();
    throwCard.showError(message, Boolean(latestTelemetry));
  }
  gameMessage.textContent = message;
  gameMessage.classList.add("error");
  setStatus(message, true);
});

socket.on("session:throw-limit", () => {
  completedPlayerId = activePlayerId;
  activePlayerId = null;
  setSessionActive(false);
  playerNameInput.value = "";
  setSessionAvailable(true);
  setStatus(
    "Your throws are recorded. Enter the next player's name; the disc stays connected.",
  );
});

socket.on("game:event", (event) => {
  // One at a time: a throw's results wait until its pizza has landed.
  pendingGameEvents += 1;
  gameEventQueue = gameEventQueue
    .then(() => handleGameEvent(event))
    .catch((error) => console.error(error))
    .then(() => {
      pendingGameEvents -= 1;
      if (pendingGameEvents === 0 && refreshAfterEvents) {
        refreshAfterEvents = false;
        void refreshGameState();
      }
    });
});

async function connect(event) {
  event.preventDefault();
  const displayName = playerNameInput.value.trim();
  const token = tokenInput.value.trim();
  const throwsPerPlayer = Number(throwsPerPlayerInput.value);
  const previousPlayerId = completedPlayerId;
  if (
    !displayName ||
    (throwsPerPlayer !== 1 && throwsPerPlayer !== 3) ||
    (!previousPlayerId && !serverTokenConfigured && !token)
  ) {
    setStatus(
      previousPlayerId
        ? "Enter the next player's name."
        : serverTokenConfigured
          ? "Enter a player name."
          : "Enter a player name and TechDisc token.",
      true,
    );
    return;
  }

  setFormBusy(true);
  setStatus(previousPlayerId ? "" : "Checking TechDisc connection…");
  try {
    const result = await requestJson(
      previousPlayerId
        ? `/api/sessions/${encodeURIComponent(previousPlayerId)}/players`
        : "/api/sessions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          previousPlayerId
            ? { displayName, throwsPerPlayer }
            : {
                displayName,
                throwsPerPlayer,
                ...(serverTokenConfigured ? {} : { token }),
              },
        ),
      },
    );

    activePlayerId = result.playerId;
    completedPlayerId = null;
    sessionStorage.setItem("hyzeroniPlayerId", activePlayerId);
    tokenInput.value = "";
    setSessionAvailable(false);
    setSessionActive(true);
    socket.emit("session:subscribe", activePlayerId);
    if (previousPlayerId) {
      setStatus("");
    } else {
      setStatus(
        socket.connected
          ? "Connected. Make a throw to score it automatically."
          : "Session created; waiting for the live server connection…",
      );
    }
    await refreshGameState();
  } catch (error) {
    setFormBusy(false);
    if (completedPlayerId) setSessionAvailable(true);
    setStatus(
      previousPlayerId
        ? `Unable to add player: ${errorMessage(error)}`
        : errorMessage(error),
      true,
    );
  }
}

async function disconnect() {
  const playerId = activePlayerId ?? completedPlayerId;
  if (!playerId) return;

  try {
    await requestJson(`/api/sessions/${encodeURIComponent(playerId)}/close`, {
      method: "POST",
    });
    activePlayerId = null;
    completedPlayerId = null;
    sessionStorage.removeItem("hyzeroniPlayerId");
    latestTelemetry = null;
    setSessionActive(false);
    setSessionAvailable(false);
    setStatus("Disconnected");
  } catch (error) {
    setStatus(errorMessage(error), true);
  }
}

function retryScoring() {
  if (!activePlayerId) return;
  throwCard.showRetrying();
  setStatus("Retrying the flight simulation…");
  socket.emit("session:subscribe", activePlayerId);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch (error) {
      throw new Error("The server returned an invalid response.", { cause: error });
    }
  }
  if (!response.ok) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : `Request failed (${response.status}).`,
    );
  }
  return body;
}

async function refreshGameState() {
  if (gameStateRequest) {
    refreshQueued = true;
    return gameStateRequest;
  }
  gameStateRequest = requestJson("/api/game", { cache: "no-store" })
    .then((state) => {
      // A snapshot would give away a throw that is still in the air.
      if (pendingGameEvents > 0) refreshAfterEvents = true;
      else renderGameState(state);
    })
    .catch((error) => setStatus(errorMessage(error), true))
    .finally(() => {
      gameStateRequest = undefined;
      if (refreshQueued) {
        refreshQueued = false;
        void refreshGameState();
      }
    });
  return gameStateRequest;
}

async function handleGameEvent(event) {
  switch (event.type) {
    case "THROW_RECEIVED":
      clearSelection();
      throwCard.showSimulating(event.throwRecord.techDiscTelemetry);
      await scene.flyThrow(event.throwRecord, () => shownBehemothStage);
      clearSelection();
      recordedThrows = [
        ...recordedThrows,
        {
          playerId: event.playerId,
          playerName: playerNameOf(event.playerId),
          throwRecord: event.throwRecord,
        },
      ];
      latestThrowId = event.throwRecord.id;
      renderThrows();
      renderLatestThrow();
      leaderboard.celebrate(event.playerId);
      gameMessage.textContent = `${event.throwRecord.competitiveScore.distanceToPin.toFixed(1)} ft: ${zoneLabel(event.throwRecord.communityImpact.landingZone)}.`;
      gameMessage.classList.remove("error");
      if (event.throwRecord.techDiscTelemetry?.id === latestTelemetry?.id) {
        // After a player's last throw, keep the prompt for the next player.
        if (!completedPlayerId) setStatus("Throw scored automatically.");
      }
      break;
    case "PIZZA_DELIVERED":
      void scene.celebrateDelivery(event.impact.landingZone);
      gameMessage.textContent = `${zoneLabel(event.impact.landingZone)} delivery: ${formatHunger(event.impact.hungerDelta)}.`;
      gameMessage.classList.remove("error");
      void refreshGameState();
      break;
    case "BEHEMOTH_FED":
      gameMessage.textContent = `Swamp throw fed the Behemoth: ${formatHunger(event.impact.hungerDelta)}.`;
      gameMessage.classList.remove("error");
      hungerScore.textContent = event.hungerScore;
      pizzasFed.textContent = event.pizzasFed;
      void refreshGameState();
      break;
    case "PIZZA_PARTY":
      void scene.celebratePizzaParty(() => {
        showBehemothStage(event.behemothStage);
        gameMessage.textContent = `Pizza Party! ${event.playerId === activePlayerId ? "Your" : `${playerNameOf(event.playerId)}'s`} three deliveries weakened the Behemoth.`;
        gameMessage.classList.remove("error");
      });
      break;
    case "BEHEMOTH_STAGE_CHANGED":
      renderBehemothStage(event.currentStage);
      void scene.enqueue(() => {
        gameMessage.textContent = `The Behemoth changed from ${event.previousStage} to ${event.currentStage}.`;
        gameMessage.classList.remove("error");
      });
      break;
    case "LEADERBOARD_UPDATED":
      leaderboardEntries = event.entries;
      renderThrows();
      if (latestThrowId) renderLatestThrow();
      void refreshGameState();
      break;
  }
}

function renderGameState(state) {
  renderBehemothStage(
    state.behemoth.stage,
    state.behemoth.effectiveHungerScore,
  );
  basketDistance.textContent = `${state.basketDistanceFromTeeFeet} ft`;
  hungerScore.textContent = state.behemoth.hungerScore;
  pizzasFed.textContent = state.behemoth.pizzasFed;
  deliveryCount.textContent = state.behemoth.deliveries;
  recordedThrows = state.recordedThrows;
  leaderboardEntries = state.leaderboard;
  if (selectedThrowId && !findThrow(selectedThrowId)) clearSelection();
  renderThrows();
  if (recordedThrows.length === 0) {
    if (latestThrowId) throwCard.showWaiting();
    latestThrowId = null;
  } else if (!latestThrowId || !findThrow(latestThrowId)) {
    latestThrowId = recordedThrows.at(-1).throwRecord.id;
    gameMessage.textContent = "Pick a player or a throw to replay it.";
    renderLatestThrow();
  }
}

/** Change the Behemoth once any effects already playing have finished. */
function renderBehemothStage(stage, effectiveHunger) {
  void scene.enqueue(() => showBehemothStage(stage, effectiveHunger));
}

function showBehemothStage(stage, effectiveHunger = null) {
  if (!BEHEMOTH_IMAGE_BY_STAGE[stage]) {
    throw new Error(`Unknown Behemoth stage: ${stage}`);
  }
  liveBehemothStage = stage;
  liveEffectiveHunger = effectiveHunger;
  renderBehemothImage(
    previewStageIndex === null ? stage : BEHEMOTH_STAGES[previewStageIndex],
    previewStageIndex !== null,
  );
}

function renderBehemothImage(stage, isPreview) {
  const imageName = BEHEMOTH_IMAGE_BY_STAGE[stage];
  if (!imageName) {
    throw new Error(`Unknown Behemoth stage: ${stage}`);
  }

  shownBehemothStage = stage;
  scene.setGauge(stage, isPreview ? null : liveEffectiveHunger);
  behemothStage.textContent = stage;
  behemothImage.src = `/images/behemoth/${imageName}.png`;
  behemothImage.alt = `${stage} Behemoth`;
  behemothPreviewLabel.hidden = !isPreview;
  decreaseBehemothButton.disabled =
    (previewStageIndex ?? BEHEMOTH_STAGES.indexOf(liveBehemothStage)) === 0;
  increaseBehemothButton.disabled =
    (previewStageIndex ?? BEHEMOTH_STAGES.indexOf(liveBehemothStage)) ===
    BEHEMOTH_STAGES.length - 1;
  resetBehemothButton.disabled = !isPreview;
}

function changePreviewStage(direction) {
  const currentIndex =
    previewStageIndex ?? BEHEMOTH_STAGES.indexOf(liveBehemothStage);
  previewStageIndex = Math.max(
    0,
    Math.min(BEHEMOTH_STAGES.length - 1, currentIndex + direction),
  );
  renderBehemothImage(BEHEMOTH_STAGES[previewStageIndex], true);
}

function resetBehemothPreview() {
  previewStageIndex = null;
  renderBehemothImage(liveBehemothStage, false);
}

/** Standings and throw log show the same throws and the same selection. */
function renderThrows() {
  throwCount.textContent = recordedThrows.length;
  const leader = leaderboardEntries.find(
    ({ bestDistanceToPin }) => bestDistanceToPin !== null,
  );
  topShot.textContent = leader
    ? `${leader.bestDistanceToPin.toFixed(1)} ft`
    : "None yet";
  topShotPlayer.textContent = leader?.playerName ?? "";
  const selected = findThrow(selectedThrowId);
  leaderboard.render(leaderboardEntries, recordedThrows, selected?.playerId);
  throwLog.render(recordedThrows, selectedThrowId ?? latestThrowId);
}

function renderLatestThrow() {
  const latest = findThrow(latestThrowId);
  if (latest) throwCard.showScored(latest, entryFor(latest.playerId));
}

/** Show a recorded throw everywhere at once, and fly it again. */
function selectThrow(throwId) {
  const recorded = findThrow(throwId);
  if (!recorded) return;
  selectedThrowId = throwId;
  const playerThrows = recordedThrows.filter(
    ({ playerId }) => playerId === recorded.playerId,
  );
  throwCard.showRecorded(
    recorded,
    playerThrows.indexOf(recorded) + 1,
    entryFor(recorded.playerId),
  );
  renderThrows();
  throwLog.reveal(throwId);
  leaderboard.reveal(recorded.playerId);
  void scene.replayThrow(recorded.throwRecord, () => shownBehemothStage);
}

function selectBestThrow(playerId) {
  const bestThrowId = entryFor(playerId)?.bestThrowId;
  if (bestThrowId) selectThrow(bestThrowId);
}

/** Go back to following the live game. */
function clearSelection() {
  if (!selectedThrowId) return;
  selectedThrowId = null;
  scene.stopReplay();
  throwCard.showLatest();
  renderThrows();
}

function findThrow(throwId) {
  return recordedThrows.find(({ throwRecord }) => throwRecord.id === throwId);
}

function entryFor(playerId) {
  return leaderboardEntries.find((entry) => entry.playerId === playerId);
}

function playerNameOf(playerId) {
  return entryFor(playerId)?.playerName ?? "Player";
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (error) {
    setStatus(`Full screen is not available: ${errorMessage(error)}`, true);
  }
}

function setSessionActive(active) {
  leaderboard.setThrowing(active ? activePlayerId : null);
  connectionIndicator.classList.toggle("connected", active);
  playerNameInput.disabled = active;
  throwsPerPlayerInput.disabled = active;
  tokenInput.disabled = active;
  connectButton.disabled = active;
  disconnectButton.hidden = !active;
}

function setSessionAvailable(available) {
  connectionIndicator.classList.toggle("connected", available);
  tokenField.hidden =
    available || Boolean(activePlayerId) || serverTokenConfigured;
  tokenInput.required = !available && !serverTokenConfigured;
  tokenInput.disabled = available || serverTokenConfigured;
  connectButton.textContent = "Play!";
  playerNameInput.placeholder = available ? "Next player's name" : "Your name";
  disconnectButton.hidden = !available && !activePlayerId;
}

function setFormBusy(busy) {
  playerNameInput.disabled = busy;
  throwsPerPlayerInput.disabled = busy;
  tokenInput.disabled = busy;
  connectButton.disabled = busy;
}

function setStatus(message, isError = false) {
  connectionStatus.textContent = message;
  connectionStatus.classList.toggle("error", isError);
}

function formatHunger(delta) {
  return `${delta > 0 ? "+" : ""}${delta} hunger`;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

async function loadServerConfiguration() {
  try {
    const config = await requestJson("/api/config", { cache: "no-store" });
    if (typeof config?.techDiscTokenConfigured !== "boolean") {
      throw new Error("The server returned invalid configuration.");
    }
    serverTokenConfigured = config.techDiscTokenConfigured;
    setSessionAvailable(Boolean(completedPlayerId));
  } catch (error) {
    setStatus(
      `Unable to load server configuration: ${errorMessage(error)}`,
      true,
    );
  }
}

const savedPlayerId = sessionStorage.getItem("hyzeroniPlayerId");
if (savedPlayerId) {
  activePlayerId = savedPlayerId;
  setSessionActive(true);
  setSessionAvailable(false);
  setStatus("Reconnecting to your TechDisc session…");
  socket.emit("session:subscribe", activePlayerId);
}
void loadServerConfiguration();
void refreshGameState();
