// In-game standings. Rendering only: ranks, distances and zones all come
// from the server (LeaderboardEntry and Throw in src/domain/models.ts).

import {
  distanceParts,
  element,
  isDelivered,
  renderZone,
  revealIn,
  throwIcon,
} from "../game/throws.js";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

export function createLeaderboard({ list, onSelect }) {
  const rows = new Map();
  let entries = [];
  let recordedThrows = [];
  let selectedPlayerId;
  let throwingPlayerId = null;

  function render(nextEntries, nextThrows, nextSelectedPlayerId) {
    entries = nextEntries;
    recordedThrows = nextThrows;
    selectedPlayerId = nextSelectedPlayerId;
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
      list.append(
        element("li", "lb-empty", "No players yet. Step up to the tee."),
      );
      return;
    }

    entries.forEach((entry, index) => {
      let row = rows.get(entry.playerId);
      if (!row) {
        row = buildRow(() => onSelect(entry.playerId));
        rows.set(entry.playerId, row);
      }
      renderRow(row, entry);
      if (list.children[index] !== row.item) {
        list.insertBefore(row.item, list.children[index] ?? null);
      }
    });
    slideRows(before);
  }

  function setThrowing(playerId) {
    if (throwingPlayerId === playerId) return;
    throwingPlayerId = playerId;
    for (const entry of entries) renderRow(rows.get(entry.playerId), entry);
  }

  function renderRow(row, entry) {
    const throws = recordedThrows
      .filter(({ playerId }) => playerId === entry.playerId)
      .map(({ throwRecord }) => throwRecord);
    const best = throws.find(({ id }) => id === entry.bestThrowId);
    const hasScore = entry.bestDistanceToPin !== null;
    const isThrowing = entry.playerId === throwingPlayerId;
    const isSelected = entry.playerId === selectedPlayerId;

    row.item.dataset.rank = hasScore ? entry.rank : "";
    row.item.classList.toggle("is-throwing", isThrowing);
    row.item.classList.toggle("is-selected", isSelected);
    row.name.textContent = entry.playerName;
    row.name.disabled = !hasScore;
    row.name.title = hasScore ? "Replay best throw" : "";
    row.name.setAttribute("aria-pressed", String(isSelected));
    row.throwing.hidden = !isThrowing;
    row.party.hidden = throws.filter(isDelivered).length < 3;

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

  function reveal(playerId) {
    const row = rows.get(playerId);
    if (row) revealIn(list, row.item);
  }

  /** Flash and reveal the row for a throw that was just scored. */
  function celebrate(playerId) {
    const item = rows.get(playerId)?.item;
    if (!item) return;
    item.classList.remove("is-new");
    void item.offsetWidth;
    item.classList.add("is-new");
    // Wait for the new standings, which arrive right behind the throw.
    setTimeout(() => reveal(playerId), 100);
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

  return { render, setThrowing, reveal, celebrate };
}

function buildRow(onClick) {
  const item = element("li", "lb-row");
  const rank = element("span", "lb-rank");
  const player = element("div", "lb-player");
  // The button's ::after covers the whole row.
  const name = element("button", "lb-name");
  name.type = "button";
  name.addEventListener("click", onClick);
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

function renderPips(container, throws, limit) {
  container.replaceChildren(
    ...Array.from({ length: limit }, (_, index) => throwIcon(throws[index])),
  );
  const delivered = throws.filter(isDelivered).length;
  container.setAttribute(
    "aria-label",
    `${throws.length} of ${limit} throws taken, ${delivered} delivered`,
  );
}
