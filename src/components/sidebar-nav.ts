/**
 * Dados de navegação da sidebar (separados do componente para manter o
 * sidebar.tsx focado em interação/estado). Itens com adminOnly/operatorOnly
 * são filtrados pelo papel do usuário no render.
 */
import {
  AppWindow, BarChart3, BookOpen, BrainCircuit, Building2, Code2, Gamepad2,
  Inbox, LayoutDashboard, ListOrdered, Megaphone, MessagesSquare, Plug2,
  RadioTower, ScrollText, Send, SlidersHorizontal, SquareKanban, Tags, Target,
  Ticket, TrendingUp, Trophy, Upload, UserCog, Users, Workflow, Zap,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  operatorOnly?: boolean;
}

export interface NavGroupDef {
  id: string;
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroupDef[] = [
  {
    id: "operacao",
    label: "Operação",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/leads", label: "Leads", icon: Users },
      { href: "/listas", label: "Listas", icon: Trophy },
      { href: "/pipeline", label: "Pipeline", icon: SquareKanban },
      { href: "/campaigns", label: "Campanhas", icon: Megaphone },
      { href: "/import", label: "Importar", icon: Upload, operatorOnly: true },
    ],
  },
  {
    id: "chat",
    label: "Chat & Automação",
    items: [
      { href: "/chat", label: "Visão geral", icon: MessagesSquare },
      { href: "/chat/inbox", label: "Inbox", icon: Inbox },
      { href: "/chat/flows", label: "Fluxos", icon: Workflow },
      { href: "/chat/broadcasts", label: "Transmissões", icon: Send },
      { href: "/chat/growth", label: "Gatilhos", icon: Zap },
      { href: "/chat/knowledge", label: "IA & Conhecimento", icon: BrainCircuit },
      { href: "/chat/channels", label: "Canais", icon: RadioTower },
      { href: "/chat/sequences", label: "Sequências", icon: ListOrdered },
      { href: "/chat/tags", label: "Tags & Automações", icon: Tags },
      { href: "/chat/analytics", label: "Chat Analytics", icon: BarChart3 },
    ],
  },
  {
    id: "cx",
    label: "Atendimento & CX",
    items: [
      { href: "/support", label: "Atendimento", icon: Ticket },
      { href: "/knowledge", label: "Conhecimento", icon: BookOpen },
      { href: "/automation", label: "Automação", icon: Workflow },
      { href: "/insights", label: "Insights CX", icon: TrendingUp },
    ],
  },
  {
    id: "igaming",
    label: "iGaming",
    items: [
      { href: "/igaming", label: "Engajamento & Retenção", icon: Gamepad2 },
    ],
  },
  {
    id: "admin",
    label: "Administração",
    items: [
      { href: "/niches", label: "Nichos", icon: Target },
      { href: "/companies", label: "Empresas", icon: Building2 },
      { href: "/integrations", label: "Integrações", icon: Plug2 },
      { href: "/developers", label: "API para desenvolvedores", icon: Code2 },
      { href: "/settings/lead-fields", label: "Campos do lead", icon: SlidersHorizontal, adminOnly: true },
      { href: "/admin/apps", label: "Aplicações", icon: AppWindow, adminOnly: true },
      { href: "/admin/audit", label: "Auditoria & logs", icon: ScrollText, adminOnly: true },
      { href: "/settings/users", label: "Usuários", icon: UserCog, adminOnly: true },
    ],
  },
];

/** Rota ativa: /leads e /chat têm regras especiais (prefixo/exato). */
export function isActiveHref(pathname: string, href: string): boolean {
  if (href === "/leads") return pathname.startsWith("/leads");
  if (href === "/chat") return pathname === "/chat";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Id do grupo que contém a rota atual (para auto-abrir o acordeão). */
export function groupIdOfPath(pathname: string): string | null {
  for (const group of NAV_GROUPS) {
    if (group.items.some((item) => isActiveHref(pathname, item.href))) return group.id;
  }
  return null;
}