import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/current-user";
import { getScope } from "@/lib/scope";
import { listCompanies, listLeads, listNiches } from "@/lib/services";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * GET /api/export?company_id=&niche_id=&status=&source=&q=
 * Exporta os leads visíveis (sessão do painel + escopo do usuário) em CSV.
 * Diferente de /api/v1/leads, que é somente por API Key.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json(
      { success: false, error: { code: "unauthorized", message: "Sessão inválida." } },
      { status: 401 },
    );
  }

  const url = new URL(request.url);
  const scope = await getScope();
  const companyId = url.searchParams.get("company_id") || scope.companyId || undefined;
  const nicheId = url.searchParams.get("niche_id") || scope.nicheId || undefined;
  const status = url.searchParams.get("status") || undefined;
  const source = url.searchParams.get("source") || undefined;
  const q = url.searchParams.get("q") || undefined;

  const [{ items }, companyRows, nicheRows] = await Promise.all([
    listLeads({ company_id: companyId, niche_id: nicheId, status, source, q, page: 1, limit: 100000 }),
    listCompanies(),
    listNiches(),
  ]);
  const companyName = new Map(companyRows.map(({ company }) => [company.id, company.name]));
  const nicheName = new Map(nicheRows.map((n) => [n.id, n.name]));

  const header = [
    "nome", "email", "telefone", "cpf", "documento", "empresa", "nicho",
    "etapa", "origem", "score", "responsavel", "tags", "follow_up_at", "criado_em", "metadata",
  ];
  const lines = [header.join(";")];
  for (const lead of items) {
    const meta = lead.metadata ?? {};
    const tags = Array.isArray(meta.tags) ? (meta.tags as unknown[]).join(",") : "";
    lines.push(
      [
        lead.name,
        lead.email ?? "",
        lead.phone ?? "",
        lead.cpf ?? "",
        lead.document ?? "",
        companyName.get(lead.companyId) ?? "",
        nicheName.get(lead.nicheId) ?? "",
        lead.status,
        lead.source,
        lead.score,
        lead.assignedTo ?? "",
        tags,
        typeof meta.follow_up_at === "string" ? meta.follow_up_at : "",
        lead.createdAt.toISOString(),
        JSON.stringify(meta),
      ]
        .map(csvCell)
        .join(";"),
    );
  }

  return new NextResponse(`﻿${lines.join("\r\n")}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="leads.csv"',
    },
  });
}
