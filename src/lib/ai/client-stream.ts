import {
  ndjsonEventSchema,
  type AnalyzeErrorCode,
  type AnalyzeRequest,
  type AtlasSynthesisBatch,
  type NdjsonCompleteEvent,
  type NdjsonErrorEvent,
  type NdjsonPartialEvent,
} from "@/lib/ai/schemas";

export class AtlasSynthesisError extends Error {
  readonly code: AnalyzeErrorCode;
  readonly status?: number;
  readonly resetAt?: string;

  constructor(
    code: AnalyzeErrorCode,
    message: string,
    status?: number,
    resetAt?: string,
  ) {
    super(message);
    this.name = "AtlasSynthesisError";
    this.code = code;
    this.status = status;
    this.resetAt = resetAt;
  }
}

export interface NdjsonStreamCallbacks {
  onPartial?: (event: NdjsonPartialEvent) => void;
  onComplete?: (event: NdjsonCompleteEvent) => void;
  onError?: (event: NdjsonErrorEvent) => void;
}

export interface ParseNdjsonOptions {
  signal?: AbortSignal;
}

function processNdjsonLine(
  rawLine: string,
  callbacks: NdjsonStreamCallbacks,
): void {
  const trimmed = rawLine.trim();
  if (trimmed.length === 0) return;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch {
    // Ignore malformed/truncated transport fragments gracefully
    return;
  }

  const parsedEvent = ndjsonEventSchema.safeParse(parsedJson);
  if (!parsedEvent.success) return;

  const event = parsedEvent.data;
  if (event.type === "partial") {
    callbacks.onPartial?.(event);
  } else if (event.type === "complete") {
    callbacks.onComplete?.(event);
  } else if (event.type === "error") {
    callbacks.onError?.(event);
  }
}

/**
 * Line-buffered UTF-8 streaming NDJSON consumer.
 * Safely reassembles JSON lines split across arbitrary byte chunks and preserves
 * multi-byte Vietnamese diacritics via `TextDecoder({ stream: true })`.
 */
export async function parseNdjsonByteStream(
  stream: ReadableStream<Uint8Array>,
  callbacks: NdjsonStreamCallbacks,
  options?: ParseNdjsonOptions,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  let lineBuffer = "";

  const handleAbort = () => {
    void reader.cancel().catch(() => undefined);
  };

  if (options?.signal) {
    if (options.signal.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new DOMException("Aborted", "AbortError");
    }
    options.signal.addEventListener("abort", handleAbort, { once: true });
  }

  try {
    while (true) {
      if (options?.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const { value, done } = await reader.read();

      if (done) {
        lineBuffer += decoder.decode();
        if (lineBuffer.trim().length > 0) {
          processNdjsonLine(lineBuffer, callbacks);
        }
        break;
      }

      if (value && value.byteLength > 0) {
        lineBuffer += decoder.decode(value, { stream: true });

        let newlineIndex = lineBuffer.indexOf("\n");
        while (newlineIndex !== -1) {
          const line = lineBuffer.slice(0, newlineIndex);
          lineBuffer = lineBuffer.slice(newlineIndex + 1);
          processNdjsonLine(line, callbacks);
          newlineIndex = lineBuffer.indexOf("\n");
        }
      }
    }
  } finally {
    options?.signal?.removeEventListener("abort", handleAbort);
    reader.releaseLock();
  }
}

export interface StreamAtlasAnalysisParams {
  payload: AnalyzeRequest;
  apiKey?: string | null;
  signal?: AbortSignal;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  onPartial?: (event: NdjsonPartialEvent) => void;
}

export interface StreamAtlasAnalysisResult {
  batch: AtlasSynthesisBatch;
  elapsedMs: number;
  quotaRemaining?: number;
}

/**
 * Executes `POST /api/analyze` using BYOK header (`x-gemini-api-key`) and consumes
 * the NDJSON response stream with full AbortController cancellation support.
 */
export async function streamAtlasAnalysis(
  params: StreamAtlasAnalysisParams,
): Promise<StreamAtlasAnalysisResult> {
  const fetchFn = params.fetchImpl ?? fetch;
  const endpoint = params.endpoint ?? "/api/analyze";

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/x-ndjson, application/json",
  };

  const trimmedKey = params.apiKey?.trim();
  if (trimmedKey) {
    headers["x-gemini-api-key"] = trimmedKey;
  }

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(params.payload),
    signal: params.signal,
  });

  if (!response.ok) {
    let errorCode: AnalyzeErrorCode =
      response.status === 401
        ? "MISSING_API_KEY"
        : response.status === 403
          ? "INVALID_API_KEY"
          : response.status === 404
            ? "MODEL_NOT_FOUND"
            : response.status === 429
              ? "RATE_LIMITED"
              : response.status === 400
                ? "INVALID_REQUEST"
                : "MODEL_ERROR";
    let errorMessage = `Máy chủ trả về lỗi HTTP ${response.status}.`;
    let resetAt: string | undefined;

    try {
      const json: unknown = await response.json();
      if (typeof json === "object" && json !== null) {
        const rec = json as Record<string, unknown>;
        if (typeof rec.message === "string" && rec.message.trim().length > 0) {
          errorMessage = rec.message;
        }
        if (typeof rec.resetAt === "string" && rec.resetAt.trim().length > 0) {
          resetAt = rec.resetAt.trim();
        }
        if (typeof rec.code === "string") {
          const parsedErr = ndjsonEventSchema.safeParse({
            type: "error",
            code: rec.code,
            message: errorMessage,
            status: response.status,
            ...(resetAt ? { resetAt } : {}),
          });
          if (parsedErr.success && parsedErr.data.type === "error") {
            errorCode = parsedErr.data.code;
          }
        }
      }
    } catch {
      // Non-JSON error body; keep fallback status message
    }

    throw new AtlasSynthesisError(errorCode, errorMessage, response.status, resetAt);
  }

  const remainingHeader = response.headers.get("X-MindAtlas-Quota-Remaining");
  let quotaRemaining: number | undefined;
  if (remainingHeader !== null) {
    const parsedRemaining = Number.parseInt(remainingHeader.trim(), 10);
    if (Number.isFinite(parsedRemaining) && parsedRemaining >= 0) {
      quotaRemaining = parsedRemaining;
    }
  }

  if (!response.body) {
    throw new AtlasSynthesisError(
      "MODEL_ERROR",
      "Trình duyệt không nhận được luồng phản hồi NDJSON từ máy chủ.",
      502,
    );
  }

  let completedEvent: NdjsonCompleteEvent | null = null;
  let streamErrorEvent: NdjsonErrorEvent | null = null;

  await parseNdjsonByteStream(
    response.body,
    {
      onPartial: (ev) => {
        params.onPartial?.(ev);
      },
      onComplete: (ev) => {
        completedEvent = ev;
      },
      onError: (ev) => {
        streamErrorEvent = ev;
      },
    },
    { signal: params.signal },
  );

  if (streamErrorEvent) {
    const errEv = streamErrorEvent as NdjsonErrorEvent;
    throw new AtlasSynthesisError(errEv.code, errEv.message, errEv.status);
  }

  if (!completedEvent) {
    throw new AtlasSynthesisError(
      "MODEL_ERROR",
      "Luồng NDJSON kết thúc sớm trước khi nhận dữ liệu hoàn chỉnh.",
      502,
    );
  }

  const doneEv = completedEvent as NdjsonCompleteEvent;
  return {
    batch: doneEv.data,
    elapsedMs: doneEv.elapsedMs,
    ...(quotaRemaining !== undefined ? { quotaRemaining } : {}),
  };
}
