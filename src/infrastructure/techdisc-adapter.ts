import type {
  HyzeroniThrow,
  SimulatedFlightPath,
  TechDiscFlightNumbers,
  TechDiscReleaseState,
  ThrowId,
} from "../domain/models.ts";
import type {
  RawTechDiscResponse,
  TechDiscResponseStore,
} from "./techdisc-response-store.ts";

export const TECHDISC_API_BASE_URL = "https://api.techdisc.com";

export interface TechDiscRetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

interface SimulationRequest {
  speedMph: number;
  spinRpm: number;
  launchAngle: number;
  flightNumbers: TechDiscFlightNumbers;
  maxVerticalDrop: number;
  releaseState?: TechDiscReleaseState;
  hyzerAngle?: number;
  noseAngle?: number;
  wobble?: number;
  upsideDown?: boolean;
}

export interface TechDiscAdapterOptions {
  token: string;
  responseStore: TechDiscResponseStore;
  fetcher?: typeof fetch;
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  now?: () => Date;
  createThrowId?: () => ThrowId;
  retry?: Partial<TechDiscRetryOptions>;
}

export class TechDiscAuthenticationError extends Error {
  readonly status: 401 | 403;

  constructor(status: 401 | 403) {
    super(
      status === 401
        ? "TechDisc rejected the bearer token."
        : "The TechDisc token does not have throw access.",
    );
    this.name = "TechDiscAuthenticationError";
    this.status = status;
  }
}

export class TechDiscApiError extends Error {
  readonly status: number;
  readonly responseBody: string;

  constructor(status: number, responseBody: string) {
    super(apiErrorMessage(status, responseBody));
    this.name = "TechDiscApiError";
    this.status = status;
    this.responseBody = responseBody;
  }
}

export class TechDiscResponseError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TechDiscResponseError";
  }
}

const DEFAULT_RETRY: TechDiscRetryOptions = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 30_000,
};

export class TechDiscAdapter {
  private readonly responseStore: TechDiscResponseStore;
  private readonly token: string;
  private readonly fetcher: typeof fetch;
  private readonly sleep: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  private readonly now: () => Date;
  private readonly createThrowId: () => ThrowId;
  private readonly retry: TechDiscRetryOptions;

  constructor(options: TechDiscAdapterOptions) {
    this.responseStore = options.responseStore;
    this.token = options.token.trim();
    if (!this.token) {
      throw new Error("A TechDisc bearer token is required.");
    }

    this.fetcher = options.fetcher ?? globalThis.fetch;
    this.sleep = options.sleep ?? sleep;
    this.now = options.now ?? (() => new Date());
    this.createThrowId =
      options.createThrowId ??
      (() => globalThis.crypto.randomUUID() as ThrowId);
    this.retry = { ...DEFAULT_RETRY, ...options.retry };
    validateRetryOptions(this.retry);
  }

  async fetchLatestThrow(
    afterTime: number,
    signal?: AbortSignal,
  ): Promise<HyzeroniThrow | null> {
    if (!Number.isFinite(afterTime)) {
      throw new RangeError("The TechDisc cursor must be a finite timestamp.");
    }

    const requestUrl =
      `${TECHDISC_API_BASE_URL}/v2/throws/latest/wait?after_time=` +
      encodeURIComponent(String(afterTime));
    const { response, body } = await this.request(requestUrl, signal);

    if (response.status === 204) return null;
    this.throwForHttpError(response, body);
    return this.convertResponse(body);
  }

  async simulateFlight(
    telemetry: HyzeroniThrow,
    signal?: AbortSignal,
  ): Promise<SimulatedFlightPath> {
    const requestBody = JSON.stringify(createSimulationRequest(telemetry));
    const { response, body } = await this.request(
      `${TECHDISC_API_BASE_URL}/v2/flights`,
      signal,
      { method: "POST", body: requestBody },
    );
    this.throwForHttpError(response, body);
    return parseFlightPath(this.parseObject(body));
  }

