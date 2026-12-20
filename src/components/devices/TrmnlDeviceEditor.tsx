import React, { useEffect, useMemo, useState } from "react";
import {
  BatteryCharging,
  Check,
  Copy,
  ExternalLink,
  Layers,
  Link2,
  LoaderCircle,
  Monitor,
  Plus,
  RefreshCw,
  Sparkles,
  Unlink,
  Wifi,
} from "lucide-react";
import type { Language } from "../../utils/translations";
import { useSystemTitle } from "../../utils/brand";
import {
  batteryVoltageToPercent,
  type DeviceCaps,
  type DeviceModelSpec,
  type ExternalDevice,
  type PendingDevicePairing,
} from "../../utils/deviceCatalog";
import { normalizeTrmnlConfig, type DeviceScreen, type TrmnlProjectsDeadlinesData, type TrmnlWidgetsLiveData } from "../../utils/trmnlLayout";
import type { TrmnlRoomsTodayData } from "../../utils/trmnlRenderer";
import { CustomSelect, type DropdownOption } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { TrmnlPreviewFrame } from "./TrmnlScreenEditor";

export interface TrmnlDeviceEditorProps {
  device: ExternalDevice;
  liveDeviceName?: string;
  liveLanguage?: Language;
  spec: DeviceModelSpec;
  screens: DeviceScreen[];
  pendingPairings: PendingDevicePairing[];
  caps: DeviceCaps;
  lang: Language;
  onUpdated: (device: ExternalDevice) => void;
  onPairingsChanged: (pairings: PendingDevicePairing[]) => void;
  onRefreshPairings: () => Promise<void>;
  onScreenCreated: (screen: DeviceScreen) => void;
  onOpenScreen: (screenId: string) => void;
  onRequest: <T>(method: "GET" | "POST", url: string, body?: unknown) => Promise<T>;
  errorText: (code: string) => string;
}

