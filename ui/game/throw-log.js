// Every scored throw as an order ticket on the rail, newest first.
// Picking one selects it across the game.

import { distanceParts, element, revealIn, throwIcon, zoneLabel } from "./throws.js";

export function createThrowLog({ list, onSelect }) {
  const chips = new Map();
  list.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) onSelect(button.dataset.throwId);
  });

  function render(recordedThrows, shownThrowId) {
    if (recordedThrows.length === 0) {
      chips.clear();
      list.replaceChildren(
        element("li", "throw-log-empty", "Orders up! Scored throws hang here."),
      );
      return;
    }

    list.querySelector(".throw-log-empty")?.remove();
    const ids = new Set(recordedThrows.map(({ throwRecord }) => throwRecord.id));
    for (const [id, chip] of chips) {
      if (ids.has(id)) continue;
      chip.remove();
      chips.delete(id);
    }

    [...recordedThrows].reverse().forEach((recorded, index) => {
      const { id } = recorded.throwRecord;
      let chip = chips.get(id);
      if (!chip) {
        chip = buildChip(recorded, recordedThrows.length - index);
        chips.set(id, chip);
      }
      if (list.children[index] !== chip) {
        list.insertBefore(chip, list.children[index] ?? null);
      }
      chip.firstChild.setAttribute("aria-pressed", String(id === shownThrowId));
    });
  }

  function reveal(throwId) {
    const chip = chips.get(throwId);
    if (chip) revealIn(list, chip);
  }

  return { render, reveal };
}

function buildChip({ playerName, throwRecord }, number) {
  const zone = throwRecord.communityImpact.landingZone;
  const feet = throwRecord.competitiveScore.distanceToPin;
  const button = element("button", "throw-chip");
  button.type = "button";
  button.dataset.throwId = throwRecord.id;
  button.dataset.zone = zone;
  button.setAttribute(
    "aria-label",
    `Replay ${playerName}, ${feet.toFixed(1)} feet, ${zoneLabel(zone)}`,
  );
  const distance = element("span", "lb-distance");
  distance.append(...distanceParts(feet));
  button.append(
    throwIcon(throwRecord),
    distance,
    element("span", "throw-chip-number", `#${number}`),
    element("span", "throw-chip-name", playerName),
  );
  const item = element("li");
  item.append(button);
  return item;
}