  async fetchServerTime(signal?: AbortSignal): Promise<number> {
    const requestUrl = `${TECHDISC_API_BASE_URL}/v2/time`;
    const { response, body } = await this.request(requestUrl, signal);
    this.throwForHttpError(response, body);

    const record = this.parseObject(body);
    if (record.status !== "ok") {
      throw new TechDiscResponseError(
        "TechDisc did not confirm the API connection.",
      );
    }

    if (typeof record.time !== "number" || !Number.isFinite(record.time)) {
      throw new TechDiscResponseError(
        "TechDisc returned an invalid server timestamp.",
      );
    }
    return record.time;
  }

  private async request(
    requestUrl: string,
    signal?: AbortSignal,
    options: { method: "GET" | "POST"; body?: string } = { method: "GET" },
  ): Promise<{ response: Response; body: string }> {
    for (let attempt = 1; attempt <= this.retry.maxAttempts; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetcher(requestUrl, {
          method: options.method,
          headers: {
            Authorization: `Bearer ${this.token}`,
            ...(options.body ? { "Content-Type": "application/json" } : {}),
          },
          ...(options.body ? { body: options.body } : {}),
          signal,
        });
      } catch (error) {
        if (
          isAbortError(error) ||
          !(error instanceof TypeError) ||
          attempt === this.retry.maxAttempts
        ) {
          throw error;
        }
        await this.sleep(this.getBackoffDelay(attempt), signal);
        continue;
      }

      const body = await response.text();
      await this.responseStore.store({
        requestUrl,
        status: response.status,
        receivedAt: this.now(),
        body,
      });

      if (
        (response.status === 429 || response.status >= 500) &&
        attempt < this.retry.maxAttempts
      ) {
        await this.sleep(this.getResponseRetryDelay(response, attempt), signal);
        continue;
      }

      return { response, body };
    }

    throw new Error("TechDisc retry loop ended unexpectedly.");
  }

  private convertResponse(body: string): HyzeroniThrow {
    const record = this.parseObject(body);
    const throwTime = record.throwTime;
    if (typeof throwTime !== "number" || !Number.isFinite(throwTime)) {
      throw new TechDiscResponseError(
        "TechDisc returned a throw without a valid timestamp.",
      );
    }

    const thrownAt = new Date(throwTime);
    if (!Number.isFinite(thrownAt.getTime())) {
      throw new TechDiscResponseError("TechDisc returned an out-of-range timestamp.");
    }

    return {
      id: this.createThrowId(),
      throwTime,
      thrownAt,
      speedMph: readOptionalNumber(record, "speedMph"),
      spinRpm: readOptionalNumber(record, "spinRpm"),
      hyzerAngle: readOptionalNumber(record, "hyzerAngle"),
      noseAngle: readOptionalNumber(record, "noseAngle"),
      launchAngle: readOptionalNumber(record, "launchAngle"),
      wobble: readOptionalNumber(record, "wobble"),
      warningStatus: readOptionalString(record, "warningStatus"),
      upsideDown: readOptionalBoolean(record, "upsideDown"),
      releaseState: readOptionalReleaseState(record),
      flightNumbers: readOptionalFlightNumbers(record),
    };
  }

  private parseObject(body: string): Record<string, unknown> {
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch (error) {
      throw new TechDiscResponseError("TechDisc returned invalid JSON.", {
        cause: error,
      });
    }

    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      throw new TechDiscResponseError("TechDisc returned an invalid response object.");
    }
    return payload as Record<string, unknown>;
  }

  private throwForHttpError(response: Response, body: string): void {
    if (response.status === 401 || response.status === 403) {
      throw new TechDiscAuthenticationError(response.status);
    }
    if (!response.ok) {
      throw new TechDiscApiError(response.status, body);
    }
  }

  private getBackoffDelay(attempt: number): number {
    return Math.min(
      this.retry.baseDelayMs * 2 ** (attempt - 1),
      this.retry.maxDelayMs,
    );
  }

  private getResponseRetryDelay(response: Response, attempt: number): number {
    const retryAfter = Number(response.headers.get("Retry-After"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      return Math.min(retryAfter * 1000, this.retry.maxDelayMs);
    }
    return this.getBackoffDelay(attempt);
  }
}

