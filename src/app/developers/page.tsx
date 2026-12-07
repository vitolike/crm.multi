import { Code2, Layers, ListChecks, ListFilter, Plug2, Zap } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { DeveloperKeys } from "@/components/developer-keys";
import { listApiKeys } from "@/lib/developer-keys";
import { getScope } from "@/lib/scope";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="scroll-thin mt-3 overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#04060b] p-4 text-xs leading-relaxed text-zinc-100">
      {children}
    </pre>
  );
}

const endpoints: [string, string, string][] = [
  ["GET", "/api/v1/health", "Saúde da API e do banco (público)"],
  ["GET", "/api/v1/niches", "Lista nichos (com etapas e campos)"],
  ["POST", "/api/v1/niches", "Cria um nicho"],
  ["GET/PATCH/DELETE", "/api/v1/niches/:id", "Detalhe/atualiza/remove nicho (UUID ou slug)"],
  ["GET", "/api/v1/companies", "Lista empresas com niche_ids"],
  ["POST", "/api/v1/companies", "Cria empresa (niche_ids opcional)"],
  ["GET/PATCH/DELETE", "/api/v1/companies/:id", "Detalhe/atualiza/remove empresa"],
  ["GET", "/api/v1/leads?q=&company_id=&niche_id=&status=&source=&page=&limit=", "Lista/filtra leads"],
  ["POST", "/api/v1/leads", "Cria OU atualiza lead (upsert por CPF/e-mail/documento)"],
  ["POST", "/api/v1/leads/batch", "Ingestão em lote (até 500)"],
  ["GET/PATCH/DELETE", "/api/v1/leads/:id", "Detalhe/atualiza/remove lead"],
  ["GET/POST", "/api/v1/campaigns?q=&company_id=&niche_id=&status=&channel=", "Lista/cria campanhas multicanal (SMS/WhatsApp/e-mail/Telegram)"],
  ["GET/PATCH/DELETE", "/api/v1/campaigns/:id", "Detalhe (com stats)/edita rascunho/remove campanha"],
  ["POST", "/api/v1/campaigns/:id/send {limit}", "Enfileira e envia lote de entregas pendentes (retomavel)"],
  ["POST", "/api/v1/campaigns/:id/{pause,resume,cancel,retry}", "Pausar / retomar / cancelar / reenviar falhas"],
  ["POST", "/api/v1/campaigns/:id/schedule", "Agenda campanha {scheduled_at}"],
  ["GET", "/api/v1/campaigns/:id/deliveries?channel=&status=", "Entregas da campanha (fila, status, provedor, erro)"],
  ["POST", "/api/v1/campaigns/dispatch {limit}", "Cron: processa agendadas vencidas + lotes pendentes"],
  ["GET/POST", "/api/v1/cx/tickets", "CX: tickets de atendimento (lista/cria)"],
  ["POST", "/api/v1/cx/ingest/:channel", "CX: ingestão multicanal deduplicada (e-mail, chat, WhatsApp…)"],
  ["GET", "/api/v1/cx/customers/:leadId/360", "CX: visão 360° do contato"],
  ["GET", "/api/v1/cx/openapi", "CX: OpenAPI 3.1 resumido dos endpoints /cx/*"],
];

export default async function DevelopersPage() {
  const scope = await getScope();
  const canManageKeys = scope.role === "admin";

  let companies: Awaited<ReturnType<typeof listCompanies>> = [];
  let niches: Awaited<ReturnType<typeof listNiches>> = [];
  let keys: Awaited<ReturnType<typeof listApiKeys>> = [];
  let dbOk = true;
  try {
    [companies, niches, keys] = await Promise.all([listCompanies(), listNiches(), listApiKeys()]);
  } catch (err) {
    dbOk = false;
    console.error("[developers]", err);
  }

  const demoCompany = companies[0]?.company;
  const igaming = niches.find((n) => n.slug === "igaming") ?? niches[0];
  const demoCompanyId = demoCompany?.id ?? "<company_id>";
  const nicheId = igaming?.id ?? "<niche_id>";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-3 text-[22px] font-bold tracking-tight">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300">
            <Code2 className="h-4 w-4" aria-hidden />
          </span>
          API para desenvolvedores
        </h1>
        <p className="mt-1 max-w-2xl text-[13px] text-zinc-400">
          Documentação da API REST do CRM e gestão das chaves usadas por integrações de terceiros
          (Zapier, Make, sistemas externos). Os provedores de envio/IA ficam no catálogo em{" "}
          <a className="text-sky-300 underline" href="/integrations">Integrações</a>.
        </p>
      </div>

      {!dbOk && <DbErrorPanel />}

      <DeveloperKeys
        initialKeys={keys}
        companies={companies.map((c) => ({ id: c.company.id, name: c.company.name }))}
        canManage={canManageKeys && dbOk}
        forcedCompanyId={scope.companyId ?? null}
      />

      <section className="card-panel p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Plug2 className="h-4 w-4 text-blue-300" aria-hidden /> Autenticação (API Key)
        </h3>
        <p className="mt-2 text-sm text-zinc-300">
          Envie a chave gerada acima (ou uma declarada em <span className="font-mono">CRM_API_KEYS</span> no
          servidor) em <span className="font-mono">Authorization: Bearer &lt;chave&gt;</span> ou{" "}
          <span className="font-mono">X-API-Key: &lt;chave&gt;</span>. Chaves do painel ficam na tabela{" "}
          <span className="font-mono">crm_multi.api_keys</span> (hash SHA-256, opcionalmente restritas a uma empresa).
        </p>
        <CodeBlock>{`CRM_API_KEYS=uma-chave-longa-e-aleatoria,outra-chave
# opcional: restringir a integracao a uma empresa
INTEGRATION_COMPANY_ID=${demoCompanyId}`}</CodeBlock>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Zap className="h-4 w-4 text-blue-300" aria-hidden /> Criar/atualizar lead iGaming (curl)
        </h3>
        <p className="mt-2 text-sm text-zinc-300">
          O <span className="font-mono">POST /api/v1/leads</span> faz <strong>upsert</strong>: se já existir lead
          nesta empresa com o mesmo CPF, e-mail ou documento, ele é atualizado (201 criado · 200 atualizado ·
          campo <span className="font-mono">action</span> na resposta). Dados de iGaming vão em{" "}
          <span className="font-mono">metadata</span>.
        </p>
        <CodeBlock>{`curl -X POST http://localhost/api/v1/leads \\
  -H "Authorization: Bearer $CRM_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "company_id": "${demoCompanyId}",
    "niche_id": "${nicheId}",
    "name": "Ana Beatriz Souza",
    "cpf": "52998224725",
    "email": "ana.souza@example.com",
    "phone": "+5511999990001",
    "status": "primeiro_deposito",
    "source": "api:plataforma-igaming",
    "score": 82,
    "metadata": {
      "player_id": "P-1001",
      "afiliado": "AFF-STARTZ",
      "primeiro_deposito": true,
      "vip_tier": "silver",
      "utm_source": "google",
      "utm_medium": "cpc",
      "utm_campaign": "cassino-sp"
    }
  }'`}</CodeBlock>
        <p className="mt-3 text-sm text-zinc-300">
          IDs reais deste ambiente — empresa: <span className="font-mono text-xs break-all">{demoCompany?.name ?? "—"} ({demoCompanyId})</span>;
          nicho iGaming: <span className="font-mono text-xs break-all">{igaming?.name ?? "—"} ({nicheId})</span>.
          Consulte <span className="font-mono">GET /api/v1/companies</span> e <span className="font-mono">GET /api/v1/niches</span> para os valores atuais.
        </p>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <ListFilter className="h-4 w-4 text-blue-300" aria-hidden /> Listar leads
        </h3>
        <CodeBlock>{`curl "http://localhost/api/v1/leads?status=primeiro_deposito&limit=50&page=1" \\
  -H "Authorization: Bearer $CRM_API_KEY"`}</CodeBlock>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Layers className="h-4 w-4 text-blue-300" aria-hidden /> Lote (batch)
        </h3>
        <CodeBlock>{`curl -X POST http://localhost/api/v1/leads/batch \\
  -H "Authorization: Bearer $CRM_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "leads": [ { "...": "lead 1" }, { "...": "lead 2" } ] }'`}</CodeBlock>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Zap className="h-4 w-4 text-blue-300" aria-hidden /> Campanhas multicanal (SMS · WhatsApp · e-mail · Telegram)
        </h3>
        <p className="mt-2 text-sm text-zinc-300">
          Crie pela tela <strong>Campanhas</strong> ou pela API. Cada canal tem sua mensagem
          (<span className="font-mono">templates</span>) com variáveis <span className="font-mono">{"{{nome}}"}</span>,{" "}
          <span className="font-mono">{"{{primeiro_nome}}"}</span>, <span className="font-mono">{"{{empresa}}"}</span>,{" "}
          <span className="font-mono">{"{{player_id}}"}</span> (metadata do lead) etc. A audiência sai dos leads
          (empresa/nicho/etapa/origem/busca/score). O provedor de cada canal é o conectado para a empresa
          no catálogo em <a className="text-sky-300 underline" href="/integrations">Integrações</a> (ou, em legado, o
          configurado no <span className="font-mono">.env</span> do servidor: SMTP/Resend/SES, Meta, Twilio/Brevo/Pushfy,
          Telegram Bot). Sem provedor conectado, a entrega é registrada como <strong>simulada</strong>.
        </p>
        <CodeBlock>{`# 1) Criar campanha (WhatsApp + e-mail) agendada
curl -X POST http://localhost/api/v1/campaigns \\
  -H "Authorization: Bearer $CRM_API_KEY" -H "Content-Type: application/json" \\
  -d '{
    "company_id": "${demoCompanyId}", "niche_id": "${nicheId}",
    "name": "Bonus boas-vindas - novos jogadores",
    "channels": ["whatsapp", "email"],
    "templates": {
      "whatsapp": { "body": "Ola {{primeiro_nome}}! Seu bonus chegou: {{empresa}}" },
      "email": { "subject": "Seu bonus chegou, {{primeiro_nome}}", "body": "Ola {{nome}}, confira sua oferta." }
    },
    "audience": { "status": "novo", "min_score": 20 },
    "scheduled_at": "2026-12-08T14:00:00-03:00"
  }'

# 2) Enviar lote agora (retomavel ate remaining=0) / ver entregas
curl -X POST http://localhost/api/v1/campaigns/<campaign_id>/send \\
  -H "Authorization: Bearer $CRM_API_KEY" -H "Content-Type: application/json" -d '{ "limit": 200 }'
curl "http://localhost/api/v1/campaigns/<campaign_id>/deliveries?status=failed" -H "Authorization: Bearer $CRM_API_KEY"

# 3) Cron (a cada minuto): agendadas vencidas + lotes pendentes
curl -X POST http://localhost/api/v1/campaigns/dispatch \\
  -H "Authorization: Bearer $CRM_API_KEY" -H "Content-Type: application/json" -d '{ "limit": 100 }'`}</CodeBlock>
        <p className="mt-3 text-sm text-zinc-300">
          Ciclo de vida: <span className="font-mono text-xs">draft → scheduled/sending → paused → completed/failed/cancelled</span>.
          Ações: <span className="font-mono text-xs">/send · /pause · /resume · /cancel · /retry · /schedule</span>.
          No Telegram, o lead precisa de <span className="font-mono text-xs">metadata.telegram_chat_id</span>.
        </p>
      </section>

      <section className="card-panel overflow-hidden">
        <h3 className="flex items-center gap-2 px-5 pt-5 text-base font-bold">
          <ListChecks className="h-4 w-4 text-blue-300" aria-hidden /> Endpoints
        </h3>
        <p className="px-5 pb-3 text-sm text-zinc-400">Respostas padronizadas: <span className="font-mono">{"{ success: true, data }"}</span> ou <span className="font-mono">{"{ success: false, error: { code, message, details } }"}</span>.</p>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="border-y border-white/[0.07] bg-white/[0.04] text-left text-[11px] tracking-wide text-zinc-400 uppercase">
                <th className="px-5 py-2.5 font-semibold">Método</th>
                <th className="px-5 py-2.5 font-semibold">Rota</th>
                <th className="px-5 py-2.5 font-semibold">Descrição</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {endpoints.map(([method, route, desc]) => (
                <tr key={route} className="transition hover:bg-white/[0.04]">
                  <td className="px-5 py-2.5 font-mono text-xs font-bold whitespace-nowrap">{method}</td>
                  <td className="px-5 py-2.5 font-mono text-xs break-all">{route}</td>
                  <td className="px-5 py-2.5 text-zinc-300">{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Code2 className="h-4 w-4 text-blue-300" aria-hidden /> Exemplo em Node.js (fetch)
        </h3>
        <CodeBlock>{`const res = await fetch("http://localhost/api/v1/leads", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.CRM_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    company_id: "${demoCompanyId}",
    niche_id: "${nicheId}",
    name: "Carlos Eduardo Lima",
    email: "carlos.lima@example.com",
    cpf: "11144477735",
    source: "webhook:afiliado",
    metadata: { player_id: "P-1002", afiliado: "AFF-STARTZ", primeiro_deposito: false },
  }),
});
const body = await res.json();
console.log(res.status, body.data.action); // 201 created | 200 updated`}</CodeBlock>
      </section>
    </div>
  );
}
