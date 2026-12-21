import { extractClientIp, getFreeTrialQuota } from "@/lib/ai/rate-limit";
import { freeTrialQuotaSchema } from "@/lib/ai/schemas";

const QUOTA_JSON_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

/**
 * Read-only daily Free Trial quota endpoint for MindAtlas Studio.
 * Accessing `request.headers` opts out of static prerendering under Next.js 16
 * `cacheComponents: true` without disallowed segment config exports.
 */
export async function GET(request: Request): Promise<Response> {
  const clientIp = extractClientIp(request);
  const quota = freeTrialQuotaSchema.parse(await getFreeTrialQuota(clientIp));

  return new Response(JSON.stringify(quota), {
    status: 200,
    headers: QUOTA_JSON_HEADERS,
  });
}
