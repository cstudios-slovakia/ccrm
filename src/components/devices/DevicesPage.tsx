import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Battery,
  BatteryLow,
  Cpu,
  LayoutGrid,
  LoaderCircle,
  MapPin,
  Monitor,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import {
  batteryVoltageToPercent,
  DEVICE_MODELS,
  getDeviceModel,
  type DeviceCaps,
  type DeviceCategoryTab,
  type ExternalDevice,
  type PendingDevicePairing,
} from "../../utils/deviceCatalog";
import type { DeviceScreen } from "../../utils/trmnlLayout";
import { matchesSearch } from "../../utils/searchText";
import { NO_AUTOCORRECT } from "../../utils/noAutocorrect";
import { EntityScope } from "../tremor/EntityScope";
import { CustomSelect, type DropdownOption } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { DeviceEditView } from "./DeviceEditView";
import { TrmnlScreenEditor } from "./TrmnlScreenEditor";

async function devicesFetch<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    throw new Error(typeof data?.code === "string" && data.code ? data.code : "server_error");
  }
  return data as T;
}

type DevicesMainTab = DeviceCategoryTab | "screens";

const parseDevicesRoute = (
  route: string
): { tab: DevicesMainTab; deviceId: string | null; screenId: string | null } => {
  const clean = route.replace(/^#/, "").split("?")[0];
  const parts = clean.split("/").filter(Boolean);
  const sub = parts[1];
  if (!sub || sub === "displays") return { tab: "displays", deviceId: null, screenId: null };
  if (sub === "other") return { tab: "other", deviceId: null, screenId: null };
  if (sub === "screens") {
    const sid = parts[2] ? decodeURIComponent(parts[2]) : null;
    return { tab: "screens", deviceId: null, screenId: sid };
  }
  return { tab: "displays", deviceId: decodeURIComponent(sub), screenId: null };
};

export const DevicesPage: React.FC<{
  route: string;
  lang: Language;
  onNavigate: (route: string) => void;
}> = ({ route, lang, onNavigate }) => {
  const t = useCallback(
    (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en),
    [lang]
  );

  const errorText = useCallback(
    (code: string): string => {
      switch (code) {
        case "forbidden":
          return t("You do not have permission for this action.", "Nemáte oprávnenie na túto akciu.", "Nincs jogosultsága ehhez a művelethez.");
        case "module_disabled":
          return t("External Devices module is disabled.", "Modul Externé zariadenia je vypnutý.", "A Külső eszközök modul ki van kapcsolva.");
        case "not_found":
        case "screen_not_found":
          return t("Record not found.", "Záznam sa nenašiel.", "A rekord nem található.");
        case "name_required":
          return t("Please enter a name.", "Zadajte názov.", "Adja meg a nevet.");
        case "invalid_device_model":
          return t("Selected device model is not supported.", "Vybraný model zariadenia nie je podporovaný.", "A kiválasztott eszközmodell nem támogatott.");
        case "screen_model_mismatch":
          return t("Screen target model does not match this device.", "Model obrazovky nezodpovedá tomuto zariadeniu.", "A képernyő modellje nem egyezik az eszközzel.");
        case "mac_already_paired":
          return t("This hardware MAC address is already paired to another device.", "Táto MAC adresa je už priradená inému zariadeniu.", "Ez a MAC-cím már másik eszközhöz van párosítva.");
        case "pairing_not_found":
          return t("No pending device found for this Friendly ID.", "Pre toto Friendly ID sa nenašlo žiadne čakajúce zariadenie.", "Nem található függőben lévő eszköz ehhez a Friendly ID-hoz.");
        default:
          return t("Something went wrong. Please try again.", "Niečo sa pokazilo. Skúste to znova.", "Hiba történt. Próbálja újra.");
      }
    },
    [t]
  );

  const [confirm, confirmDialog] = useConfirmDialog();
  const { tab: routeTab, deviceId, screenId } = parseDevicesRoute(route);
  const [devices, setDevices] = useState<ExternalDevice[]>([]);
  const [screens, setScreens] = useState<DeviceScreen[]>([]);
  const [pendingPairings, setPendingPairings] = useState<PendingDevicePairing[]>([]);
  const [caps, setCaps] = useState<DeviceCaps>({ view: false, edit: false, delete: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Add Device / Add Screen Modal state
  const [addKind, setAddKind] = useState<"device" | "screen" | null>(null);
  const [newName, setNewName] = useState("");
  const [newModelKey, setNewModelKey] = useState<string>(DEVICE_MODELS[0].modelKey);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await devicesFetch<{
        devices: ExternalDevice[];
        screens: DeviceScreen[];
        pendingPairings?: PendingDevicePairing[];
        caps: DeviceCaps;
      }>("GET", "api/devices.php?action=bootstrap");
      setDevices(data.devices || []);
      setScreens(data.screens || []);
      setPendingPairings(data.pendingPairings || []);
      setCaps(data.caps || { view: false, edit: false, delete: false });
    } catch (err: unknown) {
      setError(errorText(err instanceof Error ? err.message : "server_error"));
    } finally {
      setLoading(false);
    }
  }, [errorText]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (!addKind) return;
    const timer = window.setTimeout(() => nameInputRef.current?.focus(), 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setAddKind(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [addKind]);

  const modelOptions: DropdownOption[] = useMemo(
    () =>
      DEVICE_MODELS.map((m) => ({
        value: m.modelKey,
        label: `${m.manufacturer} — ${m.modelName}`,
        searchText: `${m.manufacturer} ${m.modelName} ${m.summary}`,
      })),
    []
  );

  const selectedModel = getDeviceModel(newModelKey) ?? DEVICE_MODELS[0];

  const counts = useMemo(() => {
    let displays = 0;
    let other = 0;
    for (const d of devices) {
      if (d.category === "displays") displays++;
      else other++;
    }
    return { displays, other, screens: screens.length };
  }, [devices, screens.length]);

  const filteredDevices = useMemo(() => {
    if (routeTab === "screens") return [];
    return devices.filter((d) => {
      if (d.category !== routeTab) return false;
      if (!searchQuery.trim()) return true;
      return matchesSearch(searchQuery, d.name, d.manufacturer, d.modelName, d.location, d.screenName);
    });
  }, [devices, routeTab, searchQuery]);

  const filteredScreens = useMemo(() => {
    if (routeTab !== "screens") return [];
    return screens.filter((s) => {
      if (!searchQuery.trim()) return true;
      return matchesSearch(searchQuery, s.name, s.manufacturer, s.modelName);
    });
  }, [screens, routeTab, searchQuery]);

  const openAddModal = (kind: "device" | "screen") => {
    setNewName("");
    setNewModelKey(DEVICE_MODELS[0].modelKey);
    setCreateError(null);
    setAddKind(kind);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!caps.edit || creating || !addKind) return;
    if (!newName.trim()) {
      setCreateError(errorText("name_required"));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      if (addKind === "device") {
        const res = await devicesFetch<{ device: ExternalDevice }>("POST", "api/devices.php", {
          action: "create",
          name: newName.trim(),
          modelKey: newModelKey,
        });
        setDevices((prev) => [res.device, ...prev]);
        setAddKind(null);
        (window as any).showToast?.(t("Device added", "Zariadenie pridané", "Eszköz hozzáadva"));
        onNavigate(`devices/${encodeURIComponent(res.device.id)}`);
      } else {
        const res = await devicesFetch<{ screen: DeviceScreen }>("POST", "api/devices.php", {
          action: "create_screen",
          name: newName.trim(),
          modelKey: newModelKey,
        });
        setScreens((prev) => [res.screen, ...prev]);
        setAddKind(null);
        (window as any).showToast?.(t("Screen created", "Obrazovka vytvorená", "Képernyő létrehozva"));
        onNavigate(`devices/screens/${encodeURIComponent(res.screen.id)}`);
      }
    } catch (err: unknown) {
      setCreateError(errorText(err instanceof Error ? err.message : "server_error"));
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteFromList = async (dev: ExternalDevice) => {
    if (!caps.delete) return;
    const ok = await confirm({
      title: t("Delete device?", "Odstrániť zariadenie?", "Törli az eszközt?"),
      message: t(
        `Remove "${dev.name}" (${dev.modelName})? It will be kept in the recycle bin for 30 days.`,
        `Odstrániť „${dev.name}“ (${dev.modelName})? Zariadenie zostane v koši 30 dní.`,
        `Eltávolítja a(z) „${dev.name}” (${dev.modelName}) eszközt? 30 napig a lomtárban marad.`
      ),
      confirmLabel: t("Delete", "Odstrániť", "Törlés"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
      danger: true,
    });
    if (!ok) return;
    try {
      await devicesFetch("POST", "api/devices.php", { action: "delete", id: dev.id });
      setDevices((prev) => prev.filter((item) => item.id !== dev.id));
      (window as any).showToast?.(t("Device deleted", "Zariadenie odstránené", "Eszköz törölve"));
    } catch (err: unknown) {
      (window as any).showToast?.(errorText(err instanceof Error ? err.message : "server_error"), "error");
    }
  };

  const handleDeleteScreenFromList = async (scr: DeviceScreen) => {
    if (!caps.delete) return;
    const assignedCount = devices.filter((d) => d.screenId === scr.id).length;
    const ok = await confirm({
      title: t("Delete screen?", "Odstrániť obrazovku?", "Törli a képernyőt?"),
      message:
        assignedCount > 0
          ? t(
              `Remove "${scr.name}"? ${assignedCount} assigned device(s) will be unassigned (not deleted).`,
              `Odstrániť „${scr.name}“? ${assignedCount} priradené zariadenia zostanú bez obrazovky (nezmažú sa).`,
              `Eltávolítja a(z) „${scr.name}” képernyőt? ${assignedCount} hozzárendelt eszköz leválasztásra kerül.`
            )
          : t(
              `Remove "${scr.name}"? It will be kept in the recycle bin for 30 days.`,
              `Odstrániť „${scr.name}“? Obrazovka zostane v koši 30 dní.`,
              `Eltávolítja a(z) „${scr.name}” képernyőt? 30 napig a lomtárban marad.`
            ),
      confirmLabel: t("Delete", "Odstrániť", "Törlés"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
      danger: true,
    });
    if (!ok) return;
    try {
      await devicesFetch("POST", "api/devices.php", { action: "delete_screen", id: scr.id });
      setScreens((prev) => prev.filter((item) => item.id !== scr.id));
      setDevices((prev) =>
        prev.map((d) => (d.screenId === scr.id ? { ...d, screenId: null, screenName: null, status: d.config ? "configured" : "unconfigured" } : d))
      );
      (window as any).showToast?.(t("Screen deleted", "Obrazovka odstránená", "Képernyő törölve"));
    } catch (err: unknown) {
      (window as any).showToast?.(errorText(err instanceof Error ? err.message : "server_error"), "error");
    }
  };

  const syncDeviceUpdated = (updated: ExternalDevice) => {
    setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  };

  const syncScreenUpdated = (updated: DeviceScreen) => {
    setScreens((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      return exists ? prev.map((s) => (s.id === updated.id ? updated : s)) : [updated, ...prev];
    });
    setDevices((prev) =>
      prev.map((d) => (d.screenId === updated.id ? { ...d, screenName: updated.name } : d))
    );
  };

  if (screenId) {
    const knownScreen = screens.find((s) => s.id === screenId) ?? null;
    return (
      <EntityScope entity="devices" className="flex-1 min-h-0 overflow-y-auto bg-gray-50/40">
        <TrmnlScreenEditor
          screenId={screenId}
          initialScreen={knownScreen}
          allScreens={screens}
          allDevices={devices}
          caps={caps}
          lang={lang}
          onBack={() => onNavigate("devices/screens")}
          onUpdated={syncScreenUpdated}
          onDeleted={(deletedId) => {
            setScreens((prev) => prev.filter((s) => s.id !== deletedId));
            setDevices((prev) =>
              prev.map((d) => (d.screenId === deletedId ? { ...d, screenId: null, screenName: null } : d))
            );
            onNavigate("devices/screens");
          }}
          onOpenDevice={(devId) => onNavigate(`devices/${encodeURIComponent(devId)}`)}
          onRequest={devicesFetch}
          errorText={errorText}
        />
      </EntityScope>
    );
  }

  if (deviceId) {
    const known = devices.find((d) => d.id === deviceId) ?? null;
    return (
      <EntityScope entity="devices" className="flex-1 min-h-0 overflow-y-auto bg-gray-50/40">
        <DeviceEditView
          deviceId={deviceId}
          initialDevice={known}
          screens={screens}
          pendingPairings={pendingPairings}
          caps={caps}
          lang={lang}
          onBack={(cat) => onNavigate(cat === "other" ? "devices/other" : "devices/displays")}
          onUpdated={syncDeviceUpdated}
          onDeleted={(deletedId, cat) => {
            setDevices((prev) => prev.filter((d) => d.id !== deletedId));
            onNavigate(cat === "other" ? "devices/other" : "devices/displays");
          }}
          onPairingsChanged={setPendingPairings}
          onRefreshPairings={loadBootstrap}
          onScreenCreated={(created) => setScreens((prev) => [created, ...prev])}
          onOpenScreen={(sid) => onNavigate(`devices/screens/${encodeURIComponent(sid)}`)}
          onRequest={devicesFetch}
          errorText={errorText}
        />
      </EntityScope>
    );
  }

  const isScreensTab = routeTab === "screens";

  return (
    <EntityScope entity="devices" className="flex-1 min-h-0 overflow-y-auto bg-gray-50/40" data-testid="devices-page">
      {confirmDialog}
      <div className="p-4 sm:p-6 space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-lg bg-entity-subtle border border-entity-border text-entity-text flex items-center justify-center shrink-0">
              <Cpu className="size-5" />
            </div>
            <div>
              <h1 className="type-heading text-gray-900">
                {t("External Devices", "Externé zariadenia", "Külső eszközök")}
              </h1>
              <p className="type-caption text-gray-500">
                {t(
                  `${devices.length} device${devices.length === 1 ? "" : "s"} · ${screens.length} screen${screens.length === 1 ? "" : "s"}`,
                  `Zariadenia: ${devices.length} · Obrazovky: ${screens.length}`,
                  `Eszközök: ${devices.length} · Képernyők: ${screens.length}`
                )}
              </p>
            </div>
          </div>

          {caps.edit && (
            <button
              type="button"
              onClick={() => openAddModal(isScreensTab ? "screen" : "device")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold shadow-2xs transition-colors cursor-pointer"
              data-testid={isScreensTab ? "add-screen-button" : "add-device-button"}
            >
              <Plus className="size-4" />
              <span>
                {isScreensTab
                  ? t("Add screen", "Pridať obrazovku", "Képernyő hozzáadása")
                  : t("Add device", "Pridať zariadenie", "Eszköz hozzáadása")}
              </span>
            </button>
          )}
        </div>

        {/* Category Tabs + Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-3">
          <div className="flex flex-wrap items-center gap-1" role="tablist">
            {(
              [
                { id: "displays", label: t("Displays", "Displeje", "Kijelzők"), count: counts.displays },
                { id: "other", label: t("Other", "Ostatné", "Egyéb"), count: counts.other },
                { id: "screens", label: t("Screens", "Obrazovky", "Képernyők"), count: counts.screens },
              ] as const
            ).map((tabItem) => {
              const active = routeTab === tabItem.id;
              return (
                <button
                  key={tabItem.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onNavigate(`devices/${tabItem.id}`)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-caption font-semibold transition-colors cursor-pointer ${
                    active
                      ? "bg-entity-subtle text-entity-text border border-entity-border"
                      : "text-gray-600 hover:bg-gray-100 border border-transparent"
                  }`}
                  data-testid={`devices-tab-${tabItem.id}`}
                >
                  <span>{tabItem.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-micro tabular-nums ${
                      active ? "bg-entity-solid text-white" : "bg-gray-200 text-gray-700"
                    }`}
                  >
                    {tabItem.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="size-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isScreensTab
                  ? t("Search screens...", "Hľadať obrazovky...", "Képernyők keresése...")
                  : t("Search devices...", "Hľadať zariadenia...", "Eszközök keresése...")
              }
              className="w-full h-9 pl-9 pr-3 rounded-md border border-gray-300 bg-white text-caption text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
              {...NO_AUTOCORRECT}
              data-testid="devices-search-input"
            />
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="flex items-center justify-center p-12 text-gray-500">
            <LoaderCircle className="size-5 animate-spin" />
          </div>
        ) : error ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-5 text-caption text-rose-700">{error}</div>
        ) : isScreensTab ? (
          filteredScreens.length === 0 ? (
            <div className="rounded-lg border border-dashed border-gray-300 bg-white p-10 text-center space-y-3" data-testid="screens-empty-state">
              <div className="mx-auto size-11 rounded-lg bg-entity-subtle text-entity-text flex items-center justify-center">
                <LayoutGrid className="size-5" />
              </div>
              <div className="space-y-1">
                <p className="type-title text-gray-900">
                  {searchQuery.trim()
                    ? t("No matching screens", "Žiadne zodpovedajúce obrazovky", "Nincs találat")
                    : t("No screens created yet", "Zatiaľ nie sú vytvorené žiadne obrazovky", "Még nincsenek képernyők")}
                </p>
                <p className="type-caption text-gray-500 max-w-md mx-auto">
                  {t(
                    "Design a reusable screen layout once and assign it to one or multiple TRMNL devices.",
                    "Navrhnite opakovane použiteľnú obrazovku raz a priraďte ju jednému alebo viacerým zariadeniam TRMNL.",
                    "Tervezzen meg egy újrafelhasználható képernyőt, és rendelje hozzá egy vagy több TRMNL eszközhöz."
                  )}
                </p>
              </div>
              {caps.edit && !searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => openAddModal("screen")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold cursor-pointer"
                >
                  <Plus className="size-4" />
                  <span>{t("Add screen", "Pridať obrazovku", "Képernyő hozzáadása")}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" data-testid="screens-grid">
              {filteredScreens.map((scr) => {
                const openScreen = () => onNavigate(`devices/screens/${encodeURIComponent(scr.id)}`);
                const widgetCount = scr.layout?.widgets?.length ?? 0;
                const assignedCount = devices.filter((d) => d.screenId === scr.id).length;
                return (
                  <div
                    key={scr.id}
                    onClick={openScreen}
                    className="group rounded-lg border border-gray-200 bg-white p-4 shadow-2xs hover:border-entity-border hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-3"
                    data-testid={`screen-card-${scr.id}`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="size-9 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center shrink-0">
                            <LayoutGrid className="size-4" />
                          </div>
                          <div className="min-w-0">
                            <h2 className="type-title text-gray-900 truncate group-hover:text-entity-text transition-colors">
                              {scr.name}
                            </h2>
                            <p className="text-micro text-gray-500 truncate">
                              {scr.manufacturer} · {scr.modelName}
                            </p>
                          </div>
                        </div>
                        <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-micro font-semibold text-gray-700 shrink-0">
                          {assignedCount} {t(assignedCount === 1 ? "device" : "devices", assignedCount === 1 ? "zariadenie" : "zariadení", "eszköz")}
                        </span>
                      </div>
                      <div className="text-micro text-gray-500">
                        {t(
                          `${widgetCount} widget${widgetCount === 1 ? "" : "s"}`,
                          `Počet widgetov: ${widgetCount}`,
                          `Widgetek: ${widgetCount}`
                        )}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-gray-100 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openScreen();
                        }}
                        className="inline-flex items-center gap-1.5 text-caption font-semibold text-entity-text hover:underline cursor-pointer"
                      >
                        <SlidersHorizontal className="size-3.5" />
                        <span>{t("Edit layout", "Upraviť rozloženie", "Elrendezés szerkesztése")}</span>
                      </button>

                      {caps.delete && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteScreenFromList(scr);
                          }}
                          title={t("Delete screen", "Odstrániť obrazovku", "Képernyő törlése")}
                          className="p-1.5 rounded-md text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          data-testid={`screen-delete-${scr.id}`}
                        >
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : filteredDevices.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 bg-white p-10 text-center space-y-3" data-testid="devices-empty-state">
            <div className="mx-auto size-11 rounded-lg bg-entity-subtle text-entity-text flex items-center justify-center">
              {routeTab === "displays" ? <Monitor className="size-5" /> : <Cpu className="size-5" />}
            </div>
            <div className="space-y-1">
              <p className="type-title text-gray-900">
                {searchQuery.trim()
                  ? t("No matching devices", "Žiadne zodpovedajúce zariadenia", "Nincs találat")
                  : routeTab === "displays"
                    ? t("No displays added yet", "Zatiaľ nie sú pridané žiadne displeje", "Még nincsenek kijelzők")
                    : t("No other devices yet", "Zatiaľ nie sú pridané žiadne iné zariadenia", "Még nincsenek egyéb eszközök")}
              </p>
              <p className="type-caption text-gray-500 max-w-md mx-auto">
                {routeTab === "displays"
                  ? t(
                      "Add a TRMNL ePaper display to manage its settings from Koperniq.",
                      "Pridajte ePaper displej TRMNL a spravujte jeho nastavenia z Koperniqu.",
                      "Adjon hozzá egy TRMNL ePaper kijelzőt a Koperniqből történő kezeléshez."
                    )
                  : t(
                      "Sensors and other hardware categories will appear here as models are added.",
                      "Senzory a ďalšie kategórie hardvéru sa tu zobrazia po pridaní nových modelov.",
                      "Az érzékelők és egyéb hardverkategóriák az új modellek hozzáadásával jelennek meg itt."
                    )}
              </p>
            </div>
            {caps.edit && routeTab === "displays" && !searchQuery.trim() && (
              <button
                type="button"
                onClick={() => openAddModal("device")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold cursor-pointer"
              >
                <Plus className="size-4" />
                <span>{t("Add device", "Pridať zariadenie", "Eszköz hozzáadása")}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" data-testid="devices-grid">
            {filteredDevices.map((dev) => {
              const spec = getDeviceModel(dev.modelKey);
              const batteryPct = batteryVoltageToPercent(dev.batteryVoltage);
              const openEdit = () => onNavigate(`devices/${encodeURIComponent(dev.id)}`);
              return (
                <div
                  key={dev.id}
                  onClick={openEdit}
                  className="group rounded-lg border border-gray-200 bg-white p-4 shadow-2xs hover:border-entity-border hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-3"
                  data-testid={`device-card-${dev.id}`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="size-9 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center shrink-0">
                          {dev.deviceType === "display" ? <Monitor className="size-4" /> : <Cpu className="size-4" />}
                        </div>
                        <div className="min-w-0">
                          <h2 className="type-title text-gray-900 truncate group-hover:text-entity-text transition-colors">
                            {dev.name}
                          </h2>
                          <p className="text-micro text-gray-500 truncate">
                            {dev.manufacturer} · {dev.modelName}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-micro font-medium shrink-0 ${
                          dev.status === "configured"
                            ? "bg-entity-subtle border-entity-border text-entity-text"
                            : "bg-amber-50 border-amber-200 text-amber-800"
                        }`}
                      >
                        {dev.status === "configured"
                          ? t("Configured", "Nakonfigurované", "Beállítva")
                          : t("Not configured", "Nenakonfigurované", "Nincs beállítva")}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-micro text-gray-600">
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium">
                        {dev.deviceType === "display" ? t("Display", "Displej", "Kijelző") : t("Other", "Iné", "Egyéb")}
                      </span>
                      {dev.paired && (
                        <span className="rounded bg-entity-subtle text-entity-text px-1.5 py-0.5 font-semibold">
                          {t("Paired", "Spárované", "Párosítva")}
                        </span>
                      )}
                      {batteryPct !== null && (
                        <span
                          title={dev.batteryVoltage !== null ? `${dev.batteryVoltage.toFixed(2)} V` : undefined}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold ${
                            batteryPct <= 20
                              ? "bg-rose-50 text-rose-700"
                              : "bg-gray-100 text-gray-700"
                          }`}
                        >
                          {batteryPct <= 20 ? <BatteryLow className="size-3" /> : <Battery className="size-3" />}
                          <span>{batteryPct}%</span>
                        </span>
                      )}
                      {dev.screenName && (
                        <span className="rounded bg-entity-subtle text-entity-text px-1.5 py-0.5 font-semibold truncate max-w-44">
                          {dev.screenName}
                        </span>
                      )}
                      {spec && <span className="text-gray-500">{spec.summary}</span>}
                    </div>

                    {dev.location && (
                      <div className="flex items-center gap-1.5 text-caption text-gray-500">
                        <MapPin className="size-3.5 text-gray-400 shrink-0" />
                        <span className="truncate">{dev.location}</span>
                      </div>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-gray-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEdit();
                      }}
                      className="inline-flex items-center gap-1.5 text-caption font-semibold text-entity-text hover:underline cursor-pointer"
                    >
                      <SlidersHorizontal className="size-3.5" />
                      <span>{t("Configure", "Nastaviť", "Beállítás")}</span>
                    </button>

                    {caps.delete && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteFromList(dev);
                        }}
                        title={t("Delete device", "Odstrániť zariadenie", "Eszköz törlése")}
                        className="p-1.5 rounded-md text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        data-testid={`device-delete-${dev.id}`}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Device / Add Screen Modal */}
      {addKind &&
        createPortal(
          <EntityScope entity="devices">
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
              onClick={() => setAddKind(null)}
              data-testid={addKind === "device" ? "add-device-modal" : "add-screen-modal"}
            >
              <div
                className="w-full max-w-md rounded-lg border border-gray-200 bg-white shadow-xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
                  <div className="flex items-center gap-2.5">
                    <div className="size-8 rounded-md bg-entity-subtle text-entity-text flex items-center justify-center">
                      {addKind === "screen" ? <LayoutGrid className="size-4" /> : <Cpu className="size-4" />}
                    </div>
                    <h2 className="type-title text-gray-900">
                      {addKind === "screen"
                        ? t("Create Device Screen", "Vytvoriť obrazovku", "Képernyő létrehozása")
                        : t("Add External Device", "Pridať externé zariadenie", "Külső eszköz hozzáadása")}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAddKind(null)}
                    className="p-1 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 cursor-pointer"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <form onSubmit={handleCreate} className="p-5 space-y-4">
                  {createError && (
                    <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-caption text-rose-700">
                      {createError}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="block type-label text-gray-700">
                      {addKind === "screen"
                        ? t("Screen name", "Názov obrazovky", "Képernyő neve")
                        : t("Device name", "Názov zariadenia", "Eszköz neve")}
                    </label>
                    <input
                      ref={nameInputRef}
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      maxLength={160}
                      required
                      placeholder={
                        addKind === "screen"
                          ? t("e.g. Meeting Room Board", "napr. Tabuľa zasadačiek", "pl. Tárgyaló kijelző")
                          : t("e.g. Lobby Display", "napr. Displej na recepcii", "pl. Recepció kijelző")
                      }
                      className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring"
                      data-testid="add-device-name-input"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block type-label text-gray-700">
                      {addKind === "screen"
                        ? t("Target device model", "Cieľový model zariadenia", "Cél eszközmodell")
                        : t("Device model", "Model zariadenia", "Eszközmodell")}
                    </label>
                    <CustomSelect
                      value={newModelKey}
                      onChange={setNewModelKey}
                      options={modelOptions}
                      searchable={DEVICE_MODELS.length > 5}
                    />
                  </div>

                  <div className="rounded-md border border-gray-200 bg-gray-50 p-3 space-y-1.5 text-caption">
                    <div className="flex items-center justify-between">
                      <span className="text-gray-500">{t("Manufacturer", "Výrobca", "Gyártó")}</span>
                      <span className="font-semibold text-gray-900">{selectedModel.manufacturer}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-gray-500">{t("Device type", "Typ zariadenia", "Eszköz típusa")}</span>
                      <span className="font-semibold text-gray-900">
                        {selectedModel.deviceType === "display" ? t("Display", "Displej", "Kijelző") : t("Other", "Iné", "Egyéb")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-gray-500 shrink-0">{t("Hardware", "Hardvér", "Hardver")}</span>
                      <span className="text-gray-700 text-right">{selectedModel.summary}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setAddKind(null)}
                      className="px-3.5 py-2 rounded-md border border-gray-300 bg-white hover:bg-gray-50 text-caption font-semibold text-gray-700 cursor-pointer"
                    >
                      {t("Cancel", "Zrušiť", "Mégse")}
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold shadow-2xs disabled:opacity-50 cursor-pointer"
                      data-testid="add-device-submit"
                    >
                      {creating && <LoaderCircle className="size-4 animate-spin" />}
                      <span>
                        {addKind === "screen"
                          ? t("Create screen", "Vytvoriť obrazovku", "Képernyő létrehozása")
                          : t("Add device", "Pridať zariadenie", "Eszköz hozzáadása")}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </EntityScope>,
          document.body
        )}
    </EntityScope>
  );
};
