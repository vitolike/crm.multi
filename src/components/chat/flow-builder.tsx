"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Save, Sparkles, Trash2 } from "lucide-react";
import { FlowCanvas3D, type FlowLink } from "./flow-canvas-3d";
import type { FlowDefinition, FlowNode } from "@/db/schema";
import { chatGet, chatPatch, chatPost, type ApiFlow } from "@/lib/chat/client";
import { ErrorBanner, Loading } from "./ui-bits";

interface BuilderProps {
  companyId: string;
  flowId: string | null;
  initial?: ApiFlow | null;
}

const NODE_DEFS: Array<{ type: string; label: string; color: string; defaults: Partial<FlowNode> }> = [
  { type: "message", label: "Mensagem", color: "#2563eb", defaults: { text: "Nova mensagem", next_node: null } },
  { type: "user_input", label: "Pergunta (User Input)", color: "#7c3aed", defaults: { field: "email", question: "Qual é o seu e-mail?", validation: "email", max_retries: 3, next_node: null, fallback_node: null, success_message: "Obrigado!" } },
  { type: "condition", label: "Condição", color: "#d97706", defaults: { branches: [{ field: "intent", operator: "equals", value: "Orçamento", next_node: "" }], default_node: null } },
  { type: "ai_step", label: "Passo de IA", color: "#db2777", defaults: { prompt: "Você é um atendente simpático e objetivo. Responda e colete os dados combinados.", use_knowledge: true, capture_fields: [], next_node: null } },
  { type: "set_field", label: "Definir campo", color: "#0891b2", defaults: { field: "intent", value: "", next_node: null } },
  { type: "add_tag", label: "Aplicar tag", color: "#059669", defaults: { tag: "lead-quente", next_node: null } },
  { type: "remove_tag", label: "Remover tag", color: "#65a30d", defaults: { tag: "", next_node: null } },
  { type: "webhook", label: "Webhook / Ação", color: "#475569", defaults: { url: "", method: "POST", next_node: null } },
  { type: "delay", label: "Aguardar (Delay)", color: "#9333ea", defaults: { delay_seconds: 3600, next_node: null } },
  { type: "goto", label: "Ir para nó", color: "#0284c7", defaults: { node_id: "", next_node: null } },
  { type: "end", label: "Fim", color: "#dc2626", defaults: { text: "Obrigado pela conversa!" } },
];

const TYPE_COLORS: Record<string, string> = Object.fromEntries(NODE_DEFS.map((d) => [d.type, d.color]));
const TYPE_LABELS: Record<string, string> = Object.fromEntries(NODE_DEFS.map((d) => [d.type, d.label]));

function nodeSummary(node: FlowNode): string {
  if (node.title) return node.title;
  switch (node.type) {
    case "message":
      return (node.text || "").slice(0, 44) || "Mensagem";
    case "user_input":
      return `${node.question || node.field || "Pergunta"}`.slice(0, 44);
    case "condition":
      return `${node.branches?.length ?? 0} ramificação(ões)`;
    case "set_field":
      return `${node.field} = ${String(node.value ?? "")}`.slice(0, 44);
    case "add_tag":
      return `+ ${node.tag || ""}`;
    case "remove_tag":
      return `− ${node.tag || ""}`;
    case "webhook":
      return (node.url || "sem URL").slice(0, 44);
    case "delay":
      return `aguarda ${node.delay_seconds ?? 0}s`;
    case "ai_step":
      return (node.prompt || "IA").slice(0, 44);
    case "goto":
      return `→ ${node.node_id || node.flow_id || "nó"}`;
    case "end":
      return (node.text || "Fim").slice(0, 44);
    default:
      return node.type;
  }
}

