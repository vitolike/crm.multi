import { assertCompanyScope, authenticate, scopedCompanyId } from "@/lib/auth";
import { handleApiError, ok, readJson } from "@/lib/api-response";
import { publishSocialPost } from "@/lib/integrations/social-publish";
import { socialPublishSchema } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/social/publish (autenticado por API Key)
 * Publica em UM provedor social conectado da empresa:
 *   { company_id, provider: "facebook"|"instagram"|"tiktok"|"twitter-x",
 *     text, media_url?, video_url?, link_url?, privacy_level? (TikTok) }
 * Instagram exige media_url; TikTok exige video_url; X exige ≤280 chars e
 * token de usuário OAuth2 configurado na integração.
 * Resposta 201 (publicado) ou 202 (TikTok processando) com
 * { provider, status, provider_post_id, url }.
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticate(request);
    const body = await readJson<Record<string, unknown>>(request);
    const input = socialPublishSchema.parse(body);
    assertCompanyScope(auth, input.company_id);
    const companyId = scopedCompanyId(auth, input.company_id) ?? input.company_id;
    const result = await publishSocialPost(companyId, input.provider, {
      text: input.text,
      mediaUrl: input.media_url ?? null,
      videoUrl: input.video_url ?? null,
      linkUrl: input.link_url ?? null,
      privacyLevel: input.privacy_level ?? null,
    });
    return ok(
      {
        provider: result.provider,
        status: result.status,
        provider_post_id: result.providerPostId,
        url: result.url,
      },
      result.status === "processing" ? 202 : 201,
    );
  } catch (err) {
    return handleApiError(err);
  }
}
