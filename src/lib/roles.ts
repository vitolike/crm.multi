import type { UserRole } from "@/db/schema";

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: "Administrador",
  operator: "Operador",
  viewer: "Visualizador",
};

export const canEditLeads = (role?: string | null) => role === "admin" || role === "operator";
export const isAdmin = (role?: string | null) => role === "admin";
