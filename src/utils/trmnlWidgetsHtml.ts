/**
 * 1:1 Monochrome HTML renderers for the extended TRMNL widget suite (zero React/DOM).
 * Strictly uses #000000, #555555, #aaaaaa, #ffffff only.
 */

import { bookingsOnDay, startOfLocalDay, toMs, type BookingInterval, type RoomBookingRules } from "./roomBooking.ts";
import { roomNow } from "./roomOccupancy.ts";
import { buildQrPayload, generateQrMatrix } from "./trmnlQr.ts";
import {
  parseYmdDay,
  TRMNL_KPI_METRICS,
  type TrmnlAgencyWidgetSettings,
  type TrmnlInvoicingWidgetSettings,
  type TrmnlKpiWidgetSettings,
  type TrmnlLowStockWidgetSettings,
  type TrmnlQrWidgetSettings,
  type TrmnlRoomsOverviewSettings,
  type TrmnlSalesWidgetSettings,
  type TrmnlScheduleWidgetSettings,
  type TrmnlTasksWidgetSettings,
  type TrmnlTicketsWidgetSettings,
  type TrmnlWidget,
  type TrmnlWidgetsLiveData,
  type TrmnlWhosOutSettings,
} from "./trmnlLayout.ts";
import type { TrmnlLang, TrmnlRoomsTodayData } from "./trmnlRenderer.ts";

const DEFAULT_RULES: RoomBookingRules = {
  openMinute: 480,
  closeMinute: 1080,
  stepMinutes: 30,
  maxDaysAhead: 30,
  allowWeekends: false,
};

const esc = (raw: unknown): string =>
  String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const tr = (lang: TrmnlLang, en: string, sk: string, hu: string): string =>
  lang === "sk" ? sk : lang === "hu" ? hu : en;

const fmtTime = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const fmtYmdShort = (ymd: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  return m ? `${Number(m[3])}.${Number(m[2])}.` : ymd;
};

const fmtMoney = (val: number, currency = "EUR"): string => {
  const abs = Math.abs(val);
  const num =
    abs >= 1_000_000
      ? `${(val / 1_000_000).toFixed(1)}M`
      : abs >= 10_000
        ? `${(val / 1_000).toFixed(1)}k`
        : Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  if (currency === "EUR") return `€${num}`;
  if (currency === "USD") return `$${num}`;
  return `${num} ${currency}`;
};

function renderHeader(title: string, right: string, scale: number): string {
  return `<div class="rm-head">
    <span class="rm-name" style="font-size:${Math.round(16 * scale)}px;">${esc(title)}</span>
    ${right ? `<span class="rm-cap" style="font-size:${Math.round(12 * scale)}px;">${esc(right)}</span>` : ""}
  </div>`;
}

function renderEmpty(title: string, sub: string, scale: number): string {
  return `<div class="cell-inner rm-empty">
    <div class="rm-empty-title" style="font-size:${Math.round(15 * scale)}px;">${esc(title)}</div>
    <div class="rm-empty-sub" style="font-size:${Math.round(12 * scale)}px;">${esc(sub)}</div>
  </div>`;
}

/* 1. All Meeting Rooms Overview */
function renderRoomsOverview(
  w: TrmnlWidget,
  roomsData: TrmnlRoomsTodayData | null | undefined,
  nowMs: number,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlRoomsOverviewSettings;
  const heading = s.title.trim() || tr(lang, "Meeting Rooms", "Zasadačky", "Tárgyalók");
  let rooms = roomsData?.rooms ?? [];
  if (s.roomIds.length > 0) {
    rooms = rooms.filter((r) => s.roomIds.includes(r.id));
  }
  if (rooms.length === 0) {
    return renderEmpty(heading, tr(lang, "No active rooms", "Žiadne aktívne zasadačky", "Nincsenek aktív tárgyalók"), scale);
  }

  const maxRows = w.rowSpan === 2 ? 10 : 5;
  const shown = rooms.slice(0, maxRows);
  const rows = shown
    .map((room) => {
      const rules = room.rules ?? roomsData?.settings ?? DEFAULT_RULES;
      const bookings: Array<BookingInterval & { title: string }> = (roomsData?.reservations ?? [])
        .filter((r) => r.roomId === room.id)
        .map((r) => ({ start: toMs(r.start), end: toMs(r.end), title: r.title || "" }))
        .filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start);
      const st = roomNow(bookings, rules, room.maxMinutes, nowMs);

      let badgeCls = "dl-pill";
      let badgeTxt = tr(lang, "CLOSED", "ZATVORENÉ", "ZÁRVA");
      let sub = "";
      if (st.state === "busy" && st.current) {
        badgeCls = "dl-pill dl-pill-solid";
        badgeTxt = tr(lang, "BUSY", "OBSADENÉ", "FOGLALT");
        sub = `${tr(lang, "until", "do", "eddig")} ${fmtTime(st.busyUntil ?? st.current.end)}`;
      } else if (st.state === "free") {
        badgeCls = "dl-pill dl-pill-soon";
        badgeTxt = tr(lang, "FREE", "VOĽNÉ", "SZABAD");
        sub = st.next && s.showNext ? `${tr(lang, "next", "ďalšie", "köv.")} ${fmtTime(st.next.start)}` : tr(lang, "all day", "celý deň", "egész nap");
      }

      return `<div class="dl-row ${st.state === "busy" ? "dl-row-urgent" : ""}">
        <div class="dl-row-main">
          <div class="dl-row-title" style="font-size:${Math.round(14 * scale)}px;">${esc(room.name)}</div>
          ${sub ? `<div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(sub)}</div>` : ""}
        </div>
        <span class="${badgeCls}" style="font-size:${Math.round(11 * scale)}px;">${esc(badgeTxt)}</span>
      </div>`;
    })
    .join("");

  return `<div class="cell-inner dl-list-wrap">
    ${renderHeader(heading, String(rooms.length), scale)}
    <div class="dl-list">${rows}</div>
    ${rooms.length > shown.length ? `<div class="dl-more" style="font-size:${Math.round(11 * scale)}px;">+${rooms.length - shown.length} ${esc(tr(lang, "more", "ďalších", "további"))}</div>` : ""}
  </div>`;
}

