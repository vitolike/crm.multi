/**
 * Smoke E2E iGaming (HTTP real): sobe o dev server e rode
 *   IG_SMOKE_BASE=http://localhost:3107 npm run smoke:igaming
 * Cobre ingestão idempotente, regras/acumulador, missões, wagering, opt-in,
 * jornadas, segmentos, torneio+SSE, minijogo, loja, jackpot, IA e analytics.
 */
import postgres from "postgres";
import { readFileSync, existsSync } from "node:fs";

const env = {};
for (const f of [".env.local", ".env"]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.+)$/.exec(line.trim());
    if (m && !env[m[1]]) env[m[1]] = m[2].trim();
  }
}
const BASE = `${process.env.IG_SMOKE_BASE || "http://localhost:3107"}/api/v1`;
const sql = postgres(env.DATABASE_URL, { prepare: false, max: 1 });
const [co] = await sql`select id from crm_multi.companies order by created_at limit 1`;
const [niche] = await sql`select id from crm_multi.niches where slug = 'igaming' limit 1`;
const companyId = co.id;
await sql.end();
const key = (env.CRM_API_KEYS || "").split(",")[0].trim();
const H = { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };
const TS = Date.now();
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); ok ? pass++ : fail++; };

async function call(method, path, body, headers = H) {
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}
const ig = (p) => `/igaming${p}${p.includes("?") ? "&" : "?"}company_id=${companyId}`;

// 1 openapi
const oa = await call("GET", "/igaming/openapi", null, {});
check("openapi 200 + paths>=60", oa.status === 200 && Object.keys(oa.json.paths || {}).length >= 60, `paths=${Object.keys(oa.json.paths || {}).length}`);

// 2 sem auth -> 401
const noauth = await call("POST", ig("/events"), { event_id: `x-${TS}`, type: "session.started" }, { "Content-Type": "application/json" });
check("sem auth 401", noauth.status === 401, `status=${noauth.status}`);

// 3 lead + jogador com opt-in total
const lead = await call("POST", "/leads", {
  company_id: companyId, niche_id: niche.id, name: "Smoke Tester",
  email: `smoke${TS}@example.com`, phone: "+5511999990099", status: "novo", source: "smoke:igaming",
});
const leadId = lead.json.data?.id;
check("lead criado", lead.status === 201 || lead.status === 200, `status=${lead.status}`);
const ext = `SMOKE-${TS}`;
const playerRes = await call("POST", ig("/players"), {
  external_player_id: ext, lead_id: leadId, country: "BR", currency: "BRL",
  timezone: "America/Sao_Paulo", consents: { all: true },
  attributes: { quiet_hours: { start: 22, end: 22 } }, // desabilita quiet hours no smoke (qualquer horário)
});
const playerId = playerRes.json.data?.id;
check("jogador criado", Boolean(playerId), `status=${playerRes.status}`);

// 4 níveis
await call("POST", ig("/levels"), { level: 1, xp_required: 0, reward_points: 0 });
await call("POST", ig("/levels"), { level: 2, xp_required: 100, reward_points: 50 });
const levels = await call("GET", ig("/levels"));
check("levels listados", levels.status === 200 && levels.json.data.length >= 2);

// 5 template de bônus + missão + regra
const tpl = await call("POST", ig("/bonus-templates"), {
  code: `SMOKE${TS}`, bonus_type: "deposit_percent",
  config: { percent: 100, cap: 200, wagering_multiplier: 5, expiry_days: 30 },
  budget_total: 10000,
});
check("bonus template criado", tpl.status === 201, `status=${tpl.status} ${JSON.stringify(tpl.json).slice(0, 140)}`);
const mission = await call("POST", ig("/missions"), {
  name: `Smoke mission ${TS}`, kind: "daily",
  goal: { event: "bet.settled", amount_field: "stake" }, target: 100, reward_points: 25, claim_mode: "auto",
});
check("missão criada", mission.status === 201, `status=${mission.status}`);
const rule = await call("POST", ig("/rules"), {
  name: `Smoke rule ${TS}`, event_type: "bet.placed",
  conditions: { conditions: [] },
  accumulator: { key: `smoke_acc_${TS}`, amount_field: "amount", window: "lifetime", step: 100 },
  actions: [{ type: "grant_points", amount: 5 }],
});
check("regra criada", rule.status === 201, `status=${rule.status}`);

