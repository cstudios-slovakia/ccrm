import React, { useEffect, useState } from "react";
import { ArrowLeft, Cpu, Globe, LoaderCircle, MapPin, Monitor, Save, Trash2 } from "lucide-react";
import type { Language } from "../../utils/translations";
import {
  getDeviceModel,
  type DeviceCategoryTab,
  type DeviceCaps,
  type ExternalDevice,
  type PendingDevicePairing,
} from "../../utils/deviceCatalog";
import type { DeviceScreen } from "../../utils/trmnlLayout";
import { CustomSelect, type DropdownOption } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { TrmnlDeviceEditor } from "./TrmnlDeviceEditor";

function readDeviceLanguage(dev: ExternalDevice | null | undefined): Language {
  const raw = dev?.config?.language;
  return raw === "sk" || raw === "hu" || raw === "en" ? raw : "en";
}

const DEVICE_LANGUAGE_OPTIONS: DropdownOption[] = [
  { value: "en", label: "English (EN)" },
  { value: "sk", label: "Slovenčina (SK)" },
  { value: "hu", label: "Magyar (HU)" },
];

export interface DeviceEditViewProps {
  deviceId: string;
  initialDevice?: ExternalDevice | null;
  screens: DeviceScreen[];
  pendingPairings: PendingDevicePairing[];
  caps: DeviceCaps;
  lang: Language;
  onBack: (category: DeviceCategoryTab) => void;
  onUpdated: (device: ExternalDevice) => void;
  onDeleted: (id: string, category: DeviceCategoryTab) => void;
  onPairingsChanged: (pairings: PendingDevicePairing[]) => void;
  onRefreshPairings: () => Promise<void>;
  onScreenCreated: (screen: DeviceScreen) => void;
  onOpenScreen: (screenId: string) => void;
  onRequest: <T>(method: "GET" | "POST", url: string, body?: unknown) => Promise<T>;
  errorText: (code: string) => string;
}

