import type { FlowDefinition, FlowNode } from "@/db/schema";
import { normalizePhoneE164 } from "@/lib/campaign-providers";
import { callAiProvider, envAiConfig, resolveAiConfig, type AiProviderId } from "./ai-providers";
import { knowledgeAppendix } from "./knowledge";

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/;

export interface CapturedLead {
  name?: string;
  email?: string;
  phone?: string;
  intent?: string;
}

/**
 * Provedores de IA (canal "ai" do catálogo): OpenAI, Anthropic, OpenRouter,
 * xAI e Baidu ERNIE. Resolução: conexão da empresa (banco) > .env
 * (AI_PROVIDER força o provedor). Ver ai-providers.ts.
 */

/** Compat: true se algum provedor está configurado via .env (qualquer um dos 5). */
export function hasOpenAi(): boolean {
  return Boolean(envAiConfig());
}

/** True se a empresa tem provedor de IA utilizável (banco ou .env). */
export async function hasAiForCompany(companyId?: string | null): Promise<boolean> {
  return Boolean(await resolveAiConfig(companyId ?? null));
}

/** ID do provedor efetivo (empresa > .env) ou null se nenhum configurado. */
export async function resolveAiProviderId(companyId?: string | null): Promise<AiProviderId | null> {
  const cfg = await resolveAiConfig(companyId ?? null);
  return cfg?.providerId ?? null;
}

/**
 * Chamada única de chat ao provedor resolvido. Retorna null sem
 * configuração/em erro (fallback determinístico do chamador).
 */
export async function chatCompletion(
  messages: Array<{ role: string; content: string }>,
  opts: { json?: boolean; temperature?: number; companyId?: string | null } = {},
): Promise<string | null> {
  const config = await resolveAiConfig(opts.companyId ?? null);
  if (!config) return null;
  return callAiProvider(config, messages, opts);
}

/** Extrai e-mail/telefone/nome/intenção de um texto livre. */
export function extractLeadFromText(text: string): CapturedLead {
  const out: CapturedLead = {};
  const email = text.match(EMAIL_RE);
  if (email) out.email = email[0].toLowerCase();
  const phoneMatch = text.match(PHONE_RE);
  if (phoneMatch) {
    const digits = phoneMatch[0].replace(/\D/g, "");
    if (digits.length >= 10 && digits.length <= 15) out.phone = normalizePhoneE164(phoneMatch[0]);
  }
  const nameMatch = text.match(/meu nome (?:é|eh)\s+([A-Za-zÀ-ÿ ]{2,60})/i);
  if (nameMatch) out.name = nameMatch[1].replace(/[.!?,;]+$/, "").trim();
  const lower = text.toLowerCase();
  if (/(or[çc]amento|pre[çc]o|quanto custa|quero comprar|comprar|adquirir)/.test(lower)) out.intent = "Orçamento";
  else if (/(suporte|problema|erro|ajuda com)/.test(lower)) out.intent = "Suporte";
  else if (/\bdemo\b|demonstra[çc][ãa]o|agendar/.test(lower)) out.intent = "Demo";
  return out;
}

const SDR_SYSTEM = [
  "Você é um SDR (atendente comercial) de uma empresa brasileira, atencioso e objetivo.",
  "Conduza a conversa de forma natural em português do Brasil.",
  "Objetivo: qualificar o visitante coletando nome, e-mail, telefone e interesse.",
  "Quando houver intenção de compra/contato, peça os dados de forma amigável (um ou dois por vez).",
  "Responda dúvidas do negócio usando o conhecimento fornecido (se houver).",
  "Seja breve: 1-3 frases por mensagem, salvo quando precisar explicar algo.",
].join(" ");

export interface SdrHistoryItem {
  role: string;
  content: string;
}

/** Resposta do agente SDR (LLM se houver chave; fallback determinístico senão). */
export async function sdrReply(input: {
  companyId: string;
  history: SdrHistoryItem[];
  userText: string;
  contactName?: string | null;
}): Promise<{ reply: string; captured: CapturedLead }> {
  const captured = extractLeadFromText(input.userText);
  const appendix = await knowledgeAppendix(input.companyId, input.userText, 5).catch(() => "");

  const llm = await chatCompletion([
    { role: "system", content: SDR_SYSTEM + (appendix ? `\n\nConhecimento do negócio:\n${appendix}` : "") },
    ...input.history.map((h) => ({
      role: h.role === "agent" ? "assistant" : h.role === "bot" ? "assistant" : "user",
      content: h.content,
    })),
    { role: "user", content: input.userText },
  ], { companyId: input.companyId });

  if (llm) return { reply: llm, captured };

  const firstName = input.contactName && !input.contactName.startsWith("Visitante") ? input.contactName.split(" ")[0] : null;
  const hello = firstName ? `${firstName}, ` : "";
  if (captured.intent === "Orçamento") {
    return {
      reply: `${hello}perfeito! Posso te ajudar com um orçamento. Para já adiantar, qual é o seu melhor e-mail?`,
      captured,
    };
  }
  return {
    reply: `${hello}como posso ajudar você hoje? Se quiser falar com vendas, me envie seu nome, e-mail e telefone.`,
    captured,
  };
}

