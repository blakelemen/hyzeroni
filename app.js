const form = document.querySelector("#connection-form");
const playerNameInput = document.querySelector("#player-name");
const tokenInput = document.querySelector("#token");
const connectButton = document.querySelector("#connect-button");
const disconnectButton = document.querySelector("#disconnect-button");
const connectionIndicator = document.querySelector("#connection-indicator");
const connectionStatus = document.querySelector("#connection-status");
const pendingSection = document.querySelector("#pending-section");
const pendingCount = document.querySelector("#pending-count");
const pendingTime = document.querySelector("#pending-time");
const pendingBadge = document.querySelector("#pending-badge");
const pendingMetrics = document.querySelector("#pending-metrics");
const throwResultForm = document.querySelector("#throw-result-form");
const basketDistanceInput = document.querySelector("#basket-distance");
const recordThrowButton = document.querySelector("#record-throw-button");
const distanceError = document.querySelector("#distance-error");
const throwCount = document.querySelector("#throw-count");
const throwList = document.querySelector("#throw-list");
const emptyState = document.querySelector("#empty-state");
const gameMessage = document.querySelector("#game-message");
const leaderboardList = document.querySelector("#leaderboard-list");
const behemothStage = document.querySelector("#behemoth-stage");
const hungerScore = document.querySelector("#hunger-score");
const pizzasFed = document.querySelector("#pizzas-fed");
const deliveryCount = document.querySelector("#delivery-count");

const socket = io();
const pendingThrows = [];
let activePlayerId = null;
let gameStateRequest;
let refreshQueued = false;

form.addEventListener("submit", connect);
disconnectButton.addEventListener("click", () => void disconnect());
throwResultForm.addEventListener("submit", recordThrow);

socket.on("connect", () => {
  if (activePlayerId) socket.emit("session:subscribe", activePlayerId);
  void refreshGameState();
});

socket.on("session:telemetry", (telemetry) => {
  if (!pendingThrows.some((item) => item.id === telemetry.id)) {
    pendingThrows.push(telemetry);
  }
  renderPendingThrow();
  setStatus("TechDisc throw received. Enter its measured distance to the basket.");
});

socket.on("session:error", ({ message }) => {
  if (message === "TechDisc session was not found.") {
    activePlayerId = null;
    sessionStorage.removeItem("hyzeroniPlayerId");
    setSessionActive(false);
  }
  setStatus(message, true);
});

socket.on("session:throw-limit", () => {
  setStatus("All three throws have been recorded.");
});

socket.on("game:event", (event) => {
  handleGameEvent(event);
});

async function connect(event) {
  event.preventDefault();
  const displayName = playerNameInput.value.trim();
  const token = tokenInput.value.trim();
  if (!displayName || !token) {
    setStatus("Enter a player name and TechDisc token.", true);
    return;
  }

  setFormBusy(true);
  setStatus("Checking TechDisc connection…");
  try {
    const result = await requestJson("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName, token }),
    });

    activePlayerId = result.playerId;
    sessionStorage.setItem("hyzeroniPlayerId", activePlayerId);
    tokenInput.value = "";
    setSessionActive(true);
    socket.emit("session:subscribe", activePlayerId);
    setStatus("Connected. Make a throw, then enter its basket distance.");
    await refreshGameState();
  } catch (error) {
    setFormBusy(false);
    setStatus(errorMessage(error), true);
  }
}

async function disconnect() {
  const playerId = activePlayerId;
  if (!playerId) return;

  try {
    await requestJson(`/api/sessions/${encodeURIComponent(playerId)}/close`, {
      method: "POST",
    });
    activePlayerId = null;
    sessionStorage.removeItem("hyzeroniPlayerId");
    pendingThrows.length = 0;
    renderPendingThrow();
    setSessionActive(false);
    setStatus("Disconnected");
  } catch (error) {
    setStatus(errorMessage(error), true);
  }
}

