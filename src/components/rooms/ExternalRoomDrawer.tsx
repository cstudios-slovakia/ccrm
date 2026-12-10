// Drawer for a room owned by another Koperniq instance (consumer side of shared rooms,
// docs/MEETING-ROOMS.md). Adding: share URL + key, "Test connection" previews the room.
// Editing: a read-only summary; only "active", "Test connection" and "Change key" are editable,
// everything else is copied from the owner.
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { KeyRound, LoaderCircle, Trash2, X } from "lucide-react";
import { Switch } from "../ui/Switch";
import { entityAccentStyle } from "../../utils/entityAccent";
import { getStoredLanguage } from "../../utils/translations";
import { RoomsApiError, roomsApi, type ExternalPreview } from "./roomsApi";
import { ROOMS_ACCENT, ROOM_INPUT_CLS, RoomBadge, maxLabel, roomsErrorText, type RoomsT } from "./roomVisuals";
import type { Room } from "./types";

const toast = (msg: string, kind?: "error") => {
  const show = (window as unknown as { showToast?: (m: string, k?: string) => void }).showToast;
  if (show) show(msg, kind);
};

const clock = (minute: number) => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;

/** The owner's room as it is copied: name, owner, seats, longest booking and bookable hours. */
const RoomPreview: React.FC<{ room: Room; owner: string; t: RoomsT; hours?: { openMinute: number; closeMinute: number } | null }> = ({ room, owner, t, hours }) => (
  <div className="flex items-center gap-2.5 rounded-md border border-gray-200 bg-white px-2.5 py-2" data-testid="external-room-preview">
    <RoomBadge icon={room.icon} color={room.color} size="lg" />
    <span className="flex min-w-0 flex-1 flex-col">
      <b className="truncate text-ui text-gray-900">{room.name}</b>
      <span className="type-meta text-gray-500">
        {owner}
        {room.capacity ? ` · ${room.capacity} ${t("seats", "miest", "férőhely")}` : ""}
        {` · ${t("max.", "max.", "max.")} ${maxLabel(room.maxMinutes, t).toLowerCase()}`}
        {hours ? ` · ${clock(hours.openMinute)}–${clock(hours.closeMinute)}` : ""}
      </span>
    </span>
  </div>
);

