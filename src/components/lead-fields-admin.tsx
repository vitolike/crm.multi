"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, GripVertical, Pencil, Plus } from "lucide-react";
import {
  createLeadFieldAction,
  deactivateLeadFieldAction,
  deleteLeadFieldAction,
  reorderLeadFieldsAction,
  saveWebhookMappingAction,
  updateLeadFieldAction,
} from "@/app/lead-field-actions";
import type { FormState } from "@/lib/form-state";
import {
  CheckboxInput,
  DynamicFieldInput,
  NumberInput,
  PasswordInput,
  SelectInput,
  TextInput,
  TextareaInput,
} from "@/components/form-fields";
import type { CustomField, FieldValidationRules } from "@/db/schema";

export interface AdminFieldRow {
  id: string;
  key: string;
  label: string;
  type: string;
  required: boolean;
  unique: boolean;
  defaultValue: string | null;
  options: (string | { value: string; label: string })[];
  validationRules: FieldValidationRules;
  order: number;
  isActive: boolean;
  isSystem: boolean;
  showInList: boolean;
  filterable: boolean;
  hasData: boolean;
}

export interface WebhookMappingRow {
  id: string;
  provider: string;
  companyName: string;
  nicheName: string;
  isActive: boolean;
  createdAt: string;
}

const FIELD_TYPES = [
  "text",
  "email",
  "phone",
  "number",
  "date",
  "select",
  "multiselect",
  "checkbox",
  "textarea",
  "url",
] as const;

const initialState: FormState = {};

interface FormValues {
  key: string;
  label: string;
  type: string;
  required: boolean;
  unique: boolean;
  show_in_list: boolean;
  filterable: boolean;
  default_value: string;
  options_text: string;
  rule_min: string;
  rule_max: string;
  rule_min_length: string;
  rule_max_length: string;
  rule_regex: string;
  rule_mask: string;
}

function emptyForm(): FormValues {
  return {
    key: "",
    label: "",
    type: "text",
    required: false,
    unique: false,
    show_in_list: false,
    filterable: false,
    default_value: "",
    options_text: "",
    rule_min: "",
    rule_max: "",
    rule_min_length: "",
    rule_max_length: "",
    rule_regex: "",
    rule_mask: "",
  };
}

function formFromRow(row: AdminFieldRow): FormValues {
  const r = row.validationRules ?? {};
  const optionsText = row.options.every((o) => typeof o === "string")
    ? (row.options as string[]).join("\n")
    : JSON.stringify(row.options, null, 2);
  return {
    key: row.key,
    label: row.label,
    type: row.type,
    required: row.required,
    unique: row.unique,
    show_in_list: row.showInList,
    filterable: row.filterable,
    default_value: row.defaultValue ?? "",
    options_text: optionsText,
    rule_min: r.min !== undefined ? String(r.min) : "",
    rule_max: r.max !== undefined ? String(r.max) : "",
    rule_min_length: r.min_length !== undefined ? String(r.min_length) : "",
    rule_max_length: r.max_length !== undefined ? String(r.max_length) : "",
    rule_regex: r.regex ?? "",
    rule_mask: r.mask ?? "",
  };
}

