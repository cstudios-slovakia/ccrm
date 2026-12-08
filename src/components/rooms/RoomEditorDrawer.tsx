// Room editor drawer of Settings → Meeting rooms (canvas RoomEditor.dc.html): name, description,
// capacity, max time chips, icon picker, colour with custom hex, live preview, active switch.
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, LoaderCircle, Trash2, X } from "lucide-react";
import { Switch } from "../ui/Switch";
import { RoomShareCard } from "./RoomShareCard";
import { RoomRulesFields } from "./RoomRulesFields";
import type { RoomBookingRules } from "../../utils/roomBooking";
import { entityAccentStyle } from "../../utils/entityAccent";
import type { Room, RoomInput } from "./types";
import {
  ROOMS_ACCENT,
  ROOM_COLORS,
  ROOM_ICONS,
  ROOM_MAX_CHOICES,
  ROOM_MAX_LIMIT,
  ROOM_INPUT_CLS,
  RoomBadge,
  formatMinutes,
  isHex,
  maxLabel,
  tint,
  type RoomsT,
} from "./roomVisuals";

export { ROOM_INPUT_CLS };

const blank = (rules: RoomBookingRules): RoomInput => ({
  rules,
  name: "",
  description: "",
  capacity: null,
  maxMinutes: 120,
  icon: "presentation",
  color: ROOM_COLORS[0].hex,
  active: true,
});

