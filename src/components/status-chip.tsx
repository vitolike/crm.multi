import { Chip, ChipLabel } from "@heroui/react/chip";
import type { Stage } from "@/db/schema";
import { stageColor, stageLabel } from "@/lib/format";

type ChipColor = "success" | "warning" | "danger" | "accent" | "default";

function colorFor(key: string): ChipColor {
  if (["ganho", "ativo", "primeiro_deposito", "atendido", "qualificado"].includes(key)) return "success";
  if (["perdido", "risco"].includes(key)) return "danger";
  if (["contato", "kyc_pendente", "cadastro", "agendado"].includes(key)) return "warning";
  if (["proposta", "novo"].includes(key)) return "accent";
  return "default";
}

export function StatusChip({ status, stages }: { status: string; stages?: Stage[] | null }) {
  const color = stageColor(stages, status);
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
        aria-hidden
      />
      <Chip color={colorFor(status)} variant="soft" size="sm">
        <ChipLabel>{stageLabel(stages, status)}</ChipLabel>
      </Chip>
    </span>
  );
}
