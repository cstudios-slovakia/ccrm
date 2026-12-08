// "Zasadačky" module page (canvas Page + Lists): tabs Schedule / My bookings / All bookings,
// four stat tiles, the day grid (rooms as columns) or the week of one room, the lists and the
// booking drawer. Addresses: #rooms, #rooms/week, #rooms/mine, #rooms/all, #rooms/r/<id>.
import React, { useEffect, useMemo, useState } from "react";
import { CalendarPlus, ChevronLeft, ChevronRight, DoorOpen, LoaderCircle, Repeat, Settings2, WifiOff } from "lucide-react";
import type { Language } from "../../utils/translations";
import { entityAccentStyle } from "../../utils/entityAccent";
import { addLocalDays, isoWeekday, isWeekend, roomsOccupancyRatio, startOfLocalDay, type RoomBookingRules } from "../../utils/roomBooking";
import { countFree, roomNow } from "../../utils/roomOccupancy";
import { roomsApi } from "./roomsApi";
import type { Room, RoomReservation } from "./types";
import { fmtDayLabel, fmtMonth, fmtRange, fmtRelativeDay, fmtShortDate, fmtWeekday, ms, useRoomsData } from "./roomsData";
import { ROOMS_ACCENT, RoomBadge, roomsErrorText, roomsT, type RoomsT } from "./roomVisuals";
import { CustomSelect } from "../ui/CustomSelect";
import { RoomsTimeGrid, type GridColumn } from "./RoomsTimeGrid";
import { ReservationDrawer } from "./ReservationDrawer";
import { openRoomBooking } from "./RoomsDialogHost";
import { ROOMS_CHANGED_EVENT } from "./RoomsOccupancy";

type Tab = "schedule" | "week" | "mine" | "all";

