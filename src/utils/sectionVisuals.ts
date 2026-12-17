import React from "react";
import {
  BarChart3,
  Brain,
  Briefcase,
  ClipboardList,
  Coins,
  Cpu,
  DoorOpen,
  FileText,
  FolderOpen,
  LayoutDashboard,
  LifeBuoy,
  ListTodo,
  Mail,
  MessageCircle,
  Package,
  PencilLine,
  Send,
  Share2,
  Sparkles,
  TableProperties,
  Timer,
  UserCheck,
  Users,
  Workflow,
} from "lucide-react";
import { EmployeeTieIcon } from "../components/icons/EmployeeTieIcon";
import { FlockIcon } from "../components/icons/FlockIcon";
import { sectionVisualIdFor } from "./dashboardSection";
import {
  SECTION_PALETTE,
  type SectionGroupId,
  type SectionVisualId,
} from "./sectionPalette.ts";

/**
 * The section icon, stroke and chip that the sidebar, Start menu, module setup
 * and page headers all share. Colours and groups live in `sectionPalette.ts`.
 * Every icon is a 2px stroke, including the two custom ones.
 */

export const SECTION_ICON_STROKE = 2;

export type { SectionGroupId, SectionVisualId };

type IconType = React.ComponentType<{
  className?: string;
  style?: React.CSSProperties;
  strokeWidth?: number;
  color?: string;
  size?: number;
}>;

export interface SectionVisual {
  id: SectionVisualId;
  group: SectionGroupId;
  icon: IconType;
  /** Solid icon colour. */
  color: string;
  /** Soft chip fill, the same hue at low opacity. */
  bg: string;
  /** Lucide (or custom) component name, so the glyph stays checkable. */
  glyph: string;
}

const stroke = (Icon: IconType): IconType => {
  const Wrapped: IconType = (props) =>
    React.createElement(Icon, { ...props, strokeWidth: props.strokeWidth ?? SECTION_ICON_STROKE });
  return Wrapped;
};

const chip = (hex: string) => `${hex}1f`;

const ICONS: Record<SectionVisualId, IconType> = {
  dashboard: LayoutDashboard,
  overview: BarChart3,
  tasks: ListTodo,
  meetings: PencilLine,
  rooms: DoorOpen,
  "time-tracking": Timer,
  clients: Users,
  leads: TableProperties,
  employees: EmployeeTieIcon,
  agency: UserCheck,
  projects: Briefcase,
  tickets: LifeBuoy,
  warehouse: Package,
  orders: ClipboardList,
  financial: Coins,
  invoices: FileText,
  rag_ai: Brain,
  automation: Workflow,
  sai: FlockIcon,
  email: Mail,
  social_media: Share2,
  whatsapp: MessageCircle,
  newsletter: Send,
  files: FolderOpen,
  devices: Cpu,
  updates: Sparkles,
};

const build = (id: SectionVisualId): SectionVisual => {
  const palette = SECTION_PALETTE[id];
  return {
    id,
    group: palette.group,
    icon: stroke(ICONS[id]),
    color: palette.color,
    bg: chip(palette.color),
    glyph: palette.glyph,
  };
};

export const SECTION_VISUALS: Record<SectionVisualId, SectionVisual> = {
  dashboard: build("dashboard"),
  overview: build("overview"),
  tasks: build("tasks"),
  meetings: build("meetings"),
  rooms: build("rooms"),
  "time-tracking": build("time-tracking"),
  clients: build("clients"),
  leads: build("leads"),
  employees: build("employees"),
  agency: build("agency"),
  projects: build("projects"),
  tickets: build("tickets"),
  warehouse: build("warehouse"),
  orders: build("orders"),
  financial: build("financial"),
  invoices: build("invoices"),
  rag_ai: build("rag_ai"),
  automation: build("automation"),
  sai: build("sai"),
  email: build("email"),
  social_media: build("social_media"),
  whatsapp: build("whatsapp"),
  newsletter: build("newsletter"),
  files: build("files"),
  devices: build("devices"),
  updates: build("updates"),
};

export const sectionVisual = (id: string): SectionVisual | undefined =>
  SECTION_VISUALS[id as SectionVisualId];

/** Replace a module row's icon and colours when it is a known section. */
export function applySectionVisual<T extends { id: string; icon?: IconType; color?: string; bgColor?: string }>(
  item: T
): T {
  // A menu row for the Dashboard section is drawn as Overview while the Performance Dashboard holds it.
  const visualForItem = sectionVisual(sectionVisualIdFor(item.id));
  if (!visualForItem) return item;
  return {
    ...item,
    icon: visualForItem.icon,
    color: visualForItem.color,
    bgColor: visualForItem.bg,
  };
}
