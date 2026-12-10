// Shared look of the Meeting rooms module ("Zasadačky"): the 16 room icons, the 10 preset
// colours, the coloured room square and the small label helpers every rooms screen uses.
import React from "react";
import {
  BookOpen,
  Building,
  Coffee,
  DoorOpen,
  Leaf,
  Lightbulb,
  Mic,
  Monitor,
  Pencil,
  Phone,
  Presentation,
  Sofa,
  Star,
  Sun,
  Users,
  Video,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { getStoredLanguage, type Language } from "../../utils/translations";
import type { RoomIconKey } from "./types";
import { liftAccent } from "../../utils/accentColor";

/** The module's own accent (sidebar, primary buttons inside the module). */
export const ROOMS_ACCENT = "#d9480f";

/** Text input of the room editors (accent comes from the entity variables of the drawer). */
export const ROOM_INPUT_CLS =
  "h-9 w-full rounded-md border border-gray-200 bg-white px-3 text-ui text-gray-900 shadow-xs placeholder:text-gray-400 focus:border-entity-solid focus:outline-none focus:ring-2 focus:ring-entity-ring";

export type RoomsT = (en: string, sk: string, hu: string) => string;

/** `t(en, sk, hu)` for one language; the rooms screens translate inline like the rest of the app. */
export const roomsT =
  (lang: Language = getStoredLanguage()): RoomsT =>
  (en, sk, hu) =>
    lang === "sk" ? sk : lang === "hu" ? hu : en;

export const ROOM_ICONS: Array<{ key: RoomIconKey; Icon: LucideIcon; en: string; sk: string; hu: string }> = [
  { key: "presentation", Icon: Presentation, en: "Presentation", sk: "Prezentácia", hu: "Prezentáció" },
  { key: "users", Icon: Users, en: "People", sk: "Ľudia", hu: "Emberek" },
  { key: "phone", Icon: Phone, en: "Phone", sk: "Telefón", hu: "Telefon" },
  { key: "lightbulb", Icon: Lightbulb, en: "Light bulb", sk: "Žiarovka", hu: "Villanykörte" },
  { key: "monitor", Icon: Monitor, en: "Screen", sk: "Obrazovka", hu: "Képernyő" },
  { key: "video", Icon: Video, en: "Video", sk: "Video", hu: "Videó" },
  { key: "coffee", Icon: Coffee, en: "Coffee", sk: "Káva", hu: "Kávé" },
  { key: "sofa", Icon: Sofa, en: "Sofa", sk: "Gauč", hu: "Kanapé" },
  { key: "door-open", Icon: DoorOpen, en: "Door", sk: "Dvere", hu: "Ajtó" },
  { key: "building", Icon: Building, en: "Building", sk: "Budova", hu: "Épület" },
  { key: "sun", Icon: Sun, en: "Sun", sk: "Slnko", hu: "Nap" },
  { key: "mic", Icon: Mic, en: "Microphone", sk: "Mikrofón", hu: "Mikrofon" },
  { key: "book-open", Icon: BookOpen, en: "Book", sk: "Kniha", hu: "Könyv" },
  { key: "star", Icon: Star, en: "Star", sk: "Hviezda", hu: "Csillag" },
  { key: "leaf", Icon: Leaf, en: "Leaf", sk: "List", hu: "Levél" },
  { key: "pencil", Icon: Pencil, en: "Pencil", sk: "Ceruzka", hu: "Ceruza" },
];

export const roomIcon = (key: string | null | undefined): LucideIcon =>
  ROOM_ICONS.find((i) => i.key === key)?.Icon ?? DoorOpen;

export const ROOM_COLORS: Array<{ hex: string; en: string; sk: string; hu: string }> = [
  { hex: "#4f46e5", en: "Indigo", sk: "Indigo", hu: "Indigó" },
  { hex: "#2563eb", en: "Blue", sk: "Modrá", hu: "Kék" },
  { hex: "#0284c7", en: "Sky", sk: "Nebeská", hu: "Égkék" },
  { hex: "#0f766e", en: "Teal", sk: "Tyrkysová", hu: "Türkiz" },
  { hex: "#15803d", en: "Green", sk: "Zelená", hu: "Zöld" },
  { hex: "#b45309", en: "Amber", sk: "Jantárová", hu: "Borostyán" },
  { hex: "#c2410c", en: "Orange", sk: "Oranžová", hu: "Narancs" },
  { hex: "#be123c", en: "Rose", sk: "Ružová", hu: "Rózsa" },
  { hex: "#a21caf", en: "Purple", sk: "Fialová", hu: "Lila" },
  { hex: "#4b5563", en: "Gray", sk: "Sivá", hu: "Szürke" },
];

export const isHex = (v: string): boolean => /^#[0-9a-f]{6}$/i.test(v.trim());

/** Max-duration choices of the room editor, in minutes; 0 = no limit. */
export const ROOM_MAX_CHOICES = [30, 60, 120, 180, 240, 480, 720, 1440, 0];
/** Longest booking the server accepts (api/rooms_lib.php caps max_minutes at 1440). */
export const ROOM_MAX_LIMIT = 1440;

/** "30 min", "1 h", "1 h 30 min", "8 h". */
export const formatMinutes = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
};

