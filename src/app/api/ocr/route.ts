import { createGoogle } from "@ai-sdk/google";
import { generateText, Output } from "ai";
import {
  buildGeminiProviderOptions,
  isGeminiOverloadError,
  resolveGeminiFallbackModelId,
  runWithGeminiOverloadResilience,
} from "@/lib/ai/gemini-resilience";
import { sanitizeAnalyzeError } from "@/lib/ai/ndjson-stream";
import {
  ocrApiResponseSchema,
  ocrPageResultSchema,
  ocrRequestSchema,
} from "@/lib/ai/ocr-schema";
import {
  consumeFreeTrialOcrQuota,
  extractClientIp,
  refundFreeTrialOcrQuota,
} from "@/lib/ai/rate-limit";
import {
  resolveAuthorizedGeminiModelId,
  type AtlasLanguage,
} from "@/lib/ai/schemas";

// Next.js 16 `cacheComponents: true` enforces the default Node.js runtime for
// all Route Handlers and disallows the explicit `export const runtime` config.
export const maxDuration = 60;

const JSON_HEADERS: Readonly<Record<string, string>> = {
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

function buildOcrSystemPrompt(language: AtlasLanguage): string {
  const languageDirective =
    language === "vi"
      ? "The scanned page is primarily in Vietnamese. Preserve every Vietnamese diacritic (ă, â, đ, ê, ô, ơ, ư, tone marks) in exact NFC Unicode."
      : language === "en"
        ? "The scanned page is primarily in English. Transcribe verbatim without translating."
        : "Auto-detect the page language (including Vietnamese, English, or bilingual technical text) and transcribe verbatim in the original script and diacritics.";

  return [
    "You are a precision document OCR engine for MindAtlas Studio.",
    "Extract every legible text line or compact visual text block from the scanned PDF page image.",
    languageDirective,
    "Rules:",
    "1. Transcribe verbatim — never summarize, translate, paraphrase, or invent unseen words.",
    "2. For each text block, return `text` and `box_2d` as `[ymin, xmin, ymax, xmax]` integers normalized to `0..1000` relative to the full page image (top-left is `[0, 0]`, bottom-right is `[1000, 1000]`).",
    "3. Prefer line-level or tight phrase-level blocks so downstream source highlighting aligns accurately over the scanned image.",
    "4. Order blocks in natural human reading order (top-to-bottom, left column before right column on 2-column layouts).",
    "5. If the page has no readable text (e.g., blank page or purely decorative illustration), return `{ \"blocks\": [] }`.",
  ].join("\n");
}

function buildOcrUserPrompt(unitIndex: number, language: AtlasLanguage): string {
  const hint =
    language === "vi"
      ? "Vietnamese"
      : language === "en"
        ? "English"
        : "auto-detected";
  return `Perform verbatim OCR with [ymin, xmin, ymax, xmax] (0..1000) bounding boxes for scanned PDF page ${unitIndex} (language hint: ${hint}).`;
}

export async function POST(request: Request): Promise<Response> {
  // 1) BYOK-first auth check — never log or persist caller API keys
  const auth = resolveGeminiAuth(request);
  if (!auth) {
    return new Response(
      JSON.stringify({
        type: "error",
        code: "MISSING_API_KEY",
        status: 401,
        message:
          "Chưa có Gemini API Key (BYOK). Hãy mở Cài đặt API Key ở thanh công cụ phía trên để chạy OCR bằng Gemini Vision.",
      }),
      { status: 401, headers: JSON_HEADERS },
    );
  }

  // 2) Safe JSON body parse
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return new Response(
      JSON.stringify({
        type: "error",
        code: "INVALID_REQUEST",
        status: 400,
        message: "Dữ liệu gửi lên `/api/ocr` không phải JSON hợp lệ.",
      }),
      { status: 400, headers: JSON_HEADERS },
    );
  }

  // 3) Strict Zod v4 validation (max 3 pages/request + Vercel 4.5 MB safety cap)
  const parsed = ocrRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const detail =
      firstIssue?.message ?? "Dữ liệu ảnh OCR không đạt chuẩn kiểm tra.";
    return new Response(
      JSON.stringify({
        type: "error",
        code: "INVALID_REQUEST",
        status: 400,
        message: detail,
      }),
      { status: 400, headers: JSON_HEADERS },
    );
  }

  // 4) Public Free Trial daily OCR page quota (10 pages/day/IP; completely bypassed for BYOK)
  let remainingOcrPages: number | null = null;
  let trialClientIp: string | null = null;
  let consumedOcrPages = 0;
  const quotaTimestamp = new Date();

  if (!auth.isByok) {
    const clientIp = extractClientIp(request);
    trialClientIp = clientIp;
    const quota = await consumeFreeTrialOcrQuota(
      clientIp,
      parsed.data.pages.length,
      { now: () => quotaTimestamp },
    );

    if (!quota.allowed) {
      const remainingNote =
        quota.remaining > 0
          ? `Bạn chỉ còn ${quota.remaining}/${quota.limit} trang OCR miễn phí hôm nay (yêu cầu hiện tại cần ${quota.requestedPages} trang).`
          : `Bạn đã dùng hết ${quota.limit} trang OCR miễn phí hôm nay (tự làm mới sau 00:00 UTC).`;

      return new Response(
        JSON.stringify({
          type: "error",
          code: "FREE_QUOTA_EXCEEDED",
          status: 429,
          resetAt: quota.resetAt,
          remainingOcrPages: quota.remaining,
          limitOcrPages: quota.limit,
          message: `${remainingNote} Hãy nhập Gemini API Key (BYOK) để nhận diện chữ không giới hạn số trang.`,
        }),
        {
          status: 429,
          headers: {
            ...JSON_HEADERS,
            "X-MindAtlas-Ocr-Quota-Remaining": String(quota.remaining),
            "X-MindAtlas-Quota-Remaining": String(quota.remaining),
          },
        },
      );
    }

    consumedOcrPages = parsed.data.pages.length;
    remainingOcrPages = quota.remaining;
  }

  // 5) Gemini Vision structured OCR via ai@7 (`generateText` + `Output.object`)
  //    with automatic 503 retry (800ms), fallback model switch, and quota refund
  try {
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

    const systemPrompt = buildOcrSystemPrompt(parsed.data.language);

    const ocrPages = await Promise.all(
      parsed.data.pages.map(async (page) => {
        const result = await runWithGeminiOverloadResilience({
          primaryModelId,
          fallbackModelId,
          signal: request.signal,
          execute: (step) =>
            generateText({
              model: googleProvider(step.modelId),
              system: systemPrompt,
              messages: [
                {
                  role: "user",
                  content: [
                    {
                      type: "text",
                      text: buildOcrUserPrompt(
                        page.unitIndex,
                        parsed.data.language,
                      ),
                    },
                    {
                      type: "file",
                      data: page.dataBase64,
                      mediaType: page.mimeType,
                    },
                  ],
                },
              ],
              output: Output.object({ schema: ocrPageResultSchema }),
              maxRetries: 0,
              abortSignal: request.signal,
              providerOptions: {
                google: buildGeminiProviderOptions(step.modelId),
              },
            }),
        });

        const blocks = result.output?.blocks ?? [];
        return {
          unitIndex: page.unitIndex,
          blocks,
        };
      }),
    );

    const payload = ocrApiResponseSchema.parse({ pages: ocrPages });

    const responseHeaders: Record<string, string> = {
      ...JSON_HEADERS,
    };
    if (remainingOcrPages !== null) {
      responseHeaders["X-MindAtlas-Ocr-Quota-Remaining"] =
        String(remainingOcrPages);
    }

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: responseHeaders,
    });
  } catch (error) {
    const errorHeaders: Record<string, string> = {
      ...JSON_HEADERS,
    };

    if (
      consumedOcrPages > 0 &&
      trialClientIp &&
      isGeminiOverloadError(error, request.signal)
    ) {
      try {
        const refunded = await refundFreeTrialOcrQuota(
          trialClientIp,
          consumedOcrPages,
          { now: () => quotaTimestamp },
        );
        errorHeaders["X-MindAtlas-Ocr-Quota-Remaining"] = String(
          refunded.remaining,
        );
        errorHeaders["X-MindAtlas-Quota-Remaining"] = String(
          refunded.remaining,
        );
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
        status:
          sanitized.status >= 400 && sanitized.status <= 599
            ? sanitized.status
            : 502,
        headers: errorHeaders,
      },
    );
  }
}