export const TrmnlDeviceEditor: React.FC<TrmnlDeviceEditorProps> = ({
  device,
  liveDeviceName,
  liveLanguage,
  spec,
  screens,
  pendingPairings,
  caps,
  lang,
  onUpdated,
  onPairingsChanged,
  onRefreshPairings,
  onScreenCreated,
  onOpenScreen,
  onRequest,
  errorText,
}) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const fallbackSystemTitle = useSystemTitle();
  const [confirm, confirmDialog] = useConfirmDialog();

  const [roomsData, setRoomsData] = useState<TrmnlRoomsTodayData | null>(null);
  const [projectsData, setProjectsData] = useState<TrmnlProjectsDeadlinesData | null>(null);
  const [widgetData, setWidgetData] = useState<TrmnlWidgetsLiveData | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [creatingScreen, setCreatingScreen] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [pairingBusy, setPairingBusy] = useState(false);
  const [refreshingPairings, setRefreshingPairings] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);

  const byosUrl = typeof window !== "undefined" ? `${window.location.origin}/api/trmnl` : "/api/trmnl";

  const compatibleScreens = useMemo(
    () => screens.filter((s) => s.modelKey === device.modelKey),
    [screens, device.modelKey]
  );
  const assignedScreen = useMemo(
    () => compatibleScreens.find((s) => s.id === device.screenId) ?? null,
    [compatibleScreens, device.screenId]
  );

  useEffect(() => {
    if (!assignedScreen) return;
    let alive = true;
    onRequest<TrmnlRoomsTodayData>("GET", "api/devices.php?action=rooms_today")
      .then((res) => {
        if (alive) setRoomsData(res);
      })
      .catch(() => {});
    onRequest<TrmnlProjectsDeadlinesData>("GET", "api/devices.php?action=projects_deadlines")
      .then((res) => {
        if (alive) setProjectsData(res);
      })
      .catch(() => {});
    onRequest<{ widgetData: TrmnlWidgetsLiveData }>("GET", "api/devices.php?action=widget_data")
      .then((res) => {
        if (alive && res.widgetData) setWidgetData(res.widgetData);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [assignedScreen?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const screenOptions: DropdownOption[] = useMemo(
    () => [
      { value: "", label: t("No screen assigned", "Žiadna obrazovka", "Nincs képernyő") },
      ...compatibleScreens.map((s) => ({
        value: s.id,
        label: s.name,
        searchText: s.name,
      })),
    ],
    [compatibleScreens, lang] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleAssignScreen = async (nextScreenId: string) => {
    if (!caps.edit || assigning) return;
    setAssigning(true);
    try {
      const res = await onRequest<{ device: ExternalDevice }>("POST", "api/devices.php", {
        action: "update",
        id: device.id,
        screenId: nextScreenId || null,
      });
      onUpdated(res.device);
      (window as any).showToast?.(
        nextScreenId
          ? t("Screen assigned", "Obrazovka priradená", "Képernyő hozzárendelve")
          : t("Screen unassigned", "Obrazovka odobratá", "Képernyő leválasztva")
      );
    } catch (err: unknown) {
      (window as any).showToast?.(errorText(err instanceof Error ? err.message : "server_error"), "error");
    } finally {
      setAssigning(false);
    }
  };

  const handleQuickCreateScreen = async () => {
    if (!caps.edit || creatingScreen) return;
    setCreatingScreen(true);
    try {
      const defaultName = `${device.name} ${t("Screen", "Obrazovka", "Képernyő")}`.slice(0, 160);
      const created = await onRequest<{ screen: DeviceScreen }>("POST", "api/devices.php", {
        action: "create_screen",
        name: defaultName,
        modelKey: device.modelKey,
      });
      const updated = await onRequest<{ device: ExternalDevice }>("POST", "api/devices.php", {
        action: "update",
        id: device.id,
        screenId: created.screen.id,
      });
      onScreenCreated(created.screen);
      onUpdated(updated.device);
      onOpenScreen(created.screen.id);
    } catch (err: unknown) {
      (window as any).showToast?.(errorText(err instanceof Error ? err.message : "server_error"), "error");
    } finally {
      setCreatingScreen(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(byosUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Fallback noop
    }
  };

  const handlePair = async (payload: { friendlyId?: string; macAddress?: string }) => {
    if (!caps.edit || pairingBusy) return;
    setPairingBusy(true);
    setPairError(null);
    try {
      const res = await onRequest<{ device: ExternalDevice; pendingPairings: PendingDevicePairing[] }>(
        "POST",
        "api/devices.php",
        { action: "pair_device", id: device.id, ...payload }
      );
      onUpdated(res.device);
      onPairingsChanged(res.pendingPairings || []);
      setManualCode("");
      (window as any).showToast?.(t("Device paired", "Zariadenie spárované", "Eszköz párosítva"));
    } catch (err: unknown) {
      setPairError(errorText(err instanceof Error ? err.message : "server_error"));
    } finally {
      setPairingBusy(false);
    }
  };

  const handleManualPairSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualCode.trim();
    if (!raw) return;
    const hexOnly = raw.replace(/[^0-9a-fA-F]/g, "");
    if (raw.includes(":") || hexOnly.length === 12) {
      void handlePair({ macAddress: raw });
    } else {
      void handlePair({ friendlyId: raw });
    }
  };

  const handleUnpair = async () => {
    if (!caps.edit || pairingBusy) return;
    const ok = await confirm({
      title: t("Unpair device?", "Zrušiť párovanie?", "Párosítás megszüntetése?"),
      message: t(
        "The physical TRMNL device will no longer authenticate until paired again.",
        "Fyzické zariadenie TRMNL sa prestane overovať, kým ho znova nespárujete.",
        "A fizikai TRMNL eszköz nem tud hitelesíteni az újrapárosításig."
      ),
      confirmLabel: t("Unpair", "Zrušiť párovanie", "Leválasztás"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
      danger: true,
    });
    if (!ok) return;
    setPairingBusy(true);
    try {
      const res = await onRequest<{ device: ExternalDevice }>("POST", "api/devices.php", {
        action: "unpair_device",
        id: device.id,
      });
      onUpdated(res.device);
      (window as any).showToast?.(t("Device unpaired", "Párovanie zrušené", "Eszköz leválasztva"));
    } catch (err: unknown) {
      (window as any).showToast?.(errorText(err instanceof Error ? err.message : "server_error"), "error");
    } finally {
      setPairingBusy(false);
    }
  };

  const handleRefreshPairings = async () => {
    setRefreshingPairings(true);
    try {
      await onRefreshPairings();
    } finally {
      setRefreshingPairings(false);
    }
  };

  const specRows = [
    { icon: Monitor, label: t("Display", "Displej", "Kijelző"), value: spec.specs.display },
    { icon: Layers, label: t("Resolution", "Rozlíšenie", "Felbontás"), value: spec.specs.resolution },
    { icon: Sparkles, label: t("Grayscale", "Odtiene sivej", "Szürkeárnyalat"), value: spec.specs.grayscale },
    { icon: Wifi, label: t("Connectivity", "Pripojenie", "Kapcsolat"), value: spec.specs.connectivity },
    { icon: BatteryCharging, label: t("Power", "Napájanie", "Tápellátás"), value: spec.specs.power },
  ];

  return (
    <div className="space-y-5" data-testid="trmnl-device-editor">
      {confirmDialog}

      {/* Device Connection (BYOS Setup & Telemetry) */}
      <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-2xs space-y-4" data-testid="device-connection-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link2 className="size-4 text-entity-text" />
            <h2 className="type-title text-gray-900">
              {t("Device Connection (BYOS)", "Pripojenie zariadenia (BYOS)", "Eszközkapcsolat (BYOS)")}
            </h2>
          </div>
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-micro font-semibold ${
              device.paired
                ? "bg-entity-subtle border-entity-border text-entity-text"
                : "bg-gray-100 border-gray-200 text-gray-600"
            }`}
          >
            {device.paired
              ? t("Paired", "Spárované", "Párosítva")
              : t("Not paired", "Nespárované", "Nincs párosítva")}
          </span>
        </div>

        <div className="rounded-md border border-gray-200 bg-gray-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-micro font-semibold uppercase tracking-wide text-gray-500">
              {t("Custom Server URL", "Adresa vlastného servera", "Egyéni szerver URL")}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="inline-flex items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 text-micro font-semibold text-gray-700 hover:bg-gray-100 cursor-pointer"
            >
              {copiedUrl ? <Check className="size-3 text-entity-text" /> : <Copy className="size-3" />}
              <span>{copiedUrl ? t("Copied", "Skopírované", "Másolva") : t("Copy URL", "Kopírovať URL", "URL másolása")}</span>
            </button>
          </div>
          <code className="block text-caption font-mono text-gray-900 break-all">{byosUrl}</code>
          <p className="text-micro text-gray-500">
            {t(
              "Hold the TRMNL rear button 10s → join the TRMNL Wi-Fi → enter your Wi-Fi and this Custom Server URL under Advanced.",
              "Podržte zadné tlačidlo TRMNL 10 s → pripojte sa na Wi-Fi TRMNL → v Rozšírených nastaveniach zadajte túto URL adresu.",
              "Tartsa nyomva a TRMNL hátsó gombját 10 mp-ig → csatlakozzon a TRMNL Wi-Fi-re → adja meg ezt a szerver URL-t."
            )}
          </p>
        </div>

        {pairError && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-caption text-rose-700">
            {pairError}
          </div>
        )}

        {device.paired ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="rounded-md border border-gray-200 p-2.5">
                <span className="block text-micro text-gray-500">Friendly ID</span>
                <span className="text-caption font-mono font-bold text-gray-900">{device.friendlyId || "—"}</span>
              </div>
              <div className="rounded-md border border-gray-200 p-2.5">
                <span className="block text-micro text-gray-500">MAC</span>
                <span className="text-caption font-mono font-semibold text-gray-900">{device.macAddress}</span>
              </div>
              <div className="rounded-md border border-gray-200 p-2.5">
                <span className="block text-micro text-gray-500">{t("Battery", "Batéria", "Akkumulátor")}</span>
                {(() => {
                  const pct = batteryVoltageToPercent(device.batteryVoltage);
                  if (pct === null || device.batteryVoltage === null) {
                    return <span className="text-caption font-semibold text-gray-900">—</span>;
                  }
                  return (
                    <span className={`text-caption font-semibold ${pct <= 20 ? "text-rose-700" : "text-gray-900"}`}>
                      {pct}% <span className="text-micro font-normal text-gray-500">({device.batteryVoltage.toFixed(2)} V)</span>
                    </span>
                  );
                })()}
              </div>
              <div className="rounded-md border border-gray-200 p-2.5">
                <span className="block text-micro text-gray-500">Wi-Fi RSSI</span>
                <span className="text-caption font-semibold text-gray-900">
                  {device.rssi !== null ? `${device.rssi} dBm` : "—"}
                </span>
              </div>
              <div className="rounded-md border border-gray-200 p-2.5">
                <span className="block text-micro text-gray-500">{t("Firmware", "Firmvér", "Firmware")}</span>
                <span className="text-caption font-mono text-gray-900">{device.fwVersion || "—"}</span>
              </div>
              <div className="rounded-md border border-gray-200 p-2.5">
                <span className="block text-micro text-gray-500">{t("Last seen", "Naposledy", "Utoljára")}</span>
                <span className="text-caption text-gray-900">
                  {device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : "—"}
                </span>
              </div>
            </div>

            {caps.edit && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleUnpair()}
                  disabled={pairingBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-rose-200 bg-white hover:bg-rose-50 text-caption font-semibold text-rose-700 cursor-pointer"
                  data-testid="unpair-device-button"
                >
                  <Unlink className="size-3.5" />
                  <span>{t("Unpair device", "Zrušiť párovanie", "Párosítás megszüntetése")}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-semibold text-gray-700">
                {t("Discovered devices waiting to pair", "Objavené zariadenia čakajúce na spárovanie", "Párosításra váró eszközök")}
              </span>
              <button
                type="button"
                onClick={() => void handleRefreshPairings()}
                disabled={refreshingPairings}
                className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-micro font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                <RefreshCw className={`size-3 ${refreshingPairings ? "animate-spin" : ""}`} />
                <span>{t("Refresh", "Obnoviť", "Frissítés")}</span>
              </button>
            </div>

            {pendingPairings.length === 0 ? (
              <p className="text-caption text-gray-500">
                {t(
                  "No unpaired TRMNL devices have checked in yet. Once your device connects to the URL above, it appears here automatically.",
                  "Zatiaľ sa neprihlásilo žiadne nespárované zariadenie TRMNL. Po pripojení na URL vyššie sa tu objaví automaticky.",
                  "Még nem jelentkezett be párosítatlan TRMNL eszköz. Amint csatlakozik a fenti URL-hez, itt megjelenik."
                )}
              </p>
            ) : (
              <div className="space-y-2">
                {pendingPairings.map((p) => (
                  <div
                    key={p.macAddress}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-entity-border bg-entity-subtle/40 px-3 py-2"
                    data-testid={`pending-pairing-${p.friendlyId}`}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-caption">
                      <span className="rounded bg-gray-900 px-2 py-0.5 font-mono font-bold text-white">
                        {p.friendlyId}
                      </span>
                      <span className="font-mono text-gray-700">{p.macAddress}</span>
                      {p.rssi !== null && <span className="text-micro text-gray-500">{p.rssi} dBm</span>}
                      {p.batteryVoltage !== null && (
                        <span className="text-micro text-gray-500">
                          {(() => {
                            const pct = batteryVoltageToPercent(p.batteryVoltage);
                            return pct !== null ? `${pct}% (${p.batteryVoltage.toFixed(2)} V)` : `${p.batteryVoltage.toFixed(2)} V`;
                          })()}
                        </span>
                      )}
                    </div>
                    {caps.edit && (
                      <button
                        type="button"
                        disabled={pairingBusy}
                        onClick={() => void handlePair({ friendlyId: p.friendlyId })}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold cursor-pointer"
                        data-testid={`pair-btn-${p.friendlyId}`}
                      >
                        <Link2 className="size-3.5" />
                        <span>{t("Pair", "Spárovať", "Párosítás")}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {caps.edit && (
              <form onSubmit={handleManualPairSubmit} className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder={t(
                    "Or enter Friendly ID (e.g. 4F2A9B) or MAC (AA:BB:CC:DD:EE:FF)",
                    "Alebo zadajte Friendly ID (napr. 4F2A9B) či MAC adresu",
                    "Vagy adja meg a Friendly ID-t (pl. 4F2A9B) vagy MAC-címet"
                  )}
                  className="flex-1 min-w-56 h-9 px-3 rounded-md border border-gray-300 bg-white text-caption font-mono text-gray-900 focus:outline-none focus:border-entity-solid"
                  data-testid="manual-pair-input"
                />
                <button
                  type="submit"
                  disabled={pairingBusy || !manualCode.trim()}
                  className="h-9 px-3.5 rounded-md border border-entity-border bg-entity-subtle hover:bg-entity-muted text-caption font-semibold text-entity-text disabled:opacity-45 cursor-pointer"
                  data-testid="manual-pair-submit"
                >
                  {t("Pair manually", "Spárovať ručne", "Kézi párosítás")}
                </button>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Assigned Screen & 1:1 Live Preview */}
      <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex-1 min-w-60 space-y-1.5">
            <label className="block type-label text-gray-700">
              {t("Assigned Screen", "Priradená obrazovka", "Hozzárendelt képernyő")}
            </label>
            <CustomSelect
              value={device.screenId ?? ""}
              onChange={(val) => void handleAssignScreen(val)}
              options={screenOptions}
              disabled={!caps.edit || assigning}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {assignedScreen && (
              <button
                type="button"
                onClick={() => onOpenScreen(assignedScreen.id)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-entity-border bg-entity-subtle hover:bg-entity-muted text-caption font-semibold text-entity-text cursor-pointer"
                data-testid="device-edit-screen-button"
              >
                <ExternalLink className="size-3.5" />
                <span>{t("Edit screen", "Upraviť obrazovku", "Képernyő szerkesztése")}</span>
              </button>
            )}
            {caps.edit && (
              <button
                type="button"
                onClick={() => void handleQuickCreateScreen()}
                disabled={creatingScreen}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold shadow-2xs disabled:opacity-50 cursor-pointer"
                data-testid="device-new-screen-button"
              >
                {creatingScreen ? <LoaderCircle className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                <span>{t("New screen", "Nová obrazovka", "Új képernyő")}</span>
              </button>
            )}
          </div>
        </div>

        {assignedScreen ? (
          <TrmnlPreviewFrame
            modelKey={device.modelKey}
            config={normalizeTrmnlConfig(assignedScreen.layout, device.modelKey)}
            systemName={roomsData?.systemName || fallbackSystemTitle}
            deviceName={liveDeviceName || device.name}
            roomsData={roomsData}
            projectsData={projectsData}
            widgetData={widgetData}
            lang={liveLanguage ?? (device.config?.language === "sk" || device.config?.language === "hu" || device.config?.language === "en" ? device.config.language : lang)}
          />
        ) : (
          <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-6 text-center space-y-1">
            <p className="type-title text-gray-800">
              {t("No screen assigned yet", "Zatiaľ nie je priradená žiadna obrazovka", "Még nincs hozzárendelt képernyő")}
            </p>
            <p className="type-caption text-gray-500">
              {t(
                "Pick an existing screen above or create a new one. Multiple devices can share the same screen.",
                "Vyberte existujúcu obrazovku vyššie alebo vytvorte novú. Tú istú obrazovku môže zdieľať viacero zariadení.",
                "Válasszon egy meglévő képernyőt fent, vagy hozzon létre újat. Több eszköz is használhatja ugyanazt a képernyőt."
              )}
            </p>
          </div>
        )}
      </section>

      {/* Compact Hardware Profile */}
      <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-2xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="type-title text-gray-900">
              {t("TRMNL Hardware Profile", "Hardvérový profil TRMNL", "TRMNL hardverprofil")}
            </h2>
            <p className="type-caption text-gray-500 mt-0.5">
              {t(
                "Read-only model specifications for this display.",
                "Parametre modelu tohto displeja (len na čítanie).",
                "A kijelző csak olvasható modellspecifikációi."
              )}
            </p>
          </div>
          <span className="inline-flex items-center rounded-md border border-entity-border bg-entity-subtle px-2.5 py-1 text-caption font-semibold text-entity-text">
            {spec.modelName}
          </span>
        </div>

        <dl className="divide-y divide-gray-100">
          {specRows.map(({ icon: Icon, label, value }) => (
            <div key={label} className="py-2 flex items-start justify-between gap-4">
              <dt className="flex items-center gap-2 text-caption text-gray-500 shrink-0">
                <Icon className="size-4 text-gray-400" />
                <span>{label}</span>
              </dt>
              <dd className="text-caption font-medium text-gray-900 text-right">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
};
