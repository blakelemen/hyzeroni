// In-game leaderboard. Rendering only: ranks, distances and zones all come
// from the server (LeaderboardEntry and Throw in src/domain/models.ts).

const ZONES = {
  parked: { label: "Parked", delivered: true },
  "circle-1": { label: "Circle 1", delivered: true },
  "circle-2": { label: "Circle 2", delivered: true },
  fairway: { label: "Fairway", delivered: false },
  swamp: { label: "Swamp", delivered: false },
};

const TELEMETRY = [
  ["Speed", "speedMph", "mph"],
  ["Spin", "spinRpm", "rpm"],
  ["Wobble", "wobble", "°"],
  ["Hyzer", "hyzerAngle", "°"],
  ["Nose", "noseAngle", "°"],
  ["Launch", "launchAngle", "°"],
];

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

export function createLeaderboard({ list, latest, onRetry }) {
  const rows = new Map();
  const throwsByPlayer = new Map();
  let entries = [];
  let latestScored = null;
  let throwingPlayerId = null;

  const card = buildLatestCard(latest, onRetry);

  /** Replace everything from a GET /api/game snapshot. */
  function setGame(state) {
    throwsByPlayer.clear();
    for (const { playerId, throwRecord } of state.recordedThrows) {
      addThrow(playerId, throwRecord);
    }
    setEntries(state.leaderboard);

    const last = state.recordedThrows.at(-1);
    if (!last) {
      latestScored = null;
      if (card.state === "scored") showWaiting();
    } else if (card.state === "waiting") {
      showScored(last.playerId, last.throwRecord);
    }
  }

  /** Record a THROW_RECEIVED event before its LEADERBOARD_UPDATED arrives. */
  function addThrow(playerId, throwRecord) {
    const throws = throwsByPlayer.get(playerId) ?? [];
    if (throws.some(({ id }) => id === throwRecord.id)) return;
    throwsByPlayer.set(playerId, [...throws, throwRecord]);
  }

  function setEntries(nextEntries) {
    entries = nextEntries;
    const before = new Map(
      [...rows].map(([id, row]) => [id, row.item.getBoundingClientRect().top]),
    );

    for (const [id, row] of rows) {
      if (!entries.some(({ playerId }) => playerId === id)) {
        row.item.remove();
        rows.delete(id);
      }
    }
    list.querySelector(".lb-empty")?.remove();
    if (entries.length === 0) {
      const empty = element("li", "lb-empty", "No players yet. Step up to the tee.");
      list.append(empty);
      return;
    }

    entries.forEach((entry, index) => {
      let row = rows.get(entry.playerId);
      if (!row) {
        row = buildRow();
        rows.set(entry.playerId, row);
      }
      renderRow(row, entry);
      if (list.children[index] !== row.item) {
        list.insertBefore(row.item, list.children[index] ?? null);
      }
    });
    slideRows(before);
    if (card.state === "scored") renderStanding();
  }

  function setThrowing(playerId) {
    if (throwingPlayerId === playerId) return;
    throwingPlayerId = playerId;
    for (const entry of entries) renderRow(rows.get(entry.playerId), entry);
  }

  function renderRow(row, entry) {
    const throws = throwsByPlayer.get(entry.playerId) ?? [];
    const best = throws.find(({ id }) => id === entry.bestThrowId);
    const hasScore = entry.bestDistanceToPin !== null;
    const deliveries = throws.filter(isDelivered).length;
    const isThrowing = entry.playerId === throwingPlayerId;

    row.item.dataset.rank = hasScore ? entry.rank : "";
    row.item.classList.toggle("is-throwing", isThrowing);
    row.name.textContent = entry.playerName;
    row.throwing.hidden = !isThrowing;
    row.party.hidden = deliveries < 3;

    renderRank(row.rank, hasScore ? entry.rank : null);
    renderZone(row.zone, best?.communityImpact.landingZone);
    renderPips(row.pips, throws, entry.throwsPerPlayer);
    row.distance.replaceChildren(
      ...(hasScore ? distanceParts(entry.bestDistanceToPin) : ["No throw"]),
    );
    row.distance.classList.toggle("is-empty", !hasScore);
  }

  function slideRows(before) {
    if (reducedMotion.matches) return;
    for (const [id, { item }] of rows) {
      const previousTop = before.get(id);
      const offset =
        previousTop === undefined
          ? 0
          : previousTop - item.getBoundingClientRect().top;
      if (offset) {
        item.animate(
          [{ transform: `translateY(${offset}px)` }, { transform: "none" }],
          { duration: 450, easing: "cubic-bezier(.2,.9,.3,1)" },
        );
      }
    }
  }

  function showWaiting() {
    card.set("waiting", "Latest throw", "Waiting for a throw");
  }

  /** Telemetry has arrived and the server is simulating the flight. */
  function showSimulating(telemetry) {
    card.set("simulating", "Throw in the air", "Simulating flight…");
    card.setTelemetry(telemetry);
  }

  function showLowSpeed(telemetry) {
    card.set("low-speed", "Not scored", "Under 10 mph. Throw again.");
    card.setTelemetry(telemetry);
  }

  function showError(message, canRetry) {
    card.set("error", "Not scored", message);
    card.retry.hidden = !canRetry;
  }

  function showRetrying() {
    card.set("simulating", "Throw in the air", "Retrying simulation…");
  }

  function showScored(playerId, throwRecord) {
    latestScored = { playerId, throwRecord };
    card.set("scored", "Latest throw", "");
    card.distance.replaceChildren(
      ...distanceParts(throwRecord.competitiveScore.distanceToPin),
    );
    renderZone(card.zone, throwRecord.communityImpact.landingZone);
    card.setTelemetry(throwRecord.techDiscTelemetry);
    renderStanding();
  }

  /** Say what the latest throw did to its player's position. */
  function renderStanding() {
    if (!latestScored) return;
    const entry = entries.find(
      ({ playerId }) => playerId === latestScored.playerId,
    );
    if (!entry) return;
    card.title.textContent = entry.playerName;
    const isBest = entry.bestThrowId === latestScored.throwRecord.id;
    const place = `${isTied(entry) ? "tied for " : ""}${ordinal(entry.rank)} place`;
    card.message.textContent = isBest
      ? entry.rank === 1 && !isTied(entry)
        ? "In the lead!"
        : `Personal best, ${place}`
      : entry.bestDistanceToPin === null
        ? ""
        : `Best is still ${formatFeet(entry.bestDistanceToPin)} ft, ${place}`;
  }

  /** Flash and reveal the row for a throw that was just scored. */
  function celebrate(playerId) {
    const item = rows.get(playerId)?.item;
    if (!item) return;
    // Scroll only the list, never the page.
    const top = item.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    const overflow = top + item.offsetHeight - list.clientHeight;
    if (overflow > list.scrollTop) list.scrollTop = overflow;
    item.classList.remove("is-new");
    void item.offsetWidth;
    item.classList.add("is-new");
  }

  function renderRank(container, rank) {
    const tied =
      rank !== null && entries.filter((entry) => entry.rank === rank).length > 1;
    if (rank !== null && rank <= 3) {
      const image = document.createElement("img");
      image.src = `/ui/leaderboard/rank-${rank}.png`;
      image.alt = tied ? `Tied ${rank}` : String(rank);
      container.replaceChildren(image);
    } else {
      container.textContent = rank === null ? "–" : `${tied ? "T" : ""}${rank}`;
    }
  }

  function isTied(entry) {
    return entries.some(
      (other) => other.playerId !== entry.playerId && other.rank === entry.rank,
    );
  }

  showWaiting();
  return {
    setGame,
    setEntries,
    setThrowing,
    addThrow,
    showSimulating,
    showLowSpeed,
    showError,
    showRetrying,
    showScored,
    showWaiting,
    celebrate,
  };
}

