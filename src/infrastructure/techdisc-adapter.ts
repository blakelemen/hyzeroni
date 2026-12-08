import type { HyzeroniThrow, ThrowId } from "../domain/models.ts";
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
    super(`TechDisc request failed with status ${status}.`);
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
  ): Promise<{ response: Response; body: string }> {
    for (let attempt = 1; attempt <= this.retry.maxAttempts; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetcher(requestUrl, {
          method: "GET",
          headers: { Authorization: `Bearer ${this.token}` },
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
