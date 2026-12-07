import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  chatTagAutomations,
  companyNiches,
  leadActivities,
  leads,
  niches,
  type ChatChannel,
  type Lead,
} from "@/db/schema";
import { DEFAULT_STAGES } from "@/db/schema";
import { enrollInSequence } from "./sequences-store";

export interface ContactProfile {
  name?: string;
  email?: string;
  phone?: string;
  gender?: string;
  timezone?: string;
  language?: string;
  intent?: string;
}

function isPlaceholderName(name: string | null | undefined): boolean {
  return !name || name.startsWith("Visitante") || name.startsWith("Contato");
}

/** Nicho padrão p/ contatos de chat: preferido → primeiro vínculo da empresa → primeiro nicho. */
export async function resolveChatNicheId(
  companyId: string,
  preferredNicheId?: string | null,
): Promise<string | null> {
  if (preferredNicheId) {
    const links = await db
      .select({ nicheId: companyNiches.nicheId })
      .from(companyNiches)
      .where(eq(companyNiches.companyId, companyId));
    if (links.some((l) => l.nicheId === preferredNicheId)) return preferredNicheId;
  }
  const [firstLink] = await db
    .select({ nicheId: companyNiches.nicheId })
    .from(companyNiches)
    .where(eq(companyNiches.companyId, companyId))
    .orderBy(asc(companyNiches.createdAt))
    .limit(1);
  if (firstLink) return firstLink.nicheId;
  const [anyNiche] = await db.select({ id: niches.id }).from(niches).orderBy(asc(niches.createdAt)).limit(1);
  return anyNiche?.id ?? null;
}

async function defaultStageForNiche(nicheId: string): Promise<string> {
  const [niche] = await db.select().from(niches).where(eq(niches.id, nicheId)).limit(1);
  return niche?.stages?.[0]?.key ?? DEFAULT_STAGES[0].key;
}

function metaOf(lead: Lead): Record<string, unknown> {
  return (lead.metadata ?? {}) as Record<string, unknown>;
}

export function getContactTags(lead: Lead): string[] {
  const tags = metaOf(lead).tags;
  return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : [];
}

/** Normaliza lista de tags (trim, sem vazias, dedupe case-insensitive). */
export function normalizeTagList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().replace(/\s+/g, " ").slice(0, 60);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

function mergeTags(current: string[], incoming: string[]): string[] {
  const byKey = new Map<string, string>();
  for (const t of current) byKey.set(t.toLowerCase(), t);
  for (const t of incoming) if (!byKey.has(t.toLowerCase())) byKey.set(t.toLowerCase(), t);
  return [...byKey.values()].slice(0, 100);
}

