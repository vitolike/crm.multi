/**
 * Cria/atualiza o usuario victor@sistema.local como admin (papel maximo do
 * CRM; nao existe "super_admin" no sistema) vinculado a empresa "startz".
 *
 * ATENCAO ao escopo (src/lib/scope.ts): usuario com company_id fica restrito
 * aquela empresa (o seletor global e ignorado). Para super admin GLOBAL
 * (todas as empresas, seletor livre), rode com --global: a conta fica sem
 * empresa vinculada e voce seleciona a Startz no topo quando quiser.
 *
 * Idempotente: se o usuario ja existir, redefine senha/nome/papel/empresa
 * e reativa a conta. Se a empresa "startz" nao existir, a cria.
 *
 * Uso (na pasta do projeto; DATABASE_URL vem de .env.local/.env ou ambiente):
 *   npm run auth:seed-victor            # admin restrito a Startz
 *   node scripts/create-admin-victor.mjs --global   # super admin global
 *
 * Guarda de seguranca: se DATABASE_URL apontar para localhost, aborta
 * (a conta e para o servidor REMOTO). Use --allow-local so se for intencional.
 *
 * A senha forte (32 chars) e gerada na hora e exibida apenas uma vez no
 * terminal — nao fica gravada neste script nem no banco (so o hash scrypt).
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomInt, scryptSync } from "node:crypto";
import postgres from "postgres";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env.local", ".env"]) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
}

const args = new Set(process.argv.slice(2));
const globalAdmin = args.has("--global");
const allowLocal = args.has("--allow-local");

const email = "victor@sistema.local";
const name = "Victor";
const role = "admin"; // papel maximo; nao ha "super_admin" no CRM
const companyName = "Startz";
const companySlug = "startz";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nao definida (.env.local / .env ou ambiente).");
  process.exit(1);
}

let dbHost = "(desconhecido)";
try {
  dbHost = new URL(url).hostname;
} catch {
  console.error("DATABASE_URL invalida.");
  process.exit(1);
}
console.log(`Banco alvo: ${dbHost} (credenciais omitidas)`);
if (["localhost", "127.0.0.1", "::1", "db"].includes(dbHost) && !allowLocal) {
  console.error(
    "DATABASE_URL aponta para banco LOCAL. A conta pedida e no servidor " +
      "remoto: ajuste o .env ou rode com --allow-local se for intencional.",
  );
  process.exit(1);
}

// Senha forte aleatoria (32 chars, sem caracteres ambiguos).
const charset =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^&*";
const password = Array.from(
  { length: 32 },
  () => charset[randomInt(charset.length)],
).join("");

const salt = randomBytes(16).toString("hex");
const hash = `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;

const sql = postgres(url, { prepare: false, max: 1 });

try {
  // 1) Garante a empresa "startz".
  let [company] = await sql`
    SELECT id, name, slug FROM crm_multi.companies
    WHERE lower(slug) = ${companySlug} OR lower(name) = ${companySlug}
    LIMIT 1
  `;
  if (!company) {
    [company] = await sql`
      INSERT INTO crm_multi.companies (name, slug, status)
      VALUES (${companyName}, ${companySlug}, 'active')
      RETURNING id, name, slug
    `;
    console.log(`Empresa criada: ${company.name} (${company.slug}) id=${company.id}`);
  } else {
    console.log(`Empresa encontrada: ${company.name} (${company.slug}) id=${company.id}`);
  }

  // 2) Cria/atualiza o usuario como admin.
  //    --global: sem empresa (super admin de todas); padrao: vinculado a Startz.
  const companyId = globalAdmin ? null : company.id;
  const [user] = await sql`
    INSERT INTO crm_multi.users (name, email, password_hash, role, company_id, is_active)
    VALUES (${name}, ${email}, ${hash}, ${role}, ${companyId}, true)
    ON CONFLICT (lower(email)) DO UPDATE
      SET name = EXCLUDED.name,
          password_hash = EXCLUDED.password_hash,
          role = EXCLUDED.role,
          company_id = EXCLUDED.company_id,
          is_active = true,
          updated_at = now()
    RETURNING id, name, email, role, company_id, is_active
  `;

  console.log("================================================");
  console.log("Usuario criado/atualizado com sucesso:");
  console.log(`  Nome:      ${user.name}`);
  console.log(`  Email:     ${user.email}`);
  console.log(`  Papel:     ${user.role}${globalAdmin ? " (super admin global)" : ""}`);
  console.log(
    `  Empresa:   ${globalAdmin ? "todas (selecione a Startz no seletor)" : `${company.name} (${company.slug})`}`,
  );
  console.log(`  Ativo:     ${user.is_active}`);
  console.log("------------------------------------------------");
  console.log("SENHA (anote agora; mostrada apenas esta vez):");
  console.log(`  ${password}`);
  console.log("================================================");
  console.log("Guarde a senha em um cofre de senhas e troque apos o 1o login, se quiser.");
} finally {
  await sql.end();
}
