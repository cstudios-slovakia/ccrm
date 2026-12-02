import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Bell, Check, Loader2, Mail, RefreshCw } from "lucide-react";
import type { UserProfile } from "../../types";
import type { Language } from "../../utils/translations";
import { Switch } from "../ui/Switch";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  type NotificationPermissionState,
} from "../../utils/browserNotifications";
import { fetchNotificationPrefs, saveNotificationPrefs } from "../../utils/notifications";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_GROUPS,
  NOTIFICATION_PRESET_IDS,
  applyPreset,
  detectPreset,
  isValidDigestTime,
  setChannel,
  type NotificationChannel,
  type NotificationGroup,
  type NotificationOptions,
  type NotificationPrefs,
  type NotificationPrefsResponse,
  type NotificationPresetId,
} from "../../utils/notificationPrefs";

const SAVE_DEBOUNCE_MS = 600;

type Tr = (en: string, sk: string, hu: string) => string;

const PRESET_TEXT: Record<NotificationPresetId, (t: Tr) => { name: string; desc: string }> = {
  recommended: (t) => ({
    name: t("Recommended", "Odporúčané", "Ajánlott"),
    desc: t("Everything that needs you, nothing noisy.", "Všetko, čo vás potrebuje, bez zbytočného hluku.", "Minden, ami rád vár, felesleges zaj nélkül."),
  }),
  focused: (t) => ({
    name: t("Focused", "Sústredené", "Fókuszált"),
    desc: t("Only assignments, mentions and deadlines reach you beyond the app.", "Mimo aplikácie iba priradenia, zmienky a termíny.", "Az alkalmazáson kívül csak kijelölések, megemlítések és határidők."),
  }),
  all: (t) => ({
    name: t("All", "Všetko", "Mind"),
    desc: t("Every update on every channel.", "Každá zmena na každom kanáli.", "Minden frissítés minden csatornán."),
  }),
  minimal: (t) => ({
    name: t("Minimal", "Minimum", "Minimális"),
    desc: t("Only the in-app list, plus your own reminders by e-mail.", "Iba zoznam v aplikácii a vaše pripomienky e-mailom.", "Csak az alkalmazáson belüli lista és a saját emlékeztetők e-mailben."),
  }),
};

const GROUP_TEXT: Record<NotificationGroup, (t: Tr) => string> = {
  me: (t) => t("About me", "O mne", "Rólam"),
  watching: (t) => t("Tasks I follow", "Úlohy, ktoré sledujem", "Követett feladatok"),
  deadlines: (t) => t("Deadlines and reminders", "Termíny a pripomienky", "Határidők és emlékeztetők"),
  digest: (t) => t("Daily digest", "Denný prehľad", "Napi összefoglaló"),
};

const EVENT_TEXT: Record<string, (t: Tr) => { label: string; desc: string }> = {
  task_assigned: (t) => ({ label: t("Assigned to me", "Priradené mne", "Nekem kijelölve"), desc: t("You are added as owner or assignee.", "Ste pridaný ako vlastník alebo riešiteľ.", "Felelősként vagy megbízottként hozzáadnak.") }),
  task_unassigned: (t) => ({ label: t("Removed from a task", "Odstránený z úlohy", "Eltávolítva egy feladatból"), desc: t("You are no longer owner or assignee.", "Už nie ste vlastník ani riešiteľ.", "Már nem vagy felelős vagy megbízott.") }),
  mention: (t) => ({ label: t("Mentions", "Zmienky", "Megemlítések"), desc: t("Someone @mentions you in a comment or description.", "Niekto vás označí cez @ v komentári alebo popise.", "Valaki @-cal megemlít egy megjegyzésben vagy leírásban.") }),
  task_comment: (t) => ({ label: t("New comments", "Nové komentáre", "Új megjegyzések"), desc: t("A comment on a task you follow.", "Komentár pri sledovanej úlohe.", "Megjegyzés egy követett feladaton.") }),
  task_status: (t) => ({ label: t("Status changes", "Zmeny stavu", "Állapotváltozások"), desc: t("The status changes, except completion.", "Zmena stavu okrem dokončenia.", "Az állapot változik, a befejezés kivételével.") }),
  task_completed: (t) => ({ label: t("Completed", "Dokončené", "Befejezve"), desc: t("A followed task is marked done.", "Sledovaná úloha je dokončená.", "Egy követett feladat elkészült.") }),
  task_priority: (t) => ({ label: t("Priority changes", "Zmeny priority", "Prioritásváltozások"), desc: t("The priority of a followed task changes.", "Zmení sa priorita sledovanej úlohy.", "Egy követett feladat prioritása változik.") }),
  task_dates: (t) => ({ label: t("Date changes", "Zmeny termínov", "Dátumváltozások"), desc: t("Start date or deadline moves.", "Posun začiatku alebo termínu.", "A kezdés vagy a határidő módosul.") }),
  task_tags: (t) => ({ label: t("Tag changes", "Zmeny štítkov", "Címkeváltozások"), desc: t("Tags are added or removed.", "Štítky sa pridajú alebo odstránia.", "Címkék kerülnek fel vagy le.") }),
  task_due_today: (t) => ({ label: t("Due today", "Termín dnes", "Ma esedékes"), desc: t("Once on the morning of the deadline.", "Raz ráno v deň termínu.", "Egyszer a határidő reggelén.") }),
  task_overdue: (t) => ({ label: t("Overdue", "Po termíne", "Lejárt"), desc: t("Once when a deadline passes.", "Raz, keď termín uplynie.", "Egyszer, amikor a határidő lejár.") }),
  task_reminder: (t) => ({ label: t("My reminders", "Moje pripomienky", "Saját emlékeztetők"), desc: t("Reminders you set on a task.", "Pripomienky, ktoré ste nastavili pri úlohe.", "A feladaton beállított emlékeztetők.") }),
  daily_digest: (t) => ({ label: t("Morning digest", "Ranný prehľad", "Reggeli összefoglaló"), desc: t("One e-mail with your overdue and due-today tasks.", "Jeden e-mail s úlohami po termíne a s termínom dnes.", "Egy e-mail a lejárt és mai határidős feladatokról.") }),
};

const CHANNEL_TEXT: Record<NotificationChannel, (t: Tr) => string> = {
  inapp: (t) => t("In-app", "V aplikácii", "Alkalmazás"),
  push: (t) => t("Push", "Push", "Push"),
  email: (t) => t("E-mail", "E-mail", "E-mail"),
};

const WEEKDAY_TEXT_KEYS = ["smartEmail", "emailLowPriorityAssigned", "digestWeekdaysOnly", "autoFollowCreated", "autoFollowCommented"] as const;

