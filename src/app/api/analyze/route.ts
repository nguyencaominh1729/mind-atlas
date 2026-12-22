import { createGoogle } from "@ai-sdk/google";
import { Output, streamText } from "ai";
import { trimCrossSourcesToMaxUnits } from "@/lib/ai/cross-atlas";
import {
  buildGeminiProviderOptions,
  isGeminiOverloadError,
  resolveGeminiFallbackModelId,
} from "@/lib/ai/gemini-resilience";
import {
  createResilientAtlasNdjsonStream,
  NDJSON_HEADERS,
  sanitizeAnalyzeError,
} from "@/lib/ai/ndjson-stream";
import { buildAnalyzePrompts } from "@/lib/ai/prompts";
import {
  consumeFreeTrialQuota,
  extractClientIp,
  refundFreeTrialQuota,
} from "@/lib/ai/rate-limit";
import {
  analyzeRequestSchema,
  atlasSynthesisBatchSchema,
  crossAtlasSynthesisBatchSchema,
  resolveAuthorizedGeminiModelId,
  type AnalyzeRequest,
} from "@/lib/ai/schemas";

// Next.js 16 `cacheComponents: true` enforces the default Node.js runtime for
// all Route Handlers and disallows the explicit `export const runtime` config.
export const maxDuration = 60;

const ERROR_JSON_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function resolveGeminiAuth(
  request: Request,
): { apiKey: string; isByok: boolean } | null {
  const byokHeader = request.headers.get("x-gemini-api-key")?.trim();
  if (byokHeader && byokHeader.length > 0) {
    return { apiKey: byokHeader, isByok: true };
  }

  const serverFallback = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (serverFallback && serverFallback.length > 0) {
    return { apiKey: serverFallback, isByok: false };
  }

  return null;
}

