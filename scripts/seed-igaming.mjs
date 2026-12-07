/**
 * Seed demo iGaming Engagement (idempotente) na primeira empresa:
 * jogadores demo (com leads), níveis, template de bônus, missão, minijogo,
 * jackpot, torneio, segmento, regra, jornada publicada, templates, medalha,
 * item de loja e modelos de IA. Uso: npm run db:seed-igaming
 */
import postgres from "postgres";
import { readFileSync, existsSync } from "node:fs";

if (!process.env.DATABASE_URL) {
  for (const f of [".env.local", ".env"]) {
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = /^DATABASE_URL=(.+)$/.exec(line.trim());
      if (m) process.env.DATABASE_URL = m[1].trim();
    }
    if (process.env.DATABASE_URL) break;
  }
}
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL nao definida."); process.exit(1); }
const sql = postgres(url, { prepare: false, max: 1 });

const [company] = await sql`select id, name from crm_multi.companies order by created_at limit 1`;
if (!company) { console.error("Nenhuma empresa: rode npm run db:migrate antes."); process.exit(1); }
const [niche] = await sql`select id from crm_multi.niches where slug = 'igaming' limit 1`;
console.log(`Empresa: ${company.name} (${company.id}) | nicho iGaming: ${niche?.id ?? "(ausente)"}`);

async function ensure(table, where, params, data) {
  const [found] = await sql.unsafe(`select id from crm_multi.${table} where ${where}`, params);
  if (found) return found.id;
  const cols = Object.keys(data);
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
  const values = cols.map((c) => (data[c] !== null && typeof data[c] === "object" ? JSON.stringify(data[c]) : data[c]));
  const [row] = await sql.unsafe(
    `insert into crm_multi.${table} (${cols.join(", ")}) values (${placeholders}) returning id`,
    values,
  );
  return row.id;
}
const J = (v) => JSON.stringify(v);

// --- jogadores demo (lead + perfil ig) -------------------------------------
const demos = [
  { ext: "P-DEMO-1", name: "Ana Beatriz Souza", email: "ana.demo@example.com", phone: "+5511999990001", level: 3, points: 750 },
  { ext: "P-DEMO-2", name: "Bruno Lima", email: "bruno.demo@example.com", phone: "+5511999990002", level: 1, points: 40 },
  { ext: "P-DEMO-3", name: "Carla Mendes", email: "carla.demo@example.com", phone: "+5511999990003", level: 2, points: 210 },
];
const playerIds = {};
for (const d of demos) {
  let leadId = null;
  if (niche) {
    leadId = await ensure("leads", "company_id = $1 and email = $2", [company.id, d.email], {
      company_id: company.id, niche_id: niche.id, name: d.name, email: d.email, phone: d.phone,
      status: "primeiro_deposito", source: "seed:igaming", score: 70, metadata: J({ player_id: d.ext }),
    });
  }
  const pid = await ensure("ig_players", "company_id = $1 and external_player_id = $2", [company.id, d.ext], {
    company_id: company.id, lead_id: leadId, external_player_id: d.ext, country: "BR",
    currency: "BRL", language: "pt-BR", timezone: "America/Sao_Paulo", kyc_status: "verified",
    vip_tier: d.level >= 3 ? "gold" : "bronze", level: d.level, xp: d.level * 150, points: d.points,
    tags: J(["demo"]), attributes: J({}), consents: J({ all: true }),
  });
  playerIds[d.ext] = pid;
  // eventos historicos (idempotentes por event_id)
  for (let i = 0; i < 3; i++) {
    const eid = `demo-${d.ext}-bet-${i}`;
    await ensure("ig_events", "company_id = $1 and event_id = $2", [company.id, eid], {
      company_id: company.id, event_id: eid, type: "bet.placed", player_id: pid, lead_id: leadId,
      payload: J({ amount: 20 + i * 10, stake: 20 + i * 10, game_id: "slots-demo" }),
      occurred_at: new Date(Date.now() - (i + 1) * 86400000),
    });
  }
  await ensure("ig_events", "company_id = $1 and event_id = $2", [company.id, `demo-${d.ext}-deposit`], {
    company_id: company.id, event_id: `demo-${d.ext}-deposit`, type: "deposit.completed",
    player_id: pid, lead_id: leadId, payload: J({ amount: 100 }),
    occurred_at: new Date(Date.now() - 2 * 86400000),
  });
}
console.log("jogadores demo:", Object.keys(playerIds).join(", "));

// --- niveis -----------------------------------------------------------------
for (const [level, xp, reward] of [[1, 0, 0], [2, 100, 50], [3, 300, 150], [4, 600, 300]]) {
  await ensure("ig_levels", "company_id = $1 and level = $2", [company.id, level], {
    company_id: company.id, level, xp_required: xp, reward_points: reward, badge: "",
  });
}

// --- bonus template ---------------------------------------------------------
const bonusTemplateId = await ensure("ig_bonus_templates", "company_id = $1 and code = $2", [company.id, "WELCOME100"], {
  company_id: company.id, code: "WELCOME100", name: "Boas-vindas 100% (teto 200)", bonus_type: "deposit_percent",
  config: J({ percent: 100, cap: 200, wagering_multiplier: 5, expiry_days: 7, game_contributions: { default: 1 } }),
  budget_total: 10000, budget_spent: 0, is_active: true,
});

// --- missao diaria ----------------------------------------------------------
await ensure("ig_missions", "company_id = $1 and name = $2", [company.id, "Aposte 50 hoje"], {
  company_id: company.id, name: "Aposte 50 hoje", kind: "daily",
  goal: J({ event: "bet.settled", amount_field: "stake" }), target: 50, reward_points: 20,
  reward_bonus_template_id: null, claim_mode: "auto", is_active: true,
});