/** Passo de IA dentro de um fluxo (AI Step). */
export async function aiStepReply(input: {
  companyId: string;
  prompt: string;
  useKnowledge: boolean;
  fallbackText?: string;
  collected: Record<string, unknown>;
  userText: string;
  captureFields?: string[];
}): Promise<{ reply: string; captured: Record<string, unknown> }> {
  const appendix = input.useKnowledge
    ? await knowledgeAppendix(input.companyId, `${input.prompt} ${input.userText}`, 5).catch(() => "")
    : "";

  const llm = await chatCompletion([
    {
      role: "system",
      content:
        `${input.prompt}\nResponda em português do Brasil, de forma breve e natural.` +
        (appendix ? `\n\nConhecimento:\n${appendix}` : ""),
    },
    { role: "user", content: input.userText || "(início do passo)" },
  ], { companyId: input.companyId });

  const reply = llm || input.fallbackText?.trim() || "Entendi! Como posso ajudar?";
  const captured: Record<string, unknown> = {};

  const fields = input.captureFields?.filter(Boolean) ?? [];
  if (fields.length) {
    // 1) tenta extração estruturada via LLM (JSON)
    const jsonOut = await chatCompletion(
      [
        {
          role: "system",
          content:
            `Extraia do texto do usuário os campos ${JSON.stringify(fields)} (apenas os que estiverem presentes). ` +
            `Responda SOMENTE com um objeto JSON com essas chaves (null quando ausente).`,
        },
        { role: "user", content: input.userText },
      ],
      { json: true, temperature: 0, companyId: input.companyId },
    );
    if (jsonOut) {
      try {
        const parsed = JSON.parse(jsonOut) as Record<string, unknown>;
        for (const f of fields) {
          const v = parsed[f];
          if (v !== undefined && v !== null && v !== "") captured[f] = v;
        }
      } catch {
        /* ignora e cai p/ regex */
      }
    }
    // 2) fallback regex p/ campos padrão ainda não capturados
    if (!Object.keys(captured).length) {
      const ex = extractLeadFromText(input.userText);
      for (const f of fields) {
        if (f === "email" && ex.email) captured.email = ex.email;
        else if (f === "phone" && ex.phone) captured.phone = ex.phone;
        else if (f === "name" && ex.name) captured.name = ex.name;
        else if (f === "intent" && ex.intent) captured.intent = ex.intent;
      }
    }
  }
  return { reply, captured };
}

/* ------------------------------------------------------------------ */
/* Gerador de fluxos (AI Flow Builder Assistant)                       */
/* ------------------------------------------------------------------ */

function normalizeFlow(def: Partial<FlowDefinition>): FlowDefinition {
  const nodes = (def.nodes ?? {}) as Record<string, FlowNode>;
  const ids = Object.keys(nodes);
  // Garante start_node válido
  let start = def.start_node && nodes[def.start_node] ? def.start_node : ids[0] ?? "start";
  if (!nodes[start]) {
    nodes[start] = { type: "message", text: "Olá! Como posso ajudar?", next_node: "fim" };
  }
  // Nó de fim garantido
  if (!nodes["fim"]) nodes["fim"] = { type: "end", text: "Obrigado! Um consultor entrará em contato." };
  // Posições em grade vertical (se ausentes)
  Object.entries(nodes).forEach(([id, node], i) => {
    if (!node.position) node.position = { x: 120, y: 80 + i * 170 };
    if (!node.type) node.type = "message";
    void id;
  });
  // Referências: next que aponta p/ nó inexistente → fim
  const exists = (t?: string | null) => !!t && !!nodes[t];
  for (const node of Object.values(nodes)) {
    if (node.next_node !== undefined && node.next_node !== null && !exists(node.next_node)) node.next_node = "fim";
    if (node.fallback_node && !exists(node.fallback_node)) node.fallback_node = null;
    if (node.default_node && !exists(node.default_node)) node.default_node = "fim";
    if (Array.isArray(node.branches)) {
      node.branches = node.branches.filter((b) => exists(b.next_node));
      for (const b of node.branches) if (!exists(b.next_node)) b.next_node = "fim";
    }
  }
  const edges: FlowDefinition["edges"] = [];
  for (const [id, node] of Object.entries(nodes)) {
    const targets = new Set<string>();
    if (node.next_node) targets.add(node.next_node);
    if (node.fallback_node) targets.add(node.fallback_node);
    if (node.default_node) targets.add(node.default_node);
    for (const b of node.branches ?? []) targets.add(b.next_node);
    for (const t of targets) edges.push({ source: id, target: t });
  }
  return { start_node: start, nodes, edges };
}

