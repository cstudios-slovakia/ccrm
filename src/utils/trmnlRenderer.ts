/**
 * Pure 1:1 TRMNL HTML renderer (zero React/DOM dependencies).
 * Used both for the editor's live <iframe srcDoc> preview and Phase 3 bitmap rasterization.
 *
 * OG devices are 4-shade monochrome: strictly #000000, #555555, #aaaaaa, #ffffff.
 */

import {
  atLocalMinute,
  bookingsOnDay,
  startOfLocalDay,
  toMs,
  type BookingInterval,
  type RoomBookingRules,
} from "./roomBooking.ts";
import { roomNow } from "./roomOccupancy.ts";
import {
  getTrmnlGridSpec,
  normalizeTrmnlConfig,
  parseYmdDay,
  resolveTrmnlDeadlines,
  type TrmnlDashboardConfig,
  type TrmnlDeadlineWidgetSettings,
  type TrmnlProjectsDeadlinesData,
  type TrmnlResolvedDeadline,
  type TrmnlRoomWidgetSettings,
  type TrmnlTextWidgetSettings,
  type TrmnlWidget,
  type TrmnlWidgetsLiveData,
} from "./trmnlLayout.ts";
import { renderExtraTrmnlWidget, trmnlExtraWidgetsCss } from "./trmnlWidgetsHtml.ts";

export const TRMNL_OG_PALETTE = {
  black: "#000000",
  darkGray: "#555555",
  lightGray: "#aaaaaa",
  white: "#ffffff",
} as const;

export interface TrmnlRoomSnapshot {
  id: string;
  name: string;
  capacity?: number | null;
  maxMinutes?: number | null;
  rules?: RoomBookingRules | null;
}

export interface TrmnlRoomReservation {
  id: string;
  roomId: string;
  title: string;
  userName?: string;
  start: string;
  end: string;
}

export interface TrmnlRoomsTodayData {
  systemName?: string;
  now?: string;
  settings: RoomBookingRules;
  rooms: TrmnlRoomSnapshot[];
  reservations: TrmnlRoomReservation[];
}

export type TrmnlLang = "en" | "sk" | "hu";

export interface RenderTrmnlHtmlInput {
  modelKey: string;
  config: TrmnlDashboardConfig | unknown;
  systemName: string;
  deviceName: string;
  roomsData?: TrmnlRoomsTodayData | null;
  projectsData?: TrmnlProjectsDeadlinesData | null;
  widgetData?: TrmnlWidgetsLiveData | null;
  lang?: TrmnlLang;
  nowMs?: number;
}

const DEFAULT_RULES: RoomBookingRules = {
  openMinute: 480,
  closeMinute: 1080,
  stepMinutes: 30,
  maxDaysAhead: 30,
  allowWeekends: false,
};

function esc(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function fmtMinuteOfDay(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function fmtDuration(minutes: number, lang: TrmnlLang): string {
  const mins = Math.max(0, Math.round(minutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (lang === "sk") {
    if (h > 0 && m > 0) return `${h} h ${m} min`;
    if (h > 0) return `${h} h`;
    return `${m} min`;
  }
  if (lang === "hu") {
    if (h > 0 && m > 0) return `${h} ó ${m} p`;
    if (h > 0) return `${h} óra`;
    return `${m} perc`;
  }
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m} min`;
}

function tr(lang: TrmnlLang, en: string, sk: string, hu: string): string {
  return lang === "sk" ? sk : lang === "hu" ? hu : en;
}

function formatInlineText(escaped: string): string {
  return escaped
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
}

function renderFormattedBody(rawBody: string): string {
  const lines = rawBody.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      if (!inList) {
        out.push('<ul class="txt-list">');
        inList = true;
      }
      out.push(`<li>${formatInlineText(esc(trimmed.slice(2).trim()))}</li>`);
    } else if (trimmed === "") {
      closeList();
      out.push('<div class="txt-gap"></div>');
    } else {
      closeList();
      out.push(`<p class="txt-p">${formatInlineText(esc(line))}</p>`);
    }
  }
  closeList();
  return out.join("");
}

function renderTextWidget(widget: TrmnlWidget, scale: number, lang: TrmnlLang): string {
  const s = widget.settings as TrmnlTextWidgetSettings;
  const bodySize = s.size === "sm" ? Math.round(15 * scale) : s.size === "lg" ? Math.round(24 * scale) : Math.round(19 * scale);
  const titleSize = Math.round(bodySize * 1.25);
  const bg = s.invert ? TRMNL_OG_PALETTE.black : TRMNL_OG_PALETTE.white;
  const fg = s.invert ? TRMNL_OG_PALETTE.white : TRMNL_OG_PALETTE.black;
  const muted = s.invert ? TRMNL_OG_PALETTE.lightGray : TRMNL_OG_PALETTE.darkGray;
  const hasContent = Boolean(s.title.trim() || s.body.trim());

  const inner = hasContent
    ? `${s.title.trim() ? `<div class="txt-title" style="font-size:${titleSize}px;">${esc(s.title.trim())}</div>` : ""}
       <div class="txt-body" style="font-size:${bodySize}px;">${renderFormattedBody(s.body)}</div>`
    : `<div class="empty-note" style="color:${muted};font-size:${Math.round(14 * scale)}px;">${esc(
        tr(lang, "Empty text widget", "Prázdny textový widget", "Üres szöveg widget")
      )}</div>`;

  return `<div class="cell-inner txt-wrap" style="background:${bg};color:${fg};text-align:${esc(s.align)};">
    ${inner}
  </div>`;
}

type TimedBooking = BookingInterval & {
  id: string;
  title: string;
  userName?: string;
};

function renderRoomWidget(
  widget: TrmnlWidget,
  roomsData: TrmnlRoomsTodayData | null | undefined,
  nowMs: number,
  scale: number,
  lang: TrmnlLang
): string {
  const s = widget.settings as TrmnlRoomWidgetSettings;
  const room = roomsData?.rooms.find((r) => r.id === s.roomId) ?? null;

  if (!s.roomId || !room) {
    return `<div class="cell-inner rm-empty">
      <div class="rm-empty-title" style="font-size:${Math.round(16 * scale)}px;">${esc(
        tr(lang, "Meeting room", "Zasadačka", "Tárgyaló")
      )}</div>
      <div class="rm-empty-sub" style="font-size:${Math.round(13 * scale)}px;">${esc(
        s.roomId
          ? tr(lang, "Room unavailable", "Miestnosť nedostupná", "A helyiség nem elérhető")
          : tr(lang, "Select a meeting room in settings", "Vyberte zasadačku v nastaveniach", "Válasszon tárgyalót a beállításokban")
      )}</div>
    </div>`;
  }

  const rules = room.rules ?? roomsData?.settings ?? DEFAULT_RULES;
  const dayMs = startOfLocalDay(nowMs);
  const openMs = atLocalMinute(dayMs, rules.openMinute);
  const closeMs = atLocalMinute(dayMs, rules.closeMinute);
  const allRoomBookings: TimedBooking[] = (roomsData?.reservations ?? [])
    .filter((r) => r.roomId === room.id)
    .map((r) => ({
      id: r.id,
      title: r.title || tr(lang, "Reserved", "Rezervované", "Foglalt"),
      userName: r.userName,
      start: toMs(r.start),
      end: toMs(r.end),
    }))
    .filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start);

  const todays = bookingsOnDay(allRoomBookings, dayMs).sort((a, b) => a.start - b.start);
  const status = roomNow(allRoomBookings, rules, room.maxMinutes, nowMs);

  const isWide = widget.colSpan >= 2;
  const isOccupied = status.state === "busy" && Boolean(status.current);
  const headerHtml = s.showRoomName
    ? `<div class="rm-head">
         <span class="rm-name" style="font-size:${Math.round(18 * scale)}px;">${esc(room.name)}</span>
         ${room.capacity ? `<span class="rm-cap" style="font-size:${Math.round(12 * scale)}px;">${room.capacity}×</span>` : ""}
       </div>`
    : "";

  let statusBadge = "";
  let primaryLine = "";
  let secondaryLine = "";

  if (isOccupied && status.current) {
    statusBadge = `<span class="badge badge-inv" style="font-size:${Math.round(13 * scale)}px;">${esc(
      tr(lang, "OCCUPIED", "OBSADENÉ", "FOGLALT")
    )}</span>`;
    const untilMs = status.busyUntil ?? status.current.end;
    primaryLine = `<div class="rm-primary" style="font-size:${Math.round(17 * scale)}px;">${esc(
      status.current.title
    )}</div>`;
    secondaryLine = `<div class="rm-sec" style="font-size:${Math.round(13 * scale)}px;">${esc(
      tr(lang, `Busy until ${fmtTime(untilMs)}`, `Obsadené do ${fmtTime(untilMs)}`, `Foglalt ${fmtTime(untilMs)}-ig`)
    )}${
      status.next
        ? ` · ${esc(tr(lang, `Next ${fmtTime(status.next.start)}`, `Ďalšie ${fmtTime(status.next.start)}`, `Következő ${fmtTime(status.next.start)}`))}`
        : ""
    }</div>`;
  } else if (status.state === "free") {
    statusBadge = `<span class="badge badge-outline" style="font-size:${Math.round(13 * scale)}px;">${esc(
      tr(lang, "FREE", "VOĽNÉ", "SZABAD")
    )}</span>`;
    if (status.next) {
      const freeMins = Math.max(0, Math.round((status.next.start - nowMs) / 60000));
      primaryLine = `<div class="rm-primary" style="font-size:${Math.round(17 * scale)}px;">${esc(
        tr(
          lang,
          `Free for ${fmtDuration(freeMins, lang)}`,
          `Voľné ešte ${fmtDuration(freeMins, lang)}`,
          `Szabad még ${fmtDuration(freeMins, lang)}`
        )
      )}</div>`;
      secondaryLine = `<div class="rm-sec" style="font-size:${Math.round(13 * scale)}px;">${esc(
        tr(
          lang,
          `Next: ${fmtTime(status.next.start)} · ${status.next.title}`,
          `Ďalšie: ${fmtTime(status.next.start)} · ${status.next.title}`,
          `Következő: ${fmtTime(status.next.start)} · ${status.next.title}`
        )
      )}</div>`;
    } else {
      primaryLine = `<div class="rm-primary" style="font-size:${Math.round(17 * scale)}px;">${esc(
        tr(lang, "Free until end of day", "Voľné do konca dňa", "Nap végéig szabad")
      )}</div>`;
      secondaryLine = `<div class="rm-sec" style="font-size:${Math.round(13 * scale)}px;">${esc(
        tr(lang, `Until ${fmtTime(closeMs)}`, `Do ${fmtTime(closeMs)}`, `${fmtTime(closeMs)}-ig`)
      )}</div>`;
    }
  } else {
    statusBadge = `<span class="badge badge-muted" style="font-size:${Math.round(13 * scale)}px;">${esc(
      tr(lang, "CLOSED", "ZATVORENÉ", "ZÁRVA")
    )}</span>`;
    primaryLine = `<div class="rm-primary" style="font-size:${Math.round(16 * scale)}px;">${esc(
      tr(lang, "Outside booking hours", "Mimo rezervačných hodín", "Nyitvatartási időn kívül")
    )}</div>`;
    secondaryLine = `<div class="rm-sec" style="font-size:${Math.round(13 * scale)}px;">${fmtMinuteOfDay(rules.openMinute)} – ${fmtMinuteOfDay(rules.closeMinute)}</div>`;
  }

  // Timeline bar for wide sectors (2/3 or 3/3)
  let barHtml = "";
  if (isWide && closeMs > openMs) {
    const span = closeMs - openMs;
    const pct = (ms: number) => Math.max(0, Math.min(100, ((ms - openMs) / span) * 100));
    const nowPct = pct(nowMs);
    const blocks = todays
      .map((b) => {
        const left = pct(b.start);
        const right = pct(b.end);
        const width = Math.max(1.2, right - left);
        return `<div class="tl-block" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%;"></div>`;
      })
      .join("");
    const midMinute = Math.round((rules.openMinute + rules.closeMinute) / 2);
    barHtml = `<div class="tl-bar-wrap">
      <div class="tl-track">
        <div class="tl-elapsed" style="width:${nowPct.toFixed(2)}%;"></div>
        ${blocks}
        ${nowMs >= openMs && nowMs <= closeMs ? `<div class="tl-now" style="left:${nowPct.toFixed(2)}%;"></div>` : ""}
      </div>
      <div class="tl-ticks" style="font-size:${Math.round(11 * scale)}px;">
        <span>${fmtMinuteOfDay(rules.openMinute)}</span>
        <span>${fmtMinuteOfDay(midMinute)}</span>
        <span>${fmtMinuteOfDay(rules.closeMinute)}</span>
      </div>
    </div>`;
  }

  const maxRows = widget.rowSpan === 2 ? 8 : isWide ? 4 : 5;
  const visibleBookings = todays.filter((b) => b.end > nowMs).slice(0, maxRows);
  const shownBookings = visibleBookings.length > 0 ? visibleBookings : todays.slice(-maxRows);

  const listHtml =
    shownBookings.length === 0
      ? `<div class="tl-empty" style="font-size:${Math.round(13 * scale)}px;">${esc(
          tr(lang, "No meetings scheduled today", "Dnes nie sú žiadne stretnutia", "Ma nincs foglalás")
        )}</div>`
      : `<div class="tl-list">${shownBookings
          .map((b) => {
            const isNow = b.start <= nowMs && b.end > nowMs;
            const isPast = b.end <= nowMs;
            const rowClass = isNow ? "tl-row tl-row-now" : isPast ? "tl-row tl-row-past" : "tl-row";
            return `<div class="${rowClass}" style="font-size:${Math.round(13 * scale)}px;">
              <span class="tl-time">${fmtTime(b.start)}–${fmtTime(b.end)}</span>
              <span class="tl-title">${esc(b.title)}</span>
            </div>`;
          })
          .join("")}</div>`;

  const timelineHeadHtml = `<div class="rm-tl-head" style="font-size:${Math.round(11 * scale)}px;">${esc(
    tr(lang, "TODAY'S TIMELINE", "DNEŠNÝ PREHĽAD", "MAI IDŐVONAL")
  )}</div>`;

  if (isOccupied) {
    return `<div class="cell-inner rm-wrap rm-wrap-occupied">
      <div class="rm-occupied-top">
        ${headerHtml}
        <div class="rm-status-box">
          <div class="rm-status-top">${statusBadge}</div>
          ${primaryLine}
          ${secondaryLine}
        </div>
      </div>
      <div class="rm-occupied-body">
        ${barHtml}
        ${timelineHeadHtml}
        ${listHtml}
      </div>
    </div>`;
  }

  return `<div class="cell-inner rm-wrap">
    ${headerHtml}
    <div class="rm-status-box">
      <div class="rm-status-top">${statusBadge}</div>
      ${primaryLine}
      ${secondaryLine}
    </div>
    ${barHtml}
    ${timelineHeadHtml}
    ${listHtml}
  </div>`;
}

function fmtYmdDisplay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : ymd;
}

function fmtDaysBadge(daysLeft: number, lang: TrmnlLang): string {
  if (daysLeft === 0) return tr(lang, "TODAY", "DNES", "MA");
  if (daysLeft < 0) return `-${Math.abs(daysLeft)}${tr(lang, "d", "d", "n")}`;
  return `${daysLeft}${tr(lang, "d", "d", "n")}`;
}

function renderDeadlinesWidget(
  widget: TrmnlWidget,
  projectsData: TrmnlProjectsDeadlinesData | null | undefined,
  nowMs: number,
  scale: number,
  lang: TrmnlLang
): string {
  const s = widget.settings as TrmnlDeadlineWidgetSettings;
  const items: TrmnlResolvedDeadline[] = resolveTrmnlDeadlines(s, projectsData, nowMs);
  const heading =
    s.title.trim() ||
    (s.mode === "custom"
      ? ""
      : tr(lang, "Project Deadlines", "Termíny projektov", "Projekt határidők"));

  if (items.length === 0) {
    return `<div class="cell-inner rm-empty">
      <div class="rm-empty-title" style="font-size:${Math.round(16 * scale)}px;">${esc(
        heading || tr(lang, "Deadlines", "Termíny", "Határidők")
      )}</div>
      <div class="rm-empty-sub" style="font-size:${Math.round(13 * scale)}px;">${esc(
        s.mode === "custom"
          ? tr(lang, "Set a target date in widget settings", "Nastavte cieľový dátum v nastaveniach", "Állítson be céldátumot")
          : tr(lang, "No matching project deadlines", "Žiadne zodpovedajúce termíny", "Nincs egyező határidő")
      )}</div>
    </div>`;
  }

  const isSingleHero =
    s.mode === "custom" || (s.selection === "selected" && s.projectIds.length === 1) || items.length === 1;

  if (isSingleHero) {
    const item = items[0];
    const isUrgent = item.tone === "overdue" || item.tone === "today";
    const isSoon = item.tone === "soon";
    const badgeLabel =
      item.tone === "overdue"
        ? tr(lang, "OVERDUE", "PO TERMÍNE", "LEJÁRT")
        : item.tone === "today"
          ? tr(lang, "DUE TODAY", "TERMÍN DNES", "MA ESZEDÉKES")
          : item.tone === "soon"
            ? tr(lang, "DUE SOON", "BLÍŽI SA", "HAMAROSAN")
            : tr(lang, "ON TRACK", "NA ČAS", "IDŐBEN");

    const bigNum = item.daysLeft === 0 ? "0" : String(Math.abs(item.daysLeft));
    const unitText =
      item.tone === "overdue"
        ? tr(
            lang,
            Math.abs(item.daysLeft) === 1 ? "DAY OVERDUE" : "DAYS OVERDUE",
            Math.abs(item.daysLeft) === 1 ? "DEŇ PO TERMÍNE" : "DNÍ PO TERMÍNE",
            "NAPJA LEJÁRT"
          )
        : item.tone === "today"
          ? tr(lang, "DUE TODAY", "TERMÍN JE DNES", "MA VAN A HATÁRIDŐ")
          : tr(
              lang,
              item.daysLeft === 1 ? "DAY LEFT" : "DAYS LEFT",
              item.daysLeft === 1 ? "DEŇ DO TERMÍNU" : "DNÍ DO TERMÍNU",
              "NAP VAN HÁTRA"
            );

    let barHtml = "";
    if (widget.colSpan >= 2 && item.startDate && item.deadline) {
      const startDay = parseYmdDay(item.startDate);
      const endDay = parseYmdDay(item.deadline);
      if (startDay !== null && endDay !== null && endDay > startDay) {
        const curDay = endDay - item.daysLeft;
        const pct = Math.max(0, Math.min(100, ((curDay - startDay) / (endDay - startDay)) * 100));
        barHtml = `<div class="dl-prog-wrap">
          <div class="tl-track"><div class="tl-elapsed" style="width:${pct.toFixed(1)}%;"></div></div>
          <div class="tl-ticks" style="font-size:${Math.round(11 * scale)}px;">
            <span>${fmtYmdDisplay(item.startDate)}</span>
            <span>${Math.round(pct)}%</span>
            <span>${fmtYmdDisplay(item.deadline)}</span>
          </div>
        </div>`;
      }
    }

    const metaParts = [fmtYmdDisplay(item.deadline)];
    if (s.showClient && item.clientName) metaParts.unshift(item.clientName);
    if (item.projectTypeName && widget.colSpan >= 2) metaParts.push(item.projectTypeName);

    if (isUrgent) {
      return `<div class="cell-inner dl-wrap dl-wrap-urgent">
        <div class="dl-hero-urgent">
          ${heading ? `<div class="dl-hero-head dl-hero-head-inv" style="font-size:${Math.round(12 * scale)}px;">${esc(heading)}</div>` : ""}
          <div><span class="badge badge-inv" style="font-size:${Math.round(12 * scale)}px;">${esc(badgeLabel)}</span></div>
          <div class="dl-num-row">
            <span class="dl-num" style="font-size:${Math.round(54 * scale)}px;">${esc(bigNum)}</span>
            <span class="dl-unit" style="font-size:${Math.round(13 * scale)}px;">${esc(unitText)}</span>
          </div>
          <div class="dl-hero-title" style="font-size:${Math.round(18 * scale)}px;">${esc(item.title)}</div>
        </div>
        <div class="dl-hero-meta">
          <div class="dl-meta-line" style="font-size:${Math.round(13 * scale)}px;">${esc(metaParts.join(" · "))}</div>
          ${barHtml}
        </div>
      </div>`;
    }

    return `<div class="cell-inner dl-wrap ${isSoon ? "dl-wrap-soon" : ""}">
      ${heading ? `<div class="dl-hero-head" style="font-size:${Math.round(12 * scale)}px;">${esc(heading)}</div>` : ""}
      <div><span class="badge ${isSoon ? "badge-outline" : "badge-muted"}" style="font-size:${Math.round(12 * scale)}px;">${esc(badgeLabel)}</span></div>
      <div class="dl-num-row">
        <span class="dl-num" style="font-size:${Math.round(54 * scale)}px;">${esc(bigNum)}</span>
        <span class="dl-unit dl-unit-dark" style="font-size:${Math.round(13 * scale)}px;">${esc(unitText)}</span>
      </div>
      <div class="dl-hero-title-dark" style="font-size:${Math.round(18 * scale)}px;">${esc(item.title)}</div>
      <div class="dl-meta-line" style="font-size:${Math.round(13 * scale)}px;">${esc(metaParts.join(" · "))}</div>
      ${barHtml}
    </div>`;
  }

  const maxRows = widget.rowSpan === 2 ? 10 : 5;
  const shown = items.slice(0, maxRows);
  const moreCount = Math.max(0, items.length - shown.length);
  const isWide = widget.colSpan >= 2;

  const rowsHtml = shown
    .map((item) => {
      const subParts = [fmtYmdDisplay(item.deadline)];
      if (s.showClient && item.clientName) subParts.unshift(item.clientName);
      if (isWide && item.projectTypeName) subParts.push(item.projectTypeName);

      const rowCls =
        item.tone === "overdue" || item.tone === "today"
          ? "dl-row dl-row-urgent"
          : item.tone === "soon"
            ? "dl-row dl-row-soon"
            : "dl-row";
      const pillCls =
        item.tone === "overdue" || item.tone === "today"
          ? "dl-pill dl-pill-solid"
          : item.tone === "soon"
            ? "dl-pill dl-pill-soon"
            : "dl-pill";

      return `<div class="${rowCls}">
        <div class="dl-row-main">
          <div class="dl-row-title" style="font-size:${Math.round(14 * scale)}px;">${esc(item.title)}</div>
          <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(subParts.join(" · "))}</div>
        </div>
        <span class="${pillCls}" style="font-size:${Math.round(12 * scale)}px;">${esc(fmtDaysBadge(item.daysLeft, lang))}</span>
      </div>`;
    })
    .join("");

  return `<div class="cell-inner dl-list-wrap">
    <div class="rm-head">
      <span class="rm-name" style="font-size:${Math.round(16 * scale)}px;">${esc(heading)}</span>
      <span class="rm-cap" style="font-size:${Math.round(12 * scale)}px;">${items.length}</span>
    </div>
    <div class="dl-list">${rowsHtml}</div>
    ${
      moreCount > 0
        ? `<div class="dl-more" style="font-size:${Math.round(11 * scale)}px;">+${moreCount} ${esc(
            tr(lang, "more", "ďalších", "további")
          )}</div>`
        : ""
    }
  </div>`;
}

export function renderTrmnlHtml(input: RenderTrmnlHtmlInput): string {
  const spec = getTrmnlGridSpec(input.modelKey);
  const cfg = normalizeTrmnlConfig(input.config, input.modelKey);
  const lang: TrmnlLang = input.lang ?? "en";
  const nowMs = input.nowMs ?? (input.roomsData?.now ? toMs(input.roomsData.now) : Date.now());
  const scale = spec.width / 800;

  const hasBar = cfg.bar.position !== "disabled";
  const barHeightPx = hasBar ? spec.barHeight : 0;
  const pad = Math.round(14 * scale);
  const borderW = Math.max(2, Math.round(2 * scale));

  // Build occupied cell map so empty cells fill remaining sectors cleanly.
  const occupied = new Set<string>();
  for (const w of cfg.widgets) {
    for (let r = w.row; r < w.row + w.rowSpan; r++) {
      for (let c = w.col; c < w.col + w.colSpan; c++) {
        occupied.add(`${r}:${c}`);
      }
    }
  }

  const cellsHtml: string[] = [];
  for (const w of cfg.widgets) {
    const extra = renderExtraTrmnlWidget(w, input.roomsData, input.widgetData, nowMs, scale, lang);
    const content =
      extra !== null
        ? extra
        : w.type === "meeting_room_occupancy"
          ? renderRoomWidget(w, input.roomsData, nowMs, scale, lang)
          : w.type === "project_deadlines"
            ? renderDeadlinesWidget(w, input.projectsData, nowMs, scale, lang)
            : renderTextWidget(w, scale, lang);
    cellsHtml.push(
      `<section class="cell" style="grid-column:${w.col + 1} / span ${w.colSpan};grid-row:${w.row + 1} / span ${w.rowSpan};">${content}</section>`
    );
  }
  for (let r = 0; r < spec.rows; r++) {
    for (let c = 0; c < spec.cols; c++) {
      if (!occupied.has(`${r}:${c}`)) {
        cellsHtml.push(
          `<section class="cell cell-empty" style="grid-column:${c + 1};grid-row:${r + 1};"></section>`
        );
      }
    }
  }

  const barHtml = hasBar
    ? `<header class="loc-bar ${cfg.bar.position === "bottom" ? "loc-bar-bottom" : "loc-bar-top"}" style="height:${barHeightPx}px;padding:0 ${pad}px;font-size:${Math.round(15 * scale)}px;">
        <div class="loc-left">
          <span class="loc-sys">${esc(input.systemName || "Koperniq")}</span>
        </div>
        <div class="loc-right">
          <span class="loc-dev">${esc(input.deviceName || "Device")}</span>
          <span class="loc-sep">·</span>
          <span class="loc-time">${fmtTime(nowMs)}</span>
        </div>
      </header>`
    : "";

  const gridRowsTemplate = `repeat(${spec.rows}, minmax(0, 1fr))`;
  const mainHeight = spec.height - barHeightPx;

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=${spec.width}, initial-scale=1" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${spec.width}px;
    height: ${spec.height}px;
    overflow: hidden;
    background: #ffffff;
    color: #000000;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    -webkit-font-smoothing: none;
  }
  .screen {
    width: ${spec.width}px;
    height: ${spec.height}px;
    display: flex;
    flex-direction: column;
    background: #ffffff;
    color: #000000;
  }
  .loc-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: #ffffff;
    color: #000000;
    line-height: 1;
  }
  .loc-bar-top { border-bottom: ${borderW}px solid #000000; }
  .loc-bar-bottom { border-top: ${borderW}px solid #000000; order: 2; }
  .loc-left, .loc-right { display: flex; align-items: center; gap: ${Math.round(8 * scale)}px; min-width: 0; }
  .loc-sys { font-weight: 800; letter-spacing: 0.02em; text-transform: uppercase; white-space: nowrap; }
  .loc-dev { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .loc-sep, .loc-time { color: #555555; font-weight: 600; font-variant-numeric: tabular-nums; }
  .grid {
    flex: 1 1 auto;
    height: ${mainHeight}px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    grid-template-rows: ${gridRowsTemplate};
    gap: ${borderW}px;
    background: #000000;
    order: 1;
  }
  .cell {
    background: #ffffff;
    overflow: hidden;
    display: flex;
    min-width: 0;
    min-height: 0;
  }
  .cell-inner {
    width: 100%;
    height: 100%;
    padding: ${pad}px;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .rm-wrap { gap: ${Math.round(8 * scale)}px; }
  .rm-wrap-occupied { padding: 0; gap: 0; }
  .rm-occupied-top {
    background: #000000;
    color: #ffffff;
    padding: ${pad}px;
    display: flex;
    flex-direction: column;
    gap: ${Math.round(6 * scale)}px;
    flex: 0 0 auto;
  }
  .rm-occupied-body {
    padding: ${Math.round(10 * scale)}px ${pad}px ${pad}px;
    display: flex;
    flex-direction: column;
    gap: ${Math.round(8 * scale)}px;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
  }
  .rm-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: ${Math.round(8 * scale)}px;
    border-bottom: ${Math.max(1, Math.round(scale))}px solid #aaaaaa;
    padding-bottom: ${Math.round(5 * scale)}px;
  }
  .rm-occupied-top .rm-head { border-bottom-color: #555555; }
  .rm-name { font-weight: 800; color: #000000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rm-occupied-top .rm-name { color: #ffffff; }
  .rm-cap { color: #555555; font-weight: 700; flex-shrink: 0; }
  .rm-occupied-top .rm-cap { color: #aaaaaa; }
  .rm-status-box { display: flex; flex-direction: column; gap: ${Math.round(4 * scale)}px; }
  .rm-status-top { display: flex; align-items: center; }
  .badge {
    display: inline-block;
    padding: ${Math.round(3 * scale)}px ${Math.round(8 * scale)}px;
    border-radius: ${Math.round(4 * scale)}px;
    font-weight: 800;
    letter-spacing: 0.05em;
    line-height: 1.1;
  }
  .badge-solid { background: #000000; color: #ffffff; border: ${borderW}px solid #000000; }
  .badge-inv { background: #ffffff; color: #000000; border: ${borderW}px solid #ffffff; }
  .badge-outline { background: #ffffff; color: #000000; border: ${borderW}px solid #000000; }
  .badge-muted { background: #ffffff; color: #555555; border: ${borderW}px solid #555555; }
  .rm-primary { font-weight: 700; color: #000000; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rm-occupied-top .rm-primary { color: #ffffff; }
  .rm-sec { color: #555555; font-weight: 500; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rm-occupied-top .rm-sec { color: #aaaaaa; }
  .tl-bar-wrap { display: flex; flex-direction: column; gap: ${Math.round(3 * scale)}px; }
  .tl-track {
    position: relative;
    height: ${Math.round(14 * scale)}px;
    background: #ffffff;
    border: ${Math.max(1, Math.round(scale))}px solid #000000;
    overflow: hidden;
  }
  .tl-elapsed { position: absolute; top: 0; bottom: 0; left: 0; background: #aaaaaa; }
  .tl-block { position: absolute; top: 0; bottom: 0; background: #000000; }
  .tl-now { position: absolute; top: 0; bottom: 0; width: ${Math.max(2, Math.round(2 * scale))}px; background: #000000; }
  .tl-ticks { display: flex; justify-content: space-between; color: #555555; font-variant-numeric: tabular-nums; }
  .rm-tl-head {
    margin-top: ${Math.round(2 * scale)}px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: #555555;
  }
  .tl-list { display: flex; flex-direction: column; gap: ${Math.round(4 * scale)}px; overflow: hidden; }
  .tl-row {
    display: flex;
    align-items: baseline;
    gap: ${Math.round(8 * scale)}px;
    padding-left: ${Math.round(6 * scale)}px;
    border-left: ${Math.max(2, Math.round(2 * scale))}px solid #aaaaaa;
    line-height: 1.25;
  }
  .tl-row-now { border-left-color: #000000; font-weight: 700; }
  .tl-row-past { color: #555555; }
  .tl-time { font-variant-numeric: tabular-nums; font-weight: 700; flex-shrink: 0; }
  .tl-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tl-empty { color: #555555; font-style: italic; }
  .rm-empty { justify-content: center; align-items: center; text-align: center; gap: ${Math.round(4 * scale)}px; }
  .rm-empty-title { font-weight: 700; color: #000000; }
  .rm-empty-sub { color: #555555; }
  .txt-wrap { justify-content: flex-start; gap: ${Math.round(8 * scale)}px; }
  .txt-title { font-weight: 800; line-height: 1.15; }
  .txt-body { line-height: 1.38; word-break: break-word; overflow: hidden; }
  .txt-p { margin-bottom: ${Math.round(4 * scale)}px; }
  .txt-list { padding-left: ${Math.round(20 * scale)}px; margin-bottom: ${Math.round(4 * scale)}px; }
  .txt-list li { margin-bottom: ${Math.round(2 * scale)}px; }
  .txt-gap { height: ${Math.round(8 * scale)}px; }
  .empty-note { margin: auto; font-style: italic; }
  .dl-wrap { justify-content: flex-start; gap: ${Math.round(8 * scale)}px; }
  .dl-wrap-urgent { padding: 0; gap: 0; }
  .dl-wrap-soon { border: ${borderW}px solid #000000; }
  .dl-hero-urgent {
    background: #000000;
    color: #ffffff;
    padding: ${pad}px;
    display: flex;
    flex-direction: column;
    gap: ${Math.round(6 * scale)}px;
    flex: 1 1 auto;
    min-height: 0;
  }
  .dl-hero-meta {
    background: #ffffff;
    color: #000000;
    padding: ${Math.round(10 * scale)}px ${pad}px ${pad}px;
    display: flex;
    flex-direction: column;
    gap: ${Math.round(6 * scale)}px;
    flex: 0 0 auto;
  }
  .dl-hero-head { font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: #555555; }
  .dl-hero-head-inv { color: #aaaaaa; }
  .dl-num-row { display: flex; align-items: baseline; gap: ${Math.round(8 * scale)}px; line-height: 1; margin-top: ${Math.round(2 * scale)}px; }
  .dl-num { font-weight: 900; font-variant-numeric: tabular-nums; line-height: 0.95; }
  .dl-unit { font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; color: #aaaaaa; }
  .dl-unit-dark { color: #555555; }
  .dl-hero-title { font-weight: 800; color: #ffffff; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dl-hero-title-dark { font-weight: 800; color: #000000; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dl-meta-line { color: #555555; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dl-prog-wrap { display: flex; flex-direction: column; gap: ${Math.round(3 * scale)}px; margin-top: ${Math.round(2 * scale)}px; }
  .dl-list-wrap { gap: ${Math.round(6 * scale)}px; }
  .dl-list { display: flex; flex-direction: column; gap: ${Math.round(5 * scale)}px; overflow: hidden; flex: 1 1 auto; }
  .dl-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${Math.round(8 * scale)}px;
    padding-left: ${Math.round(6 * scale)}px;
    border-left: ${Math.max(2, Math.round(2 * scale))}px solid #aaaaaa;
    min-width: 0;
  }
  .dl-row-soon { border-left-color: #555555; }
  .dl-row-urgent { border-left: ${Math.max(3, Math.round(3 * scale))}px solid #000000; }
  .dl-row-main { min-width: 0; flex: 1 1 auto; }
  .dl-row-title { font-weight: 700; color: #000000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; }
  .dl-row-sub { color: #555555; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; }
  .dl-pill {
    flex-shrink: 0;
    padding: ${Math.round(2 * scale)}px ${Math.round(6 * scale)}px;
    border-radius: ${Math.round(3 * scale)}px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    border: ${Math.max(1, Math.round(scale))}px solid #aaaaaa;
    background: #ffffff;
    color: #555555;
    line-height: 1.1;
  }
  .dl-pill-soon { border: ${borderW}px solid #000000; color: #000000; }
  .dl-pill-solid { border: ${borderW}px solid #000000; background: #000000; color: #ffffff; }
  .dl-more { color: #555555; font-weight: 600; flex-shrink: 0; }
  ${trmnlExtraWidgetsCss(scale, pad)}
</style>
</head>
<body>
  <div class="screen">
    ${barHtml}
    <main class="grid">
      ${cellsHtml.join("\n      ")}
    </main>
  </div>
</body>
</html>`;
}