function buildRow() {
  const item = element("li", "lb-row");
  const rank = element("span", "lb-rank");
  const player = element("div", "lb-player");
  const name = element("strong", "lb-name");
  const detail = element("div", "lb-detail");
  const pips = element("span", "lb-pips");
  pips.setAttribute("role", "img");
  const zone = element("span", "lb-zone");
  const throwing = element("span", "lb-tag lb-tag-throwing", "On the tee");
  const party = element("span", "lb-tag lb-tag-party", "Pizza Party");
  detail.append(pips, zone, party, throwing);
  player.append(name, detail);
  const distance = element("span", "lb-distance");
  item.append(rank, player, distance);
  return { item, rank, name, pips, zone, throwing, party, distance };
}

function buildLatestCard(root, onRetry) {
  const title = element("strong", "lb-latest-title");
  const message = element("span", "lb-latest-message");
  const heading = element("div", "lb-latest-heading");
  heading.append(title, message);
  const distance = element("span", "lb-distance");
  const zone = element("span", "lb-zone");
  const result = element("div", "lb-latest-result");
  result.append(distance, zone);
  const retry = element("button", "lb-retry", "Retry scoring");
  retry.type = "button";
  retry.addEventListener("click", onRetry);
  const telemetry = element("dl", "lb-telemetry");
  const values = TELEMETRY.map(([label, key, unit]) => {
    const value = element("dd");
    const pair = element("div");
    pair.append(element("dt", "", label), value);
    telemetry.append(pair);
    return { key, unit, value };
  });
  root.replaceChildren(heading, result, retry, telemetry);

  const card = {
    state: "",
    title,
    message,
    distance,
    zone,
    retry,
    set(state, titleText, messageText) {
      card.state = state;
      root.dataset.state = state;
      title.textContent = titleText;
      message.textContent = messageText;
      result.hidden = state !== "scored";
      retry.hidden = true;
      telemetry.hidden = state === "waiting";
    },
    setTelemetry(reading) {
      telemetry.hidden = !reading;
      for (const { key, unit, value } of values) {
        const number = reading?.[key];
        value.textContent = Number.isFinite(number)
          ? `${key === "spinRpm" ? Math.round(number) : number.toFixed(1)}${unit === "°" ? "" : " "}${unit}`
          : "—";
      }
    },
  };
  return card;
}

function renderZone(container, landingZone) {
  container.hidden = !landingZone;
  if (!landingZone) return;
  container.dataset.zone = landingZone;
  container.textContent = ZONES[landingZone]?.label ?? landingZone;
}

function renderPips(container, throws, limit) {
  const pips = Array.from({ length: limit }, (_, index) => {
    const throwRecord = throws[index];
    const image = document.createElement("img");
    const kind = !throwRecord
      ? "open"
      : isDelivered(throwRecord)
        ? "pizza"
        : "splash";
    image.src = `/ui/leaderboard/${kind}.png`;
    image.alt = "";
    return image;
  });
  container.replaceChildren(...pips);
  const delivered = throws.filter(isDelivered).length;
  container.setAttribute(
    "aria-label",
    `${throws.length} of ${limit} throws taken, ${delivered} delivered`,
  );
}

function isDelivered(throwRecord) {
  return ZONES[throwRecord.communityImpact.landingZone]?.delivered ?? false;
}

function distanceParts(feet) {
  return [formatFeet(feet), element("small", "", "ft")];
}

function formatFeet(feet) {
  return feet.toFixed(1);
}

function ordinal(number) {
  const lastTwo = number % 100;
  const suffix =
    lastTwo >= 11 && lastTwo <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" }[number % 10] ?? "th");
  return `${number}${suffix}`;
}

function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