const parseRoute = (route: string): { tab: Tab; openId: string | null } => {
  const parts = route.replace(/^#/, "").split("/");
  if (parts[1] === "r" && parts[2]) return { tab: "schedule", openId: decodeURIComponent(parts[2]) };
  const tab = (["week", "mine", "all"] as const).find((x) => x === parts[1]) ?? "schedule";
  return { tab, openId: null };
};

export const RoomsPage: React.FC<{
  route: string;
  lang: Language;
  people: ReadonlyArray<{ id?: string | null; name?: string | null }>;
  onNavigate: (route: string) => void;
}> = ({ route, lang, people, onNavigate }) => {
  const t = useMemo(() => roomsT(lang), [lang]);
  const { tab: routeTab, openId } = parseRoute(route);
  const [tab, setTab] = useState<Tab>(routeTab);
  useEffect(() => {
    if (!openId) setTab(routeTab);
  }, [routeTab, openId]);
  const [now, setNow] = useState(() => Date.now());
  const [day, setDay] = useState(() => startOfLocalDay(Date.now()));
  const [weekRoom, setWeekRoom] = useState<string | null>(null);
  const [seriesFilter, setSeriesFilter] = useState<string | null>(null);
  const [roomFilter, setRoomFilter] = useState<string>("");
  const [opened, setOpened] = useState<RoomReservation | null>(null);

  const weekStart = addLocalDays(day, 1 - isoWeekday(day));
  const listMode = tab === "mine" || tab === "all";
  const fromMs = listMode ? addLocalDays(startOfLocalDay(now), -30) : tab === "week" ? weekStart : day;
  const toMs = listMode ? addLocalDays(startOfLocalDay(now), 120) : tab === "week" ? addLocalDays(weekStart, 7) : addLocalDays(day, 1);
  const { data, error, loading, reload, patchReservations } = useRoomsData(fromMs, toMs);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const refresh = () => {
      tick();
      void reload();
    };
    const id = window.setInterval(refresh, 60000);
    window.addEventListener(ROOMS_CHANGED_EVENT, refresh);
    return () => {
      window.clearInterval(id);
      window.removeEventListener(ROOMS_CHANGED_EVENT, refresh);
    };
  }, [reload]);

  // Deep link #rooms/r/<id>: open the booking even if it is outside the loaded window.
  useEffect(() => {
    if (!openId) return;
    const known = data?.reservations.find((r) => r.id === openId);
    if (known) {
      setOpened(known);
      return;
    }
    let live = true;
    roomsApi
      .reservation(openId)
      .then(({ reservation }) => {
        if (!live) return;
        setOpened(reservation);
        setDay(startOfLocalDay(ms(reservation.start)));
      })
      .catch(() => live && onNavigate("rooms"));
    return () => {
      live = false;
    };
  }, [openId, data === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (next: Tab) => {
    setTab(next);
    setSeriesFilter(null);
    onNavigate(next === "schedule" ? "rooms" : `rooms/${next}`);
  };

  const peopleById = useMemo(() => new Map(people.flatMap((p) => (p.id && p.name ? [[p.id, p.name] as [string, string]] : []))), [people]);
  const rules: RoomBookingRules | null = data?.settings ?? null;
  const rulesOf = (room: Room): RoomBookingRules => (room as Room & { rules?: RoomBookingRules | null }).rules ?? rules!;
  const rooms = useMemo(() => (data?.rooms ?? []).filter((r) => r.active), [data?.rooms]);
  const roomById = useMemo(() => new Map((data?.rooms ?? []).map((r) => [r.id, r])), [data?.rooms]);
  const meId = data?.me.id ?? "";

  if (!data || !rules) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-10 text-gray-500">
        {error ? <span className="type-body text-rose-700">{roomsErrorText(error, t)}</span> : <LoaderCircle className="size-5 animate-spin" />}
      </div>
    );
  }

  const book = (roomId?: string, start?: number, minutes?: number) => openRoomBooking({ roomId, start, durationMinutes: minutes });
  const closeDrawer = () => {
    setOpened(null);
    if (openId) onNavigate(tab === "schedule" ? "rooms" : `rooms/${tab}`);
  };

  // ── Stat tiles ──
  const today = startOfLocalDay(now);
  const todays = data.reservations.filter((r) => ms(r.end) > today && ms(r.start) < addLocalDays(today, 1));
  const statuses = rooms.map((room) => roomNow(todays.filter((r) => r.roomId === room.id).map((r) => ({ start: ms(r.start), end: ms(r.end) })), rulesOf(room), room.maxMinutes, now));
  const occupancy = Math.round(
    roomsOccupancyRatio(
      [today],
      rooms.filter((room) => room.active).map((room) => ({
        rules: rulesOf(room),
        bookings: todays.filter((r) => r.roomId === room.id).map((r) => ({ start: ms(r.start), end: ms(r.end) })),
      })),
    ) * 100,
  );
  const showStats = !listMode || todays.length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 sm:p-6" style={entityAccentStyle(ROOMS_ACCENT) as React.CSSProperties} data-testid="rooms-page">
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex size-10 items-center justify-center rounded-md border border-entity-border bg-entity-subtle text-entity-text">
          <DoorOpen className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="type-panel-title text-gray-900">{t("Meeting rooms", "Zasadačky", "Tárgyalók")}</h1>
          <p className="type-meta font-normal text-gray-500">{t("Who has which room and when, and what is still free", "Kto má ktorú miestnosť a kedy, a čo je ešte voľné", "Ki melyik helyiséget mikor foglalta, és mi szabad még")}</p>
        </div>
        {data.caps.manageRooms && (
          <a href="#settings/rooms/rooms" className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300">
            <Settings2 className="size-4 text-gray-500" />
            <span className="hidden sm:inline">{t("Manage rooms", "Spravovať zasadačky", "Tárgyalók kezelése")}</span>
          </a>
        )}
        {data.caps.book && rooms.length > 0 && (
          <button type="button" onClick={() => book()} className="inline-flex h-9 items-center gap-2 rounded-md bg-entity-solid px-3.5 text-ui font-semibold text-white shadow-xs hover:bg-entity-solid-hover">
            <CalendarPlus className="size-4" />
            {t("Book a room", "Rezervovať zasadačku", "Tárgyaló foglalása")}
          </button>
        )}
      </div>

      {rooms.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-gray-300 bg-white px-6 py-12 text-center">
          <h2 className="type-card-title text-gray-900">
            {data.caps.manageRooms ? t("You have no meeting rooms yet", "Zatiaľ nemáte žiadne zasadačky", "Még nincs tárgyalója") : t("Meeting rooms are not set up yet", "Zasadačky ešte nie sú nastavené", "A tárgyalók még nincsenek beállítva")}
          </h2>
          <p className="type-body max-w-sm text-gray-500">
            {data.caps.manageRooms
              ? t("Add the first room in Settings and the team can book it.", "Pridajte prvú miestnosť v nastaveniach a tím si ju bude môcť rezervovať.", "Adja hozzá az első helyiséget a beállításokban, és a csapat foglalhatja.")
              : t("Ask your system administrator to add them in Settings.", "Požiadajte správcu systému, aby ich pridal v nastaveniach.", "Kérje meg a rendszergazdát, hogy adja hozzá őket a beállításokban.")}
          </p>
        </div>
      ) : (
        <>
          {showStats && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label={t("Free now", "Voľné teraz", "Most szabad")} value={`${countFree(statuses)} / ${rooms.length}`} />
              <Tile label={t("Bookings today", "Rezervácie dnes", "Mai foglalások")} value={String(todays.length)} />
              <Tile label={t("My bookings today", "Moje dnes", "Saját mai")} value={String(todays.filter((r) => r.userId === meId && !r.readOnly).length)} />
              <Tile label={t("Occupied today", "Obsadenosť dnes", "Mai kihasználtság")} value={`${occupancy} %`} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border border-gray-200 bg-gray-50 p-0.5" role="tablist">
              {(
                [
                  ["schedule", t("Schedule", "Rozvrh", "Beosztás")],
                  ["mine", t("My bookings", "Moje rezervácie", "Saját foglalások")],
                  ["all", t("All bookings", "Všetky rezervácie", "Összes foglalás")],
                ] as Array<[Tab, string]>
              ).map(([id, label]) => {
                const on = id === tab || (id === "schedule" && tab === "week");
                return (
                  <button key={id} type="button" role="tab" aria-selected={on} onClick={() => go(id)} className={`h-8 rounded px-3 text-ui font-semibold transition-colors ${on ? "bg-white text-gray-900 shadow-xs" : "text-gray-600 hover:text-gray-900"}`}>
                    {label}
                  </button>
                );
              })}
            </div>
            {!listMode && (
              <>
                <div className="flex rounded-md border border-gray-200 bg-gray-50 p-0.5">
                  {(["schedule", "week"] as const).map((id) => (
                    <button key={id} type="button" aria-pressed={tab === id} onClick={() => go(id)} className={`h-8 rounded px-2.5 text-ui font-semibold ${tab === id ? "bg-white text-gray-900 shadow-xs" : "text-gray-600 hover:text-gray-900"}`}>
                      {id === "schedule" ? t("Day", "Deň", "Nap") : t("Week", "Týždeň", "Hét")}
                    </button>
                  ))}
                </div>
                <div className="ml-auto flex items-center gap-1.5">
                  <span className="type-card-title mr-1 hidden text-gray-900 md:inline">
                    {tab === "week" ? `${fmtShortDate(weekStart, lang)} – ${fmtShortDate(addLocalDays(weekStart, 6), lang)}` : fmtDayLabel(day, lang)}
                  </span>
                  <button type="button" onClick={() => setDay(startOfLocalDay(Date.now()))} className="h-8 rounded-md border border-gray-200 bg-white px-2.5 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300">
                    {t("Today", "Dnes", "Ma")}
                  </button>
                  <NavBtn label={t("Previous", "Predchádzajúci", "Előző")} onClick={() => setDay(addLocalDays(day, tab === "week" ? -7 : -1))}>
                    <ChevronLeft className="size-4" />
                  </NavBtn>
                  <NavBtn label={t("Next", "Nasledujúci", "Következő")} onClick={() => setDay(addLocalDays(day, tab === "week" ? 7 : 1))}>
                    <ChevronRight className="size-4" />
                  </NavBtn>
                </div>
              </>
            )}
          </div>

          {tab === "schedule" && (
            <>
              <span className="type-card-title text-gray-900 md:hidden">{fmtDayLabel(day, lang)}</span>
              <RoomsTimeGrid
                columns={rooms.map((room) => ({
                  key: room.id,
                  label: (
                    <span className="flex items-center gap-2">
                      <RoomBadge icon={room.icon} color={room.color} size="sm" />
                      <span className="truncate">{room.name}</span>
                      {room.external?.status === "unreachable" && <WifiOff className="size-3.5 shrink-0 text-gray-400" />}
                    </span>
                  ),
                  sub: room.external ? room.external.ownerTitle : room.capacity ? t(`${room.capacity} seats`, `${room.capacity} miest`, `${room.capacity} férőhely`) : undefined,
                  day,
                  roomId: room.id,
                  color: room.color,
                  rules: rulesOf(room),
                  bookings: data.reservations.filter((r) => r.roomId === room.id),
                  locked: room.external?.status === "unreachable",
                }))}
                rules={rules}
                now={now}
                meId={meId}
                t={t}
                canBook={data.caps.book}
                onPick={book}
                onOpen={setOpened}
              />
            </>
          )}

          {tab === "week" && (
            <WeekView rooms={rooms} roomId={weekRoom ?? rooms[0]!.id} onRoom={setWeekRoom} weekStart={weekStart} data={data.reservations} rulesOf={rulesOf} rules={rules} now={now} meId={meId} lang={lang} t={t} canBook={data.caps.book} onPick={book} onOpen={setOpened} />
          )}

          {listMode && (
            <BookingList
              items={data.reservations.filter((r) => (tab === "mine" ? r.userId === meId && !r.readOnly : true) && (!seriesFilter || r.seriesId === seriesFilter) && (!roomFilter || r.roomId === roomFilter))}
              roomById={roomById}
              rooms={rooms}
              roomFilter={roomFilter}
              onRoomFilter={setRoomFilter}
              seriesFilter={seriesFilter}
              onClearSeries={() => setSeriesFilter(null)}
              showOwner={tab === "all"}
              now={now}
              lang={lang}
              t={t}
              onOpen={setOpened}
            />
          )}
        </>
      )}
      {loading && <span className="sr-only">{t("Loading…", "Načítava sa…", "Betöltés…")}</span>}

      {opened && (
        <ReservationDrawer
          reservation={opened}
          room={roomById.get(opened.roomId) ?? null}
          lang={lang}
          meId={meId}
          canManageOthers={data.caps.manageOthers}
          peopleById={peopleById}
          onClose={closeDrawer}
          onShowSeries={(id) => {
            closeDrawer();
            setSeriesFilter(id);
            setTab("mine" === tab ? "mine" : "all");
            onNavigate(tab === "mine" ? "rooms/mine" : "rooms/all");
          }}
          onCancelled={(ids) => patchReservations([], ids)}
        />
      )}
    </div>
  );
};

