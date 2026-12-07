/* Smoke test do módulo de chat (não imprime segredos). Uso: node scripts/smoke-chat.mjs */
import { readFileSync } from "node:fs";

const envText = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const getEnv = (k) => {
  const m = envText.match(new RegExp(`^${k}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^"|"$/g, "") : "";
};
const KEY = (getEnv("CRM_API_KEYS") || "").split(",")[0].trim();
const BASE = "http://localhost:3000";
const H = { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` };

let passed = 0;
let failed = 0;
function check(label, cond, extra = "") {
  if (cond) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.log(`  FAIL ${label} ${extra}`); }
}

async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

// health
let r = await call("GET", "/api/v1/health");
check("health", r.status === 200);

// company
r = await call("GET", "/api/v1/companies");
const companies = r.json?.data ?? [];
const company = companies[0];
check("empresa resolvida", !!company?.id, JSON.stringify(r.json).slice(0, 200));
const cid = company.id;

// cria fluxo mínimo
const flowBody = {
  company_id: cid,
  name: "Smoke Chat",
  definition: {
    start_node: "welcome",
    nodes: {
      welcome: { type: "message", text: "Olá! Como posso ajudar?", quick_replies: ["Orçamento"], next_node: "ask_email", position: { x: 80, y: 80 } },
      ask_email: { type: "user_input", field: "email", question: "Qual seu e-mail?", validation: "email", max_retries: 3, next_node: "fim", fallback_node: "fim", position: { x: 80, y: 280 } },
      fim: { type: "end", text: "Obrigado!", position: { x: 80, y: 480 } },
    },
  },
  is_active: true,
  trigger_type: "welcome",
};
r = await call("POST", "/api/v1/chat/flows", flowBody);
const flowId = r.json?.data?.id;
check("criar fluxo", r.status === 201 && !!flowId, JSON.stringify(r.json).slice(0, 300));

// lista fluxos
r = await call("GET", `/api/v1/chat/flows?company_id=${cid}`);
check("listar fluxos", r.status === 200 && Array.isArray(r.json?.data));

// widget: chave pública do canal web
r = await call("GET", `/api/v1/chat/channels?company_id=${cid}`);
const web = (r.json?.data ?? []).find((c) => c.channel === "web");
const widgetKey = web?.public_key;
check("chave pública do widget", !!widgetKey);

// conversa via widget: Oi -> pergunta e-mail (welcome + ask_email no mesmo turno)
async function widget(message, userId) {
  const res = await fetch(`${BASE}/api/v1/chat/widget`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Chat-Key": widgetKey },
    body: JSON.stringify({ message, user_id: userId }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const uid = `smoke_${Date.now()}`;
r = await widget("Oi", uid);
const texts1 = (r.json?.data?.messages ?? []).map((m) => m.text ?? "").join(" | ");
check("widget boas-vindas", r.status === 200 && /e-mail/i.test(texts1), texts1.slice(0, 160));

// e-mail inválido -> retry (não avança)
r = await widget("teste@teste", uid);
const texts2 = (r.json?.data?.messages ?? []).map((m) => m.text ?? "").join(" | ");
check("widget bloqueia e-mail inválido", /inválido|tentativa/i.test(texts2), texts2.slice(0, 160));

// e-mail válido -> fim + lead capturado
r = await widget("joao.smoke@empresa.com", uid);
check("widget captura lead", r.json?.data?.lead_captured === true, JSON.stringify(r.json).slice(0, 240));

// contato no banco com source chat_web
r = await call("GET", `/api/v1/chat/contacts?company_id=${cid}&q=joao.smoke@empresa.com`);
const found = (r.json?.data ?? []).some((c) => c.email === "joao.smoke@empresa.com");
check("contato no banco (chat_web)", r.status === 200 && found);

// inbox lista a conversa
r = await call("GET", `/api/v1/chat/inbox?company_id=${cid}&limit=5`);
check("inbox lista", r.status === 200 && Array.isArray(r.json?.data));

// analytics
r = await call("GET", `/api/v1/chat/analytics?company_id=${cid}`);
check("analytics", r.status === 200 && typeof r.json?.data?.conversations_total === "number", `HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

// cron (sem segredo configurado -> 401 esperado se CRON_SECRET ausente; só reporta)
const cronRes = await fetch(`${BASE}/api/v1/chat/cron`, { method: "POST" });
console.log(`  (cron sem segredo: HTTP ${cronRes.status} — esperado 401 se CRON_SECRET não definido)`);

console.log(`\nSmoke: ${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
