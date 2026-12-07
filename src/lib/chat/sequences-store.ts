import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatSequenceEnrollments, chatSequences, type SequenceStep } from "@/db/schema";

/** Primeiro envio da sequence: agora + delay do passo 0. */
function nextSendForStep(step: SequenceStep | undefined, from: Date): Date | null {
  if (!step) return null;
  const hours = Number(step.delay_hours ?? 0) || 0;
  return new Date(from.getTime() + hours * 3600_000);
}

/** Inscreve um contato numa sequence (idempotente por sequência+contato). */
export async function enrollInSequence(companyId: string, sequenceId: string, leadId: string) {
  const [seq] = await db
    .select()
    .from(chatSequences)
    .where(and(eq(chatSequences.id, sequenceId), eq(chatSequences.companyId, companyId)))
    .limit(1);
  if (!seq || !seq.isActive) return null;
  const steps = (seq.steps ?? []) as SequenceStep[];
  if (!steps.length) return null;

  const now = new Date();
  const [existing] = await db
    .select()
    .from(chatSequenceEnrollments)
    .where(
      and(
        eq(chatSequenceEnrollments.sequenceId, sequenceId),
        eq(chatSequenceEnrollments.leadId, leadId),
      ),
    )
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(chatSequenceEnrollments)
    .values({
      companyId,
      sequenceId,
      leadId,
      currentStep: 0,
      nextSendAt: nextSendForStep(steps[0], now),
      status: "active",
    })
    .returning();
  return created ?? null;
}

export async function unenrollFromSequence(sequenceId: string, leadId: string): Promise<void> {
  await db
    .update(chatSequenceEnrollments)
    .set({ status: "paused" })
    .where(
      and(
        eq(chatSequenceEnrollments.sequenceId, sequenceId),
        eq(chatSequenceEnrollments.leadId, leadId),
      ),
    );
}

export { nextSendForStep };