export const maxLabel = (maxMinutes: number | null, t: RoomsT): string =>
  maxMinutes && maxMinutes > 0 ? formatMinutes(maxMinutes) : t("No limit", "Bez limitu", "Nincs korlát");

/** Slovak/English plural pick: one (1), few (2–4, Slovak only), many. Hungarian has no plural after numbers. */
export const plural = (n: number, lang: "en" | "sk" | "hu", one: string, few: string, many: string): string => {
  if (n === 1) return one;
  if (lang === "sk" && n >= 2 && n <= 4) return few;
  return many;
};

/** A colour tint that works in light and dark mode (mixes into transparent, not into white). */
export const tint = (hex: string, pct: number): string => `color-mix(in srgb, ${hex} ${pct}%, transparent)`;

/** The coloured square with the room's icon (`.rb` of the canvas). */
export const RoomBadge: React.FC<{ icon: string; color: string; size?: "sm" | "md" | "lg"; className?: string }> = ({
  icon,
  color,
  size = "md",
  className = "",
}) => {
  const Icon = roomIcon(icon);
  const box = size === "lg" ? "size-10" : size === "sm" ? "size-6" : "size-8";
  const glyph = size === "lg" ? "size-5" : size === "sm" ? "size-3.5" : "size-4";
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-md ${box} ${className}`}
      style={{ color: liftAccent(color), backgroundColor: tint(color, 14) }}
    >
      <Icon className={glyph} />
    </span>
  );
};

/** Error codes of api/rooms.php as sentences. */
export const roomsErrorText = (code: string, t: RoomsT, data: Record<string, unknown> = {}): string => {
  switch (code) {
    case "conflict":
      return t("The room is already booked at that time.", "Zasadačka je v tom čase už obsadená.", "A tárgyaló ekkor már foglalt.");
    case "too_long":
      return t(
        `This room can be booked for at most ${formatMinutes(Number(data.maxMinutes) || 0)}.`,
        `Túto zasadačku možno rezervovať najviac na ${formatMinutes(Number(data.maxMinutes) || 0)}.`,
        `Ez a tárgyaló legfeljebb ${formatMinutes(Number(data.maxMinutes) || 0)} időtartamra foglalható.`,
      );
    case "in_past":
      return t("That time has already passed.", "Tento čas už uplynul.", "Ez az időpont már elmúlt.");
    case "outside_hours":
      return t("Outside the bookable hours.", "Mimo času, keď sa dá rezervovať.", "A foglalható időn kívül esik.");
    case "weekend":
      return t("Rooms cannot be booked at weekends.", "Cez víkend sa zasadačky nerezervujú.", "Hétvégére nem lehet tárgyalót foglalni.");
    case "too_far_ahead":
      return t("That is too far ahead.", "Tak ďaleko dopredu sa rezervovať nedá.", "Ilyen messzire előre nem lehet foglalni.");
    case "room_inactive":
      return t("This room is switched off.", "Táto zasadačka je vypnutá.", "Ez a tárgyaló ki van kapcsolva.");
    case "invalid_range":
      return t("The end must be after the start.", "Koniec musí byť po začiatku.", "A végnek a kezdés után kell lennie.");
    case "forbidden":
      return t("You are not allowed to do this.", "Na toto nemáte oprávnenie.", "Ehhez nincs jogosultsága.");
    case "not_found":
      return t("It no longer exists.", "Už neexistuje.", "Már nem létezik.");
    case "module_disabled":
      return t("The Meeting rooms module is switched off.", "Modul Zasadačky je vypnutý.", "A Tárgyalók modul ki van kapcsolva.");
    case "remote_unavailable":
      return t(
        "The room's owner cannot be reached right now, so nothing can be booked or changed. Try again in a moment.",
        "Majiteľ zasadačky je momentálne nedostupný, preto sa nedá rezervovať ani meniť. Skúste to o chvíľu.",
        "A tárgyaló tulajdonosa most nem érhető el, ezért nem lehet foglalni vagy módosítani. Próbálja újra egy pillanat múlva.",
      );
    case "remote_unauthorized":
      return t(
        "The owner did not accept the key. Check the key, or ask for a new one.",
        "Majiteľ kľúč neprijal. Skontrolujte kľúč alebo si vypýtajte nový.",
        "A tulajdonos nem fogadta el a kulcsot. Ellenőrizze a kulcsot, vagy kérjen újat.",
      );
    case "invalid_url":
      return t(
        "That is not a valid share URL (it must be https and end in rooms_share.php?room=…).",
        "Toto nie je platná zdieľacia adresa (musí byť https a končiť na rooms_share.php?room=…).",
        "Ez nem érvényes megosztási cím (https-nek kell lennie, és rooms_share.php?room=… végződéssel).",
      );
    case "already_added":
      return t("This room is already added.", "Táto zasadačka je už pridaná.", "Ez a tárgyaló már hozzá van adva.");
    case "network":
      return t("No connection to the server.", "Bez spojenia so serverom.", "Nincs kapcsolat a szerverrel.");
    case "invalid_input":
      return t("Some fields are not filled in correctly.", "Niektoré polia nie sú vyplnené správne.", "Néhány mező hibásan van kitöltve.");
    default:
      return t("Something went wrong. Try again.", "Niečo sa pokazilo. Skúste to znova.", "Valami hiba történt. Próbálja újra.");
  }
};
