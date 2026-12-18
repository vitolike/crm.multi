/**
 * Cria/atualiza o usuario victor@sistema.local como super admin vinculado
 * à empresa "startz".
 *
 * Idempotente: se o usuario ja existir, redefine senha/nome/papel/empresa
 * e reativa a conta. Se a empresa "startz" nao existir, a cria.
 *
 * Uso:
 *   DATABASE_URL="postgresql://..." node scripts/create-admin-victor.mjs
 *
 * A senha gerada e exibida apenas uma vez — anote-a.
 */
import { readFileSync, existsSync } from "node:fs";
import { randomBytes, scryptSync } from "node:crypto";
import postgres from "postgres";

const root = process.cwd();
for (const file of [".env.local", ".env"]) {
  const path = `${root}/${file}`;
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
  break;
}

const email = "victor@sistema.local";
const name = "Victor";
const role = "admin"; // super admin
const companyName = "startz";
const companySlug = "startz";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nao definida (.env.local / .env ou ambiente).");
  process.exit(1);
}

// Senha forte aleatoria (32 chars: maiusculas, minusculas, numeros, simbolos).
const charset =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^&*";
const password = Array.from(
  { length: 32 },
  () => charset[randomBytes(1)[0] % charset.length],
).join("");

const salt = randomBytes(16).toString("hex");
const hash = `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")};

const sql = postgres(url, { prepare: false, max: 1 });

try {
  // 1) Garante a empresa "startz".
  let [company] = await sql`
    SELECT id, name, slug FROM crm_multi.companies
    WHERE lower(name) = ${companyName} OR lower(slug) = ${companySlug}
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

  // 2) Cria/atualiza o usuario vinculado à empresa, como admin.
  const [user] = await sql`
    INSERT INTO crm_multi.users (name, email, password_hash, role, company_id, is_active)
    VALUES (${name}, ${email}, ${hash}, ${role}, ${company.id}, true)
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
  console.log(`  Papel:     ${user.role}`);
  console.log(`  Empresa:   ${company.name} (${company.slug})`);
  console.log(`  Ativo:     ${user.is_active}`);
  console.log("------------------------------------------------");
  console.log(`SENHA (anote, sera mostrada apenas esta vez):`);
  console.log(`  ${password}`);
  console.log("================================================");
  console.log(
    "Guarde esta senha em um cofre de senhas. Nao comite este script com a senha.",
  );
} finally {
  await sql.end();
}
