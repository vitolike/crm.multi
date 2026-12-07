/**
 * Expurgo por retenção do módulo de Auditoria & Logs (migration 0012).
 *
 * Apaga linhas de crm_multi.audit_events / crm_multi.app_logs anteriores ao
 * corte de retenção. Uso:
 *   DATABASE_URL=postgresql://... npm run audit:purge [-- --days-audit=365 --days-logs=90 --company=<uuid>]
 *
 * Sem flags, usa os padrões AUDIT_RETENTION_DAYS_AUDIT (365) e
 * AUDIT_RETENTION_DAYS_LOGS (90). Rode via cron (ex.: mensal). O expurgo
 * também pode ser disparado pela tela /admin/audit ou por
 * POST /api/admin/audit/purge — que, diferente deste script, registra o
 * próprio expurgo como evento `audit.purged` na trilha.
 */
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL nao definida. Veja .env.example.");
  process.exit(1);
}

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? "true"];
  }),
);

const daysAudit = Number(args["days-audit"] ?? process.env.AUDIT_RETENTION_DAYS_AUDIT ?? 365);
const daysLogs = Number(args["days-logs"] ?? process.env.AUDIT_RETENTION_DAYS_LOGS ?? 90);
const companyId = args.company ?? null;

if (!Number.isInteger(daysAudit) || daysAudit < 1 || !Number.isInteger(daysLogs) || daysLogs < 1) {
  console.error("Dias de retencao invalidos (inteiros >= 1).");
  process.exit(1);
}

const sql = postgres(url, { prepare: false, max: 1 });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (companyId && !UUID_RE.test(companyId)) {
  console.error(`--company invalido: ${companyId}`);
  process.exit(1);
}

console.log(`Expurgo: audit > ${daysAudit}d, logs > ${daysLogs}d${companyId ? `, empresa ${companyId}` : ""}`);

const deletedLogs = companyId
  ? await sql`
      DELETE FROM crm_multi.app_logs
      WHERE created_at < now() - (${daysLogs} || ' days')::interval AND company_id = ${companyId}
      RETURNING id`
  : await sql`
      DELETE FROM crm_multi.app_logs
      WHERE created_at < now() - (${daysLogs} || ' days')::interval
      RETURNING id`;
const deletedEvents = companyId
  ? await sql`
      DELETE FROM crm_multi.audit_events
      WHERE created_at < now() - (${daysAudit} || ' days')::interval AND company_id = ${companyId}
      RETURNING id`
  : await sql`
      DELETE FROM crm_multi.audit_events
      WHERE created_at < now() - (${daysAudit} || ' days')::interval
      RETURNING id`;

console.log(`Removidos: ${deletedEvents.length} evento(s) de auditoria, ${deletedLogs.length} log(s).`);
await sql.end();