function defaultDefinition(): FlowDefinition {
  return {
    start_node: "welcome",
    nodes: {
      welcome: {
        type: "message",
        text: "Olá! 👋 Em que posso ajudar você hoje?",
        quick_replies: ["Quero um orçamento", "Falar com vendas"],
        next_node: "ask_name",
        position: { x: 80, y: 80 },
      },
      ask_name: {
        type: "user_input",
        title: "Perguntar nome",
        field: "name",
        question: "Qual é o seu nome?",
        validation: "any",
        max_retries: 3,
        next_node: "ask_email",
        fallback_node: "fim",
        position: { x: 80, y: 280 },
      },
      ask_email: {
        type: "user_input",
        title: "Perguntar e-mail",
        field: "email",
        question: "Qual é o seu melhor e-mail?",
        validation: "email",
        max_retries: 3,
        next_node: "fim",
        fallback_node: "fim",
        success_message: "Ótimo, anotado!",
        position: { x: 80, y: 480 },
      },
      fim: { type: "end", text: "Obrigado! Um consultor entrará em contato em breve.", position: { x: 80, y: 680 } },
    },
  };
}

function deriveLinks(nodes: Record<string, FlowNode>): FlowLink[] {
  const links: FlowLink[] = [];
  const push = (source: string, target: string | null | undefined, handle: string, kind: FlowLink["kind"]) => {
    if (!target || !nodes[target]) return;
    links.push({ id: `${source}:${handle}->${target}`, source, target, handle, kind });
  };
  for (const [id, node] of Object.entries(nodes)) {
    push(id, node.next_node, "out", "out");
    if (node.type === "user_input" || node.type === "data_collection") push(id, node.fallback_node, "fallback", "fallback");
    push(id, node.default_node, "default", "default");
    (node.branches ?? []).forEach((b, i) => push(id, b.next_node, `branch-${i}`, "branch"));
  }
  return links;
}

