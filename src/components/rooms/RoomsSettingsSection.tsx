// Settings → Meeting rooms (canvas SettingsRooms.dc.html): the room list (drag to reorder, active
// switch, edit, delete) and the booking rules card. Rooms and rules live in api/rooms.php.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { GripVertical, Info, Link2, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { SectionCard } from "../settings/SectionCard";
import { Switch } from "../ui/Switch";
import { CustomSelect } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import type { Language } from "../../utils/translations";
import { DEFAULT_ROOM_BOOKING_RULES, type RoomBookingRules } from "../../utils/roomBooking";
import { RoomsApiError, roomsApi } from "./roomsApi";
import type { Room, RoomInput } from "./types";
import { RoomEditorDrawer } from "./RoomEditorDrawer";
import { ExternalRoomDrawer } from "./ExternalRoomDrawer";
import { ROOMS_ACCENT, RoomBadge, maxLabel, plural, roomsErrorText, roomsT } from "./roomVisuals";
import { entityAccentStyle } from "../../utils/entityAccent";

const toast = (msg: string, kind?: "error") => {
  const show = (window as unknown as { showToast?: (m: string, k?: string) => void }).showToast;
  if (show) show(msg, kind);
};

const clock = (minute: number) => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;
const LOOK_AHEAD = [7, 14, 30, 60, 90, 180, 365];
const GRID = "grid grid-cols-[1.75rem_minmax(12rem,1.2fr)_minmax(14rem,2fr)_7rem_5.5rem_5rem] items-center gap-x-4";

