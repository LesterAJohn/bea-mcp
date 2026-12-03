import { listOperations } from "./beaOperations.js";

const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_MAX_RETRY_DELAY_MS = 65000;
const RESULT_FORMATS = new Set(["JSON", "XML"]);
const BEA_METHOD_NAMES = new Set([
  "getdatasetlist",
  "getparameterlist",
  "getparametervalues",
  "getparametervaluesfiltered",
  "getdata"
]);

// The BEA API key is a registered 36-character UserID.
const USER_ID_PATTERN = /^[A-Za-z0-9-]{36}$/;

export function isValidBeaUserId(value) {
  return USER_ID_PATTERN.test(String(value ?? "").trim());
}

export function redactBeaUserId(text) {
  return String(text ?? "").replace(/UserID=[^&\s"']*/gi, "UserID=REDACTED");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeResultFormat(value, fallback = "JSON") {
  const format = String(value ?? fallback).trim().toUpperCase();
  if (!RESULT_FORMATS.has(format)) {
    throw Object.assign(new Error("ResultFormat must be JSON or XML"), { status: 400 });
  }
  return format;
}

function extractBeaError(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  const results = parsed?.BEAAPI?.Results;
  const error = results?.Error ?? parsed?.BEAAPI?.Error;
  if (!error) return null;
  const code = Number(error.APIErrorCode ?? error.ErrorCode ?? NaN);
  const description = String(
    error.APIErrorDescription ?? error.ErrorDescription ?? "BEA API error"
  );
  const detail = error.ErrorDetail?.Description ?? error.ErrorDetail ?? undefined;
  return { code: Number.isFinite(code) ? code : null, description, detail };
}

function statusForBeaError(code) {
  if (code === 1) return 401;
  if (code === 7) return 429;
  return 400;
}

/**
 * HTTP client for the single-endpoint BEA data API.
 *
 * - Host-locked: every request targets the configured base URL; there is no
 *   caller-controlled path or host component.
 * - Credential-safe: the UserID is injected server-side and redacted from all
 *   returned URLs and error messages. Callers can never supply a UserID.
 * - Rate-limit aware: HTTP 429 responses are retried a bounded number of
 *   times, honoring the documented RETRY-AFTER header with a hard cap.
 */
export class BeaServiceClient {
  constructor({
    baseUrl,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    resultFormat = "JSON",
    userId = "",
    maxRetries = DEFAULT_MAX_RETRIES,
    maxRetryDelayMs = DEFAULT_MAX_RETRY_DELAY_MS
  } = {}) {
    this.baseUrl = String(baseUrl ?? "https://apps.bea.gov/api/data").trim();
    const parsed = new URL(this.baseUrl);
    if (!["https:", "http:"].includes(parsed.protocol)) {
      throw new Error("BEA_API_BASE_URL must be an http(s) URL");
    }
    this.timeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
    this.defaultResultFormat = normalizeResultFormat(resultFormat);
    this.envUserId = String(userId ?? "").trim();
    if (this.envUserId && !isValidBeaUserId(this.envUserId)) {
      throw new Error("BEA_API_USER_ID must be the registered 36-character BEA UserID");
    }
    this.maxRetries = Number.isInteger(Number(maxRetries)) && Number(maxRetries) >= 0
      ? Number(maxRetries)
      : DEFAULT_MAX_RETRIES;
    this.maxRetryDelayMs = Number(maxRetryDelayMs) > 0 ? Number(maxRetryDelayMs) : DEFAULT_MAX_RETRY_DELAY_MS;
  }

  getConnectionInfo() {
    return {
      baseUrl: this.baseUrl,
      timeoutMs: this.timeoutMs,
      resultFormat: this.defaultResultFormat,
      maxRetries: this.maxRetries,
      envUserIdConfigured: Boolean(this.envUserId),
      credentialModel:
        "BEA UserID resolved per tenant/principal from Vault, with default-principal then BEA_API_USER_ID environment fallback"
    };
  }

  listKnownEndpoints() {
    return listOperations();
  }

  buildUrl(params = {}, { userId = "" } = {}) {
    const url = new URL(this.baseUrl);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, String(value));
    }
    const credential = String(userId ?? "").trim() || this.envUserId;
    if (credential) {
      url.searchParams.set("UserID", credential);
    }
    return { url, credentialConfigured: Boolean(credential) };
  }

  /**
   * Execute one BEA API call.
   * `params` is a flat map of documented query parameters (method, DatasetName,
   * dataset parameters, ResultFormat). UserID must NOT appear in params; it is
   * injected from the resolved credential.
   */
  async request({ method, params = {}, userId = "", resultFormat } = {}) {
    const apiMethod = String(method ?? "").trim();
    if (!BEA_METHOD_NAMES.has(apiMethod.toLowerCase())) {
      throw Object.assign(
        new Error(
          "method must be one of: GetDataSetList, GetParameterList, GetParameterValues, GetParameterValuesFiltered, GetData"
        ),
        { status: 400 }
      );
    }

    for (const key of Object.keys(params)) {
      if (key.toLowerCase() === "userid") {
        throw Object.assign(
          new Error("UserID must not be supplied by the caller; it is resolved from Vault"),
          { status: 400 }
        );
      }
      if (key.toLowerCase() === "method") {
        throw Object.assign(
          new Error("Supply the API method through the method argument, not params"),
          { status: 400 }
        );
      }
    }

    const format = normalizeResultFormat(resultFormat, this.defaultResultFormat);
    const { url, credentialConfigured } = this.buildUrl(
      { method: apiMethod, ResultFormat: format, ...params },
      { userId }
    );

    let attempt = 0;
    // Bounded retry loop for documented 429 throttling only.
    // All BEA operations are read-only GETs and safe to retry.
    for (;;) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
      let response;
      try {
        response = await fetch(url, {
          method: "GET",
          headers: { Accept: "application/json, application/xml, text/xml, text/plain" },
          signal: controller.signal
        });
      } catch (error) {
        clearTimeout(timeoutId);
        const timedOut = error?.name === "AbortError";
        throw Object.assign(
          new Error(
            timedOut
              ? `BEA API request timed out after ${this.timeoutMs}ms`
              : `BEA API request failed: ${redactBeaUserId(error?.message ?? String(error))}`
          ),
          { status: timedOut ? 504 : 502 }
        );
      }
      clearTimeout(timeoutId);

      if (response.status === 429 && attempt < this.maxRetries) {
        const retryAfterSeconds = Number(response.headers.get("retry-after") ?? "1");
        const delayMs = Math.min(
          (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds : 1) * 1000,
          this.maxRetryDelayMs
        );
        attempt += 1;
        await sleep(delayMs);
        continue;
      }

      const text = await response.text();
      const contentType = String(response.headers.get("content-type") ?? "");
      let data = text;
      if (format === "JSON" || contentType.includes("application/json")) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }

      if (response.status === 429) {
        throw Object.assign(
          new Error("BEA API throttled the request (HTTP 429) and retries were exhausted"),
          { status: 429, retryAfter: response.headers.get("retry-after") ?? undefined }
        );
      }

      if (!response.ok) {
        throw Object.assign(
          new Error(`BEA API request failed: ${apiMethod} -> HTTP ${response.status}`),
          { status: response.status, response: typeof data === "string" ? redactBeaUserId(data) : data }
        );
      }

      const beaError = extractBeaError(data);
      if (beaError) {
        const error = new Error(
          `BEA API error${beaError.code !== null ? ` ${beaError.code}` : ""}: ${redactBeaUserId(beaError.description)}` +
            (beaError.detail ? ` (${redactBeaUserId(String(beaError.detail))})` : "")
        );
        error.status = statusForBeaError(beaError.code);
        error.beaErrorCode = beaError.code;
        throw error;
      }

      return {
        method: apiMethod,
        url: redactBeaUserId(url.toString()),
        status: response.status,
        contentType,
        resultFormat: format,
        credentialConfigured,
        retries: attempt,
        data
      };
    }
  }

  async getDataSetList({ userId, resultFormat } = {}) {
    return this.request({ method: "GetDataSetList", userId, resultFormat });
  }

  async getParameterList({ datasetName, userId, resultFormat } = {}) {
    return this.request({
      method: "GetParameterList",
      params: { DatasetName: datasetName },
      userId,
      resultFormat
    });
  }

  async getParameterValues({ datasetName, parameterName, extraParams = {}, userId, resultFormat } = {}) {
    return this.request({
      method: "GetParameterValues",
      params: { DatasetName: datasetName, ParameterName: parameterName, ...extraParams },
      userId,
      resultFormat
    });
  }

  async getParameterValuesFiltered({ datasetName, targetParameter, filters = {}, userId, resultFormat } = {}) {
    return this.request({
      method: "GetParameterValuesFiltered",
      params: { DatasetName: datasetName, TargetParameter: targetParameter, ...filters },
      userId,
      resultFormat
    });
  }

  async getData({ datasetName, parameters = {}, userId, resultFormat } = {}) {
    return this.request({
      method: "GetData",
      params: { DatasetName: datasetName, ...parameters },
      userId,
      resultFormat
    });
  }

  /**
   * Reachability probe. Calls GetDataSetList with the resolved credential when
   * available; without a credential the endpoint still answers (with the
   * documented invalid-UserID error envelope), which is reported as reachable
   * but unauthenticated. Never throws solely because no credential is set.
   */
  async healthCheck({ userId } = {}) {
    try {
      const result = await this.getDataSetList({ userId });
      return {
        reachable: true,
        authenticated: result.credentialConfigured,
        credentialConfigured: result.credentialConfigured,
        status: result.status
      };
    } catch (error) {
      if (error?.beaErrorCode === 1) {
        return {
          reachable: true,
          authenticated: false,
          credentialConfigured: Boolean(String(userId ?? "").trim() || this.envUserId),
          status: 200,
          note: "BEA API reachable but the UserID is missing or invalid (API error 1)"
        };
      }
      throw error;
    }
  }
}
