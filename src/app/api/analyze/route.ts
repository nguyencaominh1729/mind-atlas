import {
  createGoogle,
  type GoogleLanguageModelOptions,
} from "@ai-sdk/google";
import { Output, streamText } from "ai";
import {
  createAtlasNdjsonStream,
  NDJSON_HEADERS,
  sanitizeAnalyzeError,
} from "@/lib/ai/ndjson-stream";
import { buildAnalyzePrompts } from "@/lib/ai/prompts";
import {
  analyzeRequestSchema,
  atlasSynthesisBatchSchema,
} from "@/lib/ai/schemas";

// Next.js 16 `cacheComponents: true` enforces the default Node.js runtime for
// all Route Handlers and disallows the explicit `export const runtime` config.
export const maxDuration = 60;

const DEFAULT_GEMINI_MODEL_ID = "gemini-2.5-flash";

const ERROR_JSON_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function resolveGeminiApiKey(request: Request): string | null {
  const byokHeader = request.headers.get("x-gemini-api-key")?.trim();
  if (byokHeader && byokHeader.length > 0) {
    return byokHeader;
  }

  const serverFallback = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (serverFallback && serverFallback.length > 0) {
    return serverFallback;
  }

  return null;
}

export async function POST(request: Request): Promise<Response> {
  // 1) BYOK-first authentication check — never log or persist the key
  const apiKey = resolveGeminiApiKey(request);
  if (!apiKey) {
    return new Response(
      JSON.stringify({
        type: "error",
        code: "MISSING_API_KEY",
        status: 401,
        message:
          "Chưa có Gemini API Key (BYOK). Hãy mở Cài đặt API Key ở thanh công cụ phía trên để nhập khóa của bạn (khóa chỉ lưu tại localStorage trình duyệt).",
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

  // 4) Stream flat structured output over NDJSON via ai@7 + @ai-sdk/google@4
  try {
    const { system, prompt } = buildAnalyzePrompts(parsed.data);
    const googleProvider = createGoogle({ apiKey });
    const model = googleProvider(DEFAULT_GEMINI_MODEL_ID);
    const googleOptions: GoogleLanguageModelOptions = {
      structuredOutputs: true,
    };

    const result = streamText({
      model,
      system,
      prompt,
      output: Output.object({ schema: atlasSynthesisBatchSchema }),
      abortSignal: request.signal,
      providerOptions: {
        google: googleOptions,
      },
    });

    const ndjsonStream = createAtlasNdjsonStream(
      {
        partialOutputStream: result.partialOutputStream,
        output: result.output,
      },
      {
        signal: request.signal,
      },
    );

    return new Response(ndjsonStream, {
      status: 200,
      headers: NDJSON_HEADERS,
    });
  } catch (error) {
    const sanitized = sanitizeAnalyzeError(error, request.signal);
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
