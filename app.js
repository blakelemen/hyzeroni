const API_BASE = "https://api.techdisc.com";
const MAX_THROWS = 25;

const form = document.querySelector("#connection-form");
const tokenInput = document.querySelector("#token");
const connectButton = document.querySelector("#connect-button");
const disconnectButton = document.querySelector("#disconnect-button");
const connectionIndicator = document.querySelector("#connection-indicator");
const connectionStatus = document.querySelector("#connection-status");
const throwCount = document.querySelector("#throw-count");
const throwList = document.querySelector("#throw-list");
const emptyState = document.querySelector("#empty-state");

let activeController;
let token;
let throwsReceived = 0;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const playToken = tokenInput.value.trim();
  tokenInput.value = "";
  connect(playToken);
});

disconnectButton.addEventListener("click", disconnect);

async function connect(playToken) {
  disconnect();
  if (!playToken) {
    setStatus("Paste a Play token to connect.", true);
    return;
  }

  token = playToken;
  activeController = new AbortController();
  setBusy(true);
  setStatus("Checking TechDisc connection…");

  try {
    const time = await getServerTime(activeController.signal);
    if (!Number.isFinite(time)) {
      throw new Error("TechDisc returned an invalid server time.");
    }

    connectionIndicator.classList.add("connected");
    setStatus("Connected. Waiting for your next throw…");
    setBusy(false);
    void listenForThrows(time, activeController.signal);
  } catch (error) {
    if (!isAbort(error)) {
      setStatus(error.message, true);
      disconnect(false);
    }
  }
}

function disconnect(clearStatus = true) {
  activeController?.abort();
  activeController = undefined;
  token = undefined;
  connectionIndicator.classList.remove("connected");
  setBusy(false);
  if (clearStatus) setStatus("Disconnected");
}

async function listenForThrows(initialCursor, signal) {
  let cursor = initialCursor;
  let retryDelay = 1000;

  while (!signal.aborted) {
    try {
      const response = await apiRequest(
        `/v2/throws/latest/wait?after_time=${encodeURIComponent(cursor)}`,
        signal,
      );

      if (response.status === 204) continue;

      if (response.status === 400 || response.status === 404) {
        cursor = await getServerTime(signal);
        retryDelay = 1000;
        continue;
      }

      if (response.status === 401) {
        throw new Error("TechDisc rejected this token. Connect again with a current Play token.");
      }
      if (response.status === 403) {
        throw new Error("This token does not have throw access. Check your TechDisc Play subscription and token permissions.");
      }
      if (response.status === 429 || response.status >= 500) {
        const wait = getRetryAfter(response) ?? retryDelay;
        setStatus(`TechDisc is temporarily unavailable. Retrying in ${Math.ceil(wait / 1000)}s…`);
        await delay(wait, signal);
        retryDelay = Math.min(retryDelay * 2, 30000);
        continue;
      }
      if (!response.ok) {
        throw await responseError(response);
      }

      const shot = await response.json();
      if (!Number.isFinite(shot.throwTime)) {
        throw new Error("TechDisc returned a throw without a valid timestamp.");
      }

      cursor = shot.throwTime;
      retryDelay = 1000;
      addThrow(shot);
      setStatus("Connected. Waiting for your next throw…");
    } catch (error) {
      if (isAbort(error)) return;
      if (error instanceof TypeError || error.status === 429 || error.status >= 500) {
        setStatus(`Could not reach TechDisc. Retrying in ${Math.ceil(retryDelay / 1000)}s…`, true);
        try {
          await delay(retryDelay, signal);
        } catch (abortError) {
          if (isAbort(abortError)) return;
          throw abortError;
        }
        retryDelay = Math.min(retryDelay * 2, 30000);
        continue;
      }

      setStatus(error.message, true);
      disconnect(false);
      return;
    }
  }
}

async function getServerTime(signal) {
  const response = await apiRequest("/v2/time", signal);
  if (!response.ok) throw await responseError(response);
  const body = await response.json();
  if (body.status !== "ok") {
    throw new Error("TechDisc did not confirm the API connection.");
  }
  return body.time;
}

function apiRequest(path, signal) {
  return fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
}

async function responseError(response) {
  let detail = "";
  try {
    const body = await response.json();
    if (typeof body.error === "string") detail = ` ${body.error}`;
  } catch {
    // Use the HTTP status when the server does not return a JSON error body.
  }
  if (response.status === 401) {
    return new Error("TechDisc rejected this token. Connect again with a current Play token.");
  }
  if (response.status === 403) {
    return new Error("This token does not have throw access. Check your TechDisc Play subscription and token permissions.");
  }
  const error = new Error(`TechDisc request failed (${response.status}).${detail}`);
  error.status = response.status;
  return error;
}

function addThrow(shot) {
  throwsReceived += 1;
  throwCount.textContent = `${throwsReceived} ${throwsReceived === 1 ? "throw" : "throws"}`;
  emptyState.hidden = true;

  const isLowSpeed = Number.isFinite(shot.speedMph) && shot.speedMph < 10;
  const card = document.createElement("li");
  card.className = "throw-card panel";

  const topline = document.createElement("div");
  topline.className = "throw-topline";
  const timestamp = document.createElement("time");
  timestamp.className = "throw-time";
  const date = new Date(shot.throwTime);
  if (!Number.isFinite(date.getTime())) {
    throw new Error("TechDisc returned a throw with an invalid timestamp.");
  }
  timestamp.dateTime = date.toISOString();
  timestamp.textContent = timestamp.dateTime.replace("T", " ").slice(0, 19) + " UTC";
  const badge = document.createElement("span");
  badge.className = `throw-badge${isLowSpeed ? " low-speed" : ""}`;
  badge.textContent = isLowSpeed ? "Low speed" : shot.warningStatus || "Measured throw";
  topline.append(timestamp, badge);
  card.append(topline);

  const metrics = document.createElement("div");
  metrics.className = "metrics";
  [
    ["Speed", shot.speedMph, "mph"],
    ["Spin", shot.spinRpm, "rpm"],
    ["Hyzer", shot.hyzerAngle, "°"],
    ["Nose", shot.noseAngle, "°"],
    ["Launch", shot.launchAngle, "°"],
    ["Wobble", shot.wobble, "°"],
  ].forEach(([label, value, unit]) => {
    const item = document.createElement("div");
    const name = document.createElement("span");
    name.className = "metric-label";
    name.textContent = label;
    const reading = document.createElement("span");
    reading.className = "metric-value";
    reading.textContent = Number.isFinite(value) ? `${formatNumber(value)} ${unit}` : "—";
    item.append(name, reading);
    metrics.append(item);
  });
  card.append(metrics);
  throwList.prepend(card);

  while (throwList.children.length > MAX_THROWS) {
    throwList.lastElementChild.remove();
  }
}

function formatNumber(value) {
  return Number(value.toFixed(1)).toString();
}

function setStatus(message, isError = false) {
  connectionStatus.textContent = message;
  connectionStatus.classList.toggle("error", isError);
}

function setBusy(isBusy) {
  connectButton.disabled = isBusy;
  connectButton.hidden = !isBusy && Boolean(activeController);
  disconnectButton.hidden = !activeController;
}

function delay(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("The request was cancelled.", "AbortError"));
      return;
    }

    const onAbort = () => {
      clearTimeout(timeout);
      reject(new DOMException("The request was cancelled.", "AbortError"));
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function getRetryAfter(response) {
  const seconds = Number(response.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1000, 300000)
    : undefined;
}

function isAbort(error) {
  return error?.name === "AbortError";
}