/** Resolve (encontra ou cria) o contato (lead) de um usuário de canal. */
export async function resolveChatContact(input: {
  companyId: string;
  nicheId?: string | null;
  channel: ChatChannel;
  channelUserId: string;
  profile?: ContactProfile;
}): Promise<Lead | null> {
  const { companyId, channel, channelUserId } = input;
  const profile = input.profile ?? {};
  const now = new Date();

  const [existing] = await db
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.companyId, companyId),
        eq(leads.chatChannel, channel),
        eq(leads.channelUserId, channelUserId),
      ),
    )
    .limit(1);

  if (existing) {
    const patch: Partial<Lead> = { lastInteractionAt: now, lastActivityAt: now };
    if (profile.name && isPlaceholderName(existing.name)) patch.name = profile.name;
    if (profile.email && !existing.email) patch.email = profile.email.toLowerCase();
    if (profile.phone && !existing.phone) patch.phone = profile.phone;
    if (!existing.firstInteractionAt) patch.firstInteractionAt = existing.firstInteractionAt ?? now;
    const meta = { ...metaOf(existing) };
    if (profile.gender && !meta.gender) meta.gender = profile.gender;
    if (profile.timezone && !meta.timezone) meta.timezone = profile.timezone;
    if (profile.language && !meta.language) meta.language = profile.language;
    if (profile.intent && !meta.intent) meta.intent = profile.intent;
    patch.metadata = meta;
    const [updated] = await db.update(leads).set(patch).where(eq(leads.id, existing.id)).returning();
    return updated ?? existing;
  }

  // Sem match pelo canal: tenta pelo e-mail do perfil (evita duplicar a pessoa).
  if (profile.email) {
    const emailNorm = profile.email.trim().toLowerCase();
    const [byEmail] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.companyId, companyId), sql`lower(${leads.email}) = ${emailNorm}`))
      .limit(1);
    if (byEmail) {
      const patch: Partial<Lead> = { lastInteractionAt: now, lastActivityAt: now };
      if (!byEmail.channelUserId) patch.channelUserId = channelUserId;
      if (!byEmail.chatChannel) patch.chatChannel = channel;
      if (!byEmail.firstInteractionAt) patch.firstInteractionAt = now;
      const [updated] = await db.update(leads).set(patch).where(eq(leads.id, byEmail.id)).returning();
      return updated ?? byEmail;
    }
  }

  const nicheId = await resolveChatNicheId(companyId, input.nicheId);
  if (!nicheId) return null;
  const stage = await defaultStageForNiche(nicheId);
  const name = profile.name?.trim() || `Visitante (${channel})`;
  let score = 0;
  if (profile.email) score += 15;
  if (profile.phone) score += 15;

  const meta: Record<string, unknown> = {
    tags: [],
    chat_channel: channel,
    ...(profile.gender ? { gender: profile.gender } : {}),
    ...(profile.timezone ? { timezone: profile.timezone } : {}),
    ...(profile.language ? { language: profile.language } : {}),
    ...(profile.intent ? { intent: profile.intent } : {}),
  };

  const [created] = await db
    .insert(leads)
    .values({
      companyId,
      nicheId,
      name,
      email: profile.email?.toLowerCase() ?? null,
      phone: profile.phone ?? null,
      status: stage,
      source: `chat_${channel}`,
      score,
      metadata: meta,
      channelUserId,
      chatChannel: channel,
      firstInteractionAt: now,
      lastInteractionAt: now,
    })
    .returning();
  return created ?? null;
}

export async function touchContact(leadId: string): Promise<void> {
  const now = new Date();
  await db
    .update(leads)
    .set({ lastInteractionAt: now, lastActivityAt: now })
    .where(eq(leads.id, leadId));
}

/** Lê um campo do contato (colunas conhecidas ou metadata/custom). */
export function getContactValue(lead: Lead | null, field: string): unknown {
  if (!lead || !field) return undefined;
  if (field === "name") return lead.name;
  if (field === "email") return lead.email;
  if (field === "phone") return lead.phone;
  if (field === "intent") return metaOf(lead).intent;
  return metaOf(lead)[field];
}

function earliestDate(a: Date | null | undefined, b: Date | null | undefined): Date | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a.getTime() <= b.getTime() ? a : b;
}

/**
 * Grava um campo do contato (coluna ou metadata/custom field).
 * E-mail já pertencente a outro contato da empresa faz MERGE (regra ManyChat):
 * o registro existente vira o canônico e a "casca" atual é neutralizada.
 */
export async function setContactField(
  lead: Lead,
  field: string,
  value: unknown,
): Promise<Lead> {
  if (field === "email" && value) {
    const emailNorm = String(value).trim().toLowerCase();
    if (emailNorm) {
      const [other] = await db
        .select()
        .from(leads)
        .where(
          and(
            eq(leads.companyId, lead.companyId),
            sql`lower(${leads.email}) = ${emailNorm}`,
            ne(leads.id, lead.id),
          ),
        )
        .limit(1);
      if (other) {
        const mergedMeta: Record<string, unknown> = {
          ...metaOf(lead),
          ...metaOf(other),
          tags: mergeTags(getContactTags(other), getContactTags(lead)),
        };
        const [merged] = await db
          .update(leads)
          .set({
            email: emailNorm,
            channelUserId: other.channelUserId ?? lead.channelUserId,
            chatChannel: other.chatChannel ?? lead.chatChannel,
            firstInteractionAt: earliestDate(other.firstInteractionAt, lead.firstInteractionAt),
            lastInteractionAt: new Date(),
            lastActivityAt: new Date(),
            name: isPlaceholderName(other.name) && !isPlaceholderName(lead.name) ? lead.name : other.name,
            phone: other.phone ?? lead.phone,
            metadata: mergedMeta,
          })
          .where(eq(leads.id, other.id))
          .returning();
        // Neutraliza a casca p/ não duplicar buscas por canal/e-mail.
        await db
          .update(leads)
          .set({ email: null, channelUserId: null, chatChannel: null, metadata: { ...metaOf(lead) } })
          .where(eq(leads.id, lead.id));
        return merged ?? other;
      }
    }
  }
  const patch: Record<string, unknown> = { lastActivityAt: new Date() };
  if (field === "name") patch.name = String(value ?? lead.name);
  else if (field === "email") patch.email = value ? String(value).trim().toLowerCase() : lead.email;
  else if (field === "phone") patch.phone = value ? String(value).trim() : lead.phone;
  else patch.metadata = { ...metaOf(lead), [field]: value };

  const [updated] = await db.update(leads).set(patch).where(eq(leads.id, lead.id)).returning();
  return updated ?? lead;
}