export function FlowBuilder({ companyId, flowId: initialId, initial }: BuilderProps) {
  const router = useRouter();
  const [flowId, setFlowId] = useState<string | null>(initialId);
  const [name, setName] = useState(initial?.name ?? "Novo fluxo");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [triggerType, setTriggerType] = useState(initial?.trigger_type ?? "manual");
  const [isActive, setIsActive] = useState(initial?.is_active ?? true);
  const [startId, setStartId] = useState<string>(initial?.definition?.start_node ?? "welcome");
  const [nodes, setNodes] = useState<Record<string, FlowNode>>(() => (initial?.definition?.nodes ?? defaultDefinition().nodes) as Record<string, FlowNode>);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusiness, setAiBusiness] = useState("");
  const [aiGoal, setAiGoal] = useState("Capturar leads qualificados");
  const [aiChannel, setAiChannel] = useState("web");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiPreview, setAiPreview] = useState<FlowDefinition | null>(null);
  const counter = useRef(0);

  // Carrega fluxo existente quando não veio via props.
  const [loading, setLoading] = useState(!initial && !!initialId);
  useEffect(() => {
    if (initial || !initialId) return;
    let alive = true;
    chatGet<ApiFlow>(`/api/v1/chat/flows/${initialId}`, companyId)
      .then((f) => {
        if (!alive) return;
        setName(f.name);
        setDescription(f.description ?? "");
        setTriggerType(f.trigger_type);
        setIsActive(f.is_active);
        setStartId(f.definition?.start_node ?? "welcome");
        setNodes((f.definition?.nodes ?? {}) as Record<string, FlowNode>);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Falha ao carregar fluxo."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [initial, initialId, companyId]);

  const summaries = useMemo(
    () => Object.fromEntries(Object.entries(nodes).map(([id, n]) => [id, nodeSummary(n)])),
    [nodes],
  );
  const links = useMemo(() => deriveLinks(nodes), [nodes]);

  const updateNode = useCallback((id: string, patch: Partial<FlowNode> | ((n: FlowNode) => FlowNode)) => {
    setNodes((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const next = typeof patch === "function" ? patch(cur) : { ...cur, ...patch };
      return { ...prev, [id]: next };
    });
  }, []);

  const onConnect3D = useCallback(
    (source: string, handle: string, target: string) => {
      updateNode(source, (node) => {
        if (handle.startsWith("branch-")) {
          const idx = Number(handle.slice(7));
          const branches = [...(node.branches ?? [])];
          if (!branches[idx]) branches[idx] = { field: "tag", operator: "has_tag", value: "", next_node: target };
          else branches[idx] = { ...branches[idx], next_node: target };
          return { ...node, branches };
        }
        if (handle === "fallback") return { ...node, fallback_node: target };
        if (handle === "default") return { ...node, default_node: target };
        return { ...node, next_node: target };
      });
    },
    [updateNode],
  );

  const onMoveNode = useCallback(
    (id: string, position: { x: number; y: number }) => {
      updateNode(id, { position });
    },
    [updateNode],
  );

  function addNode(type: string) {
    counter.current += 1;
    const def = NODE_DEFS.find((d) => d.type === type);
    const id = `${type}_${Date.now().toString(36)}${counter.current}`;
    const count = Object.keys(nodes).length;
    const fresh: FlowNode = {
      ...(def?.defaults ?? { type }),
      type,
      position: { x: 120 + (count % 4) * 40, y: 120 + count * 60 },
    };
    setNodes((prev) => ({ ...prev, [id]: fresh }));
    setSelectedId(id);
  }

  function deleteNode(id: string) {
    setNodes((prev) => {
      const next = { ...prev };
      delete next[id];
      for (const k of Object.keys(next)) {
        const n = { ...next[k] };
        if (n.next_node === id) n.next_node = null;
        if (n.fallback_node === id) n.fallback_node = null;
        if (n.default_node === id) n.default_node = null;
        if (n.branches) n.branches = n.branches.map((b) => (b.next_node === id ? { ...b, next_node: "" } : b));
        next[k] = n;
      }
      return next;
    });
    if (selectedId === id) setSelectedId(null);
  }

  async function save() {
    setSaving(true);
    setError(null);
    const definition: FlowDefinition = {
      start_node: startId,
      nodes,
      edges: deriveLinks(nodes).map((l) => ({ source: l.source, target: l.target, sourceHandle: l.handle })) as never,
    };
    try {
      if (!flowId) {
        const created = await chatPost<ApiFlow>("/api/v1/chat/flows", companyId, {
          name,
          description: description || null,
          definition,
          trigger_type: triggerType,
          is_active: isActive,
        });
        setFlowId(created.id);
        router.replace(`/chat/flows/${created.id}`);
      } else {
        await chatPatch<ApiFlow>(`/api/v1/chat/flows/${flowId}`, companyId, {
          name,
          description: description || null,
          definition,
          trigger_type: triggerType,
          is_active: isActive,
        });
      }
      setSavedAt(new Date().toLocaleTimeString("pt-BR"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar.");
    } finally {
      setSaving(false);
    }
  }

  async function generateWithAi() {
    setAiLoading(true);
    setError(null);
    try {
      const res = await chatPost<{ definition: FlowDefinition; ai_source: string }>(
        "/api/v1/chat/flows/ai-generate",
        companyId,
        { business: aiBusiness, goal: aiGoal, channel: aiChannel },
      );
      setAiPreview(res.definition);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao gerar com IA.");
    } finally {
      setAiLoading(false);
    }
  }

  const selected = selectedId ? nodes[selectedId] : null;
  const nodeIds = Object.keys(nodes);

  if (loading) return <Loading label="Carregando fluxo…" />;

  return (
    <div className="flex flex-col gap-4">
      {error && <ErrorBanner message={error} />}
      {/* Barra superior */}
      <div className="card-panel flex flex-wrap items-center gap-3 p-4">
        <button type="button" onClick={() => router.push("/chat/flows")} className="btn-ghost-native min-h-9 px-3 text-xs">
          ← Fluxos
        </button>
        <input value={name} onChange={(e) => setName(e.target.value)} className="field-input field-input-sm w-56" placeholder="Nome do fluxo" aria-label="Nome do fluxo" />
        <select value={triggerType} onChange={(e) => setTriggerType(e.target.value)} className="field-input field-input-sm w-44" aria-label="Tipo de gatilho">
          <option value="manual">Gatilho manual</option>
          <option value="welcome">Boas-vindas</option>
          <option value="keyword">Palavra-chave</option>
          <option value="comment_dm">Comentário → DM</option>
          <option value="story_reply">Resposta a story</option>
          <option value="widget">Widget do site</option>
        </select>
        <label className="flex items-center gap-2 text-xs text-zinc-300">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="h-4 w-4 accent-[#0a84ff]" />
          Ativo
        </label>
        <div className="ml-auto flex items-center gap-2">
          {savedAt && <span className="text-xs text-emerald-300">Salvo às {savedAt}</span>}
          <button type="button" onClick={() => setAiOpen((v) => !v)} className="btn-ghost-native min-h-9 px-3 text-xs">
            <Sparkles className="h-4 w-4" aria-hidden /> Criar com IA
          </button>
          <button type="button" disabled={saving} onClick={() => void save()} className="btn-primary-native min-h-9 px-4 text-xs">
            <Save className="h-4 w-4" aria-hidden /> {saving ? "Salvando…" : "Salvar fluxo"}
          </button>
        </div>
      </div>

      {aiOpen && (
        <div className="card-panel border-fuchsia-400/30 p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Sparkles className="h-4 w-4 text-fuchsia-300" aria-hidden /> Assistente de IA de fluxos
          </h3>
          <p className="mt-1 text-[13px] text-zinc-400">Descreva seu negócio e objetivo; a IA gera um rascunho completo de fluxo.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="field-label" htmlFor="ai-business">Seu negócio</label>
              <input id="ai-business" value={aiBusiness} onChange={(e) => setAiBusiness(e.target.value)} className="field-input field-input-sm" placeholder="Ex.: clínica odontológica" />
            </div>
            <div>
              <label className="field-label" htmlFor="ai-goal">Objetivo</label>
              <input id="ai-goal" value={aiGoal} onChange={(e) => setAiGoal(e.target.value)} className="field-input field-input-sm" placeholder="Ex.: capturar leads p/ orçamento" />
            </div>
            <div>
              <label className="field-label" htmlFor="ai-channel">Canal</label>
              <select id="ai-channel" value={aiChannel} onChange={(e) => setAiChannel(e.target.value)} className="field-input field-input-sm">
                <option value="web">Widget web</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="instagram">Instagram</option>
                <option value="messenger">Messenger</option>
                <option value="telegram">Telegram</option>
              </select>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" disabled={aiLoading} onClick={() => void generateWithAi()} className="btn-primary-native min-h-9 px-4 text-xs">
              {aiLoading ? "Gerando…" : "Gerar fluxo"}
            </button>
            {aiPreview && (
              <>
                <span className="text-xs text-zinc-400">{Object.keys(aiPreview.nodes).length} nós gerados</span>
                <button
                  type="button"
                  className="btn-ghost-native min-h-9 px-4 text-xs"
                  onClick={() => {
                    setNodes(aiPreview.nodes);
                    setStartId(aiPreview.start_node);
                    setAiOpen(false);
                  }}
                >
                  Usar no canvas
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="flex gap-4">
        {/* Paleta */}
        <aside className="card-panel w-52 shrink-0 self-start p-3 max-lg:hidden">
          <p className="mb-2 px-1 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">Blocos (clique p/ adicionar)</p>
          <div className="space-y-1">
            {NODE_DEFS.map((d) => (
              <button
                key={d.type}
                type="button"
                onClick={() => addNode(d.type)}
                className="flex w-full items-center gap-2 rounded-[10px] border border-white/[0.06] bg-white/[0.03] px-2.5 py-2 text-left text-[12px] text-zinc-200 transition hover:bg-white/[0.07]"
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: d.color }} aria-hidden />
                {d.label}
                <Plus className="ml-auto h-3.5 w-3.5 text-zinc-500" aria-hidden />
              </button>
            ))}
          </div>
          <div className="mt-4 px-1">
            <label className="field-label" htmlFor="start-node">Nó inicial</label>
            <select id="start-node" value={startId} onChange={(e) => setStartId(e.target.value)} className="field-input field-input-sm">
              {nodeIds.map((id) => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
            <p className="field-help">Canvas 3D: arraste os blocos, conecte pela bolinha da direita e gire a cena arrastando o fundo.</p>
          </div>
        </aside>

        {/* Canvas + Inspetor */}
        <div className="flex min-w-0 flex-1 gap-4">
          <div className="card-panel relative h-[640px] min-w-0 flex-1 overflow-hidden">
            <FlowCanvas3D
              nodes={nodes}
              links={links}
              selectedId={selectedId}
              startId={startId}
              typeColors={TYPE_COLORS}
              typeLabels={TYPE_LABELS}
              summaries={summaries}
              onSelect={setSelectedId}
              onMoveNode={onMoveNode}
              onConnect={onConnect3D}
            />
            <div className="pointer-events-none absolute top-3 right-3 flex items-center gap-2">
              <span className="rounded-full border border-white/10 bg-black/55 px-3 py-1 text-[11px] text-zinc-200 backdrop-blur">
                {nodeIds.length} nós · 3D
              </span>
            </div>
            <div className="pointer-events-none absolute bottom-3 left-3 rounded-[10px] border border-white/10 bg-black/55 px-3 py-1.5 text-[11px] text-zinc-300 backdrop-blur">
              Arraste blocos · conecte nas bolinhas · arraste o fundo p/ girar · scroll p/ zoom
            </div>
          </div>

          {/* Inspetor */}
          <aside className="card-panel w-[320px] shrink-0 self-start p-4 max-xl:w-[280px]">
            {!selected ? (
              <div>
                <p className="text-sm font-semibold text-white">Inspetor</p>
                <p className="mt-1 text-[13px] text-zinc-400">Selecione um nó no canvas para editar seus parâmetros.</p>
                <div className="mt-4">
                  <label className="field-label" htmlFor="flow-desc">Descrição do fluxo</label>
                  <textarea id="flow-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="field-input field-input-sm" placeholder="Para que serve este fluxo?" />
                </div>
              </div>
            ) : (
              <NodeInspector
                nodeId={selectedId!}
                node={selected}
                allIds={nodeIds}
                onChange={(patch) => updateNode(selectedId!, patch)}
                onDelete={() => deleteNode(selectedId!)}
              />
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

function NodeInspector({
  nodeId,
  node,
  allIds,
  onChange,
  onDelete,
}: {
  nodeId: string;
  node: FlowNode;
  allIds: string[];
  onChange: (patch: Partial<FlowNode>) => void;
  onDelete: () => void;
}) {
  const targets = allIds.filter((id) => id !== nodeId);
  const targetOptions = [{ value: "", label: "— (fim)" }, ...targets.map((id) => ({ value: id, label: id }))];
  const branches = node.branches ?? [];
  const setBranch = (i: number, patch: Partial<(typeof branches)[number]>) =>
    onChange({ branches: branches.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-white">{TYPE_LABELS[node.type] ?? node.type}</p>
        <button type="button" onClick={onDelete} className="inline-flex items-center gap-1 rounded-full border border-red-400/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-200 transition hover:bg-red-500/20">
          <Trash2 className="h-3.5 w-3.5" aria-hidden /> Excluir
        </button>
      </div>
      <p className="font-mono text-[11px] text-zinc-500">{nodeId}</p>

      <div>
        <label className="field-label">Título no canvas</label>
        <input value={node.title ?? ""} onChange={(e) => onChange({ title: e.target.value })} className="field-input field-input-sm" placeholder="(automático)" />
      </div>

      {(node.type === "message" || node.type === "end" || node.type === "ai_step") && (
        <>
          <div>
            <label className="field-label">{node.type === "ai_step" ? "Texto de fallback" : "Texto da mensagem"}</label>
            <textarea rows={4} value={node.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} className="field-input field-input-sm" />
          </div>
          {node.type === "message" && (
            <>
              <div>
                <label className="field-label">URL da imagem (opcional)</label>
                <input value={node.image_url ?? ""} onChange={(e) => onChange({ image_url: e.target.value || undefined })} className="field-input field-input-sm" placeholder="https://…" />
              </div>
              <div>
                <label className="field-label">Respostas rápidas (uma por linha)</label>
                <textarea
                  rows={3}
                  value={(node.quick_replies ?? []).join("\n")}
                  onChange={(e) => onChange({ quick_replies: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })}
                  className="field-input field-input-sm"
                />
              </div>
              <ButtonsEditor buttons={node.buttons ?? []} onChange={(buttons) => onChange({ buttons })} />
            </>
          )}
        </>
      )}

      {(node.type === "user_input" || node.type === "data_collection") && (
        <>
          <div>
            <label className="field-label">Campo (name, email, phone…)</label>
            <input value={node.field ?? ""} onChange={(e) => onChange({ field: e.target.value })} className="field-input field-input-sm" />
          </div>
          <div>
            <label className="field-label">Pergunta</label>
            <textarea rows={2} value={node.question ?? ""} onChange={(e) => onChange({ question: e.target.value })} className="field-input field-input-sm" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="field-label">Validação</label>
              <select value={node.validation ?? "any"} onChange={(e) => onChange({ validation: e.target.value })} className="field-input field-input-sm">
                <option value="any">Qualquer</option>
                <option value="email">E-mail</option>
                <option value="phone">Telefone</option>
              </select>
            </div>
            <div>
              <label className="field-label">Tentativas</label>
              <input type="number" min={1} max={10} value={node.max_retries ?? 3} onChange={(e) => onChange({ max_retries: Number(e.target.value) })} className="field-input field-input-sm" />
            </div>
          </div>
          <div>
            <label className="field-label">Regex customizada (opcional)</label>
            <input value={node.regex ?? ""} onChange={(e) => onChange({ regex: e.target.value || undefined })} className="field-input field-input-sm font-mono text-xs" />
          </div>
          <div>
            <label className="field-label">Mensagem de sucesso</label>
            <input value={node.success_message ?? ""} onChange={(e) => onChange({ success_message: e.target.value })} className="field-input field-input-sm" />
          </div>
          <div>
            <label className="field-label">Fallback (após tentativas)</label>
            <NodeSelect value={node.fallback_node ?? ""} options={targetOptions} onChange={(v) => onChange({ fallback_node: v || null })} />
          </div>
        </>
      )}

      {node.type === "condition" && (
        <div className="space-y-2">
          <p className="field-help">Ramificações avaliadas em ordem; a primeira que casar vence.</p>
          {branches.map((b, i) => (
            <div key={i} className="space-y-2 rounded-[10px] border border-white/[0.07] bg-white/[0.03] p-2.5">
              <div className="grid grid-cols-2 gap-2">
                <input value={b.field} onChange={(e) => setBranch(i, { field: e.target.value })} className="field-input field-input-sm" placeholder="campo" aria-label={`Campo ${i + 1}`} />
                <select value={b.operator} onChange={(e) => setBranch(i, { operator: e.target.value })} className="field-input field-input-sm" aria-label={`Operador ${i + 1}`}>
                  <option value="equals">é igual</option>
                  <option value="not_equals">diferente</option>
                  <option value="contains">contém</option>
                  <option value="gt">maior que</option>
                  <option value="lt">menor que</option>
                  <option value="exists">existe</option>
                  <option value="has_tag">tem a tag</option>
                </select>
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <input value={String(b.value ?? "")} onChange={(e) => setBranch(i, { value: e.target.value })} className="field-input field-input-sm" placeholder="valor" aria-label={`Valor ${i + 1}`} />
                <NodeSelect value={b.next_node} options={targetOptions} onChange={(v) => setBranch(i, { next_node: v })} />
              </div>
              <button
                type="button"
                className="text-[11px] text-red-300 hover:text-red-200"
                onClick={() => onChange({ branches: branches.filter((_, j) => j !== i) })}
              >
                Remover ramificação
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn-ghost-native min-h-8 px-3 text-xs"
            onClick={() => onChange({ branches: [...branches, { field: "intent", operator: "equals", value: "", next_node: "" }] })}
          >
            + Ramificação
          </button>
          <div>
            <label className="field-label">Senão (default)</label>
            <NodeSelect value={node.default_node ?? ""} options={targetOptions} onChange={(v) => onChange({ default_node: v || null })} />
          </div>
        </div>
      )}

      {node.type === "set_field" && (
        <>
          <div>
            <label className="field-label">Campo</label>
            <input value={node.field ?? ""} onChange={(e) => onChange({ field: e.target.value })} className="field-input field-input-sm" />
          </div>
          <div>
            <label className="field-label">Valor (use {"{campo}"} p/ referenciar coletados)</label>
            <input value={String(node.value ?? "")} onChange={(e) => onChange({ value: e.target.value })} className="field-input field-input-sm" />
          </div>
        </>
      )}

      {(node.type === "add_tag" || node.type === "remove_tag") && (
        <div>
          <label className="field-label">Tag</label>
          <input value={node.tag ?? ""} onChange={(e) => onChange({ tag: e.target.value })} className="field-input field-input-sm" placeholder="lead-quente" />
        </div>
      )}

      {node.type === "webhook" && (
        <>
          <div>
            <label className="field-label">URL</label>
            <input value={node.url ?? ""} onChange={(e) => onChange({ url: e.target.value })} className="field-input field-input-sm" placeholder="https://…/webhook" />
          </div>
          <div>
            <label className="field-label">Método</label>
            <select value={node.method ?? "POST"} onChange={(e) => onChange({ method: e.target.value })} className="field-input field-input-sm">
              <option>POST</option>
              <option>PUT</option>
              <option>PATCH</option>
            </select>
          </div>
        </>
      )}

      {node.type === "delay" && (
        <div>
          <label className="field-label">Aguardar (segundos)</label>
          <input type="number" min={0} value={node.delay_seconds ?? 0} onChange={(e) => onChange({ delay_seconds: Number(e.target.value) })} className="field-input field-input-sm" />
          <p className="field-help">Até 2s é imediato; acima disso o fluxo retoma agendado (cron).</p>
        </div>
      )}

      {node.type === "ai_step" && (
        <>
          <div>
            <label className="field-label">Prompt do passo de IA</label>
            <textarea rows={4} value={node.prompt ?? ""} onChange={(e) => onChange({ prompt: e.target.value })} className="field-input field-input-sm" />
          </div>
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={node.use_knowledge !== false} onChange={(e) => onChange({ use_knowledge: e.target.checked })} className="h-4 w-4 accent-[#0a84ff]" />
            Usar base de conhecimento
          </label>
          <div>
            <label className="field-label">Campos a capturar (separados por vírgula)</label>
            <input
              value={(node.capture_fields ?? []).join(", ")}
              onChange={(e) => onChange({ capture_fields: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
              className="field-input field-input-sm"
              placeholder="email, phone, intent"
            />
          </div>
        </>
      )}

      {node.type === "goto" && (
        <>
          <div>
            <label className="field-label">Ir para o nó</label>
            <NodeSelect value={node.node_id ?? ""} options={targetOptions} onChange={(v) => onChange({ node_id: v })} />
          </div>
          <div>
            <label className="field-label">Ou ID de outro fluxo (cole)</label>
            <input value={node.flow_id ?? ""} onChange={(e) => onChange({ flow_id: e.target.value || undefined })} className="field-input field-input-sm font-mono text-xs" placeholder="uuid do fluxo" />
          </div>
        </>
      )}

      {node.type !== "condition" && node.type !== "end" && (
        <div>
          <label className="field-label">Próximo nó</label>
          <NodeSelect value={node.next_node ?? ""} options={targetOptions} onChange={(v) => onChange({ next_node: v || null })} />
        </div>
      )}
    </div>
  );
}

function NodeSelect({ value, options, onChange }: { value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="field-input field-input-sm">
      {options.map((o) => (
        <option key={o.value || "__empty"} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

function ButtonsEditor({
  buttons,
  onChange,
}: {
  buttons: Array<{ label: string; url?: string; postback?: string }>;
  onChange: (b: Array<{ label: string; url?: string; postback?: string }>) => void;
}) {
  return (
    <div>
      <label className="field-label">Botões (máx. 3 no Messenger/IG)</label>
      <div className="space-y-2">
        {buttons.map((b, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
            <input value={b.label} onChange={(e) => onChange(buttons.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className="field-input field-input-sm" placeholder="Rótulo" aria-label={`Botão ${i + 1} rótulo`} />
            <input value={b.url ?? b.postback ?? ""} onChange={(e) => onChange(buttons.map((x, j) => (j === i ? { ...x, url: e.target.value || undefined, postback: undefined } : x)))} className="field-input field-input-sm" placeholder="URL (ou vazio p/ postback)" aria-label={`Botão ${i + 1} destino`} />
            <button type="button" className="text-red-300 hover:text-red-200" onClick={() => onChange(buttons.filter((_, j) => j !== i))} aria-label="Remover botão">
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ))}
        <button type="button" className="text-xs text-sky-300 hover:text-sky-200" onClick={() => onChange([...buttons, { label: "Botão" }])}>
          + Botão
        </button>
      </div>
    </div>
  );
}