const Tile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex flex-col gap-1 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-xs">
    <span className="type-overline text-gray-500">{label}</span>
    <span className="type-metric tabular-nums text-gray-900">{value}</span>
  </div>
);

const NavBtn: React.FC<{ label: string; onClick: () => void; children: React.ReactNode }> = ({ label, onClick, children }) => (
  <button type="button" aria-label={label} onClick={onClick} className="inline-flex size-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 shadow-xs hover:border-gray-300">
    {children}
  </button>
);

const WeekView: React.FC<{
  rooms: Room[];
  roomId: string;
  onRoom: (id: string) => void;
  weekStart: number;
  data: RoomReservation[];
  rulesOf: (room: Room) => RoomBookingRules;
  rules: RoomBookingRules;
  now: number;
  meId: string;
  lang: Language;
  t: RoomsT;
  canBook: boolean;
  onPick: (roomId: string, start: number, minutes: number) => void;
  onOpen: (r: RoomReservation) => void;
}> = ({ rooms, roomId, onRoom, weekStart, data, rulesOf, rules, now, meId, lang, t, canBook, onPick, onOpen }) => {
  const room = rooms.find((r) => r.id === roomId) ?? rooms[0]!;
  const roomRules = rulesOf(room);
  const days = Array.from({ length: 7 }, (_, i) => addLocalDays(weekStart, i)).filter((d) => roomRules.allowWeekends || !isWeekend(d));
  const today = startOfLocalDay(now);
  const columns: GridColumn[] = days.map((d) => ({
    key: String(d),
    label: `${fmtWeekday(d, lang, "short")} ${fmtShortDate(d, lang)}`,
    day: d,
    roomId: room.id,
    color: room.color,
    rules: roomRules,
    bookings: data.filter((r) => r.roomId === room.id && ms(r.end) > d && ms(r.start) < addLocalDays(d, 1)),
    highlight: d === today,
    locked: room.external?.status === "unreachable",
  }));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("Room", "Zasadačka", "Tárgyaló")}>
        {rooms.map((r) => (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={r.id === room.id}
            onClick={() => onRoom(r.id)}
            className={`inline-flex h-8 items-center gap-2 rounded-md border px-2.5 text-ui font-semibold shadow-xs ${r.id === room.id ? "border-entity-solid bg-entity-subtle text-entity-text" : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"}`}
          >
            <RoomBadge icon={r.icon} color={r.color} size="sm" />
            {r.name}
          </button>
        ))}
      </div>
      <RoomsTimeGrid columns={columns} rules={rules} now={now} meId={meId} t={t} canBook={canBook} onPick={onPick} onOpen={onOpen} />
      <span className="type-meta font-normal text-gray-500">{fmtMonth(weekStart, lang)}</span>
    </div>
  );
};

