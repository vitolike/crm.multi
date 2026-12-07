/**
 * Regra incremental do design system de inputs:
 * - inputs nativos (<input>/<select>/<textarea>, exceto type="hidden") so sao
 *   permitidos em src/components/form-fields.tsx (o proprio design system);
 * - arquivos legados tem uma BASELINE (contagem maxima atual): podem diminuir,
 *   nunca aumentar. Arquivo novo com input nativo = falha.
 * Uso: npm run check:inputs
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// Contagem de inputs nativos por arquivo na data desta regra (somente teto).
const BASELINE = {
  "app/admin/apps/page.tsx": 3,
  "app/campaigns/page.tsx": 5,
  "app/campaigns/[id]/page.tsx": 2,
  "app/companies/page.tsx": 1,
  "app/integrations/[provider]/page.tsx": 1,
  // Pílulas de filtro legadas (busca usa DebouncedSearchInput do design system).
  "app/leads/page.tsx": 7,
  "app/leads/[id]/page.tsx": 6,
  "app/niches/page.tsx": 1,
  "app/settings/users/page.tsx": 7,
  "components/admin-app-create-form.tsx": 6,
  "components/admin-app-form.tsx": 7,
  "components/admin-app-icon-field.tsx": 2,
  "components/campaign-action-forms.tsx": 3,
  "components/campaign-form.tsx": 14,
  "components/company-form.tsx": 5,
  "components/import-form.tsx": 5,
  "components/integrations-catalog.tsx": 2,
  "components/lead-form.tsx": 9,
  "components/login-form.tsx": 1,
  "components/niche-form.tsx": 17,
  "components/pipeline-board.tsx": 1,
  "components/provider-wizard.tsx": 2,
  "components/status-form.tsx": 2,
  "components/topbar.tsx": 3,
  "components/user-form.tsx": 3,
};

const EXEMPT = new Set(["components/form-fields.tsx"]);
const root = join(import.meta.dirname, "..");
const src = join(root, "src");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (/\.tsx$/.test(entry.name)) out.push(path);
  }
  return out;
}

let failures = 0;
for (const file of walk(src)) {
  const rel = relative(src, file).replace(/\\/g, "/");
  if (EXEMPT.has(rel)) continue;
  const text = readFileSync(file, "utf8");
  const tags = text.match(/<(input|select|textarea)\b[^>]*>/gs) ?? [];
  const visible = tags.filter((t) => !/type\s*=\s*["']hidden["']/.test(t));
  if (visible.length === 0) continue;
  const baseline = BASELINE[rel];
  if (baseline === undefined) {
    console.error(`✗ ${rel}: ${visible.length} input(s) nativo(s) fora do design system. Use src/components/form-fields.tsx.`);
    failures++;
  } else if (visible.length > baseline) {
    console.error(`✗ ${rel}: ${visible.length} inputs nativos (baseline ${baseline}). Novos campos devem usar src/components/form-fields.tsx.`);
    failures++;
  }
}

if (failures > 0) {
  console.error(`\ncheck:inputs falhou com ${failures} arquivo(s).`);
  process.exit(1);
}
console.log("check:inputs OK — nenhum input nativo novo fora de form-fields.tsx.");
