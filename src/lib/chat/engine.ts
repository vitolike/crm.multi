import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import {
  chatFlows,
  type ChatChannel,
  type ChatFlowRow,
  type ConversationFlowState,
  type FlowDefinition,
  type FlowNode,
  type Lead,
} from "@/db/schema";
import { normalizePhoneE164 } from "@/lib/campaign-providers";
import { aiStepReply } from "./ai";
import {
  addContactTags,
  getContactTags,
  getContactValue,
  removeContactTags,
  runTagAutomations,
  setContactField,
} from "./contacts";
import type { OutboundMessage } from "./types";

export interface EngineOutcome {
  messages: OutboundMessage[];
  state: ConversationFlowState;
  done: boolean;
  scheduled: { nextNode: string; resumeAt: Date } | null;
  capturedLead: boolean;
  contactId: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validateValue(value: string, node: FlowNode): boolean {
  if (!value) return false;
  if (node.regex) {
    try {
      return new RegExp(node.regex).test(value);
    } catch {
      return true;
    }
  }
  const mode = node.validation || "any";
  if (mode === "email") return EMAIL_RE.test(value.trim());
  if (mode === "phone") {
    const digits = normalizePhoneE164(value).replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15;
  }
  return true;
}

function evaluate(actual: unknown, operator: string, expected: unknown): boolean {
  if (actual === undefined || actual === null) return false;
  const a = String(actual);
  const e = expected === undefined || expected === null ? "" : String(expected);
  switch ((operator || "equals").toLowerCase()) {
    case "equals":
    case "eq":
      return a.toLowerCase() === e.toLowerCase();
    case "not_equals":
    case "ne":
      return a.toLowerCase() !== e.toLowerCase();
    case "contains":
      return a.toLowerCase().includes(e.toLowerCase());
    case "not_contains":
      return !a.toLowerCase().includes(e.toLowerCase());
    case "gt": {
      const x = Number(actual);
      const y = Number(expected);
      return !Number.isNaN(x) && !Number.isNaN(y) && x > y;
    }
    case "gte": {
      const x = Number(actual);
      const y = Number(expected);
      return !Number.isNaN(x) && !Number.isNaN(y) && x >= y;
    }
    case "lt": {
      const x = Number(actual);
      const y = Number(expected);
      return !Number.isNaN(x) && !Number.isNaN(y) && x < y;
    }
    case "lte": {
      const x = Number(actual);
      const y = Number(expected);
      return !Number.isNaN(x) && !Number.isNaN(y) && x <= y;
    }
    case "exists":
      return actual !== undefined && actual !== null && actual !== "";
    case "not_exists":
      return actual === undefined || actual === null || actual === "";
    case "has_tag":
      return Array.isArray(actual) && actual.map(String).map((s) => s.toLowerCase()).includes(e.toLowerCase());
    default:
      return a.toLowerCase() === e.toLowerCase();
  }
}

function resolveTemplate(value: unknown, collected: Record<string, unknown>): unknown {
  if (typeof value !== "string") return value;
  return value.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = collected[k];
    return v === undefined || v === null ? "" : String(v);
  });
}

