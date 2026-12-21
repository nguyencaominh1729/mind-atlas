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
}

export interface SanitizedAnalyzeError {
  code: AnalyzeErrorCode;
  message: string;
  status: number;
}

const API_KEY_PATTERN = /AIza[0-9A-Za-z\-_]{10,}|([?&]key=)[^&\s]+/gi;

function scrubSensitiveTokens(raw: string): string {
  return raw.replace(API_KEY_PATTERN, "[REDACTED]").trim();
}

function readErrorStatusCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const record = error as Record<string, unknown>;

  if (typeof record.statusCode === "number" && Number.isFinite(record.statusCode)) {
    return record.statusCode;
  }
  if (typeof record.status === "number" && Number.isFinite(record.status)) {
    return record.status;
  }
  if (typeof record.cause === "object" && record.cause !== null) {
    return readErrorStatusCode(record.cause);
  }
  return undefined;
}

function readErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const rec = error as Record<string, unknown>;
    if (typeof rec.message === "string") return rec.message;
  }
  return "";
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  const msg = readErrorMessage(error).toLowerCase();
  return msg.includes("aborted") || msg.includes("abort");
}

/**
 * Normalizes provider/network/abort failures into safe, user-facing error payloads
 * that never expose API keys, credentials, or raw stack traces.
 */
export function sanitizeAnalyzeError(
  error: unknown,
  signal?: AbortSignal,
): SanitizedAnalyzeError {
  if (isAbortLikeError(error, signal)) {
    return {
      code: "ABORTED",
      status: 499,
      message: "Đã dừng quá trình tổng hợp Atlas theo yêu cầu.",
    };
  }

  const statusCode = readErrorStatusCode(error);
  const rawMessage = scrubSensitiveTokens(readErrorMessage(error));
  const lower = rawMessage.toLowerCase();

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("invalid api key") ||
    lower.includes("permission_denied") ||
    lower.includes("unauthorized")
  ) {
    return {
      code: "INVALID_API_KEY",
      status: statusCode === 403 ? 403 : 401,
      message:
        "Gemini API Key không hợp lệ hoặc không có quyền truy cập mô hình gemini-2.5-flash. Vui lòng kiểm tra lại trong Cài đặt API Key (BYOK).",
    };
  }

  if (
    statusCode === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("too many requests")
  ) {
    return {
      code: "RATE_LIMITED",
      status: 429,
      message:
        "Gemini API đang chạm giới hạn tần suất (429 / Quota). Vui lòng chờ vài giây rồi bấm Thử lại.",
    };
  }

  if (statusCode === 400) {
    return {
      code: "INVALID_REQUEST",
      status: 400,
      message:
        "Yêu cầu gửi lên mô hình không hợp lệ hoặc tài liệu vượt ngưỡng xử lý. Hãy thử chọn dải trang nhỏ hơn.",
    };
  }

  return {
    code: "MODEL_ERROR",
    status: 502,
    message:
      "Không thể hoàn tất tổng hợp từ Gemini lúc này. Vui lòng kiểm tra kết nối mạng hoặc thử lại sau giây lát.",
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
 * - Terminates with a validated `complete` event or a sanitized `error` event.
 */
export function createAtlasNdjsonStream(
  source: AtlasNdjsonStreamSource,
  options?: CreateNdjsonStreamOptions,
): ReadableStream<Uint8Array> {
  const throttleMs = options?.throttleMs ?? DEFAULT_PARTIAL_THROTTLE_MS;
  const now = options?.now ?? (() => Date.now());
  const signal = options?.signal;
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

        const completeOutput = atlasSynthesisBatchSchema.parse(
          await finalOutputPromise,
        );

        emitEvent({
          type: "complete",
          elapsedMs: Math.max(0, now() - startedAt),
          data: completeOutput,
        });
      } catch (error) {
        const sanitized = sanitizeAnalyzeError(error, signal);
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