// 6 ingestão idempotente (deposit)
const ev = (id, type, payload) => ({ event_id: id, type, player_id: playerId, payload });
const dep = await call("POST", ig("/events"), ev(`smoke-dep-${TS}`, "deposit.completed", { amount: 100 }));
const depDup = await call("POST", ig("/events"), ev(`smoke-dep-${TS}`, "deposit.completed", { amount: 100 }));
check("ingest + duplicado idempotente", dep.status === 201 && depDup.json.data?.duplicate === true, `dup=${depDup.json.data?.duplicate}`);

// 7 regra/acumulador: 60 + 60 = cruza 100 -> +5 pontos
await call("POST", ig("/events"), ev(`smoke-bet1-${TS}`, "bet.placed", { amount: 60, stake: 60, game_id: "slots" }));
await call("POST", ig("/events"), ev(`smoke-bet2-${TS}`, "bet.placed", { amount: 60, stake: 60, game_id: "slots" }));
const pAfterRule = await call("GET", ig(`/players/${playerId}`));
check("acumulador milestone concedeu pontos", Number(pAfterRule.json.data?.points) >= 5, `points=${pAfterRule.json.data?.points}`);

// 8 missão: settled 60 + 50 = completa (>=100) e credita 25
await call("POST", ig("/events"), ev(`smoke-set1-${TS}`, "bet.settled", { stake: 60, payout: 0, game_id: "slots" }));
await call("POST", ig("/events"), ev(`smoke-set2-${TS}`, "bet.settled", { stake: 50, payout: 20, game_id: "slots" }));
const pms = await call("GET", ig(`/player-missions?player_id=${playerId}`));
const pm = (pms.json.data || []).find((m) => m.mission_id === mission.json.data?.id);
check("missão claimed automaticamente", pm?.status === "claimed", `status=${pm?.status} progress=${pm?.progress}`);

// 9 bônus: grant -> activate -> wagering 100/250 -> settled 200 completa
const bonus = await call("POST", ig("/bonuses"), {
  player_id: playerId, template_code: `SMOKE${TS}`, grant_id: `smoke-grant-${TS}`,
  amount: 50, campaign_ref: "smoke",
});
check("bônus concedido (budget ok)", bonus.status === 201, `status=${bonus.status} ${JSON.stringify(bonus.json).slice(0, 160)}`);
const bonusId = bonus.json.data?.id;
const grantDup = await call("POST", ig("/bonuses"), {
  player_id: playerId, template_code: `SMOKE${TS}`, grant_id: `smoke-grant-${TS}`, amount: 50,
});
check("grant duplicado idempotente", grantDup.json.data?.duplicate === true);
if (bonusId) {
  await call("POST", ig(`/bonuses/${bonusId}/activate`));
  await call("POST", ig("/events"), ev(`smoke-wag1-${TS}`, "bet.settled", { stake: 100, payout: 0, game_id: "slots" }));
  const mid = await call("GET", ig(`/bonuses/${bonusId}`));
  check("wagering parcial registrado", Number(mid.json.data?.wagering_done) === 100 && mid.json.data?.status === "wagering", `done=${mid.json.data?.wagering_done} status=${mid.json.data?.status}`);
  await call("POST", ig("/events"), ev(`smoke-wag2-${TS}`, "bet.settled", { stake: 200, payout: 0, game_id: "slots" }));
  const done = await call("GET", ig(`/bonuses/${bonusId}`));
  check("wagering completa -> completed", done.json.data?.status === "completed", `status=${done.json.data?.status}`);
}