export async function POST(request: Request): Promise<Response> {
  // 1) BYOK-first authentication check — never log or persist the key
  const auth = resolveGeminiAuth(request);
  if (!auth) {
    return new Response(
      JSON.stringify({
        type: "error",
        code: "MISSING_API_KEY",
        status: 401,
        message:
          "Chưa có Gemini API Key (BYOK). Hãy mở Cài đặt API Key ở thanh công cụ phía trên để nhập khóa của bạn (khóa chỉ lưu cục bộ tại localStorage hoặc sessionStorage trình duyệt).",
      }),
      { status: 401, headers: ERROR_JSON_HEADERS },
    );
  }

  // 2) Parse JSON body safely
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return new Response(
      JSON.stringify({
        type: "error",
        code: "INVALID_REQUEST",
        status: 400,
        message: "Dữ liệu gửi lên không phải JSON hợp lệ.",
      }),
      { status: 400, headers: ERROR_JSON_HEADERS },
    );
  }

  // 3) Strict Zod v4 validation with hard unit & character caps
  const parsed = analyzeRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const detail = firstIssue?.message ?? "Dữ liệu yêu cầu không đạt chuẩn kiểm tra.";
    return new Response(
      JSON.stringify({
        type: "error",
        code: "INVALID_REQUEST",
        status: 400,
        message: detail,
      }),
      { status: 400, headers: ERROR_JSON_HEADERS },
    );
  }

  // 4) Public Free Trial IP rate limiting & silent unit cap (bypassed completely for BYOK)
  let effectivePayload: AnalyzeRequest = parsed.data;
  let trialQuotaRemaining: number | null = null;
  let trialClientIp: string | null = null;
  const quotaTimestamp = new Date();
  let quotaConsumed = false;
  let quotaRefunded = false;

  const refundTrialQuotaOnce = async (): Promise<void> => {
    if (!quotaConsumed || quotaRefunded || !trialClientIp) return;
    quotaRefunded = true;
    await refundFreeTrialQuota(trialClientIp, effectivePayload.mode, {
      now: () => quotaTimestamp,
    });
  };

  if (!auth.isByok) {
    const clientIp = extractClientIp(request);
    trialClientIp = clientIp;
    const quota = await consumeFreeTrialQuota(clientIp, effectivePayload.mode, {
      now: () => quotaTimestamp,
    });

    if (!quota.allowed) {
      const actionLabel =
        effectivePayload.mode === "expand"
          ? "đào sâu nhánh"
          : effectivePayload.mode === "cross"
            ? "tạo Cross-Atlas"
            : "tạo Atlas";
      return new Response(
        JSON.stringify({
          type: "error",
          code: "FREE_QUOTA_EXCEEDED",
          status: 429,
          resetAt: quota.resetAt,
          message: `Bạn đã dùng hết ${quota.limit} lượt ${actionLabel} miễn phí hôm nay (tự làm mới sau 00:00 UTC). Hãy nhập Gemini API Key (BYOK) để tiếp tục không giới hạn số lượt và số trang.`,
        }),
        {
          status: 429,
          headers: {
            ...ERROR_JSON_HEADERS,
            "X-MindAtlas-Quota-Remaining": "0",
          },
        },
      );
    }

    quotaConsumed = true;
    trialQuotaRemaining = quota.remaining;

    if (effectivePayload.mode === "cross" && effectivePayload.crossSources) {
      const totalCrossUnits = effectivePayload.crossSources.reduce(
        (acc, src) => acc + src.units.length,
        0,
      );
      if (totalCrossUnits > quota.maxFreeUnits) {
        effectivePayload = {
          ...effectivePayload,
          crossSources: trimCrossSourcesToMaxUnits(
            effectivePayload.crossSources,
            quota.maxFreeUnits,
          ),
        };
      }
    } else if (effectivePayload.units.length > quota.maxFreeUnits) {
      const trimmedUnits = effectivePayload.units.slice(0, quota.maxFreeUnits);
      const minKeptUnit = trimmedUnits[0]?.unitIndex ?? 1;
      const maxKeptUnit =
        trimmedUnits[trimmedUnits.length - 1]?.unitIndex ?? quota.maxFreeUnits;
      effectivePayload = {
        ...effectivePayload,
        units: trimmedUnits,
        unitRange: [minKeptUnit, maxKeptUnit],
        outline: effectivePayload.outline.filter(
          (item) => item.unitIndex <= maxKeptUnit,
        ),
      };
    }
  }

  // 5) Stream flat structured output over NDJSON via ai@7 + @ai-sdk/google@4
  //    with automatic 503 retry (800ms), fallback model switch, and quota refund
  try {
    const { system, prompt } = buildAnalyzePrompts(effectivePayload);
    const headerModel = request.headers.get("x-gemini-model");
    const primaryModelId = resolveAuthorizedGeminiModelId({
      isByok: auth.isByok,
      headerModel,
      envModel: process.env.GEMINI_MODEL_ID,
    });
    const fallbackModelId = resolveGeminiFallbackModelId({
      primaryModelId,
      isByok: auth.isByok,
      headerModel,
    });
    const googleProvider = createGoogle({ apiKey: auth.apiKey });

    const outputSchema =
      effectivePayload.mode === "cross"
        ? crossAtlasSynthesisBatchSchema
        : atlasSynthesisBatchSchema;

    const ndjsonStream = createResilientAtlasNdjsonStream(
      (step) => {
        let capturedStreamError: unknown = null;
        const result = streamText({
          model: googleProvider(step.modelId),
          system,
          prompt,
          output: Output.object({ schema: outputSchema }),
          maxRetries: 0,
          abortSignal: request.signal,
          providerOptions: {
            google: buildGeminiProviderOptions(step.modelId),
          },
          onError: ({ error }) => {
            capturedStreamError = error;
          },
        });

        return {
          partialOutputStream: result.partialOutputStream,
          output: result.output,
          getStreamError: () => capturedStreamError,
        };
      },
      {
        primaryModelId,
        fallbackModelId,
        signal: request.signal,
        apiKey: auth.apiKey,
        onOverloadExhausted: refundTrialQuotaOnce,
      },
    );

    const responseHeaders: Record<string, string> = {
      ...NDJSON_HEADERS,
    };
    if (trialQuotaRemaining !== null) {
      responseHeaders["X-MindAtlas-Quota-Remaining"] =
        String(trialQuotaRemaining);
    }

    return new Response(ndjsonStream, {
      status: 200,
      headers: responseHeaders,
    });
  } catch (error) {
    if (isGeminiOverloadError(error, request.signal)) {
      try {
        await refundTrialQuotaOnce();
      } catch {
        // Never suppress error response if refund persistence fails
      }
    }

    const sanitized = sanitizeAnalyzeError(error, {
      signal: request.signal,
      apiKey: auth.apiKey,
    });
    return new Response(
      JSON.stringify({
        type: "error",
        code: sanitized.code,
        status: sanitized.status,
        message: sanitized.message,
      }),
      {
        status: sanitized.status >= 400 && sanitized.status <= 599 ? sanitized.status : 502,
        headers: ERROR_JSON_HEADERS,
      },
    );
  }
}
