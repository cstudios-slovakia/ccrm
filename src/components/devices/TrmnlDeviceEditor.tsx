import React from "react";
import { BatteryCharging, Layers, Monitor, Sparkles, Wifi } from "lucide-react";
import type { Language } from "../../utils/translations";
import type { DeviceModelSpec, ExternalDevice } from "../../utils/deviceCatalog";

export interface TrmnlDeviceEditorProps {
  device: ExternalDevice;
  spec: DeviceModelSpec;
  lang: Language;
}

export const TrmnlDeviceEditor: React.FC<TrmnlDeviceEditorProps> = ({ device, spec, lang }) => {
  const t = (en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);

  const specRows = [
    { icon: Monitor, label: t("Display", "Displej", "Kijelző"), value: spec.specs.display },
    { icon: Layers, label: t("Resolution", "Rozlíšenie", "Felbontás"), value: spec.specs.resolution },
    { icon: Sparkles, label: t("Grayscale", "Odtiene sivej", "Szürkeárnyalat"), value: spec.specs.grayscale },
    { icon: Wifi, label: t("Connectivity", "Pripojenie", "Kapcsolat"), value: spec.specs.connectivity },
    { icon: BatteryCharging, label: t("Power", "Napájanie", "Tápellátás"), value: spec.specs.power },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-testid="trmnl-device-editor">
      <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-2xs space-y-4">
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
            <div key={label} className="py-2.5 flex items-start justify-between gap-4">
              <dt className="flex items-center gap-2 text-caption text-gray-500 shrink-0">
                <Icon className="size-4 text-gray-400" />
                <span>{label}</span>
              </dt>
              <dd className="text-caption font-medium text-gray-900 text-right">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="rounded-lg border border-dashed border-entity-border bg-entity-subtle/40 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex size-8 items-center justify-center rounded-md bg-entity-muted text-entity-text">
            <Sparkles className="size-4" />
          </span>
          <div>
            <h2 className="type-title text-gray-900">
              {t("TRMNL Configuration (Phase 2)", "Konfigurácia TRMNL (2. fáza)", "TRMNL beállítások (2. fázis)")}
            </h2>
            <p className="type-caption text-gray-500">
              {device.name} · {spec.manufacturer} {spec.modelName}
            </p>
          </div>
        </div>
        <p className="type-body text-gray-700 leading-relaxed">
          {t(
            "Device pairing, refresh schedule, and CRM screen playlists for this TRMNL display will live here in the next phase.",
            "Párovanie zariadenia, interval obnovovania a priradenie CRM obrazoviek pre tento displej TRMNL pribudnú v ďalšej fáze.",
            "Az eszközpárosítás, a frissítési ütemezés és a CRM-képernyők hozzárendelése a következő fázisban kerül ide."
          )}
        </p>
      </section>
    </div>
  );
};
