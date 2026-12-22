import { NoOutputGeneratedError } from "ai";
import {
  buildGeminiAttemptPlan,
  extractProviderError,
  GEMINI_OVERLOAD_MESSAGE_VI,
  isAbortLikeError,
  isGeminiModelNotFoundError,
  isGeminiOverloadError,
  sleepWithAbort,
  type ExtractedProviderError,
  type GeminiAttemptStep,
} from "@/lib/ai/gemini-resilience";
import {
  atlasSynthesisBatchSchema,
  type AnalyzeErrorCode,
  type AtlasSynthesisBatch,
  type NdjsonCompleteEvent,
  type NdjsonErrorEvent,
  type NdjsonPartialEvent,
  type PartialAiSynthesisNode,
  type PartialAtlasSynthesisBatch,
} from "@/lib/ai/schemas";

export const NDJSON_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";

export const NDJSON_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": NDJSON_CONTENT_TYPE,
  "Cache-Control": "no-cache, no-transform",
  "X-Content-Type-Options": "nosniff",
};

/** Minimum interval (ms) between non-structural partial delta emissions (SPEC §3.3). */
export const DEFAULT_PARTIAL_THROTTLE_MS = 120;

export interface AtlasNdjsonStreamSource {
  partialOutputStream: AsyncIterable<PartialAtlasSynthesisBatch>;
  output: PromiseLike<AtlasSynthesisBatch>;
}

export interface CreateNdjsonStreamOptions {
  throttleMs?: number;
  now?: () => number;
  signal?: AbortSignal;
  /** Optional raw API key used exclusively for redaction defense-in-depth */
  apiKey?: string;
  /** Retrieves upstream provider errors captured via `streamText({ onError })` */
  getStreamError?: () => unknown;
}

export interface SanitizeAnalyzeErrorOptions {
  signal?: AbortSignal;
  /** Optional raw API key value to scrub verbatim from any upstream error text */
  apiKey?: string;
}

export interface SanitizedAnalyzeError {
  code: AnalyzeErrorCode;
  message: string;
  status: number;
}

