// One card for whichever throw the game is showing: live, latest or replayed.

import { distanceParts, element, formatFeet, renderZone } from "./throws.js";

const TELEMETRY = [
  ["Speed", "speedMph", "mph"],
  ["Spin", "spinRpm", "rpm"],
  ["Wobble", "wobble", "°"],
  ["Hyzer", "hyzerAngle", "°"],
  ["Nose", "noseAngle", "°"],
  ["Launch", "launchAngle", "°"],
];

export function createThrowCard({ root, onRetry, onShowLatest }) {
  const label = element("span", "throw-card-label");
  const title = element("strong", "throw-card-title");
  const message = element("span", "throw-card-message");
  const heading = element("div", "throw-card-heading");
  heading.append(label, title, message);

  const distance = element("span", "lb-distance");
  const zone = element("span", "lb-zone");
  const result = element("div", "throw-card-result");
  result.append(distance, zone);

  const retry = actionButton("Retry scoring", onRetry);
  const latest = actionButton("Back to latest", onShowLatest);
  latest.classList.add("button-quiet");

  const telemetry = element("dl", "throw-card-telemetry");
  const readings = TELEMETRY.map(([name, key, unit]) => {
    const value = element("dd");
    const pair = element("div");
    pair.append(element("dt", "", name), value);
    telemetry.append(pair);
    return { key, unit, value };
  });
  root.replaceChildren(heading, result, retry, latest, telemetry);

  /** Draws the live state again after a replay. */
  let drawLive = () => {};
  let isReplaying = false;

  function draw(state, content) {
    root.dataset.state = state;
    label.textContent = content.label;
    title.textContent = content.title;
    message.textContent = content.message;
    retry.hidden = !content.canRetry;
    latest.hidden = state !== "recorded";

    const { throwRecord } = content;
    result.hidden = !throwRecord;
    if (throwRecord) {
      distance.replaceChildren(
        ...distanceParts(throwRecord.competitiveScore.distanceToPin),
      );
      renderZone(zone, throwRecord.communityImpact.landingZone);
    }

    const reading = content.telemetry ?? throwRecord?.techDiscTelemetry;
    for (const { key, unit, value } of readings) {
      value.textContent = formatReading(key, reading?.[key], unit);
    }
  }

  function showLive(state, content) {
    drawLive = () => draw(state, content);
    if (!isReplaying) drawLive();
  }

  let lastTelemetry;

  function showWaiting() {
    showLive("waiting", {
      label: "Latest throw",
      title: "Waiting for a throw",
      message: "Your distance and throw data show up here.",
    });
  }

  function showSimulating(reading) {
    lastTelemetry = reading;
    showLive("simulating", {
      label: "Throw in the air",
      title: "Simulating flight…",
      message: reading?.warningStatus ?? "",
      telemetry: reading,
    });
  }

  function showRetrying() {
    showLive("simulating", {
      label: "Throw in the air",
      title: "Trying again…",
      message: "",
      telemetry: lastTelemetry,
    });
  }

  function showLowSpeed(reading) {
    lastTelemetry = reading;
    showLive("problem", {
      label: "Not scored",
      title: "Too slow to count",
      message: "Throws under 10 mph are skipped. Throw again.",
      telemetry: reading,
    });
  }

  function showError(text, canRetry) {
    showLive("problem", {
      label: "Not scored",
      title: "This throw needs another try",
      message: text,
      canRetry,
      telemetry: canRetry ? lastTelemetry : undefined,
    });
  }

  function showScored({ playerName, throwRecord }, entry) {
    showLive("scored", {
      label: "Latest throw",
      title: playerName,
      message: standing(throwRecord, entry),
      throwRecord,
    });
  }

  /** Show an earlier throw until `showLatest`. */
  function showRecorded({ playerName, throwRecord }, number, entry) {
    isReplaying = true;
    const { hungerDelta } = throwRecord.communityImpact;
    draw("recorded", {
      label: `Replay, ${formatTime(throwRecord.thrownAt)}`,
      title: playerName,
      message: `Throw ${number} of ${entry?.throwsPerPlayer ?? 3}, ${formatDelta(hungerDelta)} hunger`,
      throwRecord,
    });
  }

  function showLatest() {
    isReplaying = false;
    drawLive();
  }

  showWaiting();
  return {
    showWaiting,
    showSimulating,
    showRetrying,
    showLowSpeed,
    showError,
    showScored,
    showRecorded,
    showLatest,
  };
}

/** What the latest throw did to its player's position. */
function standing(throwRecord, entry) {
  if (!entry || entry.bestDistanceToPin === null) return "";
  const place = `${ordinal(entry.rank)} place`;
  if (entry.bestThrowId !== throwRecord.id) {
    return `Best is still ${formatFeet(entry.bestDistanceToPin)} ft, ${place}`;
  }
  return entry.rank === 1 ? "In the lead!" : `Personal best, ${place}`;
}

function actionButton(text, onClick) {
  const button = element("button", "throw-card-action", text);
  button.type = "button";
  button.addEventListener("click", () => onClick());
  return button;
}

function formatReading(key, value, unit) {
  if (!Number.isFinite(value)) return "—";
  const number = key === "spinRpm" ? Math.round(value) : value.toFixed(1);
  return `${number}${unit === "°" ? "" : " "}${unit}`;
}

function formatTime(thrownAt) {
  return new Date(thrownAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDelta(delta) {
  return delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`;
}

function ordinal(number) {
  const lastTwo = number % 100;
  const suffix =
    lastTwo >= 11 && lastTwo <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" }[number % 10] ?? "th");
  return `${number}${suffix}`;
}