export const RoomsSettingsSection: React.FC<{ lang: Language; canEdit: boolean }> = ({ lang, canEdit }) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [rules, setRules] = useState<RoomBookingRules>(DEFAULT_ROOM_BOOKING_RULES);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Room | "new" | "new-external" | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [savingRules, setSavingRules] = useState(false);
  const [confirm, confirmNode] = useConfirmDialog();

  const load = useCallback(async () => {
    try {
      const now = new Date();
      const data = await roomsApi.bootstrap(now, new Date(now.getTime() + 86400000));
      setRooms(data.rooms);
      setRules(data.settings);
      setLoadError(null);
    } catch (err) {
      setLoadError(roomsErrorText(err instanceof RoomsApiError ? err.code : "", t));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (err: unknown) => {
    const e = err instanceof RoomsApiError ? err : null;
    toast(roomsErrorText(e?.code ?? "", t, e?.data), "error");
  };

  const saveRoom = async (input: RoomInput) => {
    try {
      const { room } = await roomsApi.saveRoom(input);
      setRooms((list) =>
        input.id ? (list ?? []).map((r) => (r.id === room.id ? room : r)) : [...(list ?? []), room],
      );
      setEditing(null);
      toast(t("Room saved", "Zasadačka uložená", "Tárgyaló mentve"));
    } catch (err) {
      fail(err);
    }
  };

  const toggleActive = async (room: Room, active: boolean) => {
    setRooms((list) => (list ?? []).map((r) => (r.id === room.id ? { ...r, active } : r)));
    try {
      await roomsApi.saveRoom({
        id: room.id,
        name: room.name,
        description: room.description,
        capacity: room.capacity,
        maxMinutes: room.maxMinutes ?? 0,
        icon: room.icon,
        color: room.color,
        active,
      });
    } catch (err) {
      setRooms((list) => (list ?? []).map((r) => (r.id === room.id ? { ...r, active: room.active } : r)));
      fail(err);
    }
  };

  const deleteRoom = async (room: Room) => {
    const external = !!room.external;
    const ok = await confirm({
      title: external
        ? t(`Remove “${room.name}”?`, `Odstrániť „${room.name}“?`, `Eltávolítja: „${room.name}”?`)
        : t(`Delete “${room.name}”?`, `Odstrániť „${room.name}“?`, `Törli: „${room.name}”?`),
      message: external
        ? t(
            `The room stays with its owner (${room.external?.ownerTitle ?? ""}). It disappears from your schedule, and your own bookings in it are cancelled there.`,
            `Zasadačka zostáva u majiteľa (${room.external?.ownerTitle ?? ""}). Zmizne z vášho rozvrhu a vaše rezervácie v nej sa tam zrušia.`,
            `A tárgyaló a tulajdonosánál marad (${room.external?.ownerTitle ?? ""}). Eltűnik a beosztásából, és az Ön foglalásai ott lemondásra kerülnek.`,
          )
        : t(
            "The room and its booking history are removed. This cannot be undone.",
            "Zasadačka aj história jej rezervácií sa odstránia. Nedá sa to vrátiť späť.",
            "A tárgyaló és a foglalási előzményei törlődnek. Ez nem vonható vissza.",
          ),
      confirmLabel: external ? t("Remove", "Odstrániť", "Eltávolítás") : t("Delete", "Odstrániť", "Törlés"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
      danger: true,
    });
    if (!ok) return;
    try {
      await roomsApi.deleteRoom(room.id, false);
    } catch (err) {
      if (!(err instanceof RoomsApiError) || err.code !== "room_has_reservations") return fail(err);
      const count = Number(err.data.count) || 0;
      const really = await confirm({
        title: t("The room has upcoming bookings", "Zasadačka má budúce rezervácie", "A tárgyalónak vannak jövőbeli foglalásai"),
        message: external
          ? t(
              `${count} of your ${plural(count, "en", "upcoming booking", "", "upcoming bookings")} will be cancelled at the owner (${room.external?.ownerTitle ?? ""}) and removed here. Remove the room anyway?`,
              `${count} ${plural(count, "sk", "vaša budúca rezervácia sa zruší", "vaše budúce rezervácie sa zrušia", "vašich budúcich rezervácií sa zruší")} u majiteľa (${room.external?.ownerTitle ?? ""}) a odstránia sa aj tu. Napriek tomu zasadačku odstrániť?`,
              `${count} jövőbeli foglalása lemondásra kerül a tulajdonosnál (${room.external?.ownerTitle ?? ""}), és itt is törlődik. Mégis eltávolítja a tárgyalót?`,
            )
          : t(
          `${count} ${plural(count, "en", "upcoming booking", "", "upcoming bookings")} will be cancelled and their authors notified. Delete anyway?`,
          `${count} ${plural(count, "sk", "budúca rezervácia sa zruší", "budúce rezervácie sa zrušia", "budúcich rezervácií sa zruší")} a ich autorom príde upozornenie. Napriek tomu odstrániť?`,
          `${count} jövőbeli foglalás törlődik, és a foglalók értesítést kapnak. Mégis törli?`,
        ),
        confirmLabel: external
          ? t("Remove and cancel my bookings", "Odstrániť a zrušiť moje rezervácie", "Eltávolítás és saját foglalások lemondása")
          : t("Delete and cancel bookings", "Odstrániť a zrušiť rezervácie", "Törlés és foglalások lemondása"),
        cancelLabel: t("Keep the room", "Ponechať zasadačku", "Tárgyaló megtartása"),
        danger: true,
      });
      if (!really) return;
      try {
        await roomsApi.deleteRoom(room.id, true);
      } catch (err2) {
        return fail(err2);
      }
    }
    setRooms((list) => (list ?? []).filter((r) => r.id !== room.id));
    setEditing(null);
    toast(external ? t("Room removed", "Zasadačka odstránená", "Tárgyaló eltávolítva") : t("Room deleted", "Zasadačka odstránená", "Tárgyaló törölve"));
  };

  const commitOrder = async (next: Room[]) => {
    const before = rooms;
    setRooms(next);
    try {
      await roomsApi.reorderRooms(next.map((r) => r.id));
    } catch (err) {
      setRooms(before);
      fail(err);
    }
  };

  const move = (id: string, to: number) => {
    if (!rooms) return;
    const from = rooms.findIndex((r) => r.id === id);
    if (from < 0 || to < 0 || to >= rooms.length || from === to) return;
    const next = [...rooms];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    void commitOrder(next);
  };

  const saveRules = async (patch: Partial<RoomBookingRules>) => {
    const next = { ...rules, ...patch };
    if (next.closeMinute <= next.openMinute) return;
    const before = rules;
    setRules(next);
    setSavingRules(true);
    try {
      const { settings } = await roomsApi.saveSettings(next);
      setRules(settings);
    } catch (err) {
      setRules(before);
      fail(err);
    } finally {
      setSavingRules(false);
    }
  };

  const activeCount = (rooms ?? []).filter((r) => r.active).length;
  const offCount = (rooms ?? []).length - activeCount;
  const hourOptions = useMemo(
    () => Array.from({ length: 49 }, (_, i) => i * 30).map((m) => ({ value: String(m), label: clock(m) })),
    [],
  );

  const editingRoom = editing && typeof editing === "object" ? editing : null;
  const externalDrawer = editing === "new-external" || !!editingRoom?.external;

  if (loadError && !rooms) {
    return (
      <SectionCard title={t("Rooms", "Miestnosti", "Helyiségek")}>
        <div className="flex flex-wrap items-center gap-3">
          <p className="type-body text-rose-700">{loadError}</p>
          <button type="button" onClick={() => void load()} className="type-label text-entity-text underline">
            {t("Try again", "Skúsiť znova", "Újra")}
          </button>
        </div>
      </SectionCard>
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="rooms-settings" style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties}>
      <SectionCard
        title={t("Rooms", "Miestnosti", "Helyiségek")}
        description={
          rooms && rooms.length > 0
            ? t(
                `${activeCount} active · ${offCount} off · drag to change the order`,
                `${activeCount} ${plural(activeCount, "sk", "aktívna", "aktívne", "aktívnych")} · ${offCount} ${plural(offCount, "sk", "vypnutá", "vypnuté", "vypnutých")} · poradie zmeníte potiahnutím`,
                `${activeCount} aktív · ${offCount} kikapcsolva · a sorrend húzással módosítható`,
              )
            : undefined
        }
        action={
          canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEditing("new-external")}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 bg-white px-3.5 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300"
                data-testid="rooms-add-external"
              >
                <Link2 className="size-4" />
                {t("Add external room", "Pridať externú zasadačku", "Külső tárgyaló hozzáadása")}
              </button>
              <button
                type="button"
                onClick={() => setEditing("new")}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-entity-solid px-3.5 text-ui font-semibold text-white shadow-xs hover:bg-entity-solid-hover"
                data-testid="rooms-add"
              >
                <Plus className="size-4" />
                {t("Add room", "Pridať zasadačku", "Tárgyaló hozzáadása")}
              </button>
            </div>
          )
        }
      >
        {!rooms ? (
          <div className="flex items-center gap-2 text-gray-500">
            <LoaderCircle className="size-4 animate-spin" />
            <span className="type-body">{t("Loading…", "Načítava sa…", "Betöltés…")}</span>
          </div>
        ) : rooms.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-md border border-dashed border-gray-300 p-6">
            <b className="text-ui text-gray-900">{t("No rooms yet", "Zatiaľ žiadne zasadačky", "Még nincs tárgyaló")}</b>
            <p className="type-body text-gray-500">
              {t(
                "Add the rooms your team can book. Each gets a colour and a longest booking time.",
                "Pridajte miestnosti, ktoré si tím môže rezervovať. Každá dostane farbu a najdlhší čas rezervácie.",
                "Adja hozzá a csapat által foglalható helyiségeket. Mindegyik saját színt és leghosszabb foglalási időt kap.",
              )}
            </p>
          </div>
        ) : (
          <div className="-mx-6 -mb-6 overflow-x-auto">
            <div className="min-w-[48rem]" role="list">
              <div className={`${GRID} h-10 border-y border-gray-200 bg-gray-50 px-6 table-header text-gray-500`}>
                <span />
                <span>{t("Room", "Zasadačka", "Tárgyaló")}</span>
                <span>{t("Description", "Popis", "Leírás")}</span>
                <span>{t("Max. time", "Max. čas", "Max. idő")}</span>
                <span>{t("Active", "Aktívna", "Aktív")}</span>
                <span />
              </div>
              {rooms.map((room, index) => (
                <div
                  key={room.id}
                  role="listitem"
                  data-testid="rooms-settings-row"
                  draggable={canEdit}
                  onDragStart={(e) => {
                    setDragId(room.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (dragId) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragId) move(dragId, index);
                    setDragId(null);
                  }}
                  onDragEnd={() => setDragId(null)}
                  className={`${GRID} min-h-15 border-b border-gray-200 px-6 py-2 ${dragId === room.id ? "bg-gray-50" : ""}`}
                  style={{ opacity: room.active ? 1 : 0.55 }}
                >
                  <button
                    type="button"
                    disabled={!canEdit}
                    aria-label={t(
                      "Move (arrow keys up and down)",
                      "Presunúť (šípky hore a dole)",
                      "Áthelyezés (fel és le nyíl)",
                    )}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        move(room.id, index - 1);
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        move(room.id, index + 1);
                      }
                    }}
                    className="inline-flex size-7 cursor-grab items-center justify-center rounded text-gray-400 hover:text-gray-600 disabled:cursor-default"
                  >
                    <GripVertical className="size-4" />
                  </button>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <RoomBadge icon={room.icon} color={room.color} />
                    <span className="flex min-w-0 flex-col items-start gap-0.5">
                      <button
                        type="button"
                        onClick={() => canEdit && setEditing(room)}
                        className="max-w-full truncate text-left text-ui font-semibold text-gray-900 hover:underline"
                      >
                        {room.name}
                      </button>
                      {room.external && (
                        <span className="flex flex-wrap items-center gap-1" data-testid="rooms-external-badge">
                          <span className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-1.5 py-px text-caption font-semibold text-gray-600">
                            <Link2 className="size-3" />
                            {t("External", "Externá", "Külső")} · {room.external.ownerTitle || "?"}
                          </span>
                          {room.external.status === "unreachable" && (
                            <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-1.5 py-px text-caption font-semibold text-rose-700">
                              {t("Unreachable", "Nedostupná", "Nem elérhető")}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="type-body line-clamp-2 text-gray-600">{room.description}</span>
                  <span className="tabular-nums text-ui text-gray-800">{maxLabel(room.maxMinutes, t)}</span>
                  <span>
                    <Switch
                      checked={room.active}
                      disabled={!canEdit}
                      onChange={(v) => void toggleActive(room, v)}
                      label={t(`${room.name} active`, `${room.name} aktívna`, `${room.name} aktív`)}
                    />
                  </span>
                  <span className="flex justify-end gap-0.5 whitespace-nowrap">
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditing(room)}
                          aria-label={t("Edit room", "Upraviť zasadačku", "Tárgyaló szerkesztése")}
                          className="inline-flex size-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                        >
                          <Pencil className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteRoom(room)}
                          aria-label={t("Delete room", "Odstrániť zasadačku", "Tárgyaló törlése")}
                          className="inline-flex size-8 items-center justify-center rounded-md text-gray-500 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </>
                    )}
                  </span>
                </div>
              ))}
              <p className="type-meta bg-gray-50 px-6 py-2.5 font-normal text-gray-500">
                {t(
                  "A switched-off room is not offered for booking; its bookings stay. A room with upcoming bookings is deleted only after you confirm.",
                  "Vypnutá zasadačka sa neponúka pri rezervácii, existujúce rezervácie zostávajú. Zasadačku s budúcimi rezerváciami nemožno odstrániť bez potvrdenia.",
                  "A kikapcsolt tárgyaló nem foglalható, a meglévő foglalások megmaradnak. Jövőbeli foglalással rendelkező tárgyaló csak megerősítés után törölhető.",
                )}
              </p>
            </div>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title={t("Booking rules", "Pravidlá rezervácií", "Foglalási szabályok")}
        description={t(
          "Apply to the rooms of this company. External rooms follow the rules of their owner.",
          "Platia pre zasadačky tejto firmy. Externé zasadačky sa riadia pravidlami svojho majiteľa.",
          "Ennek a cégnek a tárgyalóira érvényesek. A külső tárgyalók a tulajdonosuk szabályait követik.",
        )}
        action={savingRules ? <LoaderCircle className="size-4 animate-spin text-gray-400" /> : undefined}
      >
        <div className="grid grid-cols-[repeat(auto-fit,minmax(13.75rem,1fr))] gap-x-6 gap-y-4">
          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Bookable between", "Rezervovať možno v čase", "Foglalható időszak")}</span>
            <span className="flex items-center gap-2">
              <CustomSelect
                value={String(rules.openMinute)}
                disabled={!canEdit}
                options={hourOptions.filter((o) => Number(o.value) < rules.closeMinute)}
                onChange={(v) => void saveRules({ openMinute: Number(v) })}
                className="flex-1"
              />
              –
              <CustomSelect
                value={String(rules.closeMinute)}
                disabled={!canEdit}
                options={hourOptions.filter((o) => Number(o.value) > rules.openMinute)}
                onChange={(v) => void saveRules({ closeMinute: Number(v) })}
                className="flex-1"
              />
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Time step", "Krok času", "Időlépték")}</span>
            <CustomSelect
              value={String(rules.stepMinutes)}
              disabled={!canEdit}
              options={[15, 30, 60].map((m) => ({ value: String(m), label: `${m} ${t("minutes", "minút", "perc")}` }))}
              onChange={(v) => void saveRules({ stepMinutes: Number(v) })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Furthest ahead", "Najviac dopredu", "Legfeljebb előre")}</span>
            <CustomSelect
              value={String(rules.maxDaysAhead)}
              disabled={!canEdit}
              options={(LOOK_AHEAD.includes(rules.maxDaysAhead) ? LOOK_AHEAD : [...LOOK_AHEAD, rules.maxDaysAhead].sort((a, b) => a - b)).map(
                (d) => ({ value: String(d), label: `${d} ${t("days", "dní", "nap")}` }),
              )}
              onChange={(v) => void saveRules({ maxDaysAhead: Number(v) })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Weekends", "Víkendy", "Hétvégék")}</span>
            <label className="flex h-9 items-center gap-2.5 text-ui text-gray-800">
              <Switch
                checked={rules.allowWeekends}
                disabled={!canEdit}
                onChange={(v) => void saveRules({ allowWeekends: v })}
                label={t("Allow weekend bookings", "Povoliť rezervácie cez víkend", "Hétvégi foglalás engedélyezése")}
              />
              {t("Allow weekend bookings", "Povoliť rezervácie cez víkend", "Hétvégi foglalás engedélyezése")}
            </label>
          </div>
        </div>
        <div className="flex items-start gap-2.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-2.5 text-caption text-blue-700">
          <Info className="mt-0.5 size-4 shrink-0" />
          <span>
            {t("Who may book and who manages rooms is set under ", "Kto smie rezervovať a kto spravovať zasadačky, nastavíte v časti ", "Hogy ki foglalhat és ki kezelheti a tárgyalókat, itt állítható be: ")}
            <a href="#settings/access/roles" className="font-semibold underline">
              {t("Access & roles", "Prístup a roly", "Hozzáférés és szerepkörök")}
            </a>
            {t(
              " (permissions “Room schedule and bookings” and “Manage meeting rooms”).",
              " (oprávnenia „Rozvrh a rezervácie zasadačiek“ a „Spravovať zasadačky“).",
              " („Tárgyalók beosztása és foglalásai” és „Tárgyalók kezelése” jogosultság).",
            )}
          </span>
        </div>
      </SectionCard>

      {externalDrawer && (
        <ExternalRoomDrawer
          room={editingRoom}
          t={t}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setRooms((list) => {
              const l = list ?? [];
              return l.some((r) => r.id === saved.id) ? l.map((r) => (r.id === saved.id ? saved : r)) : [...l, saved];
            });
            setEditing(null);
          }}
          onDelete={(r) => void deleteRoom(r)}
        />
      )}
      {editing && !externalDrawer && (
        <RoomEditorDrawer
          room={editingRoom}
          t={t}
          onClose={() => setEditing(null)}
          onSave={saveRoom}
          onDelete={(r) => void deleteRoom(r)}
          onRoomChange={(next) => setRooms((list) => (list ?? []).map((r) => (r.id === next.id ? next : r)))}
        />
      )}
      {confirmNode}
    </div>
  );
};

export default RoomsSettingsSection;