export const DeviceEditView: React.FC<DeviceEditViewProps> = ({
  deviceId,
  initialDevice,
  screens,
  pendingPairings,
  caps,
  lang,
  onBack,
  onUpdated,
  onDeleted,
  onPairingsChanged,
  onRefreshPairings,
  onScreenCreated,
  onOpenScreen,
  onRequest,
  errorText,
}) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);
  const [confirm, confirmDialog] = useConfirmDialog();

  const [device, setDevice] = useState<ExternalDevice | null>(initialDevice ?? null);
  const [loading, setLoading] = useState(!initialDevice);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState(initialDevice?.name ?? "");
  const [location, setLocation] = useState(initialDevice?.location ?? "");
  const [notes, setNotes] = useState(initialDevice?.notes ?? "");
  const [deviceLanguage, setDeviceLanguage] = useState<Language>(() => readDeviceLanguage(initialDevice));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (initialDevice && initialDevice.id === deviceId) {
      setDevice(initialDevice);
      setName(initialDevice.name);
      setLocation(initialDevice.location ?? "");
      setNotes(initialDevice.notes ?? "");
      setDeviceLanguage(readDeviceLanguage(initialDevice));
      setLoading(false);
      setLoadError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setLoadError(null);
    onRequest<{ device: ExternalDevice }>("GET", `api/devices.php?action=get&id=${encodeURIComponent(deviceId)}`)
      .then((res) => {
        if (!alive) return;
        setDevice(res.device);
        setName(res.device.name);
        setLocation(res.device.location ?? "");
        setNotes(res.device.notes ?? "");
        setDeviceLanguage(readDeviceLanguage(res.device));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLoadError(errorText(err instanceof Error ? err.message : "error"));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [deviceId, initialDevice]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-gray-500">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  }

  if (loadError || !device) {
    return (
      <div className="p-6 space-y-4">
        <button
          type="button"
          onClick={() => onBack("displays")}
          className="inline-flex items-center gap-1.5 text-caption font-medium text-entity-text hover:underline cursor-pointer"
        >
          <ArrowLeft className="size-4" />
          <span>{t("Back to External Devices", "Späť na Externé zariadenia", "Vissza a külső eszközökhöz")}</span>
        </button>
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-5 text-caption text-rose-700">
          {loadError || errorText("not_found")}
        </div>
      </div>
    );
  }

  const spec = getDeviceModel(device.modelKey);
  const dirty =
    name.trim() !== device.name ||
    location.trim() !== (device.location ?? "") ||
    notes.trim() !== (device.notes ?? "") ||
    deviceLanguage !== readDeviceLanguage(device);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!caps.edit || saving) return;
    if (!name.trim()) {
      setFormError(errorText("name_required"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await onRequest<{ device: ExternalDevice }>("POST", "api/devices.php", {
        action: "update",
        id: device.id,
        name: name.trim(),
        location: location.trim() || null,
        notes: notes.trim() || null,
        config: { ...(device.config ?? {}), language: deviceLanguage },
      });
      setDevice(res.device);
      setName(res.device.name);
      setLocation(res.device.location ?? "");
      setNotes(res.device.notes ?? "");
      setDeviceLanguage(readDeviceLanguage(res.device));
      onUpdated(res.device);
      (window as any).showToast?.(t("Device saved", "Zariadenie uložené", "Eszköz mentve"));
    } catch (err: unknown) {
      setFormError(errorText(err instanceof Error ? err.message : "error"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!caps.delete || deleting) return;
    const ok = await confirm({
      title: t("Delete device?", "Odstrániť zariadenie?", "Törli az eszközt?"),
      message: t(
        `Remove "${device.name}" (${device.modelName})? It will be kept in the recycle bin for 30 days.`,
        `Odstrániť „${device.name}“ (${device.modelName})? Zariadenie zostane v koši 30 dní.`,
        `Eltávolítja a(z) „${device.name}” (${device.modelName}) eszközt? 30 napig a lomtárban marad.`
      ),
      confirmLabel: t("Delete", "Odstrániť", "Törlés"),
      cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await onRequest("POST", "api/devices.php", { action: "delete", id: device.id });
      (window as any).showToast?.(t("Device deleted", "Zariadenie odstránené", "Eszköz törölve"));
      onDeleted(device.id, device.category);
    } catch (err: unknown) {
      setFormError(errorText(err instanceof Error ? err.message : "error"));
      setDeleting(false);
    }
  };

  const typeLabel =
    device.deviceType === "display"
      ? t("Display", "Displej", "Kijelző")
      : device.deviceType === "sensor"
        ? t("Sensor", "Senzor", "Érzékelő")
        : t("Other", "Iné", "Egyéb");

  const statusLabel =
    device.status === "configured"
      ? t("Configured", "Nakonfigurované", "Beállítva")
      : t("Not configured", "Nenakonfigurované", "Nincs beállítva");

  return (
    <div className="p-4 sm:p-6 space-y-5" data-testid="device-edit-view">
      {confirmDialog}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onBack(device.category)}
          className="inline-flex items-center gap-1.5 text-caption font-semibold text-entity-text hover:underline cursor-pointer"
          data-testid="device-back-button"
        >
          <ArrowLeft className="size-4" />
          <span>{t("External Devices", "Externé zariadenia", "Külső eszközök")}</span>
        </button>

        {caps.delete && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={deleting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-rose-200 bg-white hover:bg-rose-50 text-caption font-semibold text-rose-700 transition-colors disabled:opacity-50 cursor-pointer"
            data-testid="device-delete-button"
          >
            <Trash2 className="size-3.5" />
            <span>{t("Delete device", "Odstrániť zariadenie", "Eszköz törlése")}</span>
          </button>
        )}
      </div>

      <form onSubmit={handleSave} className="rounded-lg border border-gray-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-gray-100">
          <div className="flex items-center gap-3 min-w-0">
            <div className="size-10 rounded-lg bg-entity-subtle border border-entity-border text-entity-text flex items-center justify-center shrink-0">
              {device.deviceType === "display" ? <Monitor className="size-5" /> : <Cpu className="size-5" />}
            </div>
            <div className="min-w-0">
              <h1 className="type-heading text-gray-900 truncate">{device.name}</h1>
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-micro font-semibold text-gray-700">
                  {device.manufacturer} · {device.modelName}
                </span>
                <span className="inline-flex items-center rounded-md bg-entity-subtle px-2 py-0.5 text-micro font-semibold text-entity-text">
                  {typeLabel}
                </span>
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-micro font-medium ${
                    device.status === "configured"
                      ? "bg-entity-subtle border-entity-border text-entity-text"
                      : "bg-amber-50 border-amber-200 text-amber-800"
                  }`}
                >
                  {statusLabel}
                </span>
                <span className="text-micro text-gray-400 font-mono">{device.id}</span>
              </div>
            </div>
          </div>

          {caps.edit && (
            <button
              type="submit"
              disabled={!dirty || saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-entity-solid hover:bg-entity-solid-hover text-white text-caption font-semibold shadow-2xs transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              data-testid="device-save-button"
            >
              {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
              <span>{t("Save changes", "Uložiť zmeny", "Változások mentése")}</span>
            </button>
          )}
        </div>

        {formError && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-caption text-rose-700">
            {formError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block type-label text-gray-700">
              {t("Device name", "Názov zariadenia", "Eszköz neve")}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!caps.edit}
              maxLength={160}
              required
              className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50 disabled:text-gray-500"
              data-testid="device-name-input"
            />
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 type-label text-gray-700">
              <MapPin className="size-3.5 text-gray-400" />
              <span>{t("Location (optional)", "Umiestnenie (voliteľné)", "Helyszín (opcionális)")}</span>
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              disabled={!caps.edit}
              maxLength={160}
              placeholder={t("e.g. Reception desk", "napr. Recepcia", "pl. Recepció")}
              className="w-full h-9 px-3 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50 disabled:text-gray-500"
              data-testid="device-location-input"
            />
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 type-label text-gray-700">
              <Globe className="size-3.5 text-gray-400" />
              <span>{t("Display language", "Jazyk displeja", "Kijelző nyelve")}</span>
            </label>
            <CustomSelect
              value={deviceLanguage}
              options={DEVICE_LANGUAGE_OPTIONS}
              onChange={(val) => {
                if (val === "en" || val === "sk" || val === "hu") setDeviceLanguage(val);
              }}
              disabled={!caps.edit}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block type-label text-gray-700">
            {t("Notes (optional)", "Poznámky (voliteľné)", "Megjegyzések (opcionális)")}
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={!caps.edit}
            rows={2}
            placeholder={t("Optional setup or placement notes...", "Voliteľné poznámky k zariadeniu...", "Opcionális jegyzetek az eszközről...")}
            className="w-full px-3 py-2 rounded-md border border-gray-300 bg-white text-ui text-gray-900 focus:outline-none focus:border-entity-solid focus:ring-2 focus:ring-entity-ring disabled:bg-gray-50 disabled:text-gray-500"
            data-testid="device-notes-input"
          />
        </div>
      </form>

      {/* ponytail: inline editor switch; extract registry when a 2nd device family arrives */}
      {spec?.editorKey === "trmnl" && spec ? (
        <TrmnlDeviceEditor
          device={device}
          liveDeviceName={name.trim() || device.name}
          liveLanguage={deviceLanguage}
          spec={spec}
          screens={screens}
          pendingPairings={pendingPairings}
          caps={caps}
          lang={lang}
          onUpdated={(updated) => {
            setDevice(updated);
            onUpdated(updated);
          }}
          onPairingsChanged={onPairingsChanged}
          onRefreshPairings={onRefreshPairings}
          onScreenCreated={onScreenCreated}
          onOpenScreen={onOpenScreen}
          onRequest={onRequest}
          errorText={errorText}
        />
      ) : (
        <section className="rounded-lg border border-gray-200 bg-white p-5 text-caption text-gray-500">
          {t(
            "No device-specific configuration panel is available for this model yet.",
            "Pre tento model zatiaľ nie je dostupný špecifický panel konfigurácie.",
            "Ehhez a modellhez még nem érhető el egyedi beállítási panel."
          )}
        </section>
      )}
    </div>
  );
};
