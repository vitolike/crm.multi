import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { companies, leadImports, leads, niches } from "@/db/schema";
import {
  appendLeadImportRows,
  createLeadImport,
  processLeadImportChunk,
} from "../lead-io-service";

/**
 * Integração com PostgreSQL real — OPT-IN (nunca roda por padrão):
 *
 *   LEADS_IO_DB_TEST=1 npx vitest run src/lib/__tests__/lead-imports-db.integration.test.ts
 *
 * Exercita o envio em chunks de importação (limite de corpo da Vercel):
 * cria o job com o primeiro chunk, anexa os demais via appendLeadImportRows,
 * processa e limpa tudo ao final (leads com e-mail @chunktest.invalid + job).
 */
const RUN = process.env.LEADS_IO_DB_TEST === "1";

describe.skipIf(!RUN)("lead import em chunks (integração com banco real)", () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const email = (i: number) => `chunk-${suffix}-${i}@chunktest.invalid`;
  let companyId = "";
  let nicheId = "";
  let jobId: string | null = null;
  const createdEmails: string[] = [];

  beforeAll(async () => {
    const [co] = await db.select({ id: companies.id }).from(companies).limit(1);
    const [niche] = await db.select({ id: niches.id }).from(niches).where(eq(niches.slug, "igaming")).limit(1);
    if (!co || !niche) throw new Error("Seed ausente: rode npm run db:migrate (niches/companies).");
    companyId = co.id;
    nicheId = niche.id;
  }, 60_000);

  afterAll(async () => {
    if (createdEmails.length) {
      await db.delete(leads).where(and(eq(leads.companyId, companyId), inArray(leads.email, createdEmails)));
    }
    if (jobId) {
      await db.delete(leadImports).where(eq(leadImports.id, jobId));
    }
  }, 60_000);

  const row = (i: number) => ({
    name: `Chunk Lead ${suffix} ${i}`,
    email: email(i),
    phone: `+55119${String(900000000 + i).slice(-8)}`,
    source: "import:csv",
  });

  // Banco remoto pode ter latência alta: timeout folgado só neste teste.
  it("cria com chunk 1, anexa chunk 2, processa tudo e respeita o teto", async () => {
    // 1) criação com o primeiro chunk (como faz o wizard na Vercel)
    const job = await createLeadImport({
      companyId, nicheId, actor: "chunk-test", format: "csv", filename: "chunk-test.csv",
      dedupKey: "auto", dedupAction: "update",
      rows: [row(1), row(2)],
    });
    jobId = job.id;
    expect(job.totalRows).toBe(2);
    createdEmails.push(email(1), email(2), email(3), email(4));

    // 2) anexa o segundo chunk
    const appended = await appendLeadImportRows(job.id, [row(3), row(4)]);
    expect(appended.totalRows).toBe(4);
    expect(appended.rows).toHaveLength(4);

    // 3) anexo vazio é rejeitado
    await expect(appendLeadImportRows(job.id, [])).rejects.toThrow();

    // 4) teto de linhas vale para o total acumulado (env temporário)
    const prevMax = process.env.LEAD_IMPORT_MAX_ROWS;
    process.env.LEAD_IMPORT_MAX_ROWS = "3";
    try {
      await expect(appendLeadImportRows(job.id, [row(5)])).rejects.toThrow(/Limite excedido/);
    } finally {
      if (prevMax === undefined) delete process.env.LEAD_IMPORT_MAX_ROWS;
      else process.env.LEAD_IMPORT_MAX_ROWS = prevMax;
    }

    // 5) processa todos os chunks até completar
    let current = appended;
    let guard = 10;
    while ((current.status === "queued" || current.status === "running") && guard-- > 0) {
      current = await processLeadImportChunk(current.id, 1000);
    }
    expect(current.status).toBe("completed");
    expect(current.processedRows).toBe(4);
    expect(current.createdCount).toBe(4);

    // 6) job finalizado não aceita mais anexo
    await expect(appendLeadImportRows(job.id, [row(9)])).rejects.toThrow(/finalizada/);

    // 7) leads foram de fato criados
    const created = await db.select({ id: leads.id }).from(leads)
      .where(and(eq(leads.companyId, companyId), inArray(leads.email, [email(1), email(2), email(3), email(4)])));
    expect(created).toHaveLength(4);
  }, 180_000);
});