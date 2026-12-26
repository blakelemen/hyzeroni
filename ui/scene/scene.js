// Live scene effects drawn over the Behemoth artwork: the pizza's flight,
// deliveries, swamp splashes, Pizza Parties and the hunger gauge.
// Effects play one at a time, so nothing gives away a throw before it lands.

/** Drawing space. The artwork is exactly twice this size. */
const SIZE = 384;
/** Share of the trimmed height taken off the top (object-position). */
const VIEW_Y = 0.3;
const BASKET_FEET = 150;
const MAX_HUNGER = 10;
const STAGES = [
  "Sleeping",
  "Dormant",
  "Hungry",
  "Awakened",
  "Massive",
  "Legendary",
];

/** Foot of the basket in each stage's artwork, in drawing units. */
const BASKET_BY_STAGE = {
  Sleeping: [246, 170],
  Dormant: [289, 166],
  Hungry: [242, 174],
  Awakened: [245, 164],
  Massive: [290, 163],
  Legendary: [294, 157],
};

const SHEETS = {
  "pizza-128": { width: 128, height: 128, columns: 16 },
  "pizza-64": { width: 64, height: 64, columns: 16 },
  "pizza-32": { width: 32, height: 32, columns: 16 },
  steam: { width: 32, height: 32, columns: 8 },
  splash: { width: 96, height: 80, columns: 12 },
  "landing-pin": { width: 80, height: 80, columns: 16 },
  "delivered-circle-2": { width: 192, height: 176, columns: 9 },
  "delivered-circle-1": { width: 192, height: 176, columns: 9 },
  "delivered-parked": { width: 192, height: 176, columns: 9 },
  "pizza-party": { width: 384, height: 384, columns: 8 },
  "gauge-back": { width: 256, height: 104, columns: 1 },
  "gauge-fill": { width: 154, height: 24, columns: 16 },
  "gauge-maw": { width: 256, height: 104, columns: 1 },
  "gauge-portrait": { width: 256, height: 104, columns: 16 },
  "gauge-labels": { width: 256, height: 104, columns: 1 },
};

const PIN_ROW = { "circle-2": 0, "circle-1": 1, parked: 2 };
const TILT_ROW = { left: 0, flat: 1, right: 2 };
const GAUGE = { fillX: 88, fillY: 42, fps: 12 };
const EFFECT_FPS = 15;
const FRAME_MS = 1000 / 30;
/** Party frame hidden behind the flash, where the artwork is swapped. */
const PARTY_IMPACT_FRAME = 11;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