export function LeadFieldsAdmin({
  niches,
  companies,
  nicheId,
  companyId,
  fields,
  previewDefs,
}: {
  niches: { id: string; name: string }[];
  companies: { id: string; name: string }[];
  nicheId: string;
  /** null = escopo global do nicho (todas as empresas). */
  companyId: string | null;
  fields: AdminFieldRow[];
  previewDefs: CustomField[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<AdminFieldRow[]>(fields);
  const [editing, setEditing] = useState<AdminFieldRow | null>(null);
  const [values, setValues] = useState<FormValues>(emptyForm);
  const [dragId, setDragId] = useState<string | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);

  const [createState, createAction, createPending] = useActionState(createLeadFieldAction, initialState);
  const [updateState, updateAction, updatePending] = useActionState(updateLeadFieldAction, initialState);
  const pending = createPending || updatePending;
  const formError = editing ? updateState.error : createState.error;

  useEffect(() => {
    setRows(fields);
  }, [fields]);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  async function persistOrder(next: AdminFieldRow[]) {
    setRows(next);
    setReorderError(null);
    const result = await reorderLeadFieldsAction(next.map((r) => r.id));
    if (!result.ok) {
      setReorderError(result.error ?? "Erro ao reordenar.");
      setRows(fields);
      return;
    }
    router.refresh();
  }

  function move(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    void persistOrder(next);
  }

  return (
    <div className="space-y-5">
      {/* Lista + reordenacao */}
      <section className="card-panel p-5" aria-label="Campos do nicho">
        <h2 className="text-base font-bold">Campos do lead — {niches.find((n) => n.id === nicheId)?.name ?? "nicho"}</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Arraste ou use as setas para reordenar. Desativar esconde o campo dos formulários (dados preservados);
          excluir só é possível sem dados.
        </p>
        {reorderError ? (
          <p role="alert" className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-sm text-red-200">{reorderError}</p>
        ) : null}
        {rows.length === 0 ? (
          <p className="mt-4 text-sm text-zinc-400">Nenhum campo neste escopo. Crie o primeiro no formulário abaixo.</p>
        ) : (
          <ol className="mt-4 space-y-2">
            {rows.map((row, i) => (
              <li
                key={row.id}
                draggable={!row.isSystem}
                onDragStart={() => setDragId(row.id)}
                onDragEnd={() => {
                  setDragId(null);
                  void persistOrder(rows);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!dragId || dragId === row.id) return;
                  const from = rows.findIndex((r) => r.id === dragId);
                  if (from < 0) return;
                  const next = [...rows];
                  const [item] = next.splice(from, 1);
                  next.splice(i, 0, item);
                  setRows(next);
                }}
                className={`flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 ${row.isActive ? "" : "opacity-60"}`}
              >
                <span className="cursor-grab text-zinc-500" aria-hidden="true"><GripVertical className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-zinc-50">
                    {row.label}{" "}
                    <span className="font-mono text-xs text-zinc-500">({row.key})</span>
                  </span>
                  <span className="block text-xs text-zinc-500">
                    {row.type}
                    {row.required ? " · obrigatório" : ""}
                    {row.unique ? " · único" : ""}
                    {row.showInList ? " · na lista" : ""}
                    {row.filterable ? " · filtrável" : ""}
                    {row.isSystem ? " · nativo do sistema" : ""}
                    {!row.isActive ? " · desativado" : ""}
                    {row.hasData ? " · com dados" : ""}
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <button type="button" className="btn-ghost-native h-8 px-2" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Mover ${row.label} para cima`}>
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button type="button" className="btn-ghost-native h-8 px-2" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Mover ${row.label} para baixo`}>
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  {!row.isSystem ? (
                    <button
                      type="button"
                      className="btn-ghost-native h-8 px-2.5 text-xs"
                      onClick={() => {
                        setEditing(row);
                        setValues(formFromRow(row));
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
                    </button>
                  ) : null}
                  {!row.isSystem && row.isActive ? (
                    <form action={deactivateLeadFieldAction}>
                      <input type="hidden" name="field_id" value={row.id} />
                      <button type="submit" className="btn-ghost-native h-8 px-2.5 text-xs">Desativar</button>
                    </form>
                  ) : null}
                  {!row.isSystem ? (
                    <form
                      action={deleteLeadFieldAction}
                      onSubmit={(e) => {
                        if (row.hasData || !window.confirm(`Excluir o campo "${row.label}"? Isso só funciona sem dados.`)) e.preventDefault();
                      }}
                    >
                      <input type="hidden" name="field_id" value={row.id} />
                      <button type="submit" className="btn-danger-native h-8 px-2.5 text-xs" disabled={row.hasData} title={row.hasData ? "Com dados: desative em vez de excluir" : undefined}>
                        Excluir
                      </button>
                    </form>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Criar / editar */}
        <section className="card-panel p-5" aria-label={editing ? "Editar campo" : "Novo campo"}>
          <h2 className="text-base font-bold">{editing ? `Editar: ${editing.label}` : "Novo campo"}</h2>
          {formError ? (
            <p role="alert" className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-sm text-red-200">{formError}</p>
          ) : null}
          <form
            action={editing ? updateAction : createAction}
            className="mt-4 space-y-4"
            onSubmit={(e) => {
              if (editing && values.type !== editing.type) {
                if (!window.confirm(`Mudar o tipo de "${editing.type}" para "${values.type}" pode invalidar valores ja cadastrados. Continuar?`)) e.preventDefault();
              }
            }}
          >
            {editing ? <input type="hidden" name="field_id" value={editing.id} /> : null}
            {!editing ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectInput id="lf-niche" name="niche_id" label="Nicho" required defaultValue={nicheId} options={niches.map((n) => ({ value: n.id, label: n.name }))} />
                <SelectInput
                  id="lf-company"
                  name="company_id"
                  label="Empresa (vazio = global)"
                  defaultValue={companyId ?? ""}
                  options={[{ value: "", label: "Todas as empresas do nicho" }, ...companies.map((c) => ({ value: c.id, label: c.name }))]}
                />
              </div>
            ) : (
              <p className="text-xs text-zinc-500">Escopo (nicho/empresa) não muda na edição — cria-se um novo campo para outro escopo.</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput id="lf-label" name="label" label="Rotulo" required value={values.label} onChange={(e) => set("label", e.target.value)} placeholder="Player ID" />
              <TextInput
                id="lf-key"
                name="key"
                label="Chave (slug)"
                value={values.key}
                onChange={(e) => set("key", e.target.value)}
                helpText="Vazio = gera do rotulo. Mudar a chave orfa os valores antigos."
                placeholder="player_id"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectInput
                id="lf-type"
                name="type"
                label="Tipo"
                required
                value={values.type}
                onChange={(e) => set("type", e.target.value)}
                options={FIELD_TYPES.map((t) => ({ value: t, label: t }))}
              />
              <TextInput id="lf-default" name="default_value" label="Valor padrao" value={values.default_value} onChange={(e) => set("default_value", e.target.value)} />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <CheckboxInput id="lf-required" name="required" label="Obrigatorio" checked={values.required} onChange={(e) => set("required", e.target.checked)} />
              <CheckboxInput id="lf-unique" name="unique" label="Unico por empresa" checked={values.unique} onChange={(e) => set("unique", e.target.checked)} />
              <CheckboxInput id="lf-show" name="show_in_list" label="Mostrar na lista de leads" checked={values.show_in_list} onChange={(e) => set("show_in_list", e.target.checked)} />
              <CheckboxInput id="lf-filterable" name="filterable" label="Filtrável na lista" checked={values.filterable} onChange={(e) => set("filterable", e.target.checked)} />
            </div>
            <TextareaInput
              id="lf-options"
              name="options_text"
              label="Opcoes (select/multiselect)"
              rows={3}
              value={values.options_text}
              onChange={(e) => set("options_text", e.target.value)}
              helpText="Uma opcao por linha, ou um JSON ([{value,label}])."
              placeholder={"bronze\nsilver\ngold"}
            />
            <fieldset>
              <legend className="field-label">Validacao</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberInput id="lf-min" name="rule_min" label="Minimo (numero)" value={values.rule_min} onChange={(e) => set("rule_min", e.target.value)} />
                <NumberInput id="lf-max" name="rule_max" label="Maximo (numero)" value={values.rule_max} onChange={(e) => set("rule_max", e.target.value)} />
                <TextInput id="lf-mask" name="rule_mask" label="Mascara" value={values.rule_mask} onChange={(e) => set("rule_mask", e.target.value)} placeholder="000.000" />
                <NumberInput id="lf-minlen" name="rule_min_length" label="Min. caracteres" value={values.rule_min_length} onChange={(e) => set("rule_min_length", e.target.value)} />
                <NumberInput id="lf-maxlen" name="rule_max_length" label="Max. caracteres" value={values.rule_max_length} onChange={(e) => set("rule_max_length", e.target.value)} />
                <TextInput id="lf-regex" name="rule_regex" label="Regex" value={values.rule_regex} onChange={(e) => set("rule_regex", e.target.value)} placeholder="^[A-Z].*" />
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-primary-native" disabled={pending}>
                {pending ? "Salvando…" : editing ? "Salvar alterações" : <><Plus className="h-4 w-4" aria-hidden /> Criar campo</>}
              </button>
              {editing ? (
                <button
                  type="button"
                  className="btn-ghost-native"
                  onClick={() => {
                    setEditing(null);
                    setValues(emptyForm());
                  }}
                >
                  Cancelar edição
                </button>
              ) : null}
            </div>
          </form>
        </section>

        {/* Preview */}
        <section className="card-panel p-5" aria-label="Previa do formulario">
          <h2 className="text-base font-bold">Prévia do formulário</h2>
          <p className="mt-1 text-sm text-zinc-400">Assim os campos ativos aparecem no cadastro do lead (somente leitura aqui).</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {previewDefs.length === 0 ? (
              <p className="text-sm text-zinc-500">Nenhum campo ativo neste escopo.</p>
            ) : (
              previewDefs.map((def) => <DynamicFieldInput key={def.key} field={def} disabled />)
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

const WEBHOOK_EXAMPLE = JSON.stringify(
  {
    name: "first_name",
    email: "email",
    tel: "phone",
    phone: "phone",
    "metadata:tags": "tags",
    "custom:player_id": "customFields.player_id",
  },
  null,
  2,
);

export function WebhookMappingForm({
  niches,
  companies,
  mappings,
}: {
  niches: { id: string; name: string }[];
  companies: { id: string; name: string }[];
  mappings: WebhookMappingRow[];
}) {
  const [state, formAction, pending] = useActionState(saveWebhookMappingAction, initialState);
  const [providerPreset, setProviderPreset] = useState("manychat");
  const isCustom = providerPreset === "custom";

  return (
    <section className="card-panel p-5" aria-label="Webhooks de entrada">
      <h2 className="text-base font-bold">Webhooks de entrada (ManyChat, Zapier, Make…)</h2>
      <p className="mt-1 text-sm text-zinc-400">
        O segredo identifica empresa+nicho: cadastre o mesmo valor no provedor (<span className="font-mono">x-webhook-secret</span>).
        O mapeamento é caminho JSON → campo (<span className="font-mono">custom:&lt;chave&gt;</span> para campos dinâmicos).
      </p>
      {state.error ? (
        <p role="alert" className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-sm text-red-200">{state.error}</p>
      ) : null}
      <form action={formAction} className="mt-4 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {isCustom ? (
            <TextInput id="wh-provider" name="provider" label="Provedor" required placeholder="meu-provedor" />
          ) : (
            <SelectInput
              id="wh-provider-preset"
              name="provider"
              label="Provedor"
              required
              value={providerPreset}
              onChange={(e) => setProviderPreset(e.target.value)}
              options={[
                { value: "manychat", label: "ManyChat" },
                { value: "zapier", label: "Zapier" },
                { value: "make", label: "Make (Integromat)" },
                { value: "typeform", label: "Typeform" },
                { value: "google-forms", label: "Google Forms" },
                { value: "custom", label: "Outro (personalizado)" },
              ]}
            />
          )}
          <PasswordInput
            id="wh-secret"
            name="secret"
            label="Segredo do webhook"
            helpText="Em branco ao editar = mantém o atual."
            placeholder="segredo compartilhado com o provedor"
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput id="wh-company" name="company_id" label="Empresa" required options={companies.map((c) => ({ value: c.id, label: c.name }))} />
          <SelectInput id="wh-niche" name="niche_id" label="Nicho" required options={niches.map((n) => ({ value: n.id, label: n.name }))} />
        </div>
        <TextareaInput
          id="wh-mapping"
          name="mapping_json"
          label="Mapeamento JSON (campo → caminho no payload)"
          rows={5}
          className="font-mono text-xs"
          defaultValue={WEBHOOK_EXAMPLE}
          helpText="first_name+last_name viram o nome quando não há name mapeado."
        />
        <button type="submit" className="btn-primary-native" disabled={pending}>
          {pending ? "Salvando…" : "Salvar mapeamento"}
        </button>
      </form>

      {mappings.length > 0 ? (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs text-zinc-500 uppercase">
                <th className="py-2 pr-3 font-semibold">Provedor</th>
                <th className="py-2 pr-3 font-semibold">Empresa</th>
                <th className="py-2 pr-3 font-semibold">Nicho</th>
                <th className="py-2 pr-3 font-semibold">Status</th>
                <th className="py-2 font-semibold">Criado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {mappings.map((m) => (
                <tr key={m.id} className="text-zinc-300">
                  <td className="py-2 pr-3 font-mono text-xs">{m.provider}</td>
                  <td className="py-2 pr-3">{m.companyName}</td>
                  <td className="py-2 pr-3">{m.nicheName}</td>
                  <td className="py-2 pr-3">{m.isActive ? "ativo" : "inativo"}</td>
                  <td className="py-2">{m.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="mt-3 text-xs text-zinc-500">
        Endpoint: <span className="font-mono">POST /api/v1/leads/webhook/{"{provider}"}</span> — falhas ficam na fila de
        entregas (DLQ) e são reprocessadas por <span className="font-mono">POST /api/v1/leads/webhook/{"{provider}"}/dispatch</span>.
      </p>
    </section>
  );
}
