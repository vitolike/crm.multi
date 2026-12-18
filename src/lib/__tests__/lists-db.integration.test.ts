import { afterAll, describe, expect, it } from "vitest";
import { and, eq, sql as drizzleSql } from "drizzle-orm";
import { db } from "@/db/client";
import { leadLists } from "@/db/schema";
import {
  createSavedList, deleteSavedList, listSavedLists, parseTopActiveParams,
  savedListMembers, topActiveLeads, updateSavedList,
} from "../lists";

/**
 * Integração com PostgreSQL real — OPT-IN (nunca roda por padrão):
 *
 *   LISTS_DB_TEST=1 npx vitest run src/lib/__tests__/lists-db.integration.test.ts
 *
 * Usa a empresa com mais leads que têm dados de movimento (metadata mov_*).
 * Cria e apaga suas listas de teste ao final.
 */
const RUN = process.env.LISTS_DB_TEST === "1";

describe.skipIf(!RUN)("módulo Listas (integração com banco real)", () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  let companyId = "";
  const createdListIds: string[] = [];

  it("top-active ordena por métrica e listas salvas fazem CRUD", async () => {
    // empresa com mais leads que têm mov_qtd_jogadas no metadata
    const res = await db.execute(drizzleSql`
      select company_id from crm_multi.leads
      where metadata ? 'mov_qtd_jogadas'
      group by company_id order by count(*) desc limit 1`);
    const rows = res as unknown as Array<{ company_id: string }>;
    companyId = rows[0]?.company_id ?? "";
    expect(companyId).toBeTruthy();

    // 1) top por quantidade de depósitos: ordenação desc e valores coerentes
    const top = await topActiveLeads(companyId, parseTopActiveParams({ metric: "depositos_qtd", limit: 20 }));
    expect(top.rows.length).toBeGreaterThan(0);
    const values = top.rows.map((r) => Number(r.metric_value ?? 0));
    for (let i = 1; i < values.length; i++) {
      expect(values[i - 1]).toBeGreaterThanOrEqual(values[i]);
    }
    expect(Number(top.rows[0].metric_value)).toBeGreaterThan(0);

    // 2) score_geral também ordena desc
    const topScore = await topActiveLeads(companyId, parseTopActiveParams({ metric: "score_geral", limit: 10 }));
    const scores = topScore.rows.map((r) => Number(r.metric_value ?? 0));
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i - 1]).toBeGreaterThanOrEqual(scores[i]);
    }

    // 3) busca por nome filtra (q é trimado no parse — usar o termo limpo)
    const term = top.rows[0].name.trim().split(/\s+/)[0].toLowerCase();
    expect(term.length).toBeGreaterThan(2);
    const searched = await topActiveLeads(companyId, parseTopActiveParams({ metric: "depositos_qtd", q: term, limit: 50 }));
    expect(searched.rows.length).toBeGreaterThan(0);
    // busca é OR sobre nome/email/telefone: ao menos o próprio lead casa pelo nome
    expect(searched.rows.some((r) => r.name.toLowerCase().includes(term))).toBe(true);
    for (const r of searched.rows) {
      const hay = `${r.name} ${r.email ?? ""} ${r.phone ?? ""}`.toLowerCase();
      expect(hay).toContain(term);
    }

    // 4) CRUD de listas salvas
    const created = await createSavedList(companyId, "lists-test", {
      name: `Top depositantes ${suffix}`,
      description: "teste de integração",
      metric: "depositos_qtd",
    });
    createdListIds.push(created.id);
    expect(created.metric).toBe("depositos_qtd");

    const lists = await listSavedLists(companyId);
    expect(lists.some((l) => l.id === created.id)).toBe(true);

    // nome duplicado → conflict
    await expect(createSavedList(companyId, "lists-test", { name: `Top depositantes ${suffix}` }))
      .rejects.toThrow();

    const updated = await updateSavedList(companyId, created.id, {
      metric: "score_geral",
      filters: { status: "primeiro_deposito" },
    });
    expect(updated.metric).toBe("score_geral");

    // membros da lista usam a config salva
    const members = await savedListMembers(companyId, created.id, { limit: 5 });
    expect(members.list.id).toBe(created.id);
    expect(Array.isArray(members.rows)).toBe(true);

    await deleteSavedList(companyId, created.id);
    const after = await listSavedLists(companyId);
    expect(after.some((l) => l.id === created.id)).toBe(false);
    createdListIds.length = 0;
  }, 180_000);

  afterAll(async () => {
    for (const id of createdListIds) {
      await db.delete(leadLists).where(and(eq(leadLists.id, id))).catch(() => undefined);
    }
  }, 60_000);
});