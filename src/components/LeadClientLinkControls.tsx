import { useState } from "react";
import { RefreshCw, Unlink } from "lucide-react";
import { CustomSelect } from "./ui/CustomSelect";

/** A client record the lead can be linked to: one entry per client profile, chosen by id. */
export interface LinkableClient {
    id: string;
    name: string;
    city: string;
}

type T3 = (en: string, sk: string, hu: string) => string;

/** Options for a client picker. The value is the client record's id, never its name. */
export const linkableClientOptions = (clients: LinkableClient[], t: T3, excludeId?: string | null) =>
    clients
        .filter((c) => c.id !== excludeId)
        .map((c) => ({
            value: c.id,
            label: `${c.name} (${c.city || t("No City", "Bez mesta", "Nincs város")})`,
        }));

/**
 * "Change client" and "Unlink" on the lead page's client card. Changing re-points the
 * lead's `clientId`; unlinking clears it and marks the lead as deliberately unlinked so the
 * same-name fallback (utils/leadClient.ts) does not link it again.
 */
export function LeadClientLinkControls({
    clients,
    currentClientId,
    onChange,
    onUnlink,
    t,
}: {
    clients: LinkableClient[];
    currentClientId?: string | null;
    onChange: (clientId: string) => void;
    onUnlink: () => void;
    t: T3;
}) {
    const [changing, setChanging] = useState(false);
    const options = linkableClientOptions(clients, t, currentClientId);

    return (
        <div className="space-y-2">
            {changing && (
                <CustomSelect
                    searchable
                    size="sm"
                    value=""
                    onChange={(id) => {
                        if (!id) return;
                        setChanging(false);
                        onChange(id);
                    }}
                    placeholder={t(
                        "-- Choose another client --",
                        "-- Vyberte iného klienta --",
                        "-- Válasszon másik ügyfelet --",
                    )}
                    options={options}
                />
            )}
            <div className="flex flex-wrap items-center gap-2">
                {options.length > 0 && (
                    <button
                        type="button"
                        onClick={() => setChanging((v) => !v)}
                        className="px-3 py-1.5 rounded-md border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 type-overline transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                        <RefreshCw className="h-3.5 w-3.5" />
                        {changing
                            ? t("Cancel", "Zrušiť", "Mégse")
                            : t("Change client", "Zmeniť klienta", "Ügyfél módosítása")}
                    </button>
                )}
                <button
                    type="button"
                    onClick={() => {
                        if (
                            !window.confirm(
                                t(
                                    "Unlink this lead from its client? The lead and the client are both kept.",
                                    "Zrušiť prepojenie leadu s klientom? Lead aj klient zostanú zachovaní.",
                                    "Megszünteti a lead kapcsolatát az ügyféllel? A lead és az ügyfél is megmarad.",
                                ),
                            )
                        ) {
                            return;
                        }
                        setChanging(false);
                        onUnlink();
                    }}
                    className="px-3 py-1.5 rounded-md border border-gray-200 bg-white text-gray-600 hover:text-rose-600 hover:bg-rose-50 type-overline transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                    <Unlink className="h-3.5 w-3.5" />
                    {t("Unlink", "Zrušiť prepojenie", "Kapcsolat megszüntetése")}
                </button>
            </div>
        </div>
    );
}