export function createScene(canvas, gaugeCanvas) {
  gaugeCanvas.width = SHEETS["gauge-back"].width;
  gaugeCanvas.height = SHEETS["gauge-back"].height;
  const gaugeContext = gaugeCanvas.getContext("2d");
  const context = canvas.getContext("2d");
  /** The part of the artwork on show, in drawing units. */
  let view = { x: 0, y: 0, width: SIZE, height: SIZE };
  fitView();
  new ResizeObserver(fitView).observe(canvas);
  const images = loadSheets();

  let gauge = { stageIndex: 0, fill: gaugeFill(0) };
  let shownFill = gauge.fill;
  let drawEffect = null;
  let queue = Promise.resolve();
  let replay = null;

  /** Match the way the artwork covers its box, whatever the box's shape. */
  function fitView() {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    const scale = Math.max(clientWidth, clientHeight) / SIZE;
    const width = Math.round(clientWidth / scale);
    const height = Math.round(clientHeight / scale);
    view = {
      x: Math.round((SIZE - width) / 2),
      y: Math.round((SIZE - height) * VIEW_Y),
      width,
      height,
    };
    canvas.width = width;
    canvas.height = height;
    context.imageSmoothingEnabled = false;
  }

  /** Left edge that centres something in view. */
  function centred(width) {
    return view.x + (view.width - width) / 2;
  }

  /** Run after every effect already waiting. */
  function enqueue(task) {
    queue = queue.then(task).catch((error) => console.error(error));
    return queue;
  }

  /**
   * Draw an effect until its time is up or `isStopped` says so.
   * Hidden pages skip straight past.
   */
  function play(durationMs, draw, isStopped = () => false) {
    if (document.hidden) return Promise.resolve();
    return new Promise((resolve) => {
      const startedAt = performance.now();
      drawEffect = () => {
        const elapsed = performance.now() - startedAt;
        if (elapsed < durationMs && !document.hidden && !isStopped()) {
          draw(elapsed);
          return;
        }
        drawEffect = null;
        resolve();
      };
    });
  }

  function sprite(name, frame, x, y, width, height, target = context) {
    const image = images[name];
    if (!image.naturalWidth) return;
    const sheet = SHEETS[name];
    target.drawImage(
      image,
      (frame % sheet.columns) * sheet.width,
      Math.floor(frame / sheet.columns) * sheet.height,
      sheet.width,
      sheet.height,
      Math.round(x),
      Math.round(y),
      Math.round(width ?? sheet.width),
      Math.round(height ?? sheet.height),
    );
  }

  function drawGauge(now) {
    const frame = reducedMotion.matches
      ? 0
      : Math.floor((now / 1000) * GAUGE.fps) % 16;
    const row = gauge.stageIndex * 16;
    shownFill += (gauge.fill - shownFill) * (reducedMotion.matches ? 1 : 0.12);
    const draw = (name, index, x = 0, y = 0) =>
      sprite(name, index, x, y, undefined, undefined, gaugeContext);

    gaugeContext.clearRect(0, 0, gaugeCanvas.width, gaugeCanvas.height);
    draw("gauge-back", 0);
    const { width, height } = SHEETS["gauge-fill"];
    gaugeContext.save();
    gaugeContext.beginPath();
    gaugeContext.rect(
      GAUGE.fillX,
      GAUGE.fillY,
      Math.round(width * shownFill),
      height,
    );
    gaugeContext.clip();
    draw("gauge-fill", row + frame, GAUGE.fillX, GAUGE.fillY);
    gaugeContext.restore();
    draw("gauge-maw", 0);
    draw("gauge-portrait", row + frame);
    draw("gauge-labels", gauge.stageIndex);
  }

  function render() {
    if (document.hidden) {
      drawEffect?.();
      return;
    }
    drawGauge(performance.now());
    context.clearRect(0, 0, view.width, view.height);
    context.save();
    context.translate(-view.x, -view.y);
    drawEffect?.();
    context.restore();
  }

  /** Match the gauge to the stage on show. */
  function setGauge(stage, effectiveHunger) {
    const stageIndex = STAGES.indexOf(stage);
    gauge = {
      stageIndex,
      fill: gaugeFill(effectiveHunger ?? stageIndex * 2),
    };
  }

  /** Fly a scored throw. Resolves when it lands. */
  function flyThrow(throwRecord, getStage) {
    stopReplay();
    return enqueue(async () => {
      const land = await playFlight(throwRecord, getStage());
      // Mark the spot without holding up the score.
      void enqueue(land);
    });
  }

  /** Fly a recorded throw again. A live throw or another replay cuts in. */
  function replayThrow(throwRecord, getStage) {
    stopReplay();
    const current = { stopped: false };
    replay = current;
    const isStopped = () => current.stopped;
    return enqueue(async () => {
      if (isStopped()) return;
      const land = await playFlight(throwRecord, getStage(), isStopped);
      await land();
    });
  }

  function stopReplay() {
    if (replay) replay.stopped = true;
    replay = null;
  }

  /** Resolves when the pizza is down, with the landing effect to play next. */
  async function playFlight(throwRecord, stage, isStopped) {
    const path = throwRecord.flightPath;
    if (!path?.length) return () => {};
    const project = createProjection(BASKET_BY_STAGE[stage]);
    if (!reducedMotion.matches && path.length > 1) {
      await animateFlight(path, project, isStopped);
    }
    const [, forward, right] = path.at(-1);
    const [x, y] = project(forward, right, 0);
    const spot = [
      clamp(x, view.x + 24, view.x + view.width - 24),
      clamp(y, 150, view.y + view.height - 30),
    ];
    return () => playLanding(throwRecord, spot, isStopped);
  }

  function animateFlight(path, project, isStopped) {
    const flightSeconds = path.at(-1)[0];
    const duration = clamp(flightSeconds * 600, 1200, 2400);
    const steam = [];
    let nextSteamAt = 0;
    return play(duration, (elapsed) => {
      const seconds = (elapsed / duration) * flightSeconds;
      const [x, y, depth] = project(...positionAt(path, seconds));
      if (elapsed >= nextSteamAt) {
        steam.push({ x, y, size: 40 * depth, bornAt: elapsed });
        nextSteamAt = elapsed + 70;
      }
      for (const puff of steam) {
        const frame = Math.floor((elapsed - puff.bornAt) / 60);
        if (frame > 7) continue;
        const size = Math.max(10, puff.size);
        sprite("steam", frame, puff.x - size / 2, puff.y - size / 2, size, size);
      }
      const size = Math.max(20, 112 * depth);
      const sheet = size > 64 ? 128 : size > 32 ? 64 : 32;
      const spin = Math.floor((elapsed / 1000) * 24) % 16;
      const tilt = TILT_ROW[tiltAt(path, seconds)] * 16;
      sprite(
        `pizza-${sheet}`,
        tilt + spin,
        x - size / 2,
        y - size / 2,
        size,
        size,
      );
    }, isStopped);
  }

  function playLanding(throwRecord, [x, y], isStopped) {
    const zone = throwRecord.communityImpact.landingZone;
    if (!(zone in PIN_ROW)) {
      return play(reducedMotion.matches ? 900 : 800, (elapsed) => {
        const frame = reducedMotion.matches
          ? 4
          : Math.min(11, Math.floor((elapsed / 1000) * EFFECT_FPS));
        sprite("splash", frame, x - 48, y - 60);
      }, isStopped);
    }
    return play(1000, (elapsed) => {
      const frame = reducedMotion.matches
        ? 0
        : Math.floor((elapsed / 1000) * 16) % 16;
      sprite("landing-pin", PIN_ROW[zone] * 16 + frame, x - 40, y - 64);
    }, isStopped);
  }

  /** Pizza box, "Delivered!" and the zone ribbon. */
  function celebrateDelivery(zone) {
    const name = `delivered-${zone}`;
    return enqueue(() =>
      playSheet(name, 42, 26, () => [
        centred(SHEETS[name].width),
        view.y + (view.height - SHEETS[name].height) * 0.62,
      ]),
    );
  }

  /** Full-scene party. `onImpact` runs while the flash hides the artwork. */
  function celebratePizzaParty(onImpact) {
    return enqueue(async () => {
      let swapped = false;
      const swap = () => {
        if (swapped) return;
        swapped = true;
        onImpact();
      };
      try {
        await playSheet("pizza-party", 74, 40, partyPosition, (frame) => {
          if (frame >= PARTY_IMPACT_FRAME) swap();
        });
      } finally {
        swap();
      }
    });
  }

  /** Play a sheet once, or hold one still frame when motion is reduced. */
  function playSheet(name, frames, stillFrame, position, onFrame = () => {}) {
    if (reducedMotion.matches) {
      return play(2000, () => {
        onFrame(stillFrame);
        sprite(name, stillFrame, ...position());
      });
    }
    return play((frames / EFFECT_FPS) * 1000, (elapsed) => {
      const frame = Math.min(
        frames - 1,
        Math.floor((elapsed / 1000) * EFFECT_FPS),
      );
      onFrame(frame);
      sprite(name, frame, ...position());
    });
  }

  /** Centred on the lettering, so a trimmed view never cuts it. */
  function partyPosition() {
    return [centred(SIZE), view.y + (view.height - SIZE) / 2];
  }

  setInterval(render, FRAME_MS);
  return {
    enqueue,
    setGauge,
    flyThrow,
    replayThrow,
    stopReplay,
    celebrateDelivery,
    celebratePizzaParty,
  };
}