export const ExternalRoomDrawer: React.FC<{
  room: Room | null;
  t: RoomsT;
  onClose: () => void;
  onSaved: (room: Room) => void;
  onDelete?: (room: Room) => void;
}> = ({ room, t, onClose, onSaved, onDelete }) => {
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [active, setActive] = useState(room?.active ?? true);
  const [changingKey, setChangingKey] = useState(false);
  const [preview, setPreview] = useState<ExternalPreview | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locale = useMemo(() => {
    const lang = getStoredLanguage();
    return lang === "sk" ? "sk-SK" : lang === "hu" ? "hu-HU" : "en-GB";
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const fail = (err: unknown) => {
    const e = err instanceof RoomsApiError ? err : null;
    setError(roomsErrorText(e?.code ?? "", t, e?.data));
  };

  const test = async () => {
    setError(null);
    setPreview(null);
    setTesting(true);
    try {
      const p = room
        ? await roomsApi.externalTest({ id: room.id, ...(changingKey && secret.trim() ? { secret: secret.trim() } : {}) })
        : await roomsApi.externalTest({ url: url.trim(), secret: secret.trim() });
      setPreview(p);
    } catch (err) {
      fail(err);
    } finally {
      setTesting(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (!room) {
        const { room: added } = await roomsApi.saveExternal({ url: url.trim(), secret: secret.trim(), active });
        toast(t("External room added", "Externá zasadačka pridaná", "Külső tárgyaló hozzáadva"));
        onSaved(added);
      } else {
        const patch: { id: string; active?: boolean; secret?: string } = { id: room.id };
        if (active !== room.active) patch.active = active;
        if (changingKey && secret.trim()) patch.secret = secret.trim();
        if (patch.active === undefined && patch.secret === undefined) return onClose();
        const { room: saved } = await roomsApi.saveExternal(patch);
        toast(patch.secret ? t("Key changed", "Kľúč zmenený", "Kulcs módosítva") : t("Room saved", "Zasadačka uložená", "Tárgyaló mentve"));
        onSaved(saved);
      }
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  const ext = room?.external ?? null;
  const unreachable = ext?.status === "unreachable";
  const canTest = room ? !testing && (!changingKey || secret.trim() !== "") : !testing && url.trim() !== "" && secret.trim() !== "";
  const canSave = room ? !saving : !saving && url.trim() !== "" && secret.trim() !== "";
  const heading = room ? room.name : t("Add external room", "Pridať externú zasadačku", "Külső tárgyaló hozzáadása");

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
        aria-label={heading}
        data-testid="external-room-drawer"
        className="flex h-full w-full max-w-lg flex-col border-l border-gray-200 bg-white shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-gray-200 px-5 py-4">
          {room ? <RoomBadge icon={room.icon} color={room.color} size="lg" /> : null}
          <div className="min-w-0 flex-1">
            <div className="type-overline text-gray-500">{t("External room", "Externá zasadačka", "Külső tárgyaló")}</div>
            <h2 className="type-panel-title truncate text-gray-900">{heading}</h2>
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
          <p className="type-body text-gray-500">
            {room
              ? t(
                  "This room belongs to another company. Its name, icon, colour, seats, longest booking and booking rules come from the owner; here you can only switch it on or off and change the key.",
                  "Táto zasadačka patrí inej firme. Jej názov, ikona, farba, počet miest, najdlhšia rezervácia a pravidlá rezervácií pochádzajú od majiteľa; tu ju môžete iba zapnúť či vypnúť a zmeniť kľúč.",
                  "Ez a tárgyaló egy másik céghez tartozik. A nevét, ikonját, színét, férőhelyét, leghosszabb foglalását és a foglalási szabályokat a tulajdonostól kapja; itt csak ki- és bekapcsolhatja, valamint a kulcsot módosíthatja.",
                )
              : t(
                  "Another company in your office shares a meeting room with you. Ask them for the share URL and the key (Settings → Meeting rooms → their room → Sharing).",
                  "Iná firma vo vašej kancelárii s vami zdieľa zasadačku. Vypýtajte si od nej zdieľaciu adresu a kľúč (Nastavenia → Zasadačky → ich zasadačka → Zdieľanie).",
                  "Az irodában egy másik cég megoszt Önnel egy tárgyalót. Kérje el tőlük a megosztási címet és a kulcsot (Beállítások → Tárgyalók → az ő tárgyalójuk → Megosztás).",
                )}
          </p>

          {room && ext ? (
            <>
              <RoomPreview room={room} owner={ext.ownerTitle} t={t} hours={room.rules} />
              <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-ui">
                <dt className="type-label text-gray-500">{t("Owner", "Majiteľ", "Tulajdonos")}</dt>
                <dd className="text-gray-900">{ext.ownerTitle || "—"}</dd>
                <dt className="type-label text-gray-500">{t("URL", "Adresa", "Cím")}</dt>
                <dd className="break-all font-mono text-caption text-gray-700">{ext.url}</dd>
                <dt className="type-label text-gray-500">{t("Status", "Stav", "Állapot")}</dt>
                <dd>
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-caption font-semibold ${
                      unreachable ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"
                    }`}
                    data-testid="external-room-status"
                  >
                    {unreachable ? t("Unreachable", "Nedostupná", "Nem elérhető") : t("Connected", "Pripojená", "Csatlakoztatva")}
                  </span>
                </dd>
                <dt className="type-label text-gray-500">{t("Last sync", "Posledná synchronizácia", "Utolsó szinkron")}</dt>
                <dd className="tabular-nums text-gray-900">
                  {ext.lastSyncAt ? new Date(ext.lastSyncAt).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }) : "—"}
                </dd>
              </dl>
              {unreachable && (
                <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-caption text-rose-700">
                  {t(
                    "The owner cannot be reached, so booking here is paused. The last known bookings are still shown. If the key was changed, use “Change key”.",
                    "Majiteľ je nedostupný, preto je rezervovanie pozastavené. Posledné známe rezervácie sa stále zobrazujú. Ak sa zmenil kľúč, použite „Zmeniť kľúč“.",
                    "A tulajdonos nem érhető el, ezért a foglalás szünetel. Az utolsó ismert foglalások továbbra is láthatók. Ha a kulcs megváltozott, használja a „Kulcs módosítása” gombot.",
                  )}
                </p>
              )}
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="type-label text-gray-700">{t("Share URL", "Zdieľacia adresa", "Megosztási cím")}</span>
                <input
                  className={`${ROOM_INPUT_CLS} font-mono text-caption`}
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setPreview(null);
                  }}
                  placeholder="https://crm.example.com/api/rooms_share.php?room=rm-…"
                  autoFocus
                  autoComplete="off"
                  data-testid="external-room-url"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="type-label text-gray-700">{t("Key", "Kľúč", "Kulcs")}</span>
                <input
                  className={`${ROOM_INPUT_CLS} font-mono text-caption`}
                  type="password"
                  value={secret}
                  onChange={(e) => {
                    setSecret(e.target.value);
                    setPreview(null);
                  }}
                  placeholder="rk_…"
                  autoComplete="off"
                  data-testid="external-room-secret"
                />
              </label>
            </>
          )}

          {room && (
            <div className="flex flex-col gap-2">
              {changingKey ? (
                <label className="flex flex-col gap-1.5">
                  <span className="type-label text-gray-700">{t("New key", "Nový kľúč", "Új kulcs")}</span>
                  <input
                    className={`${ROOM_INPUT_CLS} font-mono text-caption`}
                    type="password"
                    value={secret}
                    onChange={(e) => {
                      setSecret(e.target.value);
                      setPreview(null);
                    }}
                    placeholder="rk_…"
                    autoComplete="off"
                    autoFocus
                    data-testid="external-room-new-secret"
                  />
                </label>
              ) : (
                <button
                  type="button"
                  onClick={() => setChangingKey(true)}
                  className="inline-flex h-9 w-fit items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300"
                  data-testid="external-room-change-key"
                >
                  <KeyRound className="size-4" />
                  {t("Change key", "Zmeniť kľúč", "Kulcs módosítása")}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!canTest}
              onClick={() => void test()}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 bg-white px-3.5 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300 disabled:opacity-50"
              data-testid="external-room-test"
            >
              {testing && <LoaderCircle className="size-4 animate-spin" />}
              {t("Test connection", "Otestovať spojenie", "Kapcsolat tesztelése")}
            </button>
            {preview && !room && <span className="type-meta text-emerald-700">{t("Connected. This is the room:", "Spojenie funguje. Toto je zasadačka:", "A kapcsolat működik. Ez a tárgyaló:")}</span>}
            {preview && room && <span className="type-meta text-emerald-700">{t("Connected.", "Spojenie funguje.", "A kapcsolat működik.")}</span>}
          </div>
          {preview && !room && <RoomPreview room={preview.room} owner={preview.ownerTitle} t={t} hours={preview.rules} />}
          {error && (
            <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-caption text-rose-700" role="alert" data-testid="external-room-error">
              {error}
            </p>
          )}

          {room && (
            <label className="flex items-center gap-2.5">
              <Switch checked={active} onChange={setActive} label={t("Active", "Aktívna", "Aktív")} />
              <span className="text-ui">
                <b className="text-gray-900">{t("Active", "Aktívna", "Aktív")}</b>{" "}
                <span className="type-meta text-gray-500">· {t("offered when booking", "ponúka sa pri rezervácii", "foglaláskor felkínálva")}</span>
              </span>
            </label>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3">
          {room && onDelete && (
            <button
              type="button"
              onClick={() => onDelete(room)}
              className="mr-auto inline-flex h-9 items-center gap-2 rounded-md px-3 text-ui font-semibold text-rose-700 hover:bg-rose-50"
              data-testid="external-room-delete"
            >
              <Trash2 className="size-4" />
              {t("Remove", "Odstrániť", "Eltávolítás")}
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
            disabled={!canSave}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-entity-solid px-3.5 text-ui font-semibold text-white shadow-xs hover:bg-entity-solid-hover disabled:opacity-50"
            data-testid="external-room-save"
          >
            {saving && <LoaderCircle className="size-4 animate-spin" />}
            {room ? t("Save", "Uložiť", "Mentés") : t("Add room", "Pridať zasadačku", "Tárgyaló hozzáadása")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
};
