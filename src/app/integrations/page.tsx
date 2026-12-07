import { Code2, KeyRound, Layers, ListChecks, ListFilter, Plug2, Zap } from "lucide-react";
import { DbErrorPanel } from "@/components/db-error";
import { listCompanies, listNiches } from "@/lib/services";

export const dynamic = "force-dynamic";

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="scroll-thin mt-3 overflow-x-auto rounded-2xl border border-zinc-800 bg-[#070a08] p-4 text-xs leading-relaxed text-zinc-100">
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
];

export default async function IntegrationsPage() {
  let companies: Awaited<ReturnType<typeof listCompanies>> = [];
  let niches: Awaited<ReturnType<typeof listNiches>> = [];
  try {
    [companies, niches] = await Promise.all([listCompanies(), listNiches()]);
  } catch (err) {
    console.error("[integrations]", err);
    return <DbErrorPanel />;
  }

  const demoCompany = companies[0]?.company;
  const igaming = niches.find((n) => n.slug === "igaming") ?? niches[0];
  const companyId = demoCompany?.id ?? "<company_id>";
  const nicheId = igaming?.id ?? "<niche_id>";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
            <Plug2 className="h-5 w-5" aria-hidden />
          </span>
          Integrações / API
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          API REST para ingestão de leads e eventos (webhooks, landing pages, plataforma iGaming, afiliados).
        </p>
      </div>

      <section className="card-panel p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <KeyRound className="h-4 w-4 text-amber-300" aria-hidden /> Autenticação (API Key)
        </h2>
        <p className="mt-2 text-sm text-zinc-300">
          Envie a chave em <span className="font-mono">Authorization: Bearer &lt;chave&gt;</span> ou{" "}
          <span className="font-mono">X-API-Key: &lt;chave&gt;</span>. Chaves são declaradas na variável{" "}
          <span className="font-mono">CRM_API_KEYS</span> (separadas por vírgula) ou gravadas na tabela{" "}
          <span className="font-mono">crm_multi.api_keys</span> (hash SHA-256, opcionalmente restritas a uma empresa).
        </p>
        <CodeBlock>{`CRM_API_KEYS=uma-chave-longa-e-aleatoria,outra-chave
# opcional: restringir a integracao a uma empresa
INTEGRATION_COMPANY_ID=${companyId}`}</CodeBlock>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <Zap className="h-4 w-4 text-amber-300" aria-hidden /> Criar/atualizar lead iGaming (curl)
        </h2>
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
    "company_id": "${companyId}",
    "niche_id": "${nicheId}",
    "name": "Ana Beatriz Souza",
    "cpf": "11111111111",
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
          IDs reais deste ambiente — empresa: <span className="font-mono text-xs break-all">{demoCompany?.name ?? "—"} ({companyId})</span>;
          nicho iGaming: <span className="font-mono text-xs break-all">{igaming?.name ?? "—"} ({nicheId})</span>.
          Consulte <span className="font-mono">GET /api/v1/companies</span> e <span className="font-mono">GET /api/v1/niches</span> para os valores atuais.
        </p>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <ListFilter className="h-4 w-4 text-amber-300" aria-hidden /> Listar leads
        </h2>
        <CodeBlock>{`curl "http://localhost/api/v1/leads?status=primeiro_deposito&limit=50&page=1" \\
  -H "Authorization: Bearer $CRM_API_KEY"`}</CodeBlock>
      </section>

      <section className="card-panel p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <Layers className="h-4 w-4 text-amber-300" aria-hidden /> Lote (batch)
        </h2>
        <CodeBlock>{`curl -X POST http://localhost/api/v1/leads/batch \\
  -H "Authorization: Bearer $CRM_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "leads": [ { "...": "lead 1" }, { "...": "lead 2" } ] }'`}</CodeBlock>
      </section>

      <section className="card-panel overflow-hidden">
        <h2 className="flex items-center gap-2 px-5 pt-5 text-base font-bold">
          <ListChecks className="h-4 w-4 text-amber-300" aria-hidden /> Endpoints
        </h2>
        <p className="px-5 pb-3 text-sm text-zinc-400">Respostas padronizadas: <span className="font-mono">{"{ success: true, data }"}</span> ou <span className="font-mono">{"{ success: false, error: { code, message, details } }"}</span>.</p>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="border-y border-zinc-800 bg-zinc-800/50 text-left text-xs tracking-wide text-zinc-400 uppercase">
                <th className="px-5 py-2.5 font-semibold">Método</th>
                <th className="px-5 py-2.5 font-semibold">Rota</th>
                <th className="px-5 py-2.5 font-semibold">Descrição</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {endpoints.map(([method, route, desc]) => (
                <tr key={route} className="hover:bg-zinc-800/70">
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
        <h2 className="flex items-center gap-2 text-base font-bold">
          <Code2 className="h-4 w-4 text-amber-300" aria-hidden /> Exemplo em Node.js (fetch)
        </h2>
        <CodeBlock>{`const res = await fetch("http://localhost/api/v1/leads", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.CRM_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    company_id: "${companyId}",
    niche_id: "${nicheId}",
    name: "Carlos Eduardo Lima",
    email: "carlos.lima@example.com",
    cpf: "22222222222",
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
