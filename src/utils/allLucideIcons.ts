import * as Icons from "lucide-react";
import type { ComponentType } from "react";

export type LucidePickerMap = Record<string, ComponentType<{ className?: string }>>;

/** Full Lucide catalog, loaded lazily only when an icon-picker modal opens. */
export const ALL_LUCIDE_ICON_MAP = Icons as unknown as LucidePickerMap;

export const ALL_LUCIDE_ICON_NAMES: string[] = Object.keys(Icons).filter(
  (key) => /^[A-Z][a-zA-Z0-9]*$/.test(key) && key !== "createReactComponent" && key !== "Icon"
);
