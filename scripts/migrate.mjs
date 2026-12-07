/**
 * Aplica as migrations SQL (db/migrations/0001_*.sql, 0002_*.sql) no
 * PostgreSQL configurado em DATABASE_URL, criando o schema crm_multi.
 *
 * Uso:
 *   DATABASE_URL=postgresql://... npm run db:migrate
 *
 * Opcional: se CRM_API_KEYS estiver definido, a primeira chave e gravada
 * (hash SHA-256) em crm_multi.api_keys como chave global "Seed (migrate)",
 * para autenticacao via banco alem do ambiente.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import postgres from "postgres";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "db", "migrations");

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nao definida. Veja .env.example.");
  process.exit(1);
}

const sql = postgres(url, { prepare: false, max: 1 });

const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

for (const file of files) {
  const content = readFileSync(join(dir, file), "utf8");
  console.log(`Aplicando ${file} ...`);
  await sql.unsafe(content);
  console.log(`OK ${file}`);
}

// Chave de API (banco): hash da primeira chave declarada em CRM_API_KEYS.
const envKey = (process.env.CRM_API_KEYS ?? "").split(",")[0]?.trim();
if (envKey) {
  const hash = createHash("sha256").update(envKey).digest("hex");
  await sql`
    INSERT INTO crm_multi.api_keys (name, key_prefix, key_hash)
    VALUES ('Seed (migrate)', ${envKey.slice(0, 8)}, ${hash})
    ON CONFLICT (key_hash) DO NOTHING
  `;
  console.log("Chave de API registrada em crm_multi.api_keys (hash).");
}

const counts = await sql`
  SELECT
    (SELECT count(*) FROM crm_multi.niches)::int AS niches,
    (SELECT count(*) FROM crm_multi.companies)::int AS companies,
    (SELECT count(*) FROM crm_multi.leads)::int AS leads
`;
console.log("Estado:", counts[0]);

await sql.end();
console.log("Migration concluida.");