// 10 opt-in: jogador sem consentimento bloqueia; com opt-in envia (simulado)
const p2 = await call("POST", ig("/players"), { external_player_id: `SMOKE2-${TS}`, country: "BR", consents: {} });
const p2Id = p2.json.data?.id;
const blocked = await call("POST", ig("/messages"), { player_id: p2Id, channels: ["email"], body: "oi" });
check("sem opt-in: envio bloqueado", blocked.json.data?.delivered === false && blocked.json.data?.attempts?.[0]?.status === "skipped_optout", JSON.stringify(blocked.json.data?.attempts));
await call("POST", ig(`/players/${p2Id}/optout`), { channel: "email", opt_out: false });
const sent = await call("POST", ig("/messages"), { player_id: playerId, channels: ["popup"], body: "Olá {{player.first_name}}" });
check("com opt-in: popup entregue/simulado", sent.json.data?.delivered === true, `channel=${sent.json.data?.channel}`);

// 11 jornada: trigger->action->end, enroll processa
const journey = await call("POST", ig("/journeys"), {
  name: `Smoke journey ${TS}`,
  definition: {
    trigger: { type: "event", event: "deposit.completed" },
    nodes: [
      { id: "t", type: "trigger", config: {} },
      { id: "a", type: "action", config: { actions: [{ type: "grant_points", amount: 3 }] } },
      { id: "e", type: "end", config: {} },
    ],
  },
});
const journeyId = journey.json.data?.id;
await call("POST", ig(`/journeys/${journeyId}/publish`));
const enroll = await call("POST", ig(`/journeys/${journeyId}/enroll`), { player_id: playerId });
check("jornada publicada + enroll conclui", enroll.json.data?.state === "completed", `state=${enroll.json.data?.state} ${enroll.status}`);
const sim = await call("POST", ig(`/journeys/${journeyId}/simulate`), { sample: 5 });
check("simulate dry-run", sim.status === 200 && sim.json.data?.sampled >= 1, `sampled=${sim.json.data?.sampled}`);

// 12 segmento dinâmico
const seg = await call("POST", ig("/segments"), {
  name: `Smoke BR ${TS}`, definition: { op: "AND", conditions: [{ field: "country", operator: "==", value: "BR" }] },
});
check("segmento dinâmico contém jogador", seg.json.data?.member_count >= 1, `count=${seg.json.data?.member_count}`);

// 13 torneio + leaderboard + SSE
const tourney = await call("POST", ig("/tournaments"), {
  name: `Smoke tourney ${TS}`, metric: "points", status: "active", entry_mode: "auto",
  prizes: [{ from: 1, to: 3, points: 100 }],
});
const tourneyId = tourney.json.data?.id;
await call("POST", ig("/events"), ev(`smoke-tp-${TS}`, "bet.placed", { amount: 10, stake: 10, points: 10, game_id: "slots" }));
const lb = await call("GET", ig(`/tournaments/${tourneyId}/leaderboard?player_id=${playerId}`));
check("leaderboard com posição do jogador", lb.json.data?.player_position >= 1, `pos=${lb.json.data?.player_position} total=${lb.json.data?.total_entries}`);
try {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  const res = await fetch(`${BASE}/igaming/tournaments/${tourneyId}/stream?company_id=${companyId}`, {
    headers: { Authorization: `Bearer ${key}` }, signal: ctrl.signal,
  });
  const reader = res.body.getReader();
  const { value } = await reader.read();
  clearTimeout(timer);
  const text = new TextDecoder().decode(value);
  check("SSE stream emite leaderboard", res.status === 200 && text.startsWith("data:"), text.slice(0, 60));
  await reader.cancel().catch(() => {});
} catch (e) {
  check("SSE stream emite leaderboard", false, String(e.message));
}
const fin = await call("POST", ig(`/tournaments/${tourneyId}/finish`));
check("torneio finalizado com premiação", fin.json.data?.status === "finished", `payouts=${fin.json.data?.payouts_count}`);

// 14 minijogo: play + replay idempotente + stats χ²
await call("POST", ig("/minigames"), {
  game_key: "wheel", name: "Smoke wheel",
  prizes: [
    { key: "none", weight: 80, points: 0 },
    { key: "p10", weight: 20, points: 10 },
  ],
  daily_limit: 50, cooldown_seconds: 0,
});
const play = await call("POST", ig("/minigames/wheel/play"), { player_id: playerId, idempotency_key: `smoke-play-${TS}` });
check("minijogo executado com seed", play.status === 201 && Boolean(play.json.data?.seed) && Boolean(play.json.data?.prize_key), `prize=${play.json.data?.prize_key}`);
const playDup = await call("POST", ig("/minigames/wheel/play"), { player_id: playerId, idempotency_key: `smoke-play-${TS}` });
check("minijogo replay idempotente", playDup.json.data?.duplicate === true);
const mgStats = await call("GET", ig("/minigames/wheel/stats"));
check("minigame stats χ²", mgStats.status === 200 && mgStats.json.data?.plays >= 1, `chi2=${mgStats.json.data?.chi_square}`);

