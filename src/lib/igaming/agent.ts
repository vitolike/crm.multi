/**
 * Camada de agentes de IA (spec v2, 2.6): manifesto estilo MCP + helpers
 * determinísticos usados por POST /igaming/agent/invoke. Um servidor MCP
 * (ex.: mcp-server do workspace) pode expor as rotas agent/* como tools
 * sem lógica própria. Tudo é determinístico e dentro do tenant/auth.
 */

import type { Ctx } from "./domain";

export const AGENT_TOOLS = [
  {
    name: "campaign_metrics",
    description: "Métricas agregadas de campanhas/jornadas: funil de mensagens (enviados/entregues/abertos/cliques), receita atribuída 30d e runs por jornada/variante.",
    args: {},
  },
  {
    name: "player_summary",
    description: "Resumo 360 de um jogador: perfil, agregados (depósitos/apostas/GGR), scores de IA (churn/LTV), RFM e últimas mensagens.",
    args: { player_id: "uuid (ou external_player_id)" },
  },
  {
    name: "draft_template",
    description: "Rascunho determinístico de template multicanal com variáveis de personalização ({{player.first_name}}, {{player.level}}…) a partir de um objetivo.",
    args: { channel: "email|sms|push|popup|whatsapp|telegram", goal: "descrição do objetivo", offer: "oferta/bônus (opcional)" },
  },
  {
    name: "suggest_segments",
    description: "Sugere definições de segmento (DSL AND/OR/NOT validada) a partir de um objetivo em linguagem natural (retenção, FTD, VIP, inativos…).",
    args: { goal: "descrição do público" },
  },
] as const;

/** Rascunho determinístico de template com variáveis do renderizador. */
export function draftTemplate(args: Ctx): Ctx {
  const channel = String(args.channel ?? "email");
  const goal = String(args.goal ?? "").trim() || "engajar o jogador";
  const offer = String(args.offer ?? "").trim();
  const offerLine = offer ? ` Oferta especial: ${offer}.` : "";
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const base: Record<string, Ctx> = {
    email: {
      channel,
      subject: `{{player.first_name}}, tenho uma novidade para você`,
      body: `<p>Olá {{player.first_name}}, tudo bem?</p><p>${cap(goal)}.${offerLine}</p><p><a href="{{cta_url}}">Jogar agora</a></p><p>— Equipe do Cassino</p>`,
    },
    sms: {
      channel,
      body: `{{player.first_name}}, ${goal}.${offerLine} Acesse: {{cta_url}}`,
    },
    push: {
      channel,
      subject: "Novidade no seu perfil de jogador",
      body: `{{player.first_name}}, ${goal}.${offerLine}`,
    },
    popup: {
      channel,
      subject: `Ei {{player.first_name}}!`,
      body: `${cap(goal)}.${offerLine}`,
    },
    whatsapp: {
      channel,
      body: `Olá {{player.first_name}}! ${goal}.${offerLine} Qualquer dúvida, é só chamar. 🎰`,
    },
    telegram: {
      channel,
      body: `{{player.first_name}}, ${goal}.${offerLine}`,
    },
  };
  return base[channel] ?? base.email;
}

/** Sugestões de segmento por palavra-chave (DSL validada do módulo). */
export function suggestSegments(args: Ctx): Ctx[] {
  const goal = String(args.goal ?? "").toLowerCase();
  const has = (...words: string[]) => words.some((w) => goal.includes(w));
  const out: Ctx[] = [];
  if (has("churn", "retenção", "retencao", "risco", "sair", "cancelar")) {
    out.push({
      name: "Alto risco de churn",
      definition: { op: "AND", conditions: [{ field: "churn_risk", operator: ">=", value: 0.7 }] },
      rationale: "churn_risk >= 0.7 (score da IA de referência) — alvo de jornadas de retenção.",
    });
  }
  if (has("inativ", "sumid", "reativ", "dormindo", "hibernando")) {
    out.push({
      name: "Inativos há 30+ dias",
      definition: { op: "AND", conditions: [{ field: "days_since_last_deposit", operator: ">=", value: 30 }] },
      rationale: "sem depósito há 30+ dias — sequência de reativação multicanal.",
    });
  }
  if (has("ftd", "primeiro depósito", "primeiro deposito", "não deposit", "nao deposit")) {
    out.push({
      name: "Cadastros sem primeiro depósito",
      definition: {
        op: "AND",
        conditions: [
          { field: "deposit_count_total", operator: "==", value: 0 },
          { field: "tenure_days", operator: ">=", value: 1 },
        ],
      },
      rationale: "registrados sem FTD — lembrete de primeiro depósito com bônus.",
    });
  }
  if (has("vip", "high roller", "payout", "whale", "premium")) {
    out.push({
      name: "VIP / alto valor",
      definition: {
        op: "OR",
        conditions: [
          { field: "vip_tier", operator: "in", value: ["gold", "platinum", "diamond"] },
          { field: "deposit_sum_30d", operator: ">=", value: 2000 },
        ],
      },
      rationale: "tier VIP ou depósito 30d >= 2000 — gerente de contas/ofertas exclusivas.",
    });
  }
  if (has("absten", "recém", "recente", "novato", "onboarding", "cadastro")) {
    out.push({
      name: "Recentes engajados (7d)",
      definition: {
        op: "AND",
        conditions: [
          { field: "tenure_days", operator: "<=", value: 7 },
          { field: "sessions_7d", operator: ">=", value: 2 },
        ],
      },
      rationale: "novos com 2+ sessões na primeira semana — onboarding/FTD.",
    });
  }
  if (has("bônus", "bonus", "rodadas", "free spins", "giros")) {
    out.push({
      name: "Caçadores de bônus ativos",
      definition: {
        op: "AND",
        conditions: [
          { field: "bets_7d", operator: ">=", value: 5 },
          { field: "tags", operator: "contains", value: "bonus" },
        ],
      },
      rationale: "apostam frequentemente e já interagiram com bônus — free spins/cashback.",
    });
  }
  if (!out.length) {
    out.push({
      name: "Jogadores ativos (7d)",
      definition: { op: "AND", conditions: [{ field: "bets_7d", operator: ">=", value: 1 }] },
      rationale: "fallback: qualquer apostador ativo nos últimos 7 dias.",
    });
  }
  return out;
}