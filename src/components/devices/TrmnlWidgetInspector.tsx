import React, { useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, Bold, Cpu, Italic, List, Search } from "lucide-react";
import type { Language } from "../../utils/translations";
import { matchesSearch } from "../../utils/searchText";
import {
  resolveTrmnlDeadlines,
  TRMNL_KPI_METRICS,
  type TrmnlAgencyWidgetSettings,
  type TrmnlDeadlineWidgetSettings,
  type TrmnlInvoicingWidgetSettings,
  type TrmnlKpiMetricKey,
  type TrmnlKpiWidgetSettings,
  type TrmnlLowStockWidgetSettings,
  type TrmnlProjectsDeadlinesData,
  type TrmnlQrWidgetSettings,
  type TrmnlRoomsOverviewSettings,
  type TrmnlRoomWidgetSettings,
  type TrmnlSalesWidgetSettings,
  type TrmnlScheduleWidgetSettings,
  type TrmnlTasksWidgetSettings,
  type TrmnlTextWidgetSettings,
  type TrmnlTicketsWidgetSettings,
  type TrmnlWidget,
  type TrmnlWidgetsLiveData,
  type TrmnlWhosOutSettings,
} from "../../utils/trmnlLayout";
import type { TrmnlRoomsTodayData } from "../../utils/trmnlRenderer";
import { CustomSelect, type DropdownOption } from "../ui/CustomSelect";

export interface TrmnlWidgetInspectorProps {
  widget: TrmnlWidget | null;
  roomsData: TrmnlRoomsTodayData | null;
  projectsData: TrmnlProjectsDeadlinesData | null;
  widgetData: TrmnlWidgetsLiveData | null;
  canEdit: boolean;
  lang: Language;
  onPatchSettings: (patch: Record<string, unknown>) => void;
}

const INPUT_CLS =
  "w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50";

export const TrmnlWidgetInspector: React.FC<TrmnlWidgetInspectorProps> = ({
  widget,
  roomsData,
  projectsData,
  widgetData,
  canEdit,
  lang,
  onPatchSettings,
}) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const [projectSearch, setProjectSearch] = useState("");
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);

  if (!widget) {
    return (
      <div className="py-8 text-center space-y-2 text-gray-500">
        <Cpu className="size-6 mx-auto text-gray-300" />
        <p className="type-caption">
          {t(
            "Add or select a widget in the sector grid to configure it.",
            "Pridajte alebo vyberte widget v mriežke sektorov pre jeho nastavenie.",
            "Adjon hozzá vagy válasszon ki egy widgetet a beállításhoz."
          )}
        </p>
      </div>
    );
  }

  const TitleInput = ({ value, placeholder }: { value: string; placeholder: string }) => (
    <div className="space-y-1.5">
      <label className="block type-label text-gray-700">
        {t("Heading (optional)", "Nadpis (voliteľné)", "Címsor (opcionális)")}
      </label>
      <input
        type="text"
        value={value}
        onChange={(e) => onPatchSettings({ title: e.target.value })}
        disabled={!canEdit}
        maxLength={120}
        placeholder={placeholder}
        className={INPUT_CLS}
      />
    </div>
  );

  const CheckRow = ({
    checked,
    label,
    prop,
    testId,
  }: {
    checked: boolean;
    label: string;
    prop: string;
    testId?: string;
  }) => (
    <label className="flex items-center gap-2 text-caption text-gray-700 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onPatchSettings({ [prop]: e.target.checked })}
        disabled={!canEdit}
        className="rounded border-gray-300 text-entity-solid focus:ring-entity-ring"
        data-testid={testId}
      />
      <span>{label}</span>
    </label>
  );

  const toggleArr = (cur: string[], val: string, prop: string) => {
    const next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
    onPatchSettings({ [prop]: next });
  };

  switch (widget.type) {
    case "meeting_room_occupancy": {
      const s = widget.settings as TrmnlRoomWidgetSettings;
      const roomOptions: DropdownOption[] = (roomsData?.rooms ?? []).map((r) => ({ value: r.id, label: r.name }));
      return (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="block type-label text-gray-700">{t("Meeting room", "Zasadačka", "Tárgyaló")}</label>
            {roomOptions.length === 0 ? (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption text-amber-800">
                {t(
                  "No active meeting rooms found. Add rooms in Settings → Meeting rooms.",
                  "Nenašli sa žiadne aktívne zasadačky. Pridajte ich v Nastavenia → Zasadačky.",
                  "Nincsenek aktív tárgyalók. Adjon hozzá a Beállítások → Tárgyalók menüben."
                )}
              </p>
            ) : (
              <CustomSelect
                value={s.roomId}
                onChange={(val) => onPatchSettings({ roomId: val })}
                options={roomOptions}
                placeholder={t("Select a meeting room...", "Vyberte zasadačku...", "Válasszon tárgyalót...")}
                disabled={!canEdit}
              />
            )}
          </div>
          <CheckRow
            checked={s.showRoomName}
            prop="showRoomName"
            label={t("Show room name header", "Zobraziť názov zasadačky", "Tárgyaló nevének megjelenítése")}
          />
        </div>
      );
    }

    case "text": {
      const s = widget.settings as TrmnlTextWidgetSettings;
      const applyFormat = (kind: "bold" | "italic" | "bullet") => {
        const el = bodyTextareaRef.current;
        const body = s.body;
        const start = el?.selectionStart ?? body.length;
        const end = el?.selectionEnd ?? body.length;
        const selected = body.slice(start, end);
        const nextBody =
          kind === "bold"
            ? `${body.slice(0, start)}**${selected || t("bold", "tučné", "félkövér")}**${body.slice(end)}`
            : kind === "italic"
              ? `${body.slice(0, start)}*${selected || t("italic", "kurzíva", "dőlt")}*${body.slice(end)}`
              : `${body.slice(0, start)}${start > 0 && body[start - 1] !== "\n" ? "\n- " : "- "}${selected || t("Item", "Položka", "Elem")}${body.slice(end)}`;
        onPatchSettings({ body: nextBody });
      };
      return (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="block type-label text-gray-700">{t("Heading (optional)", "Nadpis (voliteľné)", "Címsor (opcionális)")}</label>
            <input
              type="text"
              value={s.title}
              onChange={(e) => onPatchSettings({ title: e.target.value })}
              disabled={!canEdit}
              maxLength={120}
              placeholder={t("e.g. Wi-Fi & Notices", "napr. Oznamy", "pl. Közlemények")}
              className={INPUT_CLS}
              data-testid="text-widget-title-input"
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="type-label text-gray-700">{t("Text content", "Obsah textu", "Szöveg tartalma")}</label>
              {canEdit && (
                <div className="inline-flex items-center gap-1 rounded border border-gray-200 bg-gray-50 p-0.5">
                  <button type="button" onClick={() => applyFormat("bold")} className="p-1 rounded hover:bg-white text-gray-700 cursor-pointer"><Bold className="size-3.5" /></button>
                  <button type="button" onClick={() => applyFormat("italic")} className="p-1 rounded hover:bg-white text-gray-700 cursor-pointer"><Italic className="size-3.5" /></button>
                  <button type="button" onClick={() => applyFormat("bullet")} className="p-1 rounded hover:bg-white text-gray-700 cursor-pointer"><List className="size-3.5" /></button>
                </div>
              )}
            </div>
            <textarea
              ref={bodyTextareaRef}
              value={s.body}
              onChange={(e) => onPatchSettings({ body: e.target.value })}
              disabled={!canEdit}
              rows={5}
              placeholder={t("Use **bold**, *italic*, or - bullet lines", "Použite **tučné**, *kurzívu* alebo - odrážky", "Használjon **félkövér**, *dőlt* vagy - felsorolás sorokat")}
              className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50"
              data-testid="text-widget-body-input"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="block type-label text-gray-700">{t("Text size", "Veľkosť", "Méret")}</span>
              <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5">
                {(["sm", "md", "lg"] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => onPatchSettings({ size: sz })}
                    className={`px-2.5 py-1 rounded text-caption font-semibold uppercase cursor-pointer ${s.size === sz ? "bg-entity-solid text-white" : "text-gray-600"}`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <span className="block type-label text-gray-700">{t("Align", "Zarovnanie", "Igazítás")}</span>
              <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5">
                {([{ id: "left", icon: AlignLeft }, { id: "center", icon: AlignCenter }, { id: "right", icon: AlignRight }] as const).map(({ id, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => onPatchSettings({ align: id })}
                    className={`p-1.5 rounded cursor-pointer ${s.align === id ? "bg-entity-solid text-white" : "text-gray-600"}`}
                  >
                    <Icon className="size-3.5" />
                  </button>
                ))}
              </div>
            </div>
          </div>
          <CheckRow
            checked={s.invert}
            prop="invert"
            testId="text-widget-invert-checkbox"
            label={t("Invert monochrome (white on black)", "Invertovať farby (biely text na čiernej)", "Invertálás (fehér szöveg feketén)")}
          />
        </div>
      );
    }

    case "project_deadlines": {
      const ds = widget.settings as TrmnlDeadlineWidgetSettings;
      const matchedCount = resolveTrmnlDeadlines(ds, projectsData).length;
      const matchingProjects = (projectsData?.projects ?? []).filter(
        (p) => !projectSearch.trim() || matchesSearch(projectSearch, p.name, p.clientName, p.projectTypeName)
      );
      const filterGroups = [
        { key: "projectTypeIds" as const, label: t("Project types", "Typy projektov", "Projekttípusok"), items: (projectsData?.projectTypes ?? []).map((x) => ({ id: x.id, label: x.name })), selected: ds.projectTypeIds },
        { key: "divisions" as const, label: t("Divisions", "Divízie", "Divíziók"), items: (projectsData?.divisions ?? []).map((d) => ({ id: d, label: d })), selected: ds.divisions },
        { key: "statuses" as const, label: t("Statuses (empty = all open)", "Stavy (prázdne = otvorené)", "Állapotok (üres = nyitott)"), items: (projectsData?.statuses ?? []).map((s) => ({ id: s.key, label: s.label })), selected: ds.statuses },
        { key: "managerIds" as const, label: t("Project managers", "Manažéri", "Menedzserek"), items: (projectsData?.users ?? []).map((u) => ({ id: u.id, label: u.name })), selected: ds.managerIds },
        { key: "employeeIds" as const, label: t("Employees", "Zamestnanci", "Munkatársak"), items: (projectsData?.users ?? []).map((u) => ({ id: u.id, label: u.name })), selected: ds.employeeIds },
      ];
      return (
        <div className="space-y-4">
          <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5" role="group">
            {([{ id: "projects", label: t("CRM Projects", "CRM Projekty", "CRM Projektek") }, { id: "custom", label: t("Custom Date", "Vlastný dátum", "Egyéni dátum") }] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={!canEdit}
                onClick={() => onPatchSettings({ mode: opt.id })}
                className={`px-3 py-1 rounded text-caption font-semibold cursor-pointer ${ds.mode === opt.id ? "bg-entity-solid text-white" : "text-gray-600"}`}
                data-testid={`deadline-mode-${opt.id}`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <TitleInput value={ds.title} placeholder={t("e.g. Q4 Deadlines", "napr. Termíny projektov", "pl. Projekt határidők")} />
          {ds.mode === "custom" ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="block type-label text-gray-700">{t("Countdown label", "Názov udalosti", "Esemény neve")}</label>
                <input type="text" value={ds.customLabel} onChange={(e) => onPatchSettings({ customLabel: e.target.value })} disabled={!canEdit} maxLength={120} className={INPUT_CLS} data-testid="deadline-custom-label-input" />
              </div>
              <div className="space-y-1.5">
                <label className="block type-label text-gray-700">{t("Target date", "Cieľový dátum", "Céldátum")}</label>
                <input type="date" value={ds.customDate} onChange={(e) => onPatchSettings({ customDate: e.target.value })} disabled={!canEdit} className={INPUT_CLS} data-testid="deadline-custom-date-input" />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5">
                  {([{ id: "all", label: t("All open", "Otvorené", "Nyitott") }, { id: "filtered", label: t("Filtered", "Filtrované", "Szűrt") }, { id: "selected", label: t("Pick", "Vybrať", "Kiválasztás") }] as const).map((opt) => (
                    <button key={opt.id} type="button" disabled={!canEdit} onClick={() => onPatchSettings({ selection: opt.id })} className={`px-2.5 py-1 rounded text-caption font-semibold cursor-pointer ${ds.selection === opt.id ? "bg-entity-solid text-white" : "text-gray-600"}`} data-testid={`deadline-scope-${opt.id}`}>
                      {opt.label}
                    </button>
                  ))}
                </div>
                <span className="rounded bg-entity-subtle border border-entity-border px-2 py-0.5 text-micro font-semibold text-entity-text">{matchedCount}</span>
              </div>
              {ds.selection === "filtered" && (
                <div className="space-y-2.5 rounded-md border border-gray-200 bg-gray-50/70 p-3">
                  {filterGroups.map((grp) => (
                    <div key={grp.key} className="space-y-1">
                      <span className="block text-micro font-semibold text-gray-600">{grp.label}</span>
                      <div className="flex flex-wrap gap-1">
                        {grp.items.length === 0 ? <span className="text-micro text-gray-400">—</span> : grp.items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            disabled={!canEdit}
                            onClick={() => toggleArr(grp.selected, item.id, grp.key)}
                            className={`px-2 py-0.5 rounded border text-micro font-medium cursor-pointer ${grp.selected.includes(item.id) ? "bg-entity-solid text-white border-entity-solid" : "bg-white text-gray-700 border-gray-300"}`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {ds.selection === "selected" && (
                <div className="space-y-2 rounded-md border border-gray-200 bg-gray-50/70 p-3">
                  <div className="relative">
                    <Search className="size-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input type="text" value={projectSearch} onChange={(e) => setProjectSearch(e.target.value)} placeholder={t("Filter projects...", "Hľadať projekty...", "Keresés...")} className="w-full h-8 pl-8 pr-2.5 rounded-md border border-gray-300 bg-white text-caption text-gray-900" />
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                    {matchingProjects.map((p) => (
                      <label key={p.id} className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-white cursor-pointer text-caption">
                        <span className="flex items-center gap-2 min-w-0">
                          <input type="checkbox" checked={ds.projectIds.includes(p.id)} disabled={!canEdit} onChange={() => toggleArr(ds.projectIds, p.id, "projectIds")} className="rounded border-gray-300 text-entity-solid" />
                          <span className="truncate font-medium text-gray-800">{p.name}</span>
                        </span>
                        <span className="text-micro font-mono text-gray-500 shrink-0">{p.completionDeadline}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <CheckRow checked={ds.includeOverdue} prop="includeOverdue" label={t("Include overdue projects", "Zahrnúť po termíne", "Lejárt projektek mutatása")} />
                <CheckRow checked={ds.showClient} prop="showClient" label={t("Show client name", "Zobraziť klienta", "Ügyfél mutatása")} />
              </div>
            </div>
          )}
        </div>
      );
    }

    case "rooms_overview": {
      const s = widget.settings as TrmnlRoomsOverviewSettings;
      const rooms = roomsData?.rooms ?? [];
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Meeting Rooms", "Zasadačky", "Tárgyalók")} />
          <div className="space-y-1.5">
            <span className="block type-label text-gray-700">{t("Rooms (empty = all)", "Zasadačky (prázdne = všetky)", "Tárgyalók (üres = összes)")}</span>
            <div className="flex flex-wrap gap-1">
              {rooms.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleArr(s.roomIds, r.id, "roomIds")}
                  className={`px-2 py-0.5 rounded border text-micro font-medium cursor-pointer ${s.roomIds.includes(r.id) ? "bg-entity-solid text-white border-entity-solid" : "bg-white text-gray-700 border-gray-300"}`}
                >
                  {r.name}
                </button>
              ))}
            </div>
          </div>
          <CheckRow checked={s.showNext} prop="showNext" label={t("Show next booking time", "Zobraziť čas ďalšej rezervácie", "Következő foglalás ideje")} />
        </div>
      );
    }

    case "whos_out": {
      const s = widget.settings as TrmnlWhosOutSettings;
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Who's Out", "Kto chýba", "Ki hiányzik")} />
          <div className="space-y-1.5">
            <span className="block type-label text-gray-700">{t("Upcoming lookahead", "Výhľad dopredu", "Előretekintés")}</span>
            <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5">
              {([{ v: 0, l: t("Today only", "Len dnes", "Csak ma") }, { v: 7, l: "7d" }, { v: 14, l: "14d" }] as const).map((o) => (
                <button key={o.v} type="button" disabled={!canEdit} onClick={() => onPatchSettings({ upcomingDays: o.v })} className={`px-2.5 py-1 rounded text-caption font-semibold cursor-pointer ${s.upcomingDays === o.v ? "bg-entity-solid text-white" : "text-gray-600"}`}>
                  {o.l}
                </button>
              ))}
            </div>
          </div>
          <CheckRow checked={s.showHolidays} prop="showHolidays" label={t("Include public holidays", "Zobraziť štátne sviatky", "Munkaszüneti napok")} />
        </div>
      );
    }

    case "qr_code": {
      const s = widget.settings as TrmnlQrWidgetSettings;
      return (
        <div className="space-y-3">
          <div className="inline-flex rounded-md border border-gray-300 bg-gray-50 p-0.5">
            {([{ id: "url", l: "URL" }, { id: "wifi", l: "Wi-Fi" }, { id: "text", l: t("Text", "Text", "Szöveg") }] as const).map((o) => (
              <button key={o.id} type="button" disabled={!canEdit} onClick={() => onPatchSettings({ qrMode: o.id })} className={`px-3 py-1 rounded text-caption font-semibold cursor-pointer ${s.qrMode === o.id ? "bg-entity-solid text-white" : "text-gray-600"}`} data-testid={`qr-mode-${o.id}`}>
                {o.l}
              </button>
            ))}
          </div>
          <TitleInput value={s.title} placeholder={s.qrMode === "wifi" ? t("Guest Wi-Fi", "Hosťovská Wi-Fi", "Vendég Wi-Fi") : t("Scan QR", "Naskenujte QR", "QR-kód")} />
          {s.qrMode === "wifi" ? (
            <>
              <input type="text" value={s.wifiSsid} onChange={(e) => onPatchSettings({ wifiSsid: e.target.value })} disabled={!canEdit} placeholder="Wi-Fi SSID" className={INPUT_CLS} />
              <input type="text" value={s.wifiPassword} onChange={(e) => onPatchSettings({ wifiPassword: e.target.value })} disabled={!canEdit || s.wifiSecurity === "nopass"} placeholder={t("Password", "Heslo", "Jelszó")} className={INPUT_CLS} />
              <CustomSelect value={s.wifiSecurity} onChange={(v) => onPatchSettings({ wifiSecurity: v })} options={[{ value: "WPA", label: "WPA/WPA2" }, { value: "WEP", label: "WEP" }, { value: "nopass", label: t("Open", "Bez hesla", "Nyílt") }]} disabled={!canEdit} />
            </>
          ) : s.qrMode === "text" ? (
            <textarea value={s.text} onChange={(e) => onPatchSettings({ text: e.target.value })} disabled={!canEdit} rows={3} maxLength={200} placeholder={t("Plain text payload...", "Textový obsah...", "Szöveg tartalom...")} className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white text-ui text-gray-900" />
          ) : (
            <input type="url" value={s.url} onChange={(e) => onPatchSettings({ url: e.target.value })} disabled={!canEdit} maxLength={200} placeholder="https://..." className={INPUT_CLS} data-testid="qr-url-input" />
          )}
          <input type="text" value={s.subtitle} onChange={(e) => onPatchSettings({ subtitle: e.target.value })} disabled={!canEdit} maxLength={120} placeholder={t("Caption below/beside QR (optional)", "Popisok (voliteľné)", "Felirat (opcionális)")} className={INPUT_CLS} />
          <CheckRow checked={s.showDetails} prop="showDetails" label={t("Auto-show URL / Wi-Fi details", "Automaticky zobraziť údaje", "Adatok automatikus kijelzése")} />
        </div>
      );
    }

    case "tickets_queue": {
      const s = widget.settings as TrmnlTicketsWidgetSettings;
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Support Tickets", "Tikety podpory", "Támogatási jegyek")} />
          <CheckRow checked={s.onlyUrgent} prop="onlyUrgent" label={t("Only urgent / high priority", "Len urgentné / vysoká priorita", "Csak sürgős / magas prioritás")} />
          <CheckRow checked={s.onlyUnassigned} prop="onlyUnassigned" label={t("Only unassigned tickets", "Len nepriradené tikety", "Csak kiosztatlan jegyek")} />
        </div>
      );
    }

    case "tasks_summary": {
      const s = widget.settings as TrmnlTasksWidgetSettings;
      const ownerOpts: DropdownOption[] = [{ value: "", label: t("All people", "Všetci", "Mindenki") }, ...(widgetData?.tasks?.owners ?? []).map((o) => ({ value: o, label: o }))];
      const projOpts: DropdownOption[] = [{ value: "", label: t("All projects", "Všetky projekty", "Összes projekt") }, ...(widgetData?.tasks?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))];
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Tasks Focus", "Prehľad úloh", "Feladatok")} />
          <CustomSelect value={s.owner} onChange={(v) => onPatchSettings({ owner: v })} options={ownerOpts} disabled={!canEdit} />
          <CustomSelect value={s.projectId} onChange={(v) => onPatchSettings({ projectId: v })} options={projOpts} disabled={!canEdit} />
          <CheckRow checked={s.onlyOverdueOrToday} prop="onlyOverdueOrToday" label={t("Only overdue & due today", "Len po termíne a dnes", "Csak lejárt és mai")} />
        </div>
      );
    }

    case "today_schedule": {
      const s = widget.settings as TrmnlScheduleWidgetSettings;
      const ownerOpts: DropdownOption[] = [{ value: "", label: t("Everyone", "Všetci", "Mindenki") }, ...(widgetData?.schedule?.owners ?? []).map((o) => ({ value: o, label: o }))];
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Today's Schedule", "Dnešný program", "Mai program")} />
          <CustomSelect value={s.owner} onChange={(v) => onPatchSettings({ owner: v })} options={ownerOpts} disabled={!canEdit} />
          <CheckRow checked={s.includeCalendar} prop="includeCalendar" label={t("Custom calendars", "Vlastné kalendáre", "Egyéni naptárak")} />
          <CheckRow checked={s.includeMeetings} prop="includeMeetings" label={t("Meetings", "Stretnutia", "Megbeszélések")} />
          <CheckRow checked={s.includeRooms} prop="includeRooms" label={t("Room bookings", "Rezervácie zasadačiek", "Tárgyaló foglalások")} />
        </div>
      );
    }

    case "sales_pipeline": {
      const s = widget.settings as TrmnlSalesWidgetSettings;
      const divOpts: DropdownOption[] = [{ value: "", label: t("All divisions", "Všetky divízie", "Összes divízió") }, ...(widgetData?.sales?.divisions ?? []).map((d) => ({ value: d, label: d }))];
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Sales Pipeline", "Obchodný lievik", "Értékesítési tölcsér")} />
          <CustomSelect value={s.division} onChange={(v) => onPatchSettings({ division: v })} options={divOpts} disabled={!canEdit} />
          <CheckRow checked={s.showStageBars} prop="showStageBars" label={t("Show stage breakdown bars", "Zobraziť rozdelenie po stavoch", "Státusz sávok mutatása")} />
        </div>
      );
    }

    case "invoicing_pulse": {
      const s = widget.settings as TrmnlInvoicingWidgetSettings;
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Invoicing & Cash", "Fakturácia a tok", "Számlázás")} />
          <CheckRow checked={s.showCashflow} prop="showCashflow" label={t("Show monthly income / expense", "Zobraziť mesačné príjmy / výdavky", "Havi bevétel / kiadás")} />
          <CheckRow checked={s.showOverdueList} prop="showOverdueList" label={t("Show overdue invoices list", "Zobraziť zoznam po splatnosti", "Lejárt számlák listája")} />
        </div>
      );
    }

    case "kpi_tile": {
      const s = widget.settings as TrmnlKpiWidgetSettings;
      const kpiOpts: DropdownOption[] = TRMNL_KPI_METRICS.map((m) => ({ value: m.key, label: t(m.en, m.sk, m.hu) }));
      return (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="block type-label text-gray-700">{t("Metric", "Metrika", "Mutató")}</label>
            <CustomSelect value={s.metric} onChange={(v) => onPatchSettings({ metric: v as TrmnlKpiMetricKey })} options={kpiOpts} disabled={!canEdit} />
          </div>
          <TitleInput value={s.title} placeholder={t("Override label (optional)", "Vlastný nadpis (voliteľné)", "Egyéni cím (opcionális)")} />
          <input type="text" value={s.subtitle} onChange={(e) => onPatchSettings({ subtitle: e.target.value })} disabled={!canEdit} maxLength={120} placeholder={t("Custom subtitle (optional)", "Vlastný podnadpis (voliteľné)", "Alcím (opcionális)")} className={INPUT_CLS} />
          <CheckRow checked={s.invert} prop="invert" label={t("Invert to solid black background", "Invertovať na čierne pozadie", "Fekete háttér")} />
        </div>
      );
    }

    case "agency_shifts": {
      const s = widget.settings as TrmnlAgencyWidgetSettings;
      const wpOpts: DropdownOption[] = [{ value: "", label: t("All workplaces", "Všetky pracoviská", "Összes munkahely") }, ...(widgetData?.agency?.workplaces ?? []).map((w) => ({ value: w.id, label: w.name }))];
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Agency Shifts", "Zmeny agentúry", "Műszakok")} />
          <CustomSelect value={s.workplaceId} onChange={(v) => onPatchSettings({ workplaceId: v })} options={wpOpts} disabled={!canEdit} />
          <CheckRow checked={s.onlyAlerts} prop="onlyAlerts" label={t("Only sick / absent alerts", "Len PN / absencie", "Csak hiányzások")} />
        </div>
      );
    }

    case "low_stock": {
      const s = widget.settings as TrmnlLowStockWidgetSettings;
      const whOpts: DropdownOption[] = [{ value: "", label: t("All warehouses", "Všetky sklady", "Összes raktár") }, ...(widgetData?.lowStock?.warehouses ?? []).map((w) => ({ value: w.id, label: w.name }))];
      return (
        <div className="space-y-4">
          <TitleInput value={s.title} placeholder={t("Low Stock", "Nízke zásoby", "Alacsony készlet")} />
          <CustomSelect value={s.warehouseId} onChange={(v) => onPatchSettings({ warehouseId: v })} options={whOpts} disabled={!canEdit} />
          <CheckRow checked={s.onlyOutOfStock} prop="onlyOutOfStock" label={t("Only out-of-stock (0 avail)", "Len vypredané (0 ks)", "Csak elfogyott (0 db)")} />
        </div>
      );
    }
  }
};