/* 2. Who's Out Today / Upcoming */
function renderWhosOut(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlWhosOutSettings;
  const heading = s.title.trim() || tr(lang, "Who's Out", "Kto chýba", "Ki hiányzik");
  const vo = wd?.whosOut;
  const outToday = vo?.today ?? [];
  const todayStr = wd?.today ?? "";
  const todayDay = parseYmdDay(todayStr);

  const upcoming =
    s.upcomingDays > 0 && vo?.upcoming && todayDay !== null
      ? vo.upcoming.filter((u) => {
          const d = parseYmdDay(u.startDate);
          return d !== null && d - todayDay <= s.upcomingDays;
        })
      : [];

  const holidays =
    s.showHolidays && vo?.holidays && todayDay !== null
      ? vo.holidays.filter((h) => {
          const d = parseYmdDay(h.date);
          return d !== null && d - todayDay <= Math.max(7, s.upcomingDays);
        })
      : [];

  const topBox =
    outToday.length > 0
      ? `<div class="wx-alert-bar">
           <span class="badge badge-inv" style="font-size:${Math.round(11 * scale)}px;">${esc(tr(lang, "OUT TODAY", "DNES CHÝBA", "MA TÁVOL"))}: ${outToday.length}</span>
         </div>`
      : "";

  const maxRows = w.rowSpan === 2 ? 9 : 4;
  const rows: string[] = [];
  for (const emp of outToday.slice(0, maxRows)) {
    rows.push(`<div class="dl-row dl-row-urgent">
      <div class="dl-row-main">
        <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(emp.name)}</div>
        <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(tr(lang, "until", "do", "eddig"))} ${fmtYmdShort(emp.endDate)}</div>
      </div>
      <span class="dl-pill dl-pill-solid" style="font-size:${Math.round(11 * scale)}px;">${esc(tr(lang, "TODAY", "DNES", "MA"))}</span>
    </div>`);
  }
  for (const emp of upcoming.slice(0, Math.max(0, maxRows - rows.length))) {
    rows.push(`<div class="dl-row">
      <div class="dl-row-main">
        <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(emp.name)}</div>
        <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${fmtYmdShort(emp.startDate)}–${fmtYmdShort(emp.endDate)}</div>
      </div>
      <span class="dl-pill" style="font-size:${Math.round(11 * scale)}px;">${fmtYmdShort(emp.startDate)}</span>
    </div>`);
  }
  for (const h of holidays.slice(0, Math.max(0, maxRows - rows.length))) {
    rows.push(`<div class="dl-row dl-row-soon">
      <div class="dl-row-main">
        <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(h.name)}</div>
        <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(tr(lang, "Public holiday", "Sviatok", "Munkaszüneti nap"))}</div>
      </div>
      <span class="dl-pill dl-pill-soon" style="font-size:${Math.round(11 * scale)}px;">${fmtYmdShort(h.date)}</span>
    </div>`);
  }

  return `<div class="cell-inner dl-list-wrap">
    ${renderHeader(heading, outToday.length > 0 ? String(outToday.length) : "", scale)}
    ${topBox}
    ${
      rows.length === 0
        ? `<div class="tl-empty" style="font-size:${Math.round(13 * scale)}px;margin:auto 0;">${esc(
            tr(lang, "Everyone is in today", "Dnes sú všetci prítomní", "Ma mindenki bent van")
          )}</div>`
        : `<div class="dl-list">${rows.join("")}</div>`
    }
  </div>`;
}

