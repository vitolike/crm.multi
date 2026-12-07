import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/health (publico)
 * Verifica aplicacao + conexao com o PostgreSQL (schema crm_multi).
 */
export async function GET() {
  try {
    await db.execute(sql`SELECT 1 FROM crm_multi.niches LIMIT 1`);
    return NextResponse.json({
      success: true,
      data: {
        status: "ok",
        database: "ok",
        schema: "crm_multi",
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error("[health] banco indisponivel:", err);
    return NextResponse.json(
      {
        success: false,
        error: { code: "db_unavailable", message: "Banco de dados indisponivel." },
        data: { status: "error", database: "error", schema: "crm_multi" },
      },
      { status: 503 },
    );
  }
}