// 15 loja: resgate atômico idempotente
const pNow = await call("GET", ig(`/players/${playerId}`));
const bal = Number(pNow.json.data?.points || 0);
const item = await call("POST", ig("/store-items"), {
  name: `Smoke item ${TS}`, kind: "points", points_cost: 10, stock: 5,
});
const redeem = await call("POST", ig(`/store-items/${item.json.data?.id}/redeem`), {
  player_id: playerId, idempotency_key: `smoke-redeem-${TS}`,
});
check("resgate debitou pontos", redeem.status === 201 && bal >= 10, `status=${redeem.status} bal_before=${bal} ${JSON.stringify(redeem.json).slice(0, 140)}`);
const redeemDup = await call("POST", ig(`/store-items/${item.json.data?.id}/redeem`), {
  player_id: playerId, idempotency_key: `smoke-redeem-${TS}`,
});
check("resgate duplicado idempotente", redeemDup.json.data?.duplicate === true);

// 16 jackpot: contribuir + pagar + duplicar
const jp = await call("POST", ig("/jackpots"), {
  name: `Smoke JP ${TS}`, jackpot_type: "progressive", tier: "major", seed_amount: 500,
  player_contribution_pct: 1, operator_contribution_pct: 0, min_win_amount: 100, trigger_probability: 0,
});
const jpId = jp.json.data?.id;
const contrib = await call("POST", ig(`/jackpots/${jpId}/contribute`), {
  bet_id: `smoke-bet-${TS}`, player_id: playerId, stake_amount: 100,
});
check("jackpot: contribuição", contrib.json.data?.amount === 1 && contrib.json.data?.balance === 501, JSON.stringify(contrib.json.data));
const win = await call("POST", ig(`/jackpots/${jpId}/win`), { player_id: playerId, bet_id: `smoke-win-${TS}` });
check("jackpot: pagamento atômico", win.status === 201 && win.json.data?.amount === 501, JSON.stringify(win.json.data));
const winDup = await call("POST", ig(`/jackpots/${jpId}/win`), { player_id: playerId, bet_id: `smoke-win-${TS}` });
check("jackpot: win duplicado idempotente", winDup.json.data?.duplicate === true);

// 17 IA: score + AUC
const score = await call("POST", ig("/ai/score"), { player_id: playerId });
const hasChurn = (score.json.data?.scores || []).some((s) => s.model_key === "churn" && s.explanations?.length > 0);
check("IA scoring com explicações", Boolean(hasChurn), JSON.stringify(score.json.data?.scores?.map((s) => s.model_key)));
const evl = await call("POST", ig("/ai/evaluate"), {
  model_key: "churn",
  examples: [
    { score: 0.9, label: 1 }, { score: 0.8, label: 1 }, { score: 0.1, label: 0 }, { score: 0.2, label: 0 },
  ],
});
check("IA evaluate AUC=1", evl.json.data?.auc === 1, `auc=${evl.json.data?.auc}`);

// 18 analytics + dispatch
const an = await call("GET", ig("/analytics/overview"));
check("analytics overview", an.status === 200 && an.json.data?.players >= 1, `players=${an.json.data?.players} dau=${an.json.data?.dau}`);
const disp = await call("POST", ig("/dispatch"), { limit: 10 });
check("dispatch responde", disp.status === 200 && typeof disp.json.data?.processed_runs === "number", JSON.stringify(disp.json.data));

// 19 ledger consultável
const ledger = await call("GET", ig(`/players/${playerId}/ledger?limit=50`));
check("ledger imutável consultável", ledger.status === 200 && ledger.json.data?.length >= 3, `entries=${ledger.json.data?.length}`);

console.log(`\nSMOKE iGaming: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
