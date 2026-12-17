import React, { useEffect, useMemo, useState } from "react";
import { BatteryCharging, ExternalLink, Layers, LoaderCircle, Monitor, Plus, Sparkles, Wifi } from "lucide-react";
import type { Language } from "../../utils/translations";
import { useSystemTitle } from "../../utils/brand";
import type { DeviceCaps, DeviceModelSpec, ExternalDevice } from "../../utils/deviceCatalog";
import { normalizeTrmnlConfig, type DeviceScreen } from "../../utils/trmnlLayout";
import type { TrmnlRoomsTodayData } from "../../utils/trmnlRenderer";
import { CustomSelect, type DropdownOption } from "../ui/CustomSelect";
import { TrmnlPreviewFrame } from "./TrmnlScreenEditor";

export interface TrmnlDeviceEditorProps {
  device: ExternalDevice;
  liveDeviceName?: string;
  spec: DeviceModelSpec;
  screens: DeviceScreen[];
  caps: DeviceCaps;
  lang: Language;
  onUpdated: (device: ExternalDevice) => void;
  onScreenCreated: (screen: DeviceScreen) => void;
  onOpenScreen: (screenId: string) => void;
  onRequest: <T>(method: "GET" | "POST", url: string, body?: unknown) => Promise<T>;
  errorText: (code: string) => string;
}

export const TrmnlDeviceEditor: React.FC<TrmnlDeviceEditorProps> = ({
  device,
  liveDeviceName,
  spec,
  screens,
  caps,
  lang,
  onUpdated,
  onScreenCreated,
  onOpenScreen,
  onRequest,
  errorText,
}) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const fallbackSystemTitle = useSystemTitle();

  const [roomsData, setRoomsData] = useState<TrmnlRoomsTodayData | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [creatingScreen, setCreatingScreen] = useState(false);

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

  const specRows = [
    { icon: Monitor, label: t("Display", "Displej", "Kijelző"), value: spec.specs.display },
    { icon: Layers, label: t("Resolution", "Rozlíšenie", "Felbontás"), value: spec.specs.resolution },
    { icon: Sparkles, label: t("Grayscale", "Odtiene sivej", "Szürkeárnyalat"), value: spec.specs.grayscale },
    { icon: Wifi, label: t("Connectivity", "Pripojenie", "Kapcsolat"), value: spec.specs.connectivity },
    { icon: BatteryCharging, label: t("Power", "Napájanie", "Tápellátás"), value: spec.specs.power },
  ];

  return (
    <div className="space-y-5" data-testid="trmnl-device-editor">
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
            lang={lang}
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
