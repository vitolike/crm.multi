import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const paths = [
  "/igaming/players", "/igaming/players/{id}", "/igaming/players/{id}/ledger",
  "/igaming/players/{id}/points", "/igaming/players/{id}/optout", "/igaming/players/{id}/scores",
  "/igaming/events", "/igaming/events/batch", "/igaming/dispatch",
  "/igaming/journeys", "/igaming/journeys/{id}", "/igaming/journeys/{id}/publish",
  "/igaming/journeys/{id}/rollback", "/igaming/journeys/{id}/simulate",
  "/igaming/journeys/{id}/enroll", "/igaming/journeys/{id}/runs",
  "/igaming/journey-runs/{id}", "/igaming/journey-runs/{id}/process",
  "/igaming/rules", "/igaming/rules/{id}",
  "/igaming/segments", "/igaming/segments/preview", "/igaming/segments/{id}",
  "/igaming/segments/{id}/evaluate", "/igaming/segments/{id}/members", "/igaming/segments/{id}/export.csv",
  "/igaming/templates", "/igaming/templates/render-preview",
  "/igaming/messages", "/igaming/messages/webhook",
  "/igaming/missions", "/igaming/player-missions", "/igaming/player-missions/{id}/claim",
  "/igaming/levels", "/igaming/tournaments", "/igaming/tournaments/{id}",
  "/igaming/tournaments/{id}/join", "/igaming/tournaments/{id}/leaderboard",
  "/igaming/tournaments/{id}/finish", "/igaming/tournaments/{id}/stream",
  "/igaming/medals", "/igaming/store-items", "/igaming/store-items/{id}/redeem",
  "/igaming/redemptions", "/igaming/redemptions/{id}/status",
  "/igaming/minigames", "/igaming/minigames/{key}/play", "/igaming/minigames/{key}/stats",
  "/igaming/bonus-templates", "/igaming/bonuses", "/igaming/bonuses/{id}",
  "/igaming/bonuses/{id}/activate", "/igaming/bonuses/{id}/cancel",
  "/igaming/jackpots", "/igaming/jackpots/{id}", "/igaming/jackpots/{id}/contribute",
  "/igaming/jackpots/{id}/win", "/igaming/jackpots/{id}/history",
  "/igaming/ai/models", "/igaming/ai/score", "/igaming/ai/score-batch",
  "/igaming/ai/evaluate", "/igaming/ai/drift",
  "/igaming/analytics/overview", "/igaming/analytics/campaigns",
  // spec v2 — Automação de CRM & Gamificação (migration 0017)
  "/igaming/players/{id}/self-exclude", "/igaming/players/{id}/forget",
  "/igaming/players/{id}/inbox", "/igaming/players/{id}/inbox/unread-count",
  "/igaming/players/{id}/inbox/{inboxId}", "/igaming/players/{id}/inbox/{inboxId}/read",
  "/igaming/players/{id}/stream",
  "/igaming/messages/{id}/interaction",
  "/igaming/track/{messageId}/open", "/igaming/track/{messageId}/click",
  "/igaming/segments/import", "/igaming/segments/imports/{id}",
  "/igaming/segments/imports/{id}/dispatch",
  "/igaming/rfm/run",
  "/igaming/journey-blueprints", "/igaming/journeys/from-blueprint",
  "/igaming/journeys/{id}/ab-results", "/igaming/journeys/{id}/ab-decide",
  "/igaming/agent/tools", "/igaming/agent/invoke",
  // spec v2 complementos (migration 0019): short links SMS, config de pop-up
  // (posição/timer/imagem em inbox+stream) e banners dinâmicos por segmento
  "/igaming/banners", "/igaming/banners/{id}", "/igaming/banners/for-player",
  "/s/{code}",
];

/** GET /api/v1/igaming/openapi — OpenAPI 3.1 (resumo; schemas em src/lib/igaming/validators.ts). */
export async function GET() {
  return NextResponse.json({
    openapi: "3.1.0",
    info: {
      title: "CRM Multi — iGaming Engagement (módulos 1–6)",
      version: "1.0.0",
      description:
        "CRM automation, gamificação, Bonus Engine, jackpots, IA e reporting para operadores iGaming sobre o CRM Multi (tenant=company_id, jogador=ig_players). Auth: API Key (Bearer/X-API-Key) ou sessão do painel (viewer=somente leitura). Escritas aceitam Idempotency-Key; eventos são idempotentes por event_id. Envelope: {success,data} / {success:false,error}.",
    },
    servers: [{ url: "/api/v1" }],
    paths: Object.fromEntries(paths.map((p) => [p, {
      get: { summary: p, responses: { "200": { description: "OK" }, "401": { description: "Sem chave/sessão" } } },
      post: { summary: p, responses: { "201": { description: "Criado" }, "401": { description: "Sem chave/sessão" }, "403": { description: "Perfil sem escrita" }, "422": { description: "Payload/regra inválida ou saldo/orçamento insuficiente" } } },
    }])),
  });
}