async function fireWebhookNode(url: string, method: string | undefined, payload: unknown): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    await fetch(url, {
      method: (method || "POST").toUpperCase(),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
  } catch {
    /* best effort */
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executa um turno do fluxo (loop ManyChat): consome nós silenciosos
 * (condição/ação) e para no primeiro nó que espera o usuário.
 */
export async function runFlowTurn(input: {
  companyId: string;
  flow: ChatFlowRow;
  state: ConversationFlowState;
  contact: Lead | null;
  channel: ChatChannel;
  userText: string | null;
}): Promise<EngineOutcome> {
  const { companyId } = input;
  let flow: ChatFlowRow = input.flow;
  let definition: FlowDefinition = flow.definition ?? { start_node: "start", nodes: {} };
  let contact: Lead | null = input.contact;

  const state: ConversationFlowState = { ...(input.state ?? {}) };
  const collected: Record<string, unknown> = { ...((state.collected as Record<string, unknown>) ?? {}) };
  let retryCount = Number(state.retry_count ?? 0) || 0;

  if (!state.current_node) state.current_node = definition.start_node;
  state.flow_id = flow.id;

  const messages: OutboundMessage[] = [];
  let scheduled: { nextNode: string; resumeAt: Date } | null = null;
  let done = false;
  let first = true;
  let guard = 0;

  const contactValue = (field: string): unknown => {
    if (field in collected && collected[field] !== undefined) return collected[field];
    if (field === "tags" && contact) return getContactTags(contact);
    return getContactValue(contact, field);
  };

  const applyField = async (field: string, value: unknown) => {
    collected[field] = value;
    if (contact && field) {
      contact = await setContactField(contact, field, value);
    }
  };

  while (guard++ < 60) {
    const currentId: string = state.current_node ?? definition.start_node ?? "start";
    const node: FlowNode | undefined = definition.nodes?.[currentId];
    if (!node) {
      messages.push({ text: "Desculpe, não encontrei o próximo passo. Um consultor falará com você em instantes." });
      state.completed = true;
      done = true;
      break;
    }
    const type = (node.type || "message").toLowerCase();

    if (type === "message") {
      const msg: OutboundMessage = {
        text: node.text ?? "",
        ...(node.image_url ? { image_url: node.image_url } : {}),
        ...(node.buttons?.length ? { buttons: node.buttons } : {}),
        ...(node.quick_replies?.length ? { quick_replies: node.quick_replies } : {}),
      };
      if (msg.text || msg.image_url || msg.buttons?.length) messages.push(msg);
      const next: string | null = node.next_node ?? null;
      state.current_node = next;
      first = false;
      if (!next) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "user_input" || type === "data_collection") {
      const field = node.field || "resposta";
      const question = node.question || `Informe o ${field}:`;
      if (first && input.userText !== null && input.userText !== undefined) {
        const value = String(input.userText).trim();
        if (validateValue(value, node)) {
          await applyField(field, value);
          retryCount = 0;
          if (node.success_message) messages.push({ text: node.success_message });
          const next: string | null = node.next_node ?? null;
          state.current_node = next;
          first = false;
          if (!next) {
            state.completed = true;
            done = true;
            break;
          }
          continue;
        }
        retryCount += 1;
        const maxRetries = Math.max(1, Number(node.max_retries ?? 3));
        if (retryCount >= maxRetries) {
          messages.push({
            text:
              node.fallback_message ||
              "Não consegui validar suas informações. Um consultor entrará em contato.",
          });
          const fb: string | null = node.fallback_node ?? null;
          state.current_node = fb;
          first = false;
          if (!fb) {
            state.completed = true;
            done = true;
            break;
          }
          continue;
        }
        messages.push({ text: `${question}\n\n(O valor parece inválido. Tentativa ${retryCount} de ${maxRetries}.)` });
        break; // permanece neste nó
      }
      // Chegou neste turno (sem resposta ainda): pergunta e aguarda.
      messages.push({ text: question });
      break;
    }

    if (type === "condition") {
      let chosen: string | null = node.default_node ?? null;
      if (Array.isArray(node.branches) && node.branches.length) {
        for (const b of node.branches) {
          if (evaluate(contactValue(b.field), b.operator, b.value)) {
            chosen = b.next_node;
            break;
          }
        }
      } else if (node.field) {
        const legacy = node as unknown as { expected?: unknown; operator?: string; then_node?: string; else_node?: string };
        const match = evaluate(contactValue(node.field), legacy.operator || "equals", legacy.expected);
        chosen = match ? legacy.then_node ?? node.next_node ?? null : legacy.else_node ?? node.default_node ?? null;
      }
      state.current_node = chosen;
      first = false;
      if (!chosen) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "set_field") {
      if (node.field) {
        const value = resolveTemplate(node.value, collected);
        await applyField(node.field, value);
      }
      state.current_node = node.next_node ?? null;
      first = false;
      if (!state.current_node) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "add_tag" || type === "tag") {
      if (contact && node.tag) {
        const { lead: updated, added } = await addContactTags(contact, [node.tag]);
        contact = updated;
        await runTagAutomations(companyId, contact, added);
      }
      state.current_node = node.next_node ?? null;
      first = false;
      if (!state.current_node) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "remove_tag") {
      if (contact && node.tag) contact = await removeContactTags(contact, [node.tag]);
      state.current_node = node.next_node ?? null;
      first = false;
      if (!state.current_node) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "webhook") {
      if (node.url) {
        await fireWebhookNode(node.url, node.method, {
          event: "flow.webhook",
          flow_id: flow.id,
          contact: contact
            ? {
                id: contact.id,
                name: contact.name,
                email: contact.email,
                phone: contact.phone,
                tags: getContactTags(contact),
                custom_fields: contact.metadata ?? {},
              }
            : null,
          collected,
        });
      }
      state.current_node = node.next_node ?? null;
      first = false;
      if (!state.current_node) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "delay") {
      const secs = Math.max(0, Number(node.delay_seconds ?? 0) || 0);
      const next: string | null = node.next_node ?? null;
      if (secs <= 2 || !next) {
        state.current_node = next;
        first = false;
        if (!next) {
          state.completed = true;
          done = true;
          break;
        }
        continue;
      }
      scheduled = { nextNode: next, resumeAt: new Date(Date.now() + secs * 1000) };
      state.current_node = next;
      break; // aguarda o agendamento
    }

    if (type === "ai_step") {
      const { reply, captured } = await aiStepReply({
        companyId,
        prompt: node.prompt || "Você é um atendente virtual simpático.",
        useKnowledge: node.use_knowledge !== false,
        fallbackText: node.text,
        collected,
        userText: input.userText ?? "",
        captureFields: node.capture_fields,
      });
      if (reply) messages.push({ text: reply });
      for (const [f, v] of Object.entries(captured)) await applyField(f, v);
      state.current_node = node.next_node ?? null;
      first = false;
      if (!state.current_node) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "goto") {
      const targetFlowId = node.flow_id && node.flow_id !== flow.id ? node.flow_id : null;
      if (targetFlowId) {
        const [nextFlow] = await db
          .select()
          .from(chatFlows)
          .where(eq(chatFlows.id, targetFlowId))
          .limit(1);
        if (nextFlow) {
          flow = nextFlow;
          definition = flow.definition ?? { start_node: "start", nodes: {} };
          state.flow_id = flow.id;
          state.current_node = node.node_id || definition.start_node;
          first = false;
          continue;
        }
      }
      state.current_node = node.node_id || node.next_node || null;
      first = false;
      if (!state.current_node) {
        state.completed = true;
        done = true;
        break;
      }
      continue;
    }

    if (type === "end") {
      if (node.text) messages.push({ text: node.text });
      state.completed = true;
      done = true;
      break;
    }

    // Tipo desconhecido: trata como mensagem e avança.
    messages.push({ text: node.text || "…" });
    state.current_node = node.next_node ?? null;
    first = false;
    if (!state.current_node) {
      state.completed = true;
      done = true;
      break;
    }
  }

  state.collected = collected;
  state.retry_count = retryCount;
  const capturedLead = Boolean(contact && (contact.email || contact.phone));

  return { messages, state, done, scheduled, capturedLead, contactId: contact?.id ?? null };
}
