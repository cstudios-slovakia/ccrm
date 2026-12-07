import React, { useState } from "react";
import { CustomSelect } from "../ui/CustomSelect";
import type { Language } from "../../utils/translations";

// Named preset deadline times offered in the gate quick-add picker, mirroring the
// task dashboard's Add-task drawer. A "Custom" option reveals a free time input so
// any specific time can be entered instead of the fixed presets.
export const GATE_DEADLINE_TIME_PRESETS = [
    "09:00",
    "10:00",
    "12:00",
    "14:00",
    "16:00",
    "17:00",
    "19:00",
];

// Deadline-time picker for the phase-gate quick-add form. Offers the named presets
// plus a "Custom" option that reveals a native time input. Defined at module scope
// (stable identity) so its internal state survives parent re-renders and the custom
// <input> keeps focus while typing.
export const InlineDeadlineTimePicker: React.FC<{
    value: string;
    onChange: (val: string) => void;
    systemLanguage: Language;
}> = ({ value, onChange, systemLanguage }) => {
    const currentValue = value || "";
    const isPreset = GATE_DEADLINE_TIME_PRESETS.includes(currentValue);
    // Custom mode is active when the value isn't a named preset (e.g. a legacy 23:59
    // or a hand-typed time) or once the user explicitly opens the custom input.
    const [customOpen, setCustomOpen] = useState(
        !isPreset && currentValue !== "",
    );
    const showCustom = customOpen || (!isPreset && currentValue !== "");

    const presetLabel = (p: string) => {
        switch (p) {
            case "09:00":
                return systemLanguage === "sk"
                    ? "Skoro ráno (9:00)"
                    : systemLanguage === "hu"
                      ? "Kora reggel (9:00)"
                      : "Early morning (9:00)";
            case "10:00":
                return systemLanguage === "sk"
                    ? "Ráno (10:00)"
                    : systemLanguage === "hu"
                      ? "Reggel (10:00)"
                      : "Morning (10:00)";
            case "12:00":
                return systemLanguage === "sk"
                    ? "Poludnie (12:00)"
                    : systemLanguage === "hu"
                      ? "Dél (12:00)"
                      : "Noon (12:00)";
            case "14:00":
                return systemLanguage === "sk"
                    ? "Skoré popoludnie (14:00)"
                    : systemLanguage === "hu"
                      ? "Kora délután (14:00)"
                      : "Early afternoon (14:00)";
            case "16:00":
                return systemLanguage === "sk"
                    ? "Popoludnie (16:00)"
                    : systemLanguage === "hu"
                      ? "Délután (16:00)"
                      : "Afternoon (16:00)";
            case "17:00":
                return systemLanguage === "sk"
                    ? "Koniec pracovného dňa (17:00)"
                    : systemLanguage === "hu"
                      ? "Munkanap vége (17:00)"
                      : "End of workday (17:00)";
            case "19:00":
                return systemLanguage === "sk"
                    ? "Večer (19:00)"
                    : systemLanguage === "hu"
                      ? "Este (19:00)"
                      : "Evening (19:00)";
            default:
                return p;
        }
    };

    return (
        <div className="space-y-1.5">
            <CustomSelect
                value={showCustom ? "custom" : currentValue}
                onChange={(v) => {
                    if (v === "custom") {
                        setCustomOpen(true);
                        if (!GATE_DEADLINE_TIME_PRESETS.includes(currentValue))
                            onChange("12:00");
                    } else {
                        setCustomOpen(false);
                        onChange(v);
                    }
                }}
                options={[
                    ...GATE_DEADLINE_TIME_PRESETS.map((p) => ({
                        value: p,
                        label: presetLabel(p),
                    })),
                    {
                        value: "custom",
                        label:
                            systemLanguage === "sk"
                                ? "Vlastný čas…"
                                : systemLanguage === "hu"
                                  ? "Egyéni időpont…"
                                  : "Custom…",
                    },
                ]}
            />
            {showCustom && (
                <input
                    type="time"
                    value={currentValue}
                    onChange={(e) => onChange(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none font-bold text-micro"
                />
            )}
        </div>
    );
};
