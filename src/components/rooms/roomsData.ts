// Loading and formatting shared by every Meeting rooms screen.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "../../utils/translations";
import { RoomsApiError, roomsApi } from "./roomsApi";
import type { RoomReservation, RoomsBootstrap } from "./types";

export const LOCALES: Record<Language, string> = { en: "en-GB", sk: "sk-SK", hu: "hu-HU" };

/** "9:00", "17:30" — the app writes hours without a leading zero. */
export const fmtTime = (d: Date | number): string => {
  const x = typeof d === "number" ? new Date(d) : d;
  return `${x.getHours()}:${String(x.getMinutes()).padStart(2, "0")}`;
};

export const fmtRange = (start: number, end: number): string => `${fmtTime(start)} – ${fmtTime(end)}`;

/** "7. 12." (sk), "7 Dec" (en), "dec. 7." (hu). */
export const fmtShortDate = (d: Date | number, lang: Language): string => {
  const x = typeof d === "number" ? new Date(d) : d;
  if (lang === "sk") return `${x.getDate()}. ${x.getMonth() + 1}.`;
  return new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "short" }).format(x);
};

/** "7. 12. 2026" (sk) and the locale's numeric date elsewhere. */
export const fmtDate = (d: Date | number, lang: Language): string => {
  const x = typeof d === "number" ? new Date(d) : d;
  if (lang === "sk") return `${x.getDate()}. ${x.getMonth() + 1}. ${x.getFullYear()}`;
  return new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "short", year: "numeric" }).format(x);
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const fmtWeekday = (d: Date | number, lang: Language, style: "long" | "short" = "long"): string =>
  cap(new Intl.DateTimeFormat(LOCALES[lang], { weekday: style }).format(typeof d === "number" ? new Date(d) : d));

/** "Pondelok 7. 12." */
export const fmtDayLabel = (d: Date | number, lang: Language): string => `${fmtWeekday(d, lang)} ${fmtShortDate(d, lang)}`;

export const fmtMonth = (d: Date | number, lang: Language): string =>
  cap(new Intl.DateTimeFormat(LOCALES[lang], { month: "long", year: "numeric" }).format(typeof d === "number" ? new Date(d) : d));

/** "dnes", "zajtra" or the short date. */
export const fmtRelativeDay = (d: number, lang: Language, now = Date.now()): string => {
  const a = new Date(d);
  const b = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(a) - day(b)) / 86400000);
  if (diff === 0) return lang === "sk" ? "dnes" : lang === "hu" ? "ma" : "today";
  if (diff === 1) return lang === "sk" ? "zajtra" : lang === "hu" ? "holnap" : "tomorrow";
  return fmtShortDate(a, lang);
};

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("") || "?";

export const ms = (iso: string): number => Date.parse(iso);

export interface RoomsDataState {
  data: RoomsBootstrap | null;
  error: string | null;
  loading: boolean;
  reload: () => Promise<RoomsBootstrap | null>;
  /** Replace or add reservations locally after a save, without a round trip. */
  patchReservations: (upsert: RoomReservation[], removeIds?: string[]) => void;
}

/**
 * Rooms, rules, caps and the reservations of one window. The window is given in epoch ms so a
 * new Date object every render does not refetch. Changing the window keeps the old data on
 * screen until the new answer arrives.
 */
export function useRoomsData(fromMs: number, toMs: number, enabled = true): RoomsDataState {
  const [data, setData] = useState<RoomsBootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  const reload = useCallback(async (): Promise<RoomsBootstrap | null> => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const next = await roomsApi.bootstrap(new Date(fromMs), new Date(toMs));
      if (mine === seq.current) {
        setData(next);
        setError(null);
      }
      return next;
    } catch (err) {
      if (mine === seq.current) setError(err instanceof RoomsApiError ? err.code : "request_failed");
      return null;
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [fromMs, toMs]);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  const patchReservations = useCallback((upsert: RoomReservation[], removeIds: string[] = []) => {
    setData((d) => {
      if (!d) return d;
      const drop = new Set([...removeIds, ...upsert.map((r) => r.id)]);
      const reservations = [...d.reservations.filter((r) => !drop.has(r.id)), ...upsert].sort(
        (a, b) => ms(a.start) - ms(b.start),
      );
      return { ...d, reservations };
    });
  }, []);

  return { data, error, loading, reload, patchReservations };
}

/** Phone layout (below Tailwind's `sm`). */
export function usePhone(): boolean {
  const query = "(max-width: 639px)";
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

export const showToast = (
  message: string,
  action?: { label: string; onClick: () => void } | "error" | "warning",
): void => {
  const fn = (window as unknown as { showToast?: (m: string, a?: unknown) => void }).showToast;
  if (fn) fn(message, action);
};