function readOptionalNumber(
  record: Record<string, unknown>,
  field: string,
): number | undefined {
  const value = record[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TechDiscResponseError(
      `TechDisc returned an invalid ${field} telemetry value.`,
    );
  }
  return value;
}

function readOptionalString(
  record: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = record[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new TechDiscResponseError(
      `TechDisc returned an invalid ${field} telemetry value.`,
    );
  }
  return value;
}

function readOptionalBoolean(
  record: Record<string, unknown>,
  field: string,
): boolean | undefined {
  const value = record[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") {
    throw new TechDiscResponseError(
      `TechDisc returned an invalid ${field} telemetry value.`,
    );
  }
  return value;
}

function readOptionalReleaseState(
  record: Record<string, unknown>,
): HyzeroniThrow["releaseState"] {
  const value = record.releaseState;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new TechDiscResponseError(
      "TechDisc returned an invalid releaseState telemetry value.",
    );
  }

  const source = value as Record<string, unknown>;
  return {
    releaseHyzerAngle: readReleaseStateNumber(source, "releaseHyzerAngle"),
    releaseNoseAngle: readReleaseStateNumber(source, "releaseNoseAngle"),
    gamma: readReleaseStateNumber(source, "gamma"),
    wx: readReleaseStateNumber(source, "wx"),
    wy: readReleaseStateNumber(source, "wy"),
  };
}

function readReleaseStateNumber(
  source: Record<string, unknown>,
  field: keyof TechDiscReleaseState,
): number {
  const value = source[field];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TechDiscResponseError(
      "TechDisc returned an incomplete releaseState telemetry value.",
    );
  }
  return value;
}

function readOptionalFlightNumbers(
  record: Record<string, unknown>,
): HyzeroniThrow["flightNumbers"] {
  const value = record.flightNumbers;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new TechDiscResponseError(
      "TechDisc returned an invalid flightNumbers telemetry value.",
    );
  }

  const source = value as Record<string, unknown>;
  const result: Partial<TechDiscFlightNumbers> = {};
  for (const field of ["speed", "glide", "turn", "weight"] as const) {
    const fieldValue = source[field];
    if (fieldValue === undefined || fieldValue === null) continue;
    if (typeof fieldValue !== "number" || !Number.isFinite(fieldValue)) {
      throw new TechDiscResponseError(
        `TechDisc returned an invalid flightNumbers.${field} value.`,
      );
    }
    result[field] = fieldValue;
  }
  return result;
}

function createSimulationRequest(telemetry: HyzeroniThrow): SimulationRequest {
  const speedMph = requireTelemetryNumber(telemetry.speedMph, "speedMph");
  if (speedMph < 10) {
    throw new TechDiscResponseError(
      "TechDisc cannot simulate throws below 10 mph; this throw cannot be scored.",
    );
  }
  const spinRpm = requireTelemetryNumber(telemetry.spinRpm, "spinRpm");
  if (spinRpm === 0) {
    throw new TechDiscResponseError(
      "TechDisc cannot simulate a throw with zero spin; this throw cannot be scored.",
    );
  }
  const launchAngle = requireTelemetryNumber(
    telemetry.launchAngle,
    "launchAngle",
  );
  const flightNumbers = telemetry.flightNumbers;
  if (!flightNumbers) {
    throw new TechDiscResponseError(
      "TechDisc did not provide disc flight numbers; this throw cannot be scored.",
    );
  }
  const completeFlightNumbers = {
    speed: requireTelemetryNumber(flightNumbers.speed, "flightNumbers.speed"),
    glide: requireTelemetryNumber(flightNumbers.glide, "flightNumbers.glide"),
    turn: requireTelemetryNumber(flightNumbers.turn, "flightNumbers.turn"),
    weight: requireTelemetryNumber(flightNumbers.weight, "flightNumbers.weight"),
  };
  validateFlightNumbers(completeFlightNumbers);

  const request: SimulationRequest = {
    speedMph,
    spinRpm,
    launchAngle,
    flightNumbers: completeFlightNumbers,
    maxVerticalDrop: 1,
  };
  if (telemetry.releaseState) {
    request.releaseState = telemetry.releaseState;
  } else {
    request.hyzerAngle = requireTelemetryNumber(
      telemetry.hyzerAngle,
      "hyzerAngle",
    );
    request.noseAngle = requireTelemetryNumber(
      telemetry.noseAngle,
      "noseAngle",
    );
    request.wobble = telemetry.wobble ?? 0;
  }
  if (typeof telemetry.upsideDown === "boolean") {
    request.upsideDown = telemetry.upsideDown;
  }
  return request;
}

function requireTelemetryNumber(
  value: number | undefined,
  field: string,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TechDiscResponseError(
      `TechDisc did not provide a valid ${field}; this throw cannot be scored.`,
    );
  }
  return value;
}

function validateFlightNumbers(
  flightNumbers: TechDiscFlightNumbers,
): void {
  const ranges = {
    speed: [0, 14],
    glide: [1, 6],
    turn: [-4, 3],
    weight: [135, 180],
  } as const;
  for (const field of Object.keys(ranges) as (keyof TechDiscFlightNumbers)[]) {
    const [minimum, maximum] = ranges[field];
    const value = flightNumbers[field];
    if (value < minimum || value > maximum) {
      throw new TechDiscResponseError(
        `TechDisc flightNumbers.${field} is outside the simulator range; this throw cannot be scored.`,
      );
    }
  }
}

function parseFlightPath(
  record: Record<string, unknown>,
): SimulatedFlightPath {
  if (!Array.isArray(record.t) || !Array.isArray(record.p)) {
    throw new TechDiscResponseError(
      "TechDisc returned an invalid simulated flight path.",
    );
  }
  if (record.t.length === 0 || record.t.length !== record.p.length) {
    throw new TechDiscResponseError(
      "TechDisc returned flight arrays with inconsistent lengths.",
    );
  }

  const times: number[] = [];
  for (const value of record.t) {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 15 ||
      (times.length > 0 && value <= times[times.length - 1]!)
    ) {
      throw new TechDiscResponseError(
        "TechDisc returned invalid flight timestamps.",
      );
    }
    times.push(value);
  }

  const positions: [number, number, number][] = [];
  for (const position of record.p) {
    if (!Array.isArray(position) || position.length !== 3) {
      throw new TechDiscResponseError(
        "TechDisc returned an invalid flight position.",
      );
    }
    const [north, west, up] = position;
    if (
      typeof north !== "number" ||
      typeof west !== "number" ||
      typeof up !== "number" ||
      !Number.isFinite(north) ||
      !Number.isFinite(west) ||
      !Number.isFinite(up)
    ) {
      throw new TechDiscResponseError(
        "TechDisc returned an invalid flight position.",
      );
    }
    positions.push([north, west, up]);
  }

  return { t: times, p: positions };
}

function apiErrorMessage(status: number, body: string): string {
  try {
    const payload: unknown = JSON.parse(body);
    if (
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
    ) {
      return `TechDisc request failed with status ${status}: ${payload.error}`;
    }
  } catch {
    // Keep the HTTP status when the error body is not JSON.
  }
  return `TechDisc request failed with status ${status}.`;
}

function validateRetryOptions(options: TechDiscRetryOptions): void {
  if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {
    throw new RangeError("Retry maxAttempts must be a positive integer.");
  }
  if (
    !Number.isFinite(options.baseDelayMs) ||
    options.baseDelayMs < 0 ||
    !Number.isFinite(options.maxDelayMs) ||
    options.maxDelayMs < options.baseDelayMs
  ) {
    throw new RangeError("Retry delays must be non-negative and maxDelayMs >= baseDelayMs.");
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The request was cancelled.", "AbortError"));
      return;
    }

    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timeout);
      reject(new DOMException("The request was cancelled.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
