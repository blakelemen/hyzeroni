// Shared throw vocabulary for the leaderboard, throw card and throw log.

const ZONES = {
  parked: { label: "Parked", delivered: true },
  "circle-1": { label: "Circle 1", delivered: true },
  "circle-2": { label: "Circle 2", delivered: true },
  fairway: { label: "Fairway", delivered: false },
  swamp: { label: "Swamp", delivered: false },
};

export function isDelivered(throwRecord) {
  return ZONES[throwRecord.communityImpact.landingZone]?.delivered ?? false;
}

export function zoneLabel(landingZone) {
  return ZONES[landingZone]?.label ?? landingZone;
}

export function renderZone(container, landingZone) {
  container.hidden = !landingZone;
  if (!landingZone) return;
  container.dataset.zone = landingZone;
  container.textContent = zoneLabel(landingZone);
}

/** Pizza for a delivery, splash for a swamp throw, ring for one not taken. */
export function throwIcon(throwRecord) {
  const image = document.createElement("img");
  const kind = !throwRecord
    ? "open"
    : isDelivered(throwRecord)
      ? "pizza"
      : "splash";
  image.src = `/ui/leaderboard/${kind}.png`;
  image.alt = "";
  image.width = 24;
  image.height = 24;
  return image;
}

export function distanceParts(feet) {
  return [formatFeet(feet), element("small", "", "ft")];
}

export function formatFeet(feet) {
  return feet.toFixed(1);
}

export function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Scroll only the list, never the page, until the item is in view. */
export function revealIn(list, item) {
  const start = { x: item.offsetLeft, y: item.offsetTop };
  const end = {
    x: start.x + item.offsetWidth - list.clientWidth,
    y: start.y + item.offsetHeight - list.clientHeight,
  };
  if (start.x < list.scrollLeft) list.scrollLeft = start.x;
  else if (end.x > list.scrollLeft) list.scrollLeft = end.x;
  if (start.y < list.scrollTop) list.scrollTop = start.y;
  else if (end.y > list.scrollTop) list.scrollTop = end.y;
}