export const RoomEditorDrawer: React.FC<{
  room: Room | null;
  t: RoomsT;
  onClose: () => void;
  onSave: (input: RoomInput) => Promise<void>;
  /** Company rules: where a new room, or one without its own rules, starts. */
  defaultRules: RoomBookingRules;
  onDelete?: (room: Room) => void;
  /** The room changed outside the form (sharing switched on, a new key): keep the list current. */
  onRoomChange?: (room: Room) => void;
}> = ({ room, t, onClose, onSave, defaultRules, onDelete, onRoomChange }) => {
  const [draft, setDraft] = useState<RoomInput>(() =>
    room
      ? {
          id: room.id,
          name: room.name,
          description: room.description,
          capacity: room.capacity,
          maxMinutes: room.maxMinutes ?? 0,
          icon: room.icon,
          color: room.color,
          active: room.active,
          rules: room.rules ?? defaultRules,
        }
      : blank(defaultRules),
  );
  const [hexText, setHexText] = useState(draft.color);
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const customHoursRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = <K extends keyof RoomInput>(key: K, value: RoomInput[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const title = draft.name.trim() || t("New room", "Nová zasadačka", "Új tárgyaló");
  const max = draft.maxMinutes ?? 0;
  // "Custom" is open when the user picked it or the saved maximum is not one of the chips.
  const [customMax, setCustomMax] = useState(() => !ROOM_MAX_CHOICES.includes(draft.maxMinutes ?? 0));
  const customH = Math.floor(max / 60);
  const customM = max % 60;
  const setCustom = (h: number, m: number) =>
    set("maxMinutes", Math.min(ROOM_MAX_LIMIT, Math.max(0, h) * 60 + Math.min(59, Math.max(0, m))));
  const digitsOf = (value: string) => Number(value.replace(/\D/g, "").slice(0, 2) || 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      setNameError(true);
      nameRef.current?.focus();
      return;
    }
    // An empty custom length would save as "no limit"; make the user enter one or pick No limit.
    if (customMax && max <= 0) {
      customHoursRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      await onSave({ ...draft, name: draft.name.trim(), description: draft.description.trim() });
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}
      className="fixed inset-0 z-[1000] flex justify-end bg-gray-900/45"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-label={room ? t("Edit room", "Úprava zasadačky", "Tárgyaló szerkesztése") : t("New room", "Nová zasadačka", "Új tárgyaló")}
        data-testid="room-editor-drawer"
        className="flex h-full w-full max-w-lg flex-col border-l border-gray-200 bg-white shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-gray-200 px-5 py-4">
          <RoomBadge icon={draft.icon} color={draft.color} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="type-overline text-gray-500">{t("Meeting room", "Zasadačka", "Tárgyaló")}</div>
            <h2 className="type-panel-title truncate text-gray-900">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Zavrieť", "Bezárás")}
            className="inline-flex size-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          <label className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Name", "Názov", "Név")}</span>
            <input
              ref={nameRef}
              className={`${ROOM_INPUT_CLS} ${nameError ? "border-rose-400" : ""}`}
              value={draft.name}
              maxLength={120}
              aria-invalid={nameError || undefined}
              onChange={(e) => {
                set("name", e.target.value);
                if (e.target.value.trim()) setNameError(false);
              }}
              placeholder={t("E.g. Large meeting room", "Napr. Veľká zasadačka", "Pl. Nagy tárgyaló")}
              data-testid="room-editor-name"
            />
            {nameError && (
              <span className="type-meta text-rose-600">{t("Fill in the name.", "Vyplňte názov.", "Adja meg a nevet.")}</span>
            )}
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Description", "Popis", "Leírás")}</span>
            <span className="type-meta -mt-1 font-normal text-gray-500">
              {t("Location, seats, equipment, rules", "Umiestnenie, počet miest, vybavenie, pravidlá", "Hely, férőhely, felszereltség, szabályok")}
            </span>
            <textarea
              className={`${ROOM_INPUT_CLS} h-auto py-2`}
              rows={3}
              maxLength={2000}
              value={draft.description}
              onChange={(e) => set("description", e.target.value)}
            />
          </label>

          <label className="flex max-w-56 flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Seats (optional)", "Počet miest (nepovinné)", "Férőhely (nem kötelező)")}</span>
            <input
              className={`${ROOM_INPUT_CLS} tabular-nums`}
              inputMode="numeric"
              value={draft.capacity ?? ""}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
                set("capacity", digits ? Number(digits) : null);
              }}
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Longest booking", "Maximálny čas rezervácie", "Leghosszabb foglalás")}</span>
            <div className="flex flex-wrap gap-1.5" role="radiogroup">
              {ROOM_MAX_CHOICES.map((m) => {
                const on = !customMax && m === max;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setCustomMax(false);
                      set("maxMinutes", m);
                    }}
                    className={`h-8 rounded-md border px-2.5 text-ui font-semibold shadow-xs transition-colors ${
                      on ? "border-entity-solid bg-entity-subtle text-entity-text" : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
                    }`}
                  >
                    {m === 0 ? t("No limit", "Bez limitu", "Nincs korlát") : formatMinutes(m)}
                  </button>
                );
              })}
              <button
                type="button"
                role="radio"
                aria-checked={customMax}
                onClick={() => {
                  setCustomMax(true);
                  if (max <= 0) set("maxMinutes", 90);
                }}
                className={`h-8 rounded-md border px-2.5 text-ui font-semibold shadow-xs transition-colors ${
                  customMax ? "border-entity-solid bg-entity-subtle text-entity-text" : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
                }`}
              >
                {t("Custom", "Vlastný", "Egyéni")}
              </button>
            </div>
            {customMax && (
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5">
                  <input
                    ref={customHoursRef}
                    className={`${ROOM_INPUT_CLS} w-16 tabular-nums`}
                    inputMode="numeric"
                    aria-invalid={max <= 0}
                    aria-label={t("Hours", "Hodiny", "Óra")}
                    value={String(customH)}
                    onChange={(e) => setCustom(digitsOf(e.target.value), customM)}
                  />
                  <span className="text-ui text-gray-600">h</span>
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    className={`${ROOM_INPUT_CLS} w-16 tabular-nums`}
                    inputMode="numeric"
                    aria-label={t("Minutes", "Minúty", "Perc")}
                    value={String(customM)}
                    onChange={(e) => setCustom(customH, digitsOf(e.target.value))}
                  />
                  <span className="text-ui text-gray-600">min</span>
                </label>
                <span className="type-meta font-normal text-gray-500">{t("at most 24 h", "najviac 24 h", "legfeljebb 24 óra")}</span>
              </div>
            )}
            <span className="type-meta font-normal text-gray-500">
              {t("A longer booking cannot be made.", "Dlhšiu rezerváciu systém nedovolí vytvoriť.", "Hosszabb foglalást a rendszer nem enged.")}
            </span>
          </div>

          <RoomRulesFields rules={draft.rules ?? defaultRules} t={t} onChange={(rules) => set("rules", rules)} />

          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Icon", "Ikona", "Ikon")}</span>
            <div className="grid grid-cols-8 gap-2" role="radiogroup">
              {ROOM_ICONS.map(({ key, Icon, en, sk, hu }) => {
                const on = key === draft.icon;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={t(en, sk, hu)}
                    title={t(en, sk, hu)}
                    onClick={() => set("icon", key)}
                    className={`flex aspect-square items-center justify-center rounded-md border transition-colors ${
                      on ? "" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                    }`}
                    style={on ? { borderColor: draft.color, color: draft.color, backgroundColor: tint(draft.color, 12) } : undefined}
                  >
                    <Icon className="size-4.5" />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Colour", "Farba", "Szín")}</span>
            <div className="flex flex-wrap items-center gap-2" role="radiogroup">
              {ROOM_COLORS.map((c) => {
                const on = c.hex.toLowerCase() === draft.color.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={t(c.en, c.sk, c.hu)}
                    title={t(c.en, c.sk, c.hu)}
                    onClick={() => {
                      set("color", c.hex);
                      setHexText(c.hex);
                    }}
                    className="flex size-8 items-center justify-center rounded-full border-2 border-white text-white"
                    style={{ backgroundColor: c.hex, boxShadow: `0 0 0 2px ${on ? c.hex : "transparent"}` }}
                  >
                    {on && <Check className="size-3.5" />}
                  </button>
                );
              })}
              <input
                className={`${ROOM_INPUT_CLS} w-28 tabular-nums ${isHex(hexText) ? "" : "border-rose-400"}`}
                value={hexText}
                maxLength={7}
                aria-label={t("Custom colour (hex)", "Vlastná farba (hex)", "Egyéni szín (hex)")}
                onChange={(e) => {
                  let v = e.target.value.trim();
                  if (v && !v.startsWith("#")) v = `#${v}`;
                  setHexText(v);
                  if (isHex(v)) set("color", v.toLowerCase());
                }}
                data-testid="room-editor-hex"
              />
            </div>
            <span className="type-meta font-normal text-gray-500">
              {t(
                "The colour tells the room apart in the schedule and the calendar.",
                "Farbou sa zasadačka odlišuje v rozvrhu a v kalendári.",
                "A szín különbözteti meg a tárgyalót a beosztásban és a naptárban.",
              )}
            </span>
          </div>

          <div className="flex flex-col gap-2.5 rounded-md border border-gray-200/80 bg-gray-50 p-3">
            <span className="type-overline text-gray-500">{t("Preview", "Náhľad", "Előnézet")}</span>
            <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2.5">
              <div className="flex items-center gap-2.5 rounded-md border border-gray-200 bg-white px-2.5 py-2">
                <RoomBadge icon={draft.icon} color={draft.color} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <b className="truncate text-ui text-gray-900">{title}</b>
                  <span className="type-meta text-gray-500">
                    {t("max.", "max.", "max.")} {maxLabel(max, t).toLowerCase()}
                  </span>
                </span>
              </div>
              <div
                className="rounded-md border px-2 py-1.5 text-caption"
                style={{ backgroundColor: tint(draft.color, 12), borderColor: tint(draft.color, 40) }}
              >
                <b className="text-gray-900">{t("Stand-up", "Porada", "Megbeszélés")}</b>
                <br />
                <span className="tabular-nums text-gray-600">9:00 – 10:00</span>
              </div>
            </div>
          </div>

          {room && room.share && <RoomShareCard room={room} t={t} onChange={(r) => onRoomChange?.(r)} />}

          <label className="flex items-center gap-2.5">
            <Switch checked={draft.active} onChange={(v) => set("active", v)} label={t("Active", "Aktívna", "Aktív")} />
            <span className="text-ui">
              <b className="text-gray-900">{t("Active", "Aktívna", "Aktív")}</b>{" "}
              <span className="type-meta text-gray-500">
                · {t("offered when booking", "ponúka sa pri rezervácii", "foglaláskor felkínálva")}
              </span>
            </span>
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          {room && onDelete && (
            <button
              type="button"
              onClick={() => onDelete(room)}
              className="mr-auto inline-flex h-9 items-center gap-2 rounded-md px-3 text-ui font-semibold text-rose-700 hover:bg-rose-50"
              data-testid="room-editor-delete"
            >
              <Trash2 className="size-4" />
              {t("Delete", "Odstrániť", "Törlés")}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-md border border-gray-200 bg-white px-3.5 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300"
          >
            {t("Cancel", "Zrušiť", "Mégse")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-entity-solid px-3.5 text-ui font-semibold text-white shadow-xs hover:bg-entity-solid-hover disabled:opacity-50"
            data-testid="room-editor-save"
          >
            {saving && <LoaderCircle className="size-4 animate-spin" />}
            {t("Save", "Uložiť", "Mentés")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
};