function loadSheets() {
  return Object.fromEntries(
    Object.keys(SHEETS).map((name) => {
      const image = new Image();
      image.src = `/ui/scene/${name}.webp`;
      return [name, image];
    }),
  );
}

/** Each stage fills one sixth of the gauge; maximum hunger fills it all. */
function gaugeFill(effectiveHunger) {
  if (effectiveHunger >= MAX_HUNGER) return 1;
  return clamp((effectiveHunger + 1) / (MAX_HUNGER + 2), 0, 1);
}

/**
 * View from the tee: feet (forward, right, up) to drawing units, plus how
 * large something looks there compared with at the tee.
 */
function createProjection([basketX, basketY]) {
  const teeX = SIZE / 2;
  const teeY = 372;
  const horizonY = basketY - 25;
  const eye = (BASKET_FEET * 25) / (teeY - horizonY - 25);
  const pixelsPerFoot = 13;
  const nearness = (forward) => eye / (Math.max(0, forward) + eye);
  const basketNearness = nearness(BASKET_FEET);

  return (forward, right, up) => {
    const near = nearness(forward);
    const aimX =
      teeX + ((basketX - teeX) * (1 - near)) / (1 - basketNearness);
    return [
      aimX + right * pixelsPerFoot * near,
      horizonY + (teeY - horizonY) * near - up * pixelsPerFoot * near,
      near ** 0.75,
    ];
  };
}

function positionAt(path, seconds) {
  const next = path.findIndex(([time]) => time >= seconds);
  if (next <= 0) return path[next === 0 ? 0 : path.length - 1].slice(1);
  const [fromTime, ...from] = path[next - 1];
  const [toTime, ...to] = path[next];
  const share = (seconds - fromTime) / (toTime - fromTime || 1);
  return from.map((value, axis) => value + (to[axis] - value) * share);
}

/** Bank the pizza the way it is curving, whichever way it was thrown. */
function tiltAt(path, seconds) {
  const flightSeconds = path.at(-1)[0];
  const window = flightSeconds / 5;
  const middle = clamp(seconds, window, flightSeconds - window);
  const rightAt = (time) => positionAt(path, time)[1];
  const curve =
    (rightAt(middle - window) - 2 * rightAt(middle) + rightAt(middle + window)) /
    window ** 2;
  if (Math.abs(curve) < 2) return "flat";
  return curve < 0 ? "left" : "right";
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}
