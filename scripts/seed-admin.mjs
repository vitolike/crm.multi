/**
 * Cria/atualiza o usuario admin inicial a partir de ADMIN_EMAIL / ADMIN_PASSWORD
 * (lidos de .env.local / .env ou do ambiente). Idempotente: se o e-mail ja
 * existir, redefine nome/senha/papel e reativa a conta.
 *
 * Uso: npm run auth:seed-admin
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, scryptSync } from "node:crypto";
import postgres from "postgres";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env.local", ".env"]) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
  break;
}

const email = (process.env.ADMIN_EMAIL ?? "admin@startz.local").trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "";
const name = process.env.ADMIN_NAME ?? "Administrador";
const url = process.env.DATABASE_URL;

if (!url) { console.error("DATABASE_URL nao definida (.env.local)."); process.exit(1); }
if (!password || password.length < 8) {
  console.error("ADMIN_PASSWORD nao definido ou curto (<8). Defina no .env.local.");
  process.exit(1);
}

const salt = randomBytes(16).toString("hex");
const hash = `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;

const sql = postgres(url, { prepare: false, max: 1 });
const [row] = await sql`
  INSERT INTO crm_multi.users (name, email, password_hash, role, is_active)
  VALUES (${name}, ${email}, ${hash}, 'admin', true)
  ON CONFLICT (lower(email)) DO UPDATE
    SET name = EXCLUDED.name,
        password_hash = EXCLUDED.password_hash,
        role = 'admin',
        is_active = true,
        updated_at = now()
  RETURNING id, name, email, role
`;
console.log(`Admin pronto: ${row.email} (${row.name}) role=${row.role} id=${row.id}`);
await sql.end();
