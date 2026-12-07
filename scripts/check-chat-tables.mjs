import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
const rows = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'crm_multi' AND table_name LIKE 'chat_%'
  ORDER BY 1`;
console.log("chat tables:", rows.map((r) => r.table_name).join(", "));
const cols = await sql`
  SELECT column_name FROM information_schema.columns
  WHERE table_schema = 'crm_multi' AND table_name = 'leads'
    AND column_name IN ('channel_user_id','chat_channel','first_interaction_at','last_interaction_at')
  ORDER BY 1`;
console.log("leads chat cols:", cols.map((r) => r.column_name).join(", "));
await sql.end();