export async function addContactTags(lead: Lead, tags: string[]): Promise<{ lead: Lead; added: string[] }> {
  const incoming = normalizeTagList(tags);
  if (!incoming.length) return { lead, added: [] };
  const current = getContactTags(lead);
  const currentKeys = new Set(current.map((t) => t.toLowerCase()));
  const added = incoming.filter((t) => !currentKeys.has(t.toLowerCase()));
  if (!added.length) return { lead, added: [] };
  const merged = mergeTags(current, incoming);
  const [updated] = await db
    .update(leads)
    .set({ metadata: { ...metaOf(lead), tags: merged }, lastActivityAt: new Date() })
    .where(eq(leads.id, lead.id))
    .returning();
  return { lead: updated ?? lead, added };
}

export async function removeContactTags(lead: Lead, tags: string[]): Promise<Lead> {
  const remove = new Set(normalizeTagList(tags).map((t) => t.toLowerCase()));
  if (!remove.size) return lead;
  const remaining = getContactTags(lead).filter((t) => !remove.has(t.toLowerCase()));
  const [updated] = await db
    .update(leads)
    .set({ metadata: { ...metaOf(lead), tags: remaining }, lastActivityAt: new Date() })
    .where(eq(leads.id, lead.id))
    .returning();
  return updated ?? lead;
}

export async function recordChatActivity(
  leadId: string,
  type: string,
  title: string,
  description?: string | null,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await db.insert(leadActivities).values({ leadId, type, title, description: description ?? null, actor: "chat", payload });
}

/** Executa automações vinculadas às tags recém-aplicadas. */
export async function runTagAutomations(companyId: string, lead: Lead, addedTags: string[]): Promise<void> {
  if (!addedTags.length) return;
  const rules = await db
    .select()
    .from(chatTagAutomations)
    .where(and(eq(chatTagAutomations.companyId, companyId), eq(chatTagAutomations.enabled, true)));
  const wanted = new Set(addedTags.map((t) => t.toLowerCase()));
  for (const rule of rules) {
    if (!wanted.has(rule.tagName.toLowerCase())) continue;
    const payload = rule.actionPayload ?? {};
    try {
      if (rule.actionType === "webhook" && typeof payload.url === "string" && payload.url) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 8000);
        await fetch(payload.url, {
          method: typeof payload.method === "string" ? payload.method : "POST",
          headers: { "Content-Type": "application/json", "X-CRM-Event": "tag.applied" },
          body: JSON.stringify({
            event: "tag.applied",
            tag: rule.tagName,
            contact: {
              id: lead.id,
              name: lead.name,
              email: lead.email,
              phone: lead.phone,
              channel: lead.chatChannel,
              tags: getContactTags(lead),
              custom_fields: metaOf(lead),
            },
          }),
          signal: ctrl.signal,
        }).catch(() => undefined);
        clearTimeout(t);
      } else if (rule.actionType === "notify") {
        await recordChatActivity(
          lead.id,
          "tag_automation",
          `Automação: tag "${rule.tagName}" aplicada`,
          typeof payload.note === "string" ? payload.note : null,
          { tag: rule.tagName },
        );
      } else if (rule.actionType === "sequence" && typeof payload.sequence_id === "string") {
        await enrollInSequence(companyId, payload.sequence_id, lead.id);
      }
      // actionType "flow" é tratado pelo engine/processador (requer conversa).
    } catch {
      /* automação nunca derruba o fluxo principal */
    }
  }
}
