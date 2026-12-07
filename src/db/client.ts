import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * Conexao com o PostgreSQL existente (schema crm_multi).
 * DATABASE_URL ex.: postgresql://usuario:senha@host:5432/api
 * `prepare: false` = compativel com poolers (PgBouncer) e com a Vercel.
 */
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  // Nao derruba o build (Docker/Vercel buildam antes de receber segredos):
  // as telas mostram o painel de erro de banco e a API responde 503/500.
  console.warn(
    "[db] DATABASE_URL nao definida — usando conexao placeholder. " +
      "Copie .env.example para .env.local. Ex.: postgresql://adminapi:SENHA@host:5432/api",
  );
}

const client = postgres(
  connectionString ?? "postgresql://invalid:invalid@127.0.0.1:5432/crm_multi_unconfigured",
  {
  prepare: false,
  max: process.env.NODE_ENV === "production" ? 10 : 5,
});

export const db = drizzle(client, { schema });
export type Db = typeof db;
export { client as pgClient };
