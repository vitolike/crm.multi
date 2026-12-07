import { defineConfig } from "drizzle-kit";

/**
 * Config do Drizzle apontando para o schema isolado crm_multi.
 * A migration canonica aplicada no banco e db/migrations/*.sql
 * (npm run db:migrate). Use drizzle-kit para introspeccao/studio:
 *   npm run db:studio
 */
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5433/crm_multi",
  },
  schemaFilter: ["crm_multi"],
  verbose: true,
  strict: true,
});
