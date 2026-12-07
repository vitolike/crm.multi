import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  cxApprovals, cxArticles, cxRoutingRules, cxSegments, cxTickets, cxWorkflows,
} from "@/db/schema";
import { emailDashboard, supportDashboard } from "./service";

/** Consultas server-side das telas CX (escopo = empresa do seletor global). */

export async function listCxTickets(companyId: string, limit = 100) {
  return db.select().from(cxTickets)
    .where(eq(cxTickets.companyId, companyId))
    .orderBy(desc(cxTickets.createdAt)).limit(limit);
}

export async function listCxArticles(companyId: string, limit = 50) {
  return db.select().from(cxArticles)
    .where(eq(cxArticles.companyId, companyId))
    .orderBy(desc(cxArticles.updatedAt)).limit(limit);
}

export async function listCxAutomation(companyId: string) {
  const [rules, workflows, approvals, segments] = await Promise.all([
    db.select().from(cxRoutingRules).where(eq(cxRoutingRules.companyId, companyId)),
    db.select().from(cxWorkflows).where(eq(cxWorkflows.companyId, companyId)),
    db.select().from(cxApprovals).where(eq(cxApprovals.companyId, companyId)).orderBy(desc(cxApprovals.createdAt)).limit(20),
    db.select().from(cxSegments).where(eq(cxSegments.companyId, companyId)),
  ]);
  return { rules, workflows, approvals, segments };
}

export async function cxInsights(companyId: string) {
  const [support, email] = await Promise.all([supportDashboard(companyId), emailDashboard(companyId)]);
  return { support, email };
}