const API_KEY_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{8,}/g,
  /AQ\.[0-9A-Za-z._\-]{6,}/g,
  /([?&]key=)[^&\s"']+/gi,
  /((?:x-goog-api-key|x-gemini-api-key|authorization)\s*[:=]\s*["']?)[^\s"',}]+/gi,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scrubs Google AI Studio keys (`AIza...`, `AQ....`), query/header secrets,
 * and the exact caller-supplied `apiKey` value before returning any text to clients.
 */
export function redactSensitiveText(raw: string, apiKey?: string): string {
  let scrubbed = raw;
  const trimmedKey = apiKey?.trim();
  if (trimmedKey && trimmedKey.length >= 4) {
    scrubbed = scrubbed.replace(
      new RegExp(escapeRegExp(trimmedKey), "g"),
      "[REDACTED]",
    );
  }
  scrubbed = scrubbed
    .replace(API_KEY_PATTERNS[0], "[REDACTED]")
    .replace(API_KEY_PATTERNS[1], "[REDACTED]")
    .replace(API_KEY_PATTERNS[2], "$1[REDACTED]")
    .replace(API_KEY_PATTERNS[3], "$1[REDACTED]");

  return scrubbed.replace(/\s+/g, " ").trim();
}

function truncateDetail(detail: string, maxLen = 220): string {
  if (detail.length <= maxLen) return detail;
  return `${detail.slice(0, maxLen - 1).trimEnd()}…`;
}

function formatCleanDetail(
  extracted: ExtractedProviderError,
  apiKey?: string,
): string | null {
  const base = extracted.providerMessage || extracted.rawMessage;
  if (!base) return null;
  const clean = truncateDetail(redactSensitiveText(base, apiKey));
  if (!clean) return null;
  if (extracted.providerStatus) {
    return `${extracted.providerStatus}: ${clean}`;
  }
  return clean;
}

/**
 * Normalizes provider/network/abort failures into safe, diagnostic error
 * payloads with accurate HTTP status codes (`400`, `401`, `403`, `404`, `429`)
 * while strictly redacting `AIza...`, `AQ....`, and raw caller API keys.
 */
export function sanitizeAnalyzeError(
  error: unknown,
  signalOrOptions?: AbortSignal | SanitizeAnalyzeErrorOptions,
): SanitizedAnalyzeError {
  const options: SanitizeAnalyzeErrorOptions =
    signalOrOptions && "aborted" in signalOrOptions
      ? { signal: signalOrOptions }
      : (signalOrOptions ?? {});

  if (isAbortLikeError(error, options.signal)) {
    return {
      code: "ABORTED",
      status: 499,
      message: "Đã dừng quá trình tổng hợp Atlas theo yêu cầu.",
    };
  }

  const extracted = extractProviderError(error);
  const statusCode = extracted.statusCode;
  const detail = formatCleanDetail(extracted, options.apiKey);
  const combinedLower = [
    extracted.providerStatus ?? "",
    extracted.providerMessage ?? "",
    extracted.rawMessage,
  ]
    .join(" ")
    .toLowerCase();

  // 401 / 403 — Authentication / API Key / Unsupported Token Type
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    combinedLower.includes("api_key_invalid") ||
    combinedLower.includes("api key not valid") ||
    combinedLower.includes("invalid api key") ||
    combinedLower.includes("permission_denied") ||
    combinedLower.includes("unauthenticated") ||
    combinedLower.includes("unauthorized") ||
    combinedLower.includes("access_token_type_unsupported")
  ) {
    const httpStatus = statusCode === 403 ? 403 : 401;
    return {
      code: "INVALID_API_KEY",
      status: httpStatus,
      message: detail
        ? `Gemini API Key không hợp lệ hoặc không được cấp quyền (${httpStatus}): ${detail}`
        : `Gemini API Key không hợp lệ hoặc không có quyền truy cập mô hình gemini-3.5-flash-lite (${httpStatus}). Vui lòng kiểm tra lại trong Cài đặt API Key (BYOK).`,
    };
  }

  // 404 — Model Not Found
  if (
    statusCode === 404 ||
    extracted.providerStatus === "NOT_FOUND" ||
    combinedLower.includes("is not found for api version") ||
    combinedLower.includes("models/") && combinedLower.includes("not found")
  ) {
    return {
      code: "MODEL_NOT_FOUND",
      status: 404,
      message: detail
        ? `Không tìm thấy mô hình Gemini yêu cầu (404): ${detail}`
        : "Không tìm thấy mô hình Gemini yêu cầu (404). Vui lòng kiểm tra cấu hình model mặc định gemini-3.5-flash-lite.",
    };
  }

  // 429 — Quota / Rate Limited
  if (
    statusCode === 429 ||
    extracted.providerStatus === "RESOURCE_EXHAUSTED" ||
    combinedLower.includes("resource_exhausted") ||
    combinedLower.includes("quota") ||
    combinedLower.includes("rate limit") ||
    combinedLower.includes("too many requests")
  ) {
    return {
      code: "RATE_LIMITED",
      status: 429,
      message: detail
        ? `Gemini API chạm giới hạn tần suất / quota (429): ${detail}`
        : "Gemini API đang chạm giới hạn tần suất (429 / Quota). Vui lòng chờ vài giây rồi bấm Thử lại.",
    };
  }

  // 400 — Bad Request / Schema / Payload rejected by Gemini
  if (
    statusCode === 400 ||
    extracted.providerStatus === "INVALID_ARGUMENT" ||
    extracted.providerStatus === "FAILED_PRECONDITION" ||
    combinedLower.includes("invalid_argument")
  ) {
    return {
      code: "INVALID_REQUEST",
      status: 400,
      message: detail
        ? `Yêu cầu bị Gemini từ chối (400): ${detail}`
        : "Yêu cầu gửi lên mô hình không hợp lệ (400) hoặc vượt ngưỡng xử lý. Hãy thử chọn dải trang nhỏ hơn.",
    };
  }

  // 503 — Transient Gemini overload / high demand / UNAVAILABLE
  if (isGeminiOverloadError(error, options.signal)) {
    return {
      code: "MODEL_ERROR",
      status: 503,
      message: GEMINI_OVERLOAD_MESSAGE_VI,
    };
  }

  // Upstream 5xx or unexpected model/stream failure
  const fallbackStatus =
    statusCode && statusCode >= 400 && statusCode <= 599 ? statusCode : 502;
  return {
    code: "MODEL_ERROR",
    status: fallbackStatus,
    message: detail
      ? `Lỗi từ Gemini (${fallbackStatus}): ${detail}`
      : "Không thể hoàn tất tổng hợp từ Gemini lúc này. Vui lòng kiểm tra kết nối mạng hoặc thử lại sau giây lát.",
  };
}

function countValidNodes(snapshot: PartialAtlasSynthesisBatch): number {
  if (!Array.isArray(snapshot.nodes)) return 0;
  let count = 0;
  for (const node of snapshot.nodes) {
    if (node && typeof node === "object") count += 1;
  }
  return count;
}

function countValidEdges(snapshot: PartialAtlasSynthesisBatch): number {
  if (!Array.isArray(snapshot.edges)) return 0;
  let count = 0;
  for (const edge of snapshot.edges) {
    if (edge && typeof edge === "object") count += 1;
  }
  return count;
}

function readNodeQuote(node: PartialAiSynthesisNode): string {
  return node.verbatimQuote ?? node.verbatimExcerpt ?? "";
}

/**
 * Builds a lightweight fingerprint of substantive fields (`title`, `summary`,
 * `verbatimQuote` / `verbatimExcerpt`, counts, and edge endpoints) so duplicate
 * or cosmetic partial snapshots are never forwarded over the wire.
 */
function buildSubstantiveSignature(snapshot: PartialAtlasSynthesisBatch): string {
  const nodeParts: string[] = [];
  if (Array.isArray(snapshot.nodes)) {
    for (const node of snapshot.nodes) {
      if (!node) continue;
      nodeParts.push(
        [
          node.id ?? "",
          node.kind ?? "",
          node.title ?? "",
          node.summary ?? "",
          readNodeQuote(node),
          node.unitIndex ?? "",
        ].join("\u001f"),
      );
    }
  }

  const edgeParts: string[] = [];
  if (Array.isArray(snapshot.edges)) {
    for (const edge of snapshot.edges) {
      if (!edge) continue;
      edgeParts.push(
        [
          edge.id ?? "",
          edge.source ?? "",
          edge.target ?? "",
          edge.relation ?? "",
        ].join("\u001f"),
      );
    }
  }

  return `${nodeParts.join("\u001e")}\u001d${edgeParts.join("\u001e")}`;
}

/**
 * Encodes `streamText` + `Output.object` partial snapshots into an NDJSON byte
 * stream enforcing MindAtlas SPEC §3.3 emission guarantees:
 * - Immediate flush whenever node count increments.
 * - Throttled (`>= 120ms`) emission for substantive field edits or edge updates.
 * - Duplicate / unchanged snapshots are dropped silently.
 * - Terminates with a validated `complete` event or a sanitized `error` event
 *   (recovering upstream `onError` failures when `NoOutputGeneratedError` fires).
 */
export function createAtlasNdjsonStream(
  source: AtlasNdjsonStreamSource,
  options?: CreateNdjsonStreamOptions,
): ReadableStream<Uint8Array> {
  const throttleMs = options?.throttleMs ?? DEFAULT_PARTIAL_THROTTLE_MS;
  const now = options?.now ?? (() => Date.now());
  const signal = options?.signal;
  const apiKey = options?.apiKey;
  const getStreamError = options?.getStreamError;
  const encoder = new TextEncoder();

  // Prevent unhandled rejection noise if partialOutputStream errors before `output` is awaited
  const finalOutputPromise = Promise.resolve(source.output);
  finalOutputPromise.catch(() => undefined);

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const startedAt = now();
      let seq = 0;
      let lastEmittedAt = Number.NEGATIVE_INFINITY;
      let lastNodeCount = 0;
      let lastEdgeCount = 0;
      let lastSignature = "";
      let closed = false;

      const emitEvent = (
        event: NdjsonPartialEvent | NdjsonCompleteEvent | NdjsonErrorEvent,
      ) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      const closeSafely = () => {
        if (closed) return;
        closed = true;
        controller.close();
      };

      try {
        for await (const rawPartial of source.partialOutputStream) {
          if (signal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          if (!rawPartial || typeof rawPartial !== "object") continue;

          const nodeCount = countValidNodes(rawPartial);
          const edgeCount = countValidEdges(rawPartial);
          if (nodeCount === 0 && edgeCount === 0) continue;

          const signature = buildSubstantiveSignature(rawPartial);
          const nodeCountIncreased = nodeCount > lastNodeCount;
          const edgeCountIncreased = edgeCount > lastEdgeCount;
          const substantiveChanged = signature !== lastSignature;

          if (!nodeCountIncreased && !edgeCountIncreased && !substantiveChanged) {
            continue;
          }

          const currentTime = now();
          const elapsedSinceEmit = currentTime - lastEmittedAt;

          // Flush immediately when node count grows; otherwise enforce >= throttleMs
          if (!nodeCountIncreased && elapsedSinceEmit < throttleMs) {
            continue;
          }

          seq += 1;
          lastEmittedAt = currentTime;
          lastNodeCount = nodeCount;
          lastEdgeCount = edgeCount;
          lastSignature = signature;

          emitEvent({
            type: "partial",
            seq,
            elapsedMs: Math.max(0, currentTime - startedAt),
            data: rawPartial,
          });
        }

        if (signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }

        // In ai@7, streamText delivers provider errors to `onError` while ending
        // `partialOutputStream` cleanly; surface that real error before awaiting `output`.
        const capturedBeforeOutput = getStreamError?.();
        if (capturedBeforeOutput) {
          throw capturedBeforeOutput;
        }

        const completeOutput = atlasSynthesisBatchSchema.parse(
          await finalOutputPromise,
        );

        emitEvent({
          type: "complete",
          elapsedMs: Math.max(0, now() - startedAt),
          data: completeOutput,
        });
      } catch (error) {
        const upstreamError = getStreamError?.();
        const rootError =
          upstreamError &&
          (NoOutputGeneratedError.isInstance(error) || upstreamError !== error)
            ? upstreamError
            : error;

        const sanitized = sanitizeAnalyzeError(rootError, {
          signal,
          apiKey,
        });
        emitEvent({
          type: "error",
          code: sanitized.code,
          message: sanitized.message,
          status: sanitized.status,
        });
      } finally {
        closeSafely();
      }
    },
  });
}

export interface ResilientAtlasNdjsonStreamSource extends AtlasNdjsonStreamSource {
  getStreamError?: () => unknown;
}

export interface CreateResilientNdjsonStreamOptions
  extends Omit<CreateNdjsonStreamOptions, "getStreamError"> {
  primaryModelId: string;
  fallbackModelId: string | null;
  retryDelayMs?: number;
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * Invoked once before emitting the final `503` error event when all attempts
   * fail due to Gemini overload before any partial data has been emitted.
   */
  onOverloadExhausted?: () => Promise<void> | void;
}

/**
 * Streaming NDJSON orchestrator with automatic `503 UNAVAILABLE` resilience:
 * - Before the first partial event is emitted, retries the primary model once
 *   after `800ms`, then falls back to the resolved fallback model.
 * - Once any partial data has been emitted to the client, never restarts mid-stream.
 * - Runs `onOverloadExhausted` (e.g., Free Trial quota refund) before emitting
 *   the concise Vietnamese `503` error event.
 */
export function createResilientAtlasNdjsonStream(
  startAttempt: (step: GeminiAttemptStep) => ResilientAtlasNdjsonStreamSource,
  options: CreateResilientNdjsonStreamOptions,
): ReadableStream<Uint8Array> {
  const throttleMs = options.throttleMs ?? DEFAULT_PARTIAL_THROTTLE_MS;
  const now = options.now ?? (() => Date.now());
  const signal = options.signal;
  const apiKey = options.apiKey;
  const sleep = options.sleepImpl ?? sleepWithAbort;
  const plan = buildGeminiAttemptPlan({
    primaryModelId: options.primaryModelId,
    fallbackModelId: options.fallbackModelId,
    retryDelayMs: options.retryDelayMs,
  });
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const startedAt = now();
      let seq = 0;
      let lastEmittedAt = Number.NEGATIVE_INFINITY;
      let lastNodeCount = 0;
      let lastEdgeCount = 0;
      let lastSignature = "";
      let hasEmittedAnyData = false;
      let lastOverloadError: unknown = null;
      let closed = false;

      const emitEvent = (
        event: NdjsonPartialEvent | NdjsonCompleteEvent | NdjsonErrorEvent,
      ) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      const closeSafely = () => {
        if (closed) return;
        closed = true;
        controller.close();
      };

      try {
        for (let i = 0; i < plan.length; i += 1) {
          const step = plan[i]!;

          if (signal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }

          if (step.delayBeforeMs > 0) {
            await sleep(step.delayBeforeMs, signal);
          }

          const source = startAttempt(step);
          const finalOutputPromise = Promise.resolve(source.output);
          finalOutputPromise.catch(() => undefined);

          try {
            for await (const rawPartial of source.partialOutputStream) {
              if (signal?.aborted) {
                throw new DOMException("Aborted", "AbortError");
              }
              if (!rawPartial || typeof rawPartial !== "object") continue;

              const nodeCount = countValidNodes(rawPartial);
              const edgeCount = countValidEdges(rawPartial);
              if (nodeCount === 0 && edgeCount === 0) continue;

              const signature = buildSubstantiveSignature(rawPartial);
              const nodeCountIncreased = nodeCount > lastNodeCount;
              const edgeCountIncreased = edgeCount > lastEdgeCount;
              const substantiveChanged = signature !== lastSignature;

              if (
                !nodeCountIncreased &&
                !edgeCountIncreased &&
                !substantiveChanged
              ) {
                continue;
              }

              const currentTime = now();
              const elapsedSinceEmit = currentTime - lastEmittedAt;

              if (!nodeCountIncreased && elapsedSinceEmit < throttleMs) {
                continue;
              }

              seq += 1;
              lastEmittedAt = currentTime;
              lastNodeCount = nodeCount;
              lastEdgeCount = edgeCount;
              lastSignature = signature;
              hasEmittedAnyData = true;

              emitEvent({
                type: "partial",
                seq,
                elapsedMs: Math.max(0, currentTime - startedAt),
                data: rawPartial,
              });
            }

            if (signal?.aborted) {
              throw new DOMException("Aborted", "AbortError");
            }

            const capturedBeforeOutput = source.getStreamError?.();
            if (capturedBeforeOutput) {
              throw capturedBeforeOutput;
            }

            const completeOutput = atlasSynthesisBatchSchema.parse(
              await finalOutputPromise,
            );

            hasEmittedAnyData = true;
            emitEvent({
              type: "complete",
              elapsedMs: Math.max(0, now() - startedAt),
              data: completeOutput,
            });
            return;
          } catch (attemptError) {
            const upstreamError = source.getStreamError?.();
            const rootError =
              upstreamError &&
              (NoOutputGeneratedError.isInstance(attemptError) ||
                upstreamError !== attemptError)
                ? upstreamError
                : attemptError;

            if (isAbortLikeError(rootError, signal)) {
              throw rootError;
            }

            const isOverload = isGeminiOverloadError(rootError, signal);
            if (isOverload) {
              lastOverloadError = rootError;
              if (!hasEmittedAnyData && i < plan.length - 1) {
                continue;
              }
            }

            const effectiveError =
              step.isFallback &&
              !hasEmittedAnyData &&
              lastOverloadError !== null &&
              isGeminiModelNotFoundError(rootError)
                ? lastOverloadError
                : rootError;

            if (
              !hasEmittedAnyData &&
              isGeminiOverloadError(effectiveError, signal)
            ) {
              try {
                await options.onOverloadExhausted?.();
              } catch {
                // Never suppress error event delivery if refund persistence fails
              }
            }

            const sanitized = sanitizeAnalyzeError(effectiveError, {
              signal,
              apiKey,
            });
            emitEvent({
              type: "error",
              code: sanitized.code,
              message: sanitized.message,
              status: sanitized.status,
            });
            return;
          }
        }
      } catch (outerError) {
        const sanitized = sanitizeAnalyzeError(outerError, {
          signal,
          apiKey,
        });
        emitEvent({
          type: "error",
          code: sanitized.code,
          message: sanitized.message,
          status: sanitized.status,
        });
      } finally {
        closeSafely();
      }
    },
  });
}