export function NotificationPreferencesPanel({
  currentUser,
  activeLang,
}: {
  currentUser: UserProfile;
  activeLang: Language;
}) {
  const t: Tr = (en, sk, hu) => (activeLang === "sk" ? sk : activeLang === "hu" ? hu : en);

  const [data, setData] = useState<NotificationPrefsResponse | null>(null);
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [permission, setPermission] = useState<NotificationPermissionState>(() => getBrowserNotificationPermission());

  const lastSaved = useRef<NotificationPrefs | null>(null);
  const latest = useRef<NotificationPrefs | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedFlash = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<NotificationPrefs | null>(null);
  const mounted = useRef(false);

  const load = useCallback(() => {
    setLoadError(null);
    setData(null);
    fetchNotificationPrefs()
      .then((res) => {
        setData(res);
        setPrefs(res.prefs);
        lastSaved.current = res.prefs;
        latest.current = res.prefs;
      })
      .catch((e: Error) => setLoadError(e.message || "error"));
  }, []);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (savedFlash.current) clearTimeout(savedFlash.current);
      // Leaving the tab must not drop an edit still waiting for its debounced save.
      const pending = latest.current;
      if (pending && pending !== lastSaved.current && pending !== inFlight.current) {
        saveNotificationPrefs(pending, { keepalive: true }).catch(() => {});
      }
    };
  }, [load]);

  useEffect(() => {
    const update = () => setPermission(getBrowserNotificationPermission());
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, []);

  // One save in flight at a time; edits made meanwhile are saved (latest only) once it completes.
  const flush = async () => {
    timer.current = null;
    if (inFlight.current) return;
    const toSave = latest.current;
    if (!toSave || toSave === lastSaved.current) return;
    inFlight.current = toSave;
    setSaveState("saving");
    try {
      const saved = await saveNotificationPrefs(toSave);
      lastSaved.current = saved;
      // Keep newer edits made while the request was in flight.
      if (latest.current === toSave) {
        latest.current = saved;
        setPrefs(saved);
      }
      setSaveState("saved");
      if (savedFlash.current) clearTimeout(savedFlash.current);
      savedFlash.current = setTimeout(() => setSaveState("idle"), 1800);
    } catch {
      // Revert only when nothing newer was edited; otherwise the latest edit is saved below.
      if (latest.current === toSave && mounted.current) {
        (window as any).showToast?.(
          t("Could not save notification settings.", "Nastavenia upozornení sa nepodarilo uložiť.", "Az értesítési beállításokat nem sikerült menteni."),
          "error"
        );
        latest.current = lastSaved.current;
        setPrefs(lastSaved.current);
        setSaveState("idle");
      }
    } finally {
      inFlight.current = null;
    }
    if (mounted.current && !timer.current && latest.current !== toSave && latest.current !== lastSaved.current) {
      void flushRef.current();
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const update = useCallback((next: NotificationPrefs) => {
    latest.current = next;
    setPrefs(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flushRef.current(), SAVE_DEBOUNCE_MS);
  }, []);

  const detected = useMemo(
    () => (prefs && data ? detectPreset(prefs.events, data.presets, data.events) : "custom"),
    [prefs, data]
  );

  const toggleCell = (eventId: string, ch: NotificationChannel, value: boolean) => {
    if (!prefs || !data) return;
    const events = setChannel(prefs.events, eventId, ch, value);
    update({ ...prefs, events, preset: detectPreset(events, data.presets, data.events) });
  };

  const choosePreset = (id: NotificationPresetId) => {
    if (!prefs || !data || !data.presets[id]) return;
    update({ ...prefs, preset: id, events: applyPreset(data.presets[id], data.events) });
  };

  const setOption = <K extends keyof NotificationOptions>(key: K, value: NotificationOptions[K]) => {
    if (!prefs) return;
    update({ ...prefs, options: { ...prefs.options, [key]: value } });
  };

  const enablePush = async () => {
    await requestBrowserNotificationPermission(currentUser);
    setPermission(getBrowserNotificationPermission());
  };

  if (loadError) {
    return (
      <div className="p-6 rounded-lg border border-rose-200 bg-rose-50 max-w-3xl flex items-start gap-3" role="alert">
        <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
        <div className="space-y-2">
          <p className="text-ui font-semibold text-rose-800">
            {t("Notification settings could not be loaded.", "Nastavenia upozornení sa nepodarilo načítať.", "Az értesítési beállítások nem tölthetők be.")}
          </p>
          <button
            type="button"
            onClick={load}
            className="px-3 py-1.5 rounded-md border border-rose-200 bg-white text-ui font-bold text-rose-700 hover:bg-rose-100 active:scale-95 transition cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" /> {t("Try again", "Skúsiť znova", "Újra")}
          </button>
        </div>
      </div>
    );
  }

  if (!data || !prefs) {
    return (
      <div className="p-6 rounded-lg border border-gray-200 bg-white shadow-xs max-w-3xl flex items-center gap-2 text-ui text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading…", "Načítava sa…", "Betöltés…")}
      </div>
    );
  }

  const groups = NOTIFICATION_GROUPS.map((g) => ({ g, items: data.events.filter((e) => e.group === g) })).filter((x) => x.items.length);
  const o = prefs.options;
  const optionRows: { key: (typeof WEEKDAY_TEXT_KEYS)[number]; label: string; desc: string }[] = [
    { key: "smartEmail", label: t("Smart e-mail", "Inteligentný e-mail", "Okos e-mail"), desc: t("Wait 10 minutes, skip what you already read in the app and bundle the rest into one message.", "Počkať 10 minút, vynechať už prečítané v aplikácii a zvyšok zlúčiť do jednej správy.", "10 percet vár, kihagyja, amit már elolvasott az alkalmazásban, a többit egy üzenetbe fűzi.") },
    { key: "emailLowPriorityAssigned", label: t("E-mail low-priority assignments too", "E-mailom aj nízku prioritu", "Az alacsony prioritású kijelölésekről is e-mail"), desc: t("By default assignments of low-priority tasks stay in the app.", "Priradenia úloh s nízkou prioritou štandardne zostávajú v aplikácii.", "Az alacsony prioritású feladatok kijelölése alapból az alkalmazásban marad.") },
    { key: "digestWeekdaysOnly", label: t("Digest on weekdays only", "Prehľad iba v pracovné dni", "Összefoglaló csak hétköznap"), desc: t("No digest on Saturday and Sunday.", "Žiadny prehľad v sobotu a nedeľu.", "Szombaton és vasárnap nincs összefoglaló.") },
    { key: "autoFollowCreated", label: t("Follow tasks I create", "Sledovať úlohy, ktoré vytvorím", "Az általam létrehozott feladatok követése"), desc: t("You get updates on tasks you create.", "Dostanete zmeny pri úlohách, ktoré vytvoríte.", "Értesítést kap az általa létrehozott feladatokról.") },
    { key: "autoFollowCommented", label: t("Follow tasks I comment on", "Sledovať úlohy, ktoré komentujem", "A hozzászólt feladatok követése"), desc: t("Commenting on a task makes you follow it.", "Komentár vás pridá medzi sledujúcich.", "A hozzászólás után követi a feladatot.") },
  ];

  const pushOff = permission !== "granted";

  return (
    <div className="space-y-6 max-w-4xl" data-testid="notification-preferences">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-body font-heading font-bold text-gray-900 flex items-center gap-2">
            <Bell className="h-4.5 w-4.5 text-entity-text" /> {t("Notifications", "Upozornenia", "Értesítések")}
          </h3>
          <p className="text-ui text-gray-500 mt-1">
            {t("Choose what reaches you, and where. Changes save automatically.", "Vyberte, čo vás má zastihnúť a kde. Zmeny sa ukladajú automaticky.", "Válassza ki, mi jusson el Önhöz és hol. A módosítások automatikusan mentődnek.")}
          </p>
        </div>
        <span
          aria-live="polite"
          className={`shrink-0 text-micro font-semibold flex items-center gap-1 transition-opacity duration-200 ${saveState === "idle" ? "opacity-0" : "opacity-100"} ${saveState === "saved" ? "text-emerald-600" : "text-gray-500"}`}
        >
          {saveState === "saving" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
          {saveState === "saving" ? t("Saving…", "Ukladá sa…", "Mentés…") : t("Saved", "Uložené", "Mentve")}
        </span>
      </div>

      {/* Status line */}
      <div className="space-y-2">
        <div className="p-3 rounded-lg border border-gray-200 bg-white shadow-xs flex flex-col ws-sm:flex-row ws-sm:items-center justify-between gap-2">
          <span className="text-ui text-gray-600 flex items-center gap-2">
            <Bell className="h-4 w-4 text-entity-text shrink-0" />
            {permission === "granted"
              ? t("Push notifications are on in this browser.", "Push upozornenia sú v tomto prehliadači zapnuté.", "A push értesítések be vannak kapcsolva ebben a böngészőben.")
              : permission === "denied"
              ? t("Push is blocked by this browser. Allow it in the site settings.", "Push je v tomto prehliadači zablokovaný. Povoľte ho v nastaveniach stránky.", "A push le van tiltva ebben a böngészőben. Engedélyezze az oldal beállításaiban.")
              : t("Push notifications are not enabled in this browser.", "Push upozornenia nie sú v tomto prehliadači zapnuté.", "A push értesítések nincsenek bekapcsolva ebben a böngészőben.")}
          </span>
          {permission === "default" && (
            <button
              type="button"
              onClick={enablePush}
              className="shrink-0 px-3 py-1.5 bg-entity-solid rounded-md text-ui font-bold text-white shadow-xs hover:opacity-90 active:scale-95 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring focus-visible:ring-offset-2"
            >
              {t("Enable push", "Zapnúť push", "Push bekapcsolása")}
            </button>
          )}
        </div>
        {!data.hasEmail && (
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-ui text-amber-800 flex items-center gap-2" role="status">
            <Mail className="h-4 w-4 shrink-0" />
            {t("Your profile has no e-mail address, so e-mail notifications cannot reach you.", "Váš profil nemá e-mailovú adresu, e-mailové upozornenia vám nedorazia.", "A profiljában nincs e-mail-cím, ezért az e-mail értesítések nem érkezhetnek meg.")}
          </div>
        )}
        {!data.mailConfigured && (
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-ui text-amber-800 flex items-center gap-2" role="status">
            <Mail className="h-4 w-4 shrink-0" />
            {t("No outgoing mail server is set up, so e-mails are not sent yet.", "Nie je nastavený odchádzajúci poštový server, e-maily sa zatiaľ neodosielajú.", "Nincs beállítva kimenő levelezőszerver, ezért az e-mailek egyelőre nem mennek ki.")}
          </div>
        )}
      </div>

      {/* Presets */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="type-overline text-gray-600">{t("Presets", "Predvoľby", "Előbeállítások")}</span>
          {detected === "custom" && (
            <span className="px-2 py-0.5 rounded-lg type-overline bg-indigo-50 text-indigo-700 border border-indigo-200" data-testid="notif-custom-badge">
              {t("Custom", "Vlastné", "Egyéni")}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 ws-sm:grid-cols-2 gap-3" role="radiogroup" aria-label={t("Presets", "Predvoľby", "Előbeállítások")}>
          {NOTIFICATION_PRESET_IDS.map((id) => {
            const txt = PRESET_TEXT[id](t);
            const active = detected === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`notif-preset-${id}`}
                onClick={() => choosePreset(id)}
                className={`text-left p-4 rounded-lg border transition-all duration-150 cursor-pointer active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring focus-visible:ring-offset-2 ${
                  active
                    ? "border-indigo-400 bg-indigo-50/60 shadow-xs"
                    : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-ui font-bold text-gray-900">{txt.name}</span>
                  <span className="flex items-center gap-1.5">
                    {id === "recommended" && (
                      <span className="px-1.5 py-0.5 rounded-md text-micro font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {t("Default", "Predvolené", "Alapértelmezett")}
                      </span>
                    )}
                    {active && <Check className="h-4 w-4 text-indigo-600" />}
                  </span>
                </span>
                <span className="block text-caption text-gray-600 mt-1 leading-snug">{txt.desc}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Matrix */}
      <section className="rounded-lg border border-gray-200 bg-white shadow-xs overflow-hidden">
        <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,--spacing(16))] ws-sm:grid-cols-[minmax(0,1fr)_repeat(3,--spacing(20))] items-center gap-x-2 px-4 py-2.5 bg-gray-50 border-b border-gray-200">
          <span />
          {NOTIFICATION_CHANNELS.map((ch) => (
            <span key={ch} className="type-overline text-gray-500 text-center">
              {CHANNEL_TEXT[ch](t)}
            </span>
          ))}
        </div>
        {groups.map(({ g, items }) => (
          <div key={g} role="group" aria-label={GROUP_TEXT[g](t)}>
            <div className="px-4 pt-3 pb-1.5 type-overline text-gray-400 border-b border-gray-100">{GROUP_TEXT[g](t)}</div>
            {items.map((ev) => {
              const txt = (EVENT_TEXT[ev.id] ?? (() => ({ label: ev.id, desc: "" })))(t);
              return (
                <div
                  key={ev.id}
                  data-testid={`notif-row-${ev.id}`}
                  className="grid grid-cols-[minmax(0,1fr)_repeat(3,--spacing(16))] ws-sm:grid-cols-[minmax(0,1fr)_repeat(3,--spacing(20))] items-center gap-x-2 px-4 py-2.5 border-b border-gray-100 last:border-b-0 hover:bg-gray-50/70 transition-colors duration-150"
                >
                  <div className="min-w-0">
                    <div className="text-ui font-semibold text-gray-900">{txt.label}</div>
                    <div className="text-caption text-gray-500 leading-snug">{txt.desc}</div>
                  </div>
                  {NOTIFICATION_CHANNELS.map((ch) => (
                    <div key={ch} className="flex justify-center">
                      {ev.channels.includes(ch) ? (
                        <Switch
                          checked={!!prefs.events[ev.id]?.[ch]}
                          onChange={(v) => toggleCell(ev.id, ch, v)}
                          label={`${txt.label}: ${CHANNEL_TEXT[ch](t)}`}
                          testId={`notif-${ev.id}-${ch}`}
                          className={ch === "push" && pushOff ? "opacity-60" : ""}
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </section>

      {/* Options */}
      <section className="rounded-lg border border-gray-200 bg-white shadow-xs">
        <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200 rounded-t-lg type-overline text-gray-500">
          {t("Options", "Možnosti", "Beállítások")}
        </div>
        {optionRows.map((row) => (
          <label
            key={row.key}
            className="flex items-center justify-between gap-4 px-4 py-3 border-b border-gray-100 hover:bg-gray-50/70 transition-colors duration-150 cursor-pointer"
          >
            <span className="min-w-0">
              <span className="block text-ui font-semibold text-gray-900">{row.label}</span>
              <span className="block text-caption text-gray-500 leading-snug">{row.desc}</span>
            </span>
            <Switch checked={!!o[row.key]} onChange={(v) => setOption(row.key, v)} testId={`notif-opt-${row.key}`} />
          </label>
        ))}
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <label htmlFor="notif-digest-time" className="min-w-0 cursor-pointer">
            <span className="block text-ui font-semibold text-gray-900">{t("Digest and due-today time", "Čas prehľadu a termínov dnes", "Összefoglaló és mai határidők ideje")}</span>
            <span className="block text-caption text-gray-500 leading-snug">{t("Server time of the morning digest and the due-today notices.", "Serverový čas ranného prehľadu a upozornení na dnešné termíny.", "A reggeli összefoglaló és a mai határidős értesítések szerveridője.")}</span>
          </label>
          <input
            id="notif-digest-time"
            type="time"
            data-testid="notif-opt-digestTime"
            value={o.digestTime}
            onChange={(e) => {
              if (isValidDigestTime(e.target.value)) setOption("digestTime", e.target.value);
            }}
            className="shrink-0 px-2.5 py-1.5 rounded-md border border-gray-200 bg-white text-ui text-gray-900 tabular-nums transition hover:border-gray-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-entity-ring"
          />
        </div>
      </section>
    </div>
  );
}