/* 3. QR Code Utility */
function renderQrWidget(w: TrmnlWidget, scale: number, lang: TrmnlLang): string {
  const s = w.settings as TrmnlQrWidgetSettings;
  const payload = buildQrPayload(s);
  const heading =
    s.title.trim() ||
    (s.qrMode === "wifi" ? tr(lang, "Guest Wi-Fi", "Hosťovská Wi-Fi", "Vendég Wi-Fi") : tr(lang, "Scan QR", "Naskenujte QR", "QR-kód"));
  const matrix = generateQrMatrix(payload);
  if (!matrix) {
    return renderEmpty(
      heading,
      payload ? tr(lang, "Text too long for QR (max 213 chars)", "Text je príliš dlhý", "Túl hosszú szöveg") : tr(lang, "Enter URL or Wi-Fi in settings", "Zadajte URL alebo Wi-Fi v nastaveniach", "Adjon meg URL-t vagy Wi-Fi-t"),
      scale
    );
  }

  const n = matrix.length;
  const qz = 2;
  const total = n + qz * 2;
  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) rects.push(`<rect x="${c + qz}" y="${r + qz}" width="1" height="1" />`);
    }
  }
  const svgSize = Math.round((w.colSpan >= 2 ? 190 : 148) * scale);
  const svg = `<svg viewBox="0 0 ${total} ${total}" width="${svgSize}" height="${svgSize}" shape-rendering="crispEdges" class="qr-svg"><rect width="${total}" height="${total}" fill="#ffffff"/><g fill="#000000">${rects.join("")}</g></svg>`;

  const detail =
    s.subtitle.trim() ||
    (s.showDetails
      ? s.qrMode === "wifi"
        ? `Wi-Fi: ${s.wifiSsid}${s.wifiPassword && s.wifiSecurity !== "nopass" ? ` · ${s.wifiPassword}` : ""}`
        : payload
      : "");

  if (w.colSpan >= 2) {
    return `<div class="cell-inner qr-row-wrap">
      <div class="qr-box">${svg}</div>
      <div class="qr-info">
        <div class="qr-title" style="font-size:${Math.round(20 * scale)}px;">${esc(heading)}</div>
        ${detail ? `<div class="qr-sub" style="font-size:${Math.round(13 * scale)}px;">${esc(detail)}</div>` : ""}
      </div>
    </div>`;
  }

  return `<div class="cell-inner qr-col-wrap">
    <div class="qr-title" style="font-size:${Math.round(14 * scale)}px;">${esc(heading)}</div>
    <div class="qr-box">${svg}</div>
    ${detail ? `<div class="qr-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(detail)}</div>` : ""}
  </div>`;
}

/* 4. Support Tickets Queue */
function renderTicketsQueue(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlTicketsWidgetSettings;
  const heading = s.title.trim() || tr(lang, "Support Tickets", "Tikety podpory", "Támogatási jegyek");
  const tData = wd?.tickets;
  let items = tData?.items ?? [];
  if (s.onlyUrgent) items = items.filter((i) => i.priority === "critical" || i.priority === "high");
  if (s.onlyUnassigned) items = items.filter((i) => !i.assignee);

  const urgentCount = tData?.urgentCount ?? 0;
  const openCount = tData?.openCount ?? 0;
  const unCount = tData?.unassignedCount ?? 0;
  const maxRows = w.rowSpan === 2 ? 9 : 4;
  const hasUrgent = urgentCount > 0;

  const topHtml = hasUrgent
    ? `<div class="wx-hero-urgent">
         <div class="rm-head rm-head-inv">
           <span class="rm-name" style="font-size:${Math.round(15 * scale)}px;">${esc(heading)}</span>
           <span class="badge badge-inv" style="font-size:${Math.round(11 * scale)}px;">${urgentCount} ${esc(tr(lang, "URGENT", "URGENTNÉ", "SÜRGŐS"))}</span>
         </div>
         <div class="wx-stat-line-inv" style="font-size:${Math.round(12 * scale)}px;">
           ${openCount} ${esc(tr(lang, "open", "otvorených", "nyitott"))} · ${unCount} ${esc(tr(lang, "unassigned", "nepriradených", "kiosztatlan"))}
         </div>
       </div>`
    : `${renderHeader(heading, String(openCount), scale)}
       <div class="wx-stat-line" style="font-size:${Math.round(12 * scale)}px;">
         ${openCount} ${esc(tr(lang, "open", "otvorených", "nyitott"))} · ${unCount} ${esc(tr(lang, "unassigned", "nepriradených", "kiosztatlan"))}
       </div>`;

  const listHtml =
    items.length === 0
      ? `<div class="tl-empty" style="font-size:${Math.round(13 * scale)}px;margin:auto 0;">${esc(tr(lang, "Queue is clear", "Žiadne otvorené tikety", "Nincs nyitott jegy"))}</div>`
      : `<div class="dl-list">${items
          .slice(0, maxRows)
          .map((t) => {
            const isCrit = t.priority === "critical" || t.priority === "high";
            return `<div class="dl-row ${isCrit ? "dl-row-urgent" : ""}">
              <div class="dl-row-main">
                <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(t.number ? `${t.number} · ` : "")}${esc(t.title)}</div>
                <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(t.assignee || tr(lang, "Unassigned", "Nepriradené", "Kiosztatlan"))}</div>
              </div>
              <span class="dl-pill ${isCrit ? "dl-pill-solid" : ""}" style="font-size:${Math.round(10 * scale)}px;">${esc(t.priority.toUpperCase())}</span>
            </div>`;
          })
          .join("")}</div>`;

  if (hasUrgent) {
    return `<div class="cell-inner dl-wrap-urgent">${topHtml}<div class="rm-occupied-body">${listHtml}</div></div>`;
  }
  return `<div class="cell-inner dl-list-wrap">${topHtml}${listHtml}</div>`;
}

/* 5. Tasks Focus / Overdue Board */
function renderTasksSummary(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  nowMs: number,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlTasksWidgetSettings;
  const heading = s.title.trim() || tr(lang, "Tasks Focus", "Prehľad úloh", "Feladatok");
  const todayDay = Math.floor(Date.UTC(new Date(nowMs).getFullYear(), new Date(nowMs).getMonth(), new Date(nowMs).getDate()) / 86400000);
  let items = (wd?.tasks?.items ?? []).filter((t) => !t.completedToday);
  if (s.owner) items = items.filter((t) => t.owner === s.owner || t.assignees.includes(s.owner));
  if (s.projectId) items = items.filter((t) => t.projectId === s.projectId);

  const enriched = items.map((t) => {
    const d = parseYmdDay(t.deadline);
    const diff = d !== null ? d - todayDay : 999;
    return { ...t, diff };
  });
  const overdueCnt = enriched.filter((t) => t.diff < 0).length;
  const todayCnt = enriched.filter((t) => t.diff === 0).length;
  const filtered = s.onlyOverdueOrToday ? enriched.filter((t) => t.diff <= 0) : enriched;
  const maxRows = w.rowSpan === 2 ? 9 : 4;

  const hasOverdue = overdueCnt > 0;
  const topHtml = hasOverdue
    ? `<div class="wx-hero-urgent">
         <div class="rm-head rm-head-inv">
           <span class="rm-name" style="font-size:${Math.round(15 * scale)}px;">${esc(heading)}</span>
           <span class="badge badge-inv" style="font-size:${Math.round(11 * scale)}px;">${overdueCnt} ${esc(tr(lang, "OVERDUE", "PO TERMÍNE", "LEJÁRT"))}</span>
         </div>
         <div class="wx-stat-line-inv" style="font-size:${Math.round(12 * scale)}px;">
           ${todayCnt} ${esc(tr(lang, "due today", "dnes", "ma esedékes"))} · ${enriched.length} ${esc(tr(lang, "open", "otvorených", "nyitott"))}
         </div>
       </div>`
    : renderHeader(heading, `${todayCnt} ${tr(lang, "today", "dnes", "ma")} / ${enriched.length}`, scale);

  const listHtml =
    filtered.length === 0
      ? `<div class="tl-empty" style="font-size:${Math.round(13 * scale)}px;margin:auto 0;">${esc(tr(lang, "All caught up", "Všetky úlohy splnené", "Nincs sürgős feladat"))}</div>`
      : `<div class="dl-list">${filtered
          .slice(0, maxRows)
          .map((t) => {
            const urg = t.diff <= 0;
            const badge =
              t.diff === 0
                ? tr(lang, "TODAY", "DNES", "MA")
                : t.diff < 0
                  ? `-${Math.abs(t.diff)}d`
                  : t.diff < 999
                    ? `${t.diff}d`
                    : "—";
            const subParts = [t.projectName || t.owner].filter(Boolean);
            return `<div class="dl-row ${urg ? "dl-row-urgent" : ""}">
              <div class="dl-row-main">
                <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(t.title)}</div>
                ${subParts.length > 0 ? `<div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(subParts.join(" · "))}</div>` : ""}
              </div>
              <span class="dl-pill ${urg ? "dl-pill-solid" : ""}" style="font-size:${Math.round(11 * scale)}px;">${esc(badge)}</span>
            </div>`;
          })
          .join("")}</div>`;

  if (hasOverdue) {
    return `<div class="cell-inner dl-wrap-urgent">${topHtml}<div class="rm-occupied-body">${listHtml}</div></div>`;
  }
  return `<div class="cell-inner dl-list-wrap">${topHtml}${listHtml}</div>`;
}

/* 6. Today's Schedule */
function renderTodaySchedule(
  w: TrmnlWidget,
  roomsData: TrmnlRoomsTodayData | null | undefined,
  wd: TrmnlWidgetsLiveData | null | undefined,
  nowMs: number,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlScheduleWidgetSettings;
  const heading = s.title.trim() || tr(lang, "Today's Schedule", "Dnešný program", "Mai program");
  const merged: Array<{ time: string; title: string; meta: string }> = [];

  for (const ev of wd?.schedule?.events ?? []) {
    if (ev.kind === "calendar" && !s.includeCalendar) continue;
    if (ev.kind === "meeting" && !s.includeMeetings) continue;
    if (s.owner && ev.owner && ev.owner !== s.owner) continue;
    if (s.owner && !ev.owner) continue;
    merged.push({ time: ev.time || "—", title: ev.title, meta: ev.meta });
  }

  if (s.includeRooms && !s.owner && roomsData) {
    const dayMs = startOfLocalDay(nowMs);
    const roomMap = new Map(roomsData.rooms.map((r) => [r.id, r.name]));
    const todays = bookingsOnDay(
      roomsData.reservations.map((r) => ({ ...r, start: toMs(r.start), end: toMs(r.end) })).filter((b) => Number.isFinite(b.start)),
      dayMs
    );
    for (const b of todays) {
      merged.push({
        time: `${fmtTime(b.start)}–${fmtTime(b.end)}`,
        title: b.title || tr(lang, "Room booking", "Rezervácia", "Foglalás"),
        meta: roomMap.get((b as any).roomId) || "",
      });
    }
  }

  merged.sort((a, b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
  if (merged.length === 0) {
    return renderEmpty(heading, tr(lang, "Nothing scheduled today", "Dnes nie je žiadny program", "Ma nincs esemény"), scale);
  }

  const maxRows = w.rowSpan === 2 ? 10 : 5;
  const rows = merged
    .slice(0, maxRows)
    .map(
      (ev) => `<div class="tl-row" style="font-size:${Math.round(13 * scale)}px;">
        <span class="tl-time">${esc(ev.time)}</span>
        <span class="tl-title">${esc(ev.title)}${ev.meta ? ` · <span style="color:#555555">${esc(ev.meta)}</span>` : ""}</span>
      </div>`
    )
    .join("");

  return `<div class="cell-inner dl-list-wrap">
    ${renderHeader(heading, String(merged.length), scale)}
    <div class="tl-list">${rows}</div>
    ${merged.length > maxRows ? `<div class="dl-more" style="font-size:${Math.round(11 * scale)}px;">+${merged.length - maxRows} ${esc(tr(lang, "more", "ďalších", "további"))}</div>` : ""}
  </div>`;
}

/* 7. Sales Pipeline */
function renderSalesPipeline(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlSalesWidgetSettings;
  const heading = s.title.trim() || tr(lang, "Sales Pipeline", "Obchodný lievik", "Értékesítési tölcsér");
  const cur = wd?.currency || "EUR";
  const sales = wd?.sales;
  const open = (sales?.openLeads ?? []).filter((l) => !s.division || l.division === s.division);
  const won = (sales?.wonMonthLeads ?? []).filter((l) => !s.division || l.division === s.division);

  const pipeVal = open.reduce((acc, l) => acc + l.value, 0);
  const newWeek = open.filter((l) => l.isRecentWeek).length;
  const wonVal = won.reduce((acc, l) => acc + l.value, 0);

  const byStage = new Map<string, { count: number; value: number }>();
  for (const l of open) {
    const prev = byStage.get(l.status) ?? { count: 0, value: 0 };
    byStage.set(l.status, { count: prev.count + 1, value: prev.value + l.value });
  }
  const stages = Array.from(byStage.entries())
    .sort((a, b) => b[1].value - a[1].value || b[1].count - a[1].count)
    .slice(0, 4);
  const maxStageVal = Math.max(1, ...stages.map(([, v]) => v.value || v.count));

  const barsHtml =
    s.showStageBars && stages.length > 0
      ? `<div class="wx-bars">${stages
          .map(([st, info]) => {
            const pct = Math.max(6, Math.round(((info.value || info.count) / maxStageVal) * 100));
            return `<div class="wx-bar-row">
              <div class="wx-bar-lbl" style="font-size:${Math.round(11 * scale)}px;"><span>${esc(st)} (${info.count})</span><span>${esc(fmtMoney(info.value, cur))}</span></div>
              <div class="wx-bar-track"><div class="wx-bar-fill" style="width:${pct}%;"></div></div>
            </div>`;
          })
          .join("")}</div>`
      : "";

  return `<div class="cell-inner dl-list-wrap">
    ${renderHeader(heading, s.division || String(open.length), scale)}
    <div>
      <div class="dl-num" style="font-size:${Math.round(34 * scale)}px;">${esc(fmtMoney(pipeVal, cur))}</div>
      <div class="rm-sec" style="font-size:${Math.round(12 * scale)}px;">${open.length} ${esc(tr(lang, "open leads", "otvorených", "nyitott"))} · +${newWeek} ${esc(tr(lang, "this week", "týždeň", "héten"))}</div>
      <div class="rm-sec" style="font-size:${Math.round(12 * scale)}px;">${esc(tr(lang, "Won month", "Vyhrané mesiac", "Havi lezárt"))}: ${won.length} (${esc(fmtMoney(wonVal, cur))})</div>
    </div>
    ${barsHtml}
  </div>`;
}

/* 8. Invoicing & Cashflow Pulse */
function renderInvoicingPulse(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlInvoicingWidgetSettings;
  const heading = s.title.trim() || tr(lang, "Invoicing & Cash", "Fakturácia a tok", "Számlázás");
  const cur = wd?.currency || "EUR";
  const inv = wd?.invoicing;
  const overCnt = inv?.overdueCount ?? 0;
  const overTot = inv?.overdueTotal ?? 0;
  const hasOverdue = overCnt > 0;

  const topHtml = hasOverdue
    ? `<div class="wx-hero-urgent">
         <div class="rm-head rm-head-inv">
           <span class="rm-name" style="font-size:${Math.round(15 * scale)}px;">${esc(heading)}</span>
           <span class="badge badge-inv" style="font-size:${Math.round(11 * scale)}px;">${overCnt} ${esc(tr(lang, "OVERDUE", "PO SPLATNOSTI", "LEJÁRT"))}</span>
         </div>
         <div class="dl-num" style="font-size:${Math.round(30 * scale)}px;">${esc(fmtMoney(overTot, cur))}</div>
       </div>`
    : `${renderHeader(heading, tr(lang, "OK", "OK", "OK"), scale)}
       <div>
         <div class="dl-num" style="font-size:${Math.round(30 * scale)}px;">${esc(fmtMoney(inv?.invoicedMonthTotal ?? 0, cur))}</div>
         <div class="rm-sec" style="font-size:${Math.round(12 * scale)}px;">${esc(tr(lang, "Invoiced this month", "Fakturované tento mesiac", "Havi számlázás"))}</div>
       </div>`;

  const cashHtml = s.showCashflow
    ? `<div class="wx-stat-line" style="font-size:${Math.round(12 * scale)}px;">
         +${esc(fmtMoney(inv?.incomeMonthTotal ?? 0, cur))} / -${esc(fmtMoney(inv?.expenseMonthTotal ?? 0, cur))} · ${esc(tr(lang, "Unpaid", "Neuhr.", "Kifizetetlen"))}: ${inv?.unpaidCount ?? 0}
       </div>`
    : "";

  const listHtml =
    s.showOverdueList && (inv?.overdueItems.length ?? 0) > 0
      ? `<div class="dl-list">${(inv?.overdueItems ?? [])
          .slice(0, w.rowSpan === 2 ? 7 : 3)
          .map(
            (it) => `<div class="dl-row dl-row-urgent">
              <div class="dl-row-main">
                <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(it.clientName || it.number)}</div>
                <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc(it.number)} · ${fmtYmdShort(it.dueDate)}</div>
              </div>
              <span class="dl-pill dl-pill-solid" style="font-size:${Math.round(11 * scale)}px;">${esc(fmtMoney(it.total, it.currency || cur))}</span>
            </div>`
          )
          .join("")}</div>`
      : "";

  if (hasOverdue) {
    return `<div class="cell-inner dl-wrap-urgent">${topHtml}<div class="rm-occupied-body">${cashHtml}${listHtml}</div></div>`;
  }
  return `<div class="cell-inner dl-list-wrap">${topHtml}${cashHtml}${listHtml}</div>`;
}

/* 9. Single KPI Metric Tile */
function renderKpiTile(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlKpiWidgetSettings;
  const meta = TRMNL_KPI_METRICS.find((m) => m.key === s.metric) ?? TRMNL_KPI_METRICS[0];
  const heading = s.title.trim() || tr(lang, meta.en, meta.sk, meta.hu);
  const kpi = wd?.kpis?.[s.metric];
  const val = kpi?.value ?? "0";
  const sub = s.subtitle.trim() || kpi?.sub || "";
  const isDark = s.invert || Boolean(kpi?.urgent);

  return `<div class="cell-inner kpi-wrap ${isDark ? "kpi-wrap-inv" : ""}">
    <div class="dl-hero-head ${isDark ? "dl-hero-head-inv" : ""}" style="font-size:${Math.round(12 * scale)}px;">${esc(heading)}</div>
    <div class="dl-num" style="font-size:${Math.round(52 * scale)}px;">${esc(val)}</div>
    ${sub ? `<div class="${isDark ? "dl-hero-head-inv" : "rm-sec"}" style="font-size:${Math.round(13 * scale)}px;font-weight:600;">${esc(sub)}</div>` : ""}
  </div>`;
}

/* 10. Agency Shifts Today */
function renderAgencyShifts(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlAgencyWidgetSettings;
  const heading = s.title.trim() || tr(lang, "Agency Shifts", "Zmeny agentúry", "Műszakok");
  const ag = wd?.agency;
  let shifts = ag?.shifts ?? [];
  if (s.workplaceId) shifts = shifts.filter((sh) => sh.workplaceId === s.workplaceId);
  const sickAbs = shifts.filter((sh) => sh.status === "sick" || sh.status === "absent").length;
  if (s.onlyAlerts) shifts = shifts.filter((sh) => sh.status === "sick" || sh.status === "absent");

  const hasAlert = sickAbs > 0;
  const summary = `${shifts.length} ${tr(lang, "shifts", "zmien", "műszak")} · ${ag?.rentedWorkers ?? 0} ${tr(lang, "rented", "aktívnych", "kiadva")} · ${ag?.benchWorkers ?? 0} ${tr(lang, "bench", "voľných", "tartalék")}`;
  const topHtml = hasAlert
    ? `<div class="wx-hero-urgent">
         <div class="rm-head rm-head-inv">
           <span class="rm-name" style="font-size:${Math.round(15 * scale)}px;">${esc(heading)}</span>
           <span class="badge badge-inv" style="font-size:${Math.round(11 * scale)}px;">${sickAbs} ${esc(tr(lang, "ALERT", "VÝPADOK", "HIÁNYZÁS"))}</span>
         </div>
         <div class="wx-stat-line-inv" style="font-size:${Math.round(11 * scale)}px;">${esc(summary)}</div>
       </div>`
    : `${renderHeader(heading, String(shifts.length), scale)}<div class="wx-stat-line" style="font-size:${Math.round(11 * scale)}px;">${esc(summary)}</div>`;

  const maxRows = w.rowSpan === 2 ? 9 : 4;
  const listHtml =
    shifts.length === 0
      ? `<div class="tl-empty" style="font-size:${Math.round(13 * scale)}px;margin:auto 0;">${esc(tr(lang, "No shifts scheduled today", "Dnes nie sú zmeny", "Ma nincs műszak"))}</div>`
      : `<div class="dl-list">${shifts
          .slice(0, maxRows)
          .map((sh) => {
            const alert = sh.status === "sick" || sh.status === "absent";
            const time = sh.startTime && sh.endTime ? `${sh.startTime}–${sh.endTime}` : sh.shiftLabel;
            return `<div class="dl-row ${alert ? "dl-row-urgent" : ""}">
              <div class="dl-row-main">
                <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(sh.workerName)}</div>
                <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc([sh.workplaceName, time].filter(Boolean).join(" · "))}</div>
              </div>
              <span class="dl-pill ${alert ? "dl-pill-solid" : ""}" style="font-size:${Math.round(10 * scale)}px;">${esc(sh.status.toUpperCase())}</span>
            </div>`;
          })
          .join("")}</div>`;

  if (hasAlert) {
    return `<div class="cell-inner dl-wrap-urgent">${topHtml}<div class="rm-occupied-body">${listHtml}</div></div>`;
  }
  return `<div class="cell-inner dl-list-wrap">${topHtml}${listHtml}</div>`;
}

/* 11. Warehouse Low Stock */
function renderLowStock(
  w: TrmnlWidget,
  wd: TrmnlWidgetsLiveData | null | undefined,
  scale: number,
  lang: TrmnlLang
): string {
  const s = w.settings as TrmnlLowStockWidgetSettings;
  const heading = s.title.trim() || tr(lang, "Low Stock", "Nízke zásoby", "Alacsony készlet");
  let items = wd?.lowStock?.items ?? [];
  if (s.warehouseId) items = items.filter((i) => i.warehouseId === s.warehouseId);
  if (s.onlyOutOfStock) items = items.filter((i) => i.quantity <= 0);
  const outCnt = items.filter((i) => i.quantity <= 0).length;

  const hasOut = outCnt > 0;
  const topHtml = hasOut
    ? `<div class="wx-hero-urgent">
         <div class="rm-head rm-head-inv">
           <span class="rm-name" style="font-size:${Math.round(15 * scale)}px;">${esc(heading)}</span>
           <span class="badge badge-inv" style="font-size:${Math.round(11 * scale)}px;">${outCnt} ${esc(tr(lang, "OUT", "VYPREDANÉ", "ELFOGYOTT"))}</span>
         </div>
       </div>`
    : renderHeader(heading, String(items.length), scale);

  const maxRows = w.rowSpan === 2 ? 10 : 5;
  const listHtml =
    items.length === 0
      ? `<div class="tl-empty" style="font-size:${Math.round(13 * scale)}px;margin:auto 0;">${esc(tr(lang, "All stock above minimum", "Zásoby v poriadku", "Minden készlet rendben"))}</div>`
      : `<div class="dl-list">${items
          .slice(0, maxRows)
          .map((it) => {
            const zero = it.quantity <= 0;
            return `<div class="dl-row ${zero ? "dl-row-urgent" : "dl-row-soon"}">
              <div class="dl-row-main">
                <div class="dl-row-title" style="font-size:${Math.round(13 * scale)}px;">${esc(it.name)}</div>
                <div class="dl-row-sub" style="font-size:${Math.round(11 * scale)}px;">${esc([it.sku, it.warehouseName].filter(Boolean).join(" · "))}</div>
              </div>
              <span class="dl-pill ${zero ? "dl-pill-solid" : "dl-pill-soon"}" style="font-size:${Math.round(11 * scale)}px;">${Math.round(it.quantity)}/${Math.round(it.minStock)}</span>
            </div>`;
          })
          .join("")}</div>`;

  if (hasOut) {
    return `<div class="cell-inner dl-wrap-urgent">${topHtml}<div class="rm-occupied-body">${listHtml}</div></div>`;
  }
  return `<div class="cell-inner dl-list-wrap">${topHtml}${listHtml}</div>`;
}

export function renderExtraTrmnlWidget(
  w: TrmnlWidget,
  roomsData: TrmnlRoomsTodayData | null | undefined,
  widgetData: TrmnlWidgetsLiveData | null | undefined,
  nowMs: number,
  scale: number,
  lang: TrmnlLang
): string | null {
  switch (w.type) {
    case "rooms_overview": return renderRoomsOverview(w, roomsData, nowMs, scale, lang);
    case "whos_out": return renderWhosOut(w, widgetData, scale, lang);
    case "qr_code": return renderQrWidget(w, scale, lang);
    case "tickets_queue": return renderTicketsQueue(w, widgetData, scale, lang);
    case "tasks_summary": return renderTasksSummary(w, widgetData, nowMs, scale, lang);
    case "today_schedule": return renderTodaySchedule(w, roomsData, widgetData, nowMs, scale, lang);
    case "sales_pipeline": return renderSalesPipeline(w, widgetData, scale, lang);
    case "invoicing_pulse": return renderInvoicingPulse(w, widgetData, scale, lang);
    case "kpi_tile": return renderKpiTile(w, widgetData, scale, lang);
    case "agency_shifts": return renderAgencyShifts(w, widgetData, scale, lang);
    case "low_stock": return renderLowStock(w, widgetData, scale, lang);
    default: return null;
  }
}

export function trmnlExtraWidgetsCss(scale: number, pad: number): string {
  return `
  .wx-alert-bar { display:flex; align-items:center; }
  .wx-hero-urgent { background:#000000; color:#ffffff; padding:${Math.round(10 * scale)}px ${pad}px; display:flex; flex-direction:column; gap:${Math.round(5 * scale)}px; flex:0 0 auto; }
  .rm-head-inv { border-bottom-color:#555555; }
  .rm-head-inv .rm-name { color:#ffffff; }
  .wx-stat-line { color:#555555; font-weight:600; }
  .wx-stat-line-inv { color:#aaaaaa; font-weight:600; }
  .qr-row-wrap { flex-direction:row; align-items:center; gap:${Math.round(16 * scale)}px; }
  .qr-col-wrap { flex-direction:column; align-items:center; justify-content:space-between; text-align:center; gap:${Math.round(6 * scale)}px; }
  .qr-box { flex-shrink:0; border:${Math.max(1, Math.round(scale))}px solid #000000; line-height:0; background:#ffffff; }
  .qr-svg { display:block; }
  .qr-info { min-width:0; display:flex; flex-direction:column; gap:${Math.round(6 * scale)}px; }
  .qr-title { font-weight:800; color:#000000; line-height:1.15; }
  .qr-sub { color:#555555; font-weight:600; word-break:break-all; line-height:1.25; overflow:hidden; }
  .wx-bars { display:flex; flex-direction:column; gap:${Math.round(5 * scale)}px; }
  .wx-bar-row { display:flex; flex-direction:column; gap:${Math.round(2 * scale)}px; }
  .wx-bar-lbl { display:flex; justify-content:space-between; font-weight:600; color:#000000; }
  .wx-bar-track { height:${Math.round(8 * scale)}px; background:#ffffff; border:${Math.max(1, Math.round(scale))}px solid #000000; }
  .wx-bar-fill { height:100%; background:#000000; }
  .kpi-wrap { justify-content:space-between; }
  .kpi-wrap-inv { background:#000000; color:#ffffff; }
  `;
}