function heuristicFlow(input: { business: string; goal: string; channel: string }): FlowDefinition {
  const goal = (input.goal || "lead").toLowerCase();
  const quick =
    goal.includes("suport") || goal.includes("help")
      ? ["Suporte", "Falar com vendas"]
      : ["Quero um orçamento", "Falar com vendas"];
  const nodes: Record<string, FlowNode> = {
    welcome: {
      type: "message",
      text: `Olá! 👋 Bem-vindo${input.business ? ` à ${input.business}` : ""}. Em que posso ajudar?`,
      quick_replies: quick,
      next_node: "ask_name",
    },
    ask_name: {
      type: "user_input",
      field: "name",
      question: "Qual é o seu nome?",
      validation: "any",
      max_retries: 3,
      next_node: "ask_email",
      fallback_node: "fim",
      fallback_message: "Sem problemas — um consultor falará com você em instantes.",
    },
    ask_email: {
      type: "user_input",
      field: "email",
      question: "Qual é o seu melhor e-mail?",
      validation: "email",
      max_retries: 3,
      next_node: "ask_phone",
      fallback_node: "fim",
      success_message: "Ótimo, anotado!",
    },
    ask_phone: {
      type: "user_input",
      field: "phone",
      question: "E o seu telefone/WhatsApp?",
      validation: "phone",
      max_retries: 3,
      next_node: "ask_intent",
      fallback_node: "tag_lead",
      success_message: "Perfeito!",
    },
    ask_intent: {
      type: "user_input",
      field: "intent",
      question: "O que você procura hoje?",
      validation: "any",
      max_retries: 2,
      next_node: "tag_lead",
      fallback_node: "tag_lead",
    },
    tag_lead: { type: "add_tag", tag: "lead-quente", next_node: "thanks" },
    thanks: {
      type: "message",
      text: "Obrigado! Seus dados foram registrados. Um consultor entrará em contato em breve.",
      next_node: "fim",
    },
    fim: { type: "end", text: "Até logo! 👋" },
  };
  return normalizeFlow({ start_node: "welcome", nodes });
}

export async function generateFlow(input: {
  business: string;
  goal: string;
  channel: string;
  companyId?: string | null;
}): Promise<{ definition: FlowDefinition; source: "ai" | "template" }> {
  const system = [
    "Você gera fluxos de conversa (chatbot) em JSON estrito.",
    "Tipos de nó permitidos: message{text,image_url,quick_replies,buttons[],next_node},",
    "user_input{field,question,validation(email|phone|any),max_retries,next_node,fallback_node,success_message},",
    "condition{branches[{field,operator,value,next_node}],default_node},",
    "set_field{field,value,next_node}, add_tag{tag,next_node}, remove_tag{tag,next_node},",
    "webhook{url,method,next_node}, delay{delay_seconds,next_node},",
    "ai_step{prompt,use_knowledge,capture_fields[],next_node}, goto{node_id,next_node}, end{text}.",
    "Responda SOMENTE com JSON: {\"start_node\": string, \"nodes\": {...}}.",
  ].join(" ");

  const user = [
    `Negócio: ${input.business || "(não informado)"}`,
    `Objetivo principal: ${input.goal || "capturar leads"}`,
    `Canal principal: ${input.channel || "web"}`,
    "Crie um fluxo completo e enxuto (4-9 nós) que atinja o objetivo, terminando em um nó end.",
  ].join("\n");

  const out = await chatCompletion(
    [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    { json: true, temperature: 0.3, companyId: input.companyId ?? null },
  );

  if (out) {
    try {
      const cleaned = out.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(cleaned) as Partial<FlowDefinition>;
      if (parsed && typeof parsed === "object" && parsed.nodes) {
        return { definition: normalizeFlow(parsed), source: "ai" };
      }
    } catch {
      /* cai p/ template */
    }
  }
  return { definition: heuristicFlow(input), source: "template" };
}
