import type { ClassValue } from "clsx";
import { cn } from "../utils/cn";

/**
 * Tremor cx utility. The same merge as `cn`: plain tailwind-merge read the type-role sizes
 * (`text-ui`) as colours and dropped them next to `text-gray-900`, so such controls fell back
 * to the inherited 16px (the header's "Add new" button was twice the size of its neighbours).
 */
export function cx(...args: ClassValue[]): string {
  return cn(...args);
}

/** Tremor focusInput — entity-accent aware */
export const focusInput = [
  "focus:ring-2",
  "focus:ring-entity-ring",
  "focus:border-entity-solid",
];

/** Tremor focusRing — entity-accent aware */
export const focusRing = [
  "outline outline-offset-2 outline-0 focus-visible:outline-2",
  "outline-entity-solid",
];

/** Tremor hasErrorInput */
export const hasErrorInput = [
  "ring-2",
  "border-red-500",
  "ring-red-200",
];