async function recordThrow(event) {
  event.preventDefault();
  const pending = pendingThrows[0];
  const distanceToBasket = Number(basketDistanceInput.value);
  if (!pending || !activePlayerId) {
    setStatus("Connect and wait for a TechDisc throw first.", true);
    return;
  }
  if (!Number.isFinite(distanceToBasket) || distanceToBasket < 0) {
    showDistanceError("Enter a valid, non-negative distance.");
    return;
  }

  recordThrowButton.disabled = true;
  showDistanceError("");
  try {
    await requestJson("/api/throws", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        playerId: activePlayerId,
        telemetryId: pending.id,
        distanceToBasket,
      }),
    });
    pendingThrows.shift();
    basketDistanceInput.value = "";
    renderPendingThrow();
    setStatus("Throw scored.");
  } catch (error) {
    showDistanceError(errorMessage(error));
  } finally {
    recordThrowButton.disabled = false;
  }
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
  gameStateRequest = requestJson("/api/game")
    .then(renderGameState)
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

function handleGameEvent(event) {
  switch (event.type) {
    case "THROW_RECEIVED":
      gameMessage.textContent = `${event.throwRecord.competitiveScore.distanceToPin.toFixed(1)} ft — ${formatZone(event.zone)}.`;
      break;
    case "PIZZA_DELIVERED":
      gameMessage.textContent = `${formatZone(event.zone)} delivery: ${formatHunger(event.impact.hungerDelta)}.`;
      break;
    case "BEHEMOTH_FED":
      gameMessage.textContent = `Swamp throw fed the Behemoth: ${formatHunger(event.impact.hungerDelta)}.`;
      break;
    case "PIZZA_PARTY":
      gameMessage.textContent = `Pizza Party! ${event.playerId === activePlayerId ? "Your" : "A player's"} three deliveries weakened the Behemoth.`;
      behemothStage.textContent = event.behemothStage;
      break;
    case "BEHEMOTH_STAGE_CHANGED":
      behemothStage.textContent = event.currentStage;
      gameMessage.textContent = `The Behemoth changed from ${event.previousStage} to ${event.currentStage}.`;
      break;
    case "LEADERBOARD_UPDATED":
      void refreshGameState();
      break;
  }
}

function renderGameState(state) {
  behemothStage.textContent = state.behemoth.stage;
  hungerScore.textContent = state.behemoth.hungerScore;
  pizzasFed.textContent = state.behemoth.pizzasFed;
  deliveryCount.textContent = state.behemoth.deliveries;
  renderLeaderboard(state.leaderboard);
  renderThrows(state.recordedThrows);
}

function renderLeaderboard(entries) {
  leaderboardList.replaceChildren();
  if (entries.length === 0) {
    const empty = document.createElement("li");
    empty.className = "leaderboard-empty";
    empty.textContent = "No players have joined yet.";
    leaderboardList.append(empty);
    return;
  }

  for (const entry of entries) {
    const item = document.createElement("li");
    const rank = document.createElement("span");
    rank.className = "leaderboard-rank";
    rank.textContent = `${entry.rank}.`;
    const name = document.createElement("span");
    name.textContent = `${entry.playerName} · ${entry.throwsTaken}/3 throws`;
    const best = document.createElement("span");
    best.className = "leaderboard-distance";
    best.textContent =
      entry.bestDistanceToPin === null
        ? "No throw"
        : `${formatNumber(entry.bestDistanceToPin)} ft`;
    item.append(rank, name, best);
    leaderboardList.append(item);
  }
}

function renderThrows(entries) {
  throwList.replaceChildren();
  throwCount.textContent = `${entries.length} ${entries.length === 1 ? "throw" : "throws"}`;
  emptyState.hidden = entries.length > 0;
  for (const entry of [...entries].reverse()) {
    throwList.append(createThrowCard(entry));
  }
}

function createThrowCard(entry) {
  const { playerName, throwRecord } = entry;
  const card = document.createElement("li");
  card.className = "throw-card panel";

  const top = document.createElement("div");
  top.className = "throw-topline";
  const title = document.createElement("strong");
  title.textContent = playerName;
  const timestamp = document.createElement("time");
  timestamp.className = "throw-time";
  const date = new Date(throwRecord.thrownAt);
  timestamp.dateTime = date.toISOString();
  timestamp.textContent = `${timestamp.dateTime.replace("T", " ").slice(0, 19)} UTC`;
  const badge = document.createElement("span");
  badge.className = "throw-badge";
  badge.textContent = formatZoneFromImpact(throwRecord.communityImpact.landingZone);
  top.append(title, timestamp, badge);
  card.append(top);

  const score = document.createElement("p");
  score.className = "result-impact";
  score.append(
    document.createTextNode("Distance: "),
    strongText(`${formatNumber(throwRecord.competitiveScore.distanceToPin)} ft`),
    document.createTextNode(" · Community impact: "),
    strongText(formatHunger(throwRecord.communityImpact.hungerDelta)),
  );
  card.append(score);

  if (throwRecord.techDiscTelemetry) {
    const telemetry = document.createElement("div");
    telemetry.className = "metrics result-telemetry";
    appendMetrics(telemetry, throwRecord.techDiscTelemetry);
    card.append(telemetry);
  }
  return card;
}

function renderPendingThrow() {
  const pending = pendingThrows[0];
  pendingSection.hidden = !pending;
  if (!pending) return;

  pendingCount.textContent = `${pendingThrows.length} pending`;
  pendingTime.dateTime = new Date(pending.throwTime).toISOString();
  pendingTime.textContent = `${pendingTime.dateTime.replace("T", " ").slice(0, 19)} UTC`;
  const isLowSpeed =
    Number.isFinite(pending.speedMph) && pending.speedMph < 10;
  pendingBadge.textContent = isLowSpeed
    ? "Low speed"
    : pending.warningStatus || "Measured throw";
  pendingBadge.classList.toggle("low-speed", isLowSpeed);
  pendingMetrics.replaceChildren();
  appendMetrics(pendingMetrics, pending);
}

function appendMetrics(container, telemetry) {
  [
    ["Speed", telemetry.speedMph, "mph"],
    ["Spin", telemetry.spinRpm, "rpm"],
    ["Hyzer", telemetry.hyzerAngle, "°"],
    ["Nose", telemetry.noseAngle, "°"],
    ["Launch", telemetry.launchAngle, "°"],
    ["Wobble", telemetry.wobble, "°"],
  ].forEach(([label, value, unit]) => {
    const item = document.createElement("div");
    const name = document.createElement("span");
    name.className = "metric-label";
    name.textContent = label;
    const reading = document.createElement("span");
    reading.className = "metric-value";
    reading.textContent = Number.isFinite(value)
      ? `${formatNumber(value)} ${unit}`
      : "—";
    item.append(name, reading);
    container.append(item);
  });
}

function strongText(text) {
  const strong = document.createElement("strong");
  strong.textContent = text;
  return strong;
}

function setSessionActive(active) {
  connectionIndicator.classList.toggle("connected", active);
  playerNameInput.disabled = active;
  tokenInput.disabled = active;
  connectButton.disabled = active;
  disconnectButton.hidden = !active;
}

function setFormBusy(busy) {
  playerNameInput.disabled = busy;
  tokenInput.disabled = busy;
  connectButton.disabled = busy;
}

function showDistanceError(message) {
  distanceError.textContent = message;
  distanceError.hidden = !message;
}

function setStatus(message, isError = false) {
  connectionStatus.textContent = message;
  connectionStatus.classList.toggle("error", isError);
}

function formatZone(zone) {
  return zone.replaceAll("_", " ");
}

function formatZoneFromImpact(landingZone) {
  return landingZone
    .replace("-", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatHunger(delta) {
  return `${delta > 0 ? "+" : ""}${delta} Hunger`;
}

function formatNumber(value) {
  return Number(value.toFixed(1)).toString();
}

function errorMessage(error) {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

const savedPlayerId = sessionStorage.getItem("hyzeroniPlayerId");
if (savedPlayerId) {
  activePlayerId = savedPlayerId;
  setSessionActive(true);
  setStatus("Reconnecting to your TechDisc session…");
  socket.emit("session:subscribe", activePlayerId);
}
void refreshGameState();
