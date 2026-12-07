import type { cxSegments } from "@/db/schema";

/** Serializador de segmento (compartilhado entre rotas; route.ts não exporta helpers). */
export function segmentToApi(s: typeof cxSegments.$inferSelect) {
  return {
    id: s.id, name: s.name, definition: s.definition, is_dynamic: s.isDynamic,
    member_count: s.memberCount, member_ids: s.memberIds ?? [],
  };
}