// --- minijogo ---------------------------------------------------------------
await ensure("ig_minigames", "company_id = $1 and game_key = $2", [company.id, "wheel"], {
  company_id: company.id, game_key: "wheel", name: "Roleta da Sorte (demo)",
  prizes: J([
    { key: "none", label: "Sem prêmio", weight: 70, points: 0 },
    { key: "p10", label: "10 pontos", weight: 20, points: 10 },
    { key: "p50", label: "50 pontos", weight: 10, points: 50 },
  ]),
  daily_limit: 3, cooldown_seconds: 0, eligibility: J({}), is_active: true,
});

// --- jackpot ------------------------------------------------------------------
await ensure("ig_jackpots", "company_id = $1 and name = $2", [company.id, "Grand Demo"], {
  company_id: company.id, name: "Grand Demo", jackpot_type: "progressive", tier: "major",
  currency: "BRL", balance: 1000, seed_amount: 1000, player_contribution_pct: 1,
  operator_contribution_pct: 0.5, trigger_probability: 0, min_win_amount: 100, status: "active",
  display_obfuscation: false, jurisdiction_limits: J({}),
});

// --- torneio -------------------------------------------------------------------
await ensure("ig_tournaments", "company_id = $1 and name = $2", [company.id, "Corrida de Pontos (demo)"], {
  company_id: company.id, name: "Corrida de Pontos (demo)", metric: "points", status: "active",
  entry_mode: "auto",
  prizes: J([{ from: 1, to: 1, points: 500 }, { from: 2, to: 3, points: 100 }]),
});

// --- segmento --------------------------------------------------------------------
const segmentId = await ensure("ig_segments", "company_id = $1 and name = $2", [company.id, "BR engajados (demo)"], {
  company_id: company.id, name: "BR engajados (demo)", is_dynamic: true,
  definition: J({ op: "AND", conditions: [{ field: "country", operator: "==", value: "BR" }] }),
});

// --- regra de automacao ------------------------------------------------------------
await ensure("ig_automation_rules", "company_id = $1 and name = $2", [company.id, "Pontos a cada 100 apostados"], {
  company_id: company.id, name: "Pontos a cada 100 apostados", event_type: "bet.placed",
  conditions: J({ conditions: [] }),
  actions: J([{ type: "grant_points", amount: 5 }]),
  else_actions: J([]),
  accumulator: J({ key: "demo_bets_total", amount_field: "amount", window: "lifetime", step: 100 }),
  rate_limit: J({}), priority: 10, is_active: true, version: 1,
});

// --- templates -----------------------------------------------------------------------
for (const [channel, key, subject, body] of [
  ["popup", "welcome", "", "Bem-vindo(a), {{player.first_name}}! Ganhe 10 pontos de boas-vindas."],
  ["email", "welcome", "Bem-vindo ao cassino", "Ola {{player.first_name}}, seu nivel atual e {{level}}."],
]) {
  await ensure("ig_templates", "company_id = $1 and channel = $2 and template_key = $3", [company.id, channel, key], {
    company_id: company.id, channel, template_key: key, name: `Demo ${key}`, subject, body, version: 1, is_active: true,
  });
}

// --- medalha + item de loja ------------------------------------------------------------
await ensure("ig_medals", "company_id = $1 and medal_key = $2", [company.id, "first_bet"], {
  company_id: company.id, medal_key: "first_bet", name: "Primeira aposta",
  description: "Fez a primeira aposta", rule: J({ on: "event", event: "bet.placed" }),
});
await ensure("ig_store_items", "company_id = $1 and name = $2", [company.id, "Bonus de boas-vindas"], {
  company_id: company.id, name: "Bonus de boas-vindas", kind: "bonus", points_cost: 200,
  stock: 100, bonus_template_id: bonusTemplateId, bonus_amount: 50, is_active: true,
});

// --- jornada publicada -------------------------------------------------------------------
const journeyDef = {
  trigger: { type: "event", event: "player.registered" },
  nodes: [
    { id: "t1", type: "trigger", config: {} },
    { id: "m1", type: "message", config: { channels: ["popup"], template_key: "welcome" } },
    { id: "a1", type: "action", config: { actions: [{ type: "grant_points", amount: 10 }] } },
    { id: "e1", type: "end", config: {} },
  ],
  settings: { percent_b: 50 },
};
const journeyId = await ensure("ig_journeys", "company_id = $1 and name = $2", [company.id, "Boas-vindas (demo)"], {
  company_id: company.id, name: "Boas-vindas (demo)", status: "published", version: 1,
  definition: J(journeyDef), schedule: J({}), created_by: "seed-igaming",
});
await ensure("ig_journey_versions", "journey_id = $1 and version = $2", [journeyId, 1], {
  company_id: company.id, journey_id: journeyId, version: 1,
  definition: J(journeyDef), status: "published",
});

// --- modelos de IA ------------------------------------------------------------------------
for (const key of ["churn", "ltv", "next_best", "anomaly"]) {
  await ensure("ig_ai_models", "company_id = $1 and model_key = $2 and version = $3", [company.id, key, "1.0.0"], {
    company_id: company.id, model_key: key, version: "1.0.0", status: "active",
    params: J({ reference_impl: "lib/igaming/domain.ts", seeded_by: "seed-igaming" }), metrics: J({}),
  });
}

console.log("Seed iGaming OK. Segmento:", segmentId, "| Jornada:", journeyId);
await sql.end();
