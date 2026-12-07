import { Alert, AlertContent, AlertDescription, AlertIndicator, AlertTitle } from "@heroui/react/alert";

export function DbErrorPanel() {
  return (
    <div className="mx-auto max-w-2xl py-10">
      <Alert status="danger">
        <AlertIndicator />
        <AlertContent>
          <AlertTitle>Não foi possível conectar ao banco de dados</AlertTitle>
          <AlertDescription>
            Verifique a variável <code className="font-mono">DATABASE_URL</code> e se a migration do
            schema <code className="font-mono">crm_multi</code> já foi aplicada:
          </AlertDescription>
        </AlertContent>
      </Alert>
      <pre className="scroll-thin mt-4 overflow-x-auto rounded-2xl border border-zinc-800 bg-[#04060b] p-4 text-xs text-zinc-100">
{`# 1) Configure o ambiente (copie .env.example -> .env.local)
DATABASE_URL=postgresql://adminapi:SENHA@149.56.78.74:5432/api
CRM_API_KEYS=sua-chave-longa

# 2) Crie schema + tabelas + seed
npm run db:migrate

# 3) Suba a aplicacao
npm run dev   # ou: docker compose up -d --build  (porta 80)`}
      </pre>
    </div>
  );
}