const BookingList: React.FC<{
  items: RoomReservation[];
  roomById: Map<string, Room>;
  rooms: Room[];
  roomFilter: string;
  onRoomFilter: (id: string) => void;
  seriesFilter: string | null;
  onClearSeries: () => void;
  showOwner: boolean;
  now: number;
  lang: Language;
  t: RoomsT;
  onOpen: (r: RoomReservation) => void;
}> = ({ items, roomById, rooms, roomFilter, onRoomFilter, seriesFilter, onClearSeries, showOwner, now, lang, t, onOpen }) => {
  const [past, setPast] = useState(false);
  const upcoming = items.filter((r) => ms(r.end) > now).sort((a, b) => ms(a.start) - ms(b.start));
  const ended = items.filter((r) => ms(r.end) <= now).sort((a, b) => ms(b.start) - ms(a.start));
  const shown = past ? ended : upcoming;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-56">
          <CustomSelect
            value={roomFilter}
            onChange={(v) => onRoomFilter(String(v))}
            options={[{ value: "", label: t("All rooms", "Všetky zasadačky", "Minden tárgyaló") }, ...rooms.map((r) => ({ value: r.id, label: r.name }))]}
          />
        </div>
        <div className="flex rounded-md border border-gray-200 bg-gray-50 p-0.5">
          <button type="button" aria-pressed={!past} onClick={() => setPast(false)} className={`h-7 rounded px-2.5 text-caption font-semibold ${!past ? "bg-white text-gray-900 shadow-xs" : "text-gray-600"}`}>
            {t(`Upcoming (${upcoming.length})`, `Nadchádzajúce (${upcoming.length})`, `Közelgő (${upcoming.length})`)}
          </button>
          <button type="button" aria-pressed={past} onClick={() => setPast(true)} className={`h-7 rounded px-2.5 text-caption font-semibold ${past ? "bg-white text-gray-900 shadow-xs" : "text-gray-600"}`}>
            {t("Past 30 days", "Posledných 30 dní", "Elmúlt 30 nap")}
          </button>
        </div>
        {seriesFilter && (
          <button type="button" onClick={onClearSeries} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-entity-border bg-entity-subtle px-2.5 text-caption font-semibold text-entity-text">
            <Repeat className="size-3.5" />
            {t("One series · show all", "Jedna séria · zobraziť všetko", "Egy sorozat · összes mutatása")}
          </button>
        )}
      </div>
      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white" data-testid="rooms-list">
        {shown.length === 0 && (
          <p className="type-body px-4 py-8 text-center text-gray-500">{past ? t("No bookings in the last 30 days.", "Za posledných 30 dní žiadne rezervácie.", "Az elmúlt 30 napban nincs foglalás.") : t("No upcoming bookings.", "Žiadne nadchádzajúce rezervácie.", "Nincs közelgő foglalás.")}</p>
        )}
        {shown.map((r) => {
          const room = roomById.get(r.roomId);
          return (
            <button key={r.id} type="button" onClick={() => onOpen(r)} className="flex w-full items-center gap-3 border-b border-gray-100 px-4 py-2.5 text-left last:border-b-0 hover:bg-gray-50" data-testid="rooms-list-row">
              {room && <RoomBadge icon={room.icon} color={room.color} />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5 truncate text-ui font-semibold text-gray-900">
                  {r.title || t("Booked", "Obsadené", "Foglalt")}
                  {r.seriesId && <Repeat className="size-3.5 shrink-0 text-gray-400" aria-label={t("Repeats", "Opakuje sa", "Ismétlődik")} />}
                </span>
                <span className="type-meta truncate font-normal text-gray-500">
                  {room?.name}
                  {showOwner && ` · ${r.partnerName && r.userName !== r.partnerName ? `${r.userName} · ${r.partnerName}` : r.userName || r.partnerName}`}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className="text-caption font-semibold text-gray-700">{fmtRelativeDay(ms(r.start), lang, now)}</span>
                <span className="text-caption tabular-nums text-gray-500">{fmtRange(ms(r.start), ms(r.end))}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default RoomsPage;
