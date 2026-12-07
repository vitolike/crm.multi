/**
 * Seed demo CX Suite (idempotente): artigos, FAQ, fila, regra de roteamento,
 * workflow, scoring, segmento e jornada na primeira empresa cadastrada.
 * Uso: npm run db:seed-cx   (requer DATABASE_URL como no migrate.mjs)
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
if (!url) { console.error("DATABASE_URL não definida."); process.exit(1); }
const sql = postgres(url, { prepare: false });

function embed(text) {
  const v = new Array(128).fill(0);
  const toks = (text || "").toLowerCase().match(/[a-zà-ÿ0-9]+/g) ?? [];
  for (const t of toks) {
    let h = 2166136261;
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    v[h % 128] += 1;
  }
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

const [company] = await sql`select id, name from crm_multi.companies order by created_at limit 1`;
if (!company) { console.error("Nenhuma empresa: rode npm run db:migrate (seed demo) antes."); process.exit(1); }
console.log(`Empresa: ${company.name} (${company.id})`);

async function ensure(table, where, values) {
  const [found] = await sql.unsafe(`select id from crm_multi.${table} where ${where}`, values.params);
  if (found) return found.id;
  const cols = Object.keys(values.data);
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
  const [row] = await sql.unsafe(
    `insert into crm_multi.${table} (${cols.join(", ")}) values (${placeholders}) returning id`,
    cols.map((c) => values.data[c]),
  );
  return row.id;
}

const articles = [
  ["Como redefinir minha senha", "Acesse a tela de login, clique em esqueci minha senha, informe seu e-mail e siga o link enviado. O link expira em 30 minutos."],
  ["Não consigo fazer login", "Senha inválida repetida bloqueia por 15 minutos. Tente redefinir a senha ou limpar cookies e tente novamente."],
  ["Segunda via da fatura", "Na área do cliente, abra Financeiro > Faturas e clique em segunda via para baixar o boleto atualizado."],
  ["Como falar com o suporte", "Pelo chat do site, pelo e-mail de suporte ou abrindo um ticket aqui no painel. Respondemos pelo SLA do seu plano."],
];
for (const [title, body] of articles) {
  const id = await ensure("cx_articles", "company_id = $1 and title = $2", {
    params: [company.id, title],
    data: { company_id: company.id, title, body, status: "published", embedding: JSON.stringify(embed(`${title} ${body}`)), tags: JSON.stringify([]), language: "pt-BR", visibility: "public", publish_at: new Date() },
  });
  await sql`insert into crm_multi.cx_article_versions (company_id, article_id, version, title, body)
    select ${company.id}, ${id}, 1, ${title}, ${body}
    where not exists (select 1 from crm_multi.cx_article_versions where article_id = ${id} and version = 1)`;
}

await ensure("cx_faq_entries", "company_id = $1 and question = $2", {
  params: [company.id, "Como falo com um atendente?"],
  data: { company_id: company.id, question: "Como falo com um atendente?", answer: "Abra um ticket pelo chat ou pelo painel: nossa equipe responde dentro do SLA. Se preferir, diga \"humano\" aqui no chat.", variations: JSON.stringify(["quero um atendente", "falar com humano"]) },
});
await ensure("cx_queues", "company_id = $1 and name = $2", {
  params: [company.id, "Suporte geral"],
  data: { company_id: company.id, name: "Suporte geral", skill: "suporte" },
});
await ensure("cx_routing_rules", "company_id = $1 and name = $2", {
  params: [company.id, "Alta prioridade e-mail → least busy"],
  data: {
    company_id: company.id, name: "Alta prioridade e-mail → least busy", priority: 10,
    condition: "channel == 'email' AND priority == 'high'",
    actions: JSON.stringify({ strategy: "least_busy", add_tags: ["roteado"] }), is_active: true,
  },
});
await ensure("cx_workflows", "company_id = $1 and name = $2", {
  params: [company.id, "Boas-vindas ticket resolvido"],
  data: {
    company_id: company.id, name: "Boas-vindas ticket resolvido", is_active: true,
    definition: JSON.stringify({ retries: 2, steps: [{ action: "notify", message: "Ticket resolvido: enviar CSAT" }] }),
  },
});
await ensure("cx_lead_scoring_rules", "company_id = $1 and name = $2", {
  params: [company.id, "Diretor +10"],
  data: { company_id: company.id, name: "Diretor +10", condition: JSON.stringify({ cargo: "diretor" }), points: 10, is_active: true },
});
await ensure("cx_segments", "company_id = $1 and name = $2", {
  params: [company.id, "Enterprise engajados sem ticket aberto"],
  data: {
    company_id: company.id, name: "Enterprise engajados sem ticket aberto", is_dynamic: true,
    definition: JSON.stringify({
      op: "AND",
      conditions: [
        { field: "plan", operator: "==", value: "enterprise" },
        { field: "open_tickets", operator: "==", value: 0 },
      ],
    }),
  },
});
await ensure("cx_journeys", "company_id = $1 and name = $2", {
  params: [company.id, "Nutrição demo"],
  data: {
    company_id: company.id, name: "Nutrição demo", status: "draft",
    definition: JSON.stringify({
      steps: [
        { type: "email", subject: "Bem-vindo!", body: "Olá {{contact.first_name}}, obrigado pelo cadastro!" },
        { type: "split_ab" },
        { type: "email", subject: "Dica rápida", body: "Confira as novidades desta semana, {{primeiro_nome}}." },
      ],
    }),
  },
});
await ensure("cx_feature_flags", "company_id = $1 and key = $2", {
  params: [company.id, "cx_suggestion_engine"],
  data: { company_id: company.id, key: "cx_suggestion_engine", enabled: true },
});

console.log("Seed CX aplicado (idempotente).");
await sql.end();
