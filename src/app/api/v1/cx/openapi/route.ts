import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const paths = [
  "/cx/tickets", "/cx/tickets/{id}", "/cx/tickets/{id}/messages", "/cx/tickets/{id}/viewing",
  "/cx/tickets/{id}/csat", "/cx/tickets/{id}/merge", "/cx/tickets/{id}/route-apply",
  "/cx/tickets/{id}/suggested-articles", "/cx/ingest/{channel}", "/cx/customers/{leadId}/360",
  "/cx/sla/check", "/cx/kb/articles", "/cx/kb/articles/{id}", "/cx/kb/articles/{id}/feedback",
  "/cx/kb/articles/{id}/link", "/cx/kb/categories", "/cx/kb/search", "/cx/kb/suggest-new",
  "/cx/routing-rules", "/cx/routing-rules/simulate", "/cx/queues", "/cx/agents",
  "/cx/workflows", "/cx/workflows/{id}/run", "/cx/workflow-runs", "/cx/approvals",
  "/cx/approvals/{id}/decide", "/cx/bots", "/cx/bots/chat", "/cx/bots/chat/handoff",
  "/cx/bots/metrics", "/cx/faqs", "/cx/ai/config", "/cx/transcriptions",
  "/cx/transcriptions/{id}/segments", "/cx/journeys", "/cx/journeys/{id}/publish",
  "/cx/journeys/{id}/enrollments", "/cx/journey-enrollments/{id}/run", "/cx/scoring-rules",
  "/cx/leads/{leadId}/recompute-score", "/cx/email-events", "/cx/segments",
  "/cx/segments/{id}/evaluate", "/cx/segments/{id}/members", "/cx/content/personalize",
  "/cx/content-variants/{id}/approve", "/cx/ab-tests", "/cx/ab-tests/{id}/evaluate",
  "/cx/analytics/email", "/cx/analytics/support", "/cx/analytics/campaigns/{id}/roi",
  "/cx/analytics/export.csv", "/cx/alerts", "/cx/alerts/evaluate", "/cx/feature-flags",
];

/** GET /api/v1/cx/openapi — OpenAPI 3.1 (resumo operacional; detalhe por rota no README). */
export async function GET() {
  return NextResponse.json({
    openapi: "3.1.0",
    info: {
      title: "CRM Multi — CX Suite",
      version: "1.0.0",
      description:
        "Atendimento, conhecimento, automação, IA, marketing, segmentação e analytics sobre o CRM Multi (tenant=company_id, contato=lead). Auth: API Key (Bearer/X-API-Key) ou sessão do painel. Envelope: {success,data} / {success:false,error}.",
    },
    servers: [{ url: "/api/v1" }],
    paths: Object.fromEntries(paths.map((p) => [p, {
      get: { summary: p, responses: { "200": { description: "OK" }, "401": { description: "Sem chave/sessão" } } },
      post: { summary: p, responses: { "201": { description: "Criado" }, "401": { description: "Sem chave/sessão" }, "403": { description: "Perfil sem escrita" }, "422": { description: "Payload/regra inválida" } } },
    }])),
  });
}
