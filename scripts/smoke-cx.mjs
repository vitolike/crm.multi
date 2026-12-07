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
const BASE = `${process.env.CX_SMOKE_BASE || "http://localhost:3107"}/api/v1`;
const sql = postgres(env.DATABASE_URL, { prepare: false, max: 1 });
const [co] = await sql`select id from crm_multi.companies order by created_at limit 1`;
const companyId = co.id;
const key = (env.CRM_API_KEYS || "").split(",")[0].trim();
console.log("company:", companyId, "| api key presente:", Boolean(key));
await sql.end();

const H = { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };
async function call(method, path, body, headers = H) {
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); ok ? pass++ : fail++; };

// 1 openapi público
const oa = await call("GET", "/cx/openapi", null, {});
check("openapi 200 + paths", oa.status === 200 && Object.keys(oa.json.paths || {}).length >= 50, `paths=${Object.keys(oa.json.paths || {}).length}`);

// 2 sem auth -> 401
const noauth = await call("GET", `/cx/bots/metrics?company_id=${companyId}`, null, {});
check("sem auth 401", noauth.status === 401, `status=${noauth.status}`);

// 3 ingest cria ticket
const extId = `smoke-ticket-${Date.now()}`;
const ing = await call("POST", `/cx/ingest/chat?company_id=${companyId}`, {
  external_id: extId, subject: "Não consigo fazer login", body: "senha inválida, não consigo entrar",
  from_email: "smoke@example.com", from_name: "Smoke",
});
check("ingest cria ticket", ing.status === 201 && Boolean(ing.json.data?.ticket_id), `status=${ing.status} ${JSON.stringify(ing.json.data ?? ing.json).slice(0, 120)}`);
const ticketId = ing.json.data?.ticket_id;

// 4 ingest duplicado -> dedup
const dup = await call("POST", `/cx/ingest/chat?company_id=${companyId}`, {
  external_id: extId, subject: "dup", body: "dup",
});
check("ingest dedup", dup.json.data?.deduped === true, JSON.stringify(dup.json.data));

// 5 busca KB híbrida
const search = await call("GET", `/cx/kb/search?q=senha&company_id=${companyId}`);
check("kb/search encontra artigo de senha", search.status === 200 && (search.json.data || []).some((h) => /senha/i.test(h.article.title)), `hits=${(search.json.data || []).length} top=${search.json.data?.[0]?.article?.title}`);

// 6 artigos sugeridos no ticket
if (ticketId) {
  const sug = await call("GET", `/cx/tickets/${ticketId}/suggested-articles?company_id=${companyId}`);
  check("suggested-articles retorna", sug.status === 200 && (sug.json.data || []).length > 0, `top=${sug.json.data?.[0]?.article?.title} score=${sug.json.data?.[0]?.score}`);
}

// 7 bot chat com PII
const chat = await call("POST", `/cx/bots/chat?company_id=${companyId}`, { message: "como redefinir minha senha? cpf 529.982.247-25" });
const redactedOk = !(chat.json.data?.redacted_message || "").includes("529.982");
check("bot chat redige PII", chat.status === 200 && redactedOk, `contained=${chat.json.data?.contained} conf=${chat.json.data?.confidence} handoff=${chat.json.data?.handoff_required}`);

// 8 simulate roteamento
const sim = await call("POST", `/cx/routing-rules/simulate?company_id=${companyId}`, { channel: "email", priority: "high", customer: { plan: "free" } });
check("routing simulate", sim.status === 200 && Array.isArray(sim.json.data?.decisions), `decisions=${(sim.json.data?.decisions || []).length}`);

// 9 analytics support
const an = await call("GET", `/cx/analytics/support?company_id=${companyId}`);
check("analytics/support", an.status === 200 && an.json.data.total >= 1, `total=${an.json.data?.total}`);

console.log(`\nSMOKE: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
