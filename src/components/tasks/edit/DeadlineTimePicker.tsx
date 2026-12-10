import React, { useState } from "react";
import { CustomSelect } from "../../ui/CustomSelect";
import type { Translate } from "../../../utils/taskLabels";

// Named preset deadline times offered in the picker. "End of day (23:59)" was removed
// in favour of a "Custom" option that lets the user type any specific time.
// Kept in step with GATE_DEADLINE_TIME_PRESETS in LeadsDatagrid so the task drawer
// and the pipeline-gate quick-add offer the same choices.
const DEADLINE_TIME_PRESETS = ["09:00", "10:00", "12:00", "14:00", "16:00", "17:00", "19:00"];

// Deadline-time picker shared by the Add and Edit task drawers. Offers the named
// presets plus a "Custom" option that reveals a free time input. Defined at module
// scope (stable identity) so its internal state survives parent re-renders and the
// custom <input> keeps focus while typing.
export const DeadlineTimePicker: React.FC<{
    value: string;
    onChange: (val: string) => void;
    t: Translate;
    disabled?: boolean;
}> = ({ value, onChange, t, disabled = false }) => {
    const currentValue = value || "";
    // Tasks stored before deadline times existed (and the demo seed) have no time at
    // all. That empty value matches no <option>, and React then silently marks the
    // FIRST option as selected — the picker showed "Morning (10:00)" while the task
    // still had no time, so re-picking 10:00 fired no change event and the card kept
    // rendering the 23:59 fallback. An explicit placeholder option keeps the empty
    // state addressable so any real choice registers as a change.
    const isUnset = currentValue === "";
    const isPreset = DEADLINE_TIME_PRESETS.includes(currentValue);
    // Custom mode is active when the value isn't a named preset (e.g. a legacy 23:59
    // or a hand-typed time) or once the user explicitly opens the custom input.
    const [customOpen, setCustomOpen] = useState(!isPreset && !isUnset);
    const showCustom = customOpen || (!isPreset && !isUnset);

    const presetLabel = (p: string) => {
        switch (p) {
            case "09:00":
                return t("Early morning (9:00)", "Skoro ráno (9:00)", "Kora reggel (9:00)");
            case "10:00":
                return t("Morning (10:00)", "Ráno (10:00)", "Reggel (10:00)");
            case "12:00":
                return t("Noon (12:00)", "Poludnie (12:00)", "Dél (12:00)");
            case "14:00":
                return t("Early afternoon (14:00)", "Skoré popoludnie (14:00)", "Kora délután (14:00)");
            case "16:00":
                return t("Afternoon (16:00)", "Popoludnie (16:00)", "Délután (16:00)");
            case "17:00":
                return t("End of workday (17:00)", "Koniec pracovného dňa (17:00)", "Munkanap vége (17:00)");
            case "19:00":
                return t("Evening (19:00)", "Večer (19:00)", "Este (19:00)");
            default:
                return p;
        }
    };

    return (
        <div className="space-y-1.5">
            <CustomSelect
                value={showCustom ? "custom" : currentValue}
                disabled={disabled}
                onChange={(v) => {
                    if (v === "custom") {
                        setCustomOpen(true);
                        if (!currentValue) onChange("12:00");
                    } else {
                        setCustomOpen(false);
                        onChange(v);
                    }
                }}
                options={[
                    ...(isUnset && !showCustom
                        ? [
                              {
                                  value: "",
                                  label: t(
                                      "Not set — end of day (23:59)",
                                      "Nenastavené — koniec dňa (23:59)",
                                      "Nincs megadva — nap vége (23:59)",
                                  ),
                              },
                          ]
                        : []),
                    ...DEADLINE_TIME_PRESETS.map((p) => ({ value: p, label: presetLabel(p) })),
                    { value: "custom", label: t("Custom…", "Vlastný čas…", "Egyéni időpont…") },
                ]}
            />
            {showCustom && (
                <input
                    type="time"
                    value={currentValue}
                    disabled={disabled}
                    onChange={(e) => onChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-gray-200 focus:border-entity-solid focus:outline-none bg-white font-semibold disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500"
                />
            )}
        </div>
    );
};
