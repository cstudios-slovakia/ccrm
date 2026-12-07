// "Sharing with other instances" block of the room editor (host side of shared rooms,
// docs/MEETING-ROOMS.md): the switch, the share URL, the key (shown once), the title switch and
// the partners that have connected. Local rooms only.
import React, { useMemo, useState } from "react";
import { Copy, KeyRound, LoaderCircle, TriangleAlert } from "lucide-react";
import { Switch } from "../ui/Switch";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { getStoredLanguage } from "../../utils/translations";
import { RoomsApiError, roomsApi } from "./roomsApi";
import { ROOM_INPUT_CLS, roomsErrorText, type RoomsT } from "./roomVisuals";
import type { Room, RoomShare } from "./types";

const toast = (msg: string, kind?: "error") => {
  const show = (window as unknown as { showToast?: (m: string, k?: string) => void }).showToast;
  if (show) show(msg, kind);
};

export const copyText = async (text: string, t: RoomsT) => {
  try {
    await navigator.clipboard.writeText(text);
    toast(t("Copied", "Skopírované", "Másolva"));
  } catch {
    toast(t("Could not copy. Select the text and copy it by hand.", "Kopírovanie sa nepodarilo. Označte text a skopírujte ho ručne.", "A másolás nem sikerült. Jelölje ki a szöveget, és másolja kézzel."), "error");
  }
};

export const RoomShareCard: React.FC<{
  room: Room;
  t: RoomsT;
  /** The room with its fresh `share`, so the list behind the drawer stays current. */
  onChange: (room: Room) => void;
}> = ({ room, t, onChange }) => {
  const [share, setShare] = useState<RoomShare | null>(room.share ?? null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmNode] = useConfirmDialog();
  const locale = useMemo(() => {
    const lang = getStoredLanguage();
    return lang === "sk" ? "sk-SK" : lang === "hu" ? "hu-HU" : "en-GB";
  }, []);

  if (!share) return null;

  const apply = (next: RoomShare, newKey: string | null) => {
    setShare(next);
    if (newKey) setKey(newKey);
    onChange({ ...room, share: next });
  };

  const run = async (fn: () => Promise<{ share: RoomShare; key: string | null }>) => {
    setBusy(true);
    try {
      const res = await fn();
      apply(res.share, res.key);
    } catch (err) {
      const e = err instanceof RoomsApiError ? err : null;
      toast(roomsErrorText(e?.code ?? "", t, e?.data), "error");
    } finally {
      setBusy(false);
    }
  };

  const generate = async () => {
    if (share.hasSecret) {
      const ok = await confirm({
        title: t("Generate a new key?", "Vygenerovať nový kľúč?", "Új kulcsot generál?"),
        message: t(
          "The old key stops working at once. Every partner that uses this room has to be given the new key, or it cannot reach the room until then.",
          "Starý kľúč okamžite prestane fungovať. Každý partner, ktorý túto zasadačku používa, musí dostať nový kľúč, inak sa k nej dovtedy nedostane.",
          "A régi kulcs azonnal érvényét veszti. Minden partnernek, aki használja ezt a tárgyalót, át kell adni az új kulcsot, addig nem éri el.",
        ),
        confirmLabel: t("Generate new key", "Vygenerovať nový kľúč", "Új kulcs generálása"),
        cancelLabel: t("Cancel", "Zrušiť", "Mégse"),
        danger: true,
      });
      if (!ok) return;
    }
    await run(async () => {
      const res = await roomsApi.shareGenerateKey(room.id);
      return { share: res.share, key: res.key };
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-md border border-gray-200/80 bg-gray-50 p-3" data-testid="room-share-card">
      <div className="flex flex-col gap-0.5">
        <span className="type-overline text-gray-500">{t("Sharing with other instances", "Zdieľanie s inými inštanciami", "Megosztás más példányokkal")}</span>
        <span className="type-meta font-normal text-gray-500">
          {t(
            "Another company in the same office can add this room and book it in the same schedule. This instance stays the owner and checks every booking.",
            "Iná firma v tej istej kancelárii si môže túto zasadačku pridať a rezervovať ju v tom istom rozvrhu. Táto inštancia zostáva majiteľom a kontroluje každú rezerváciu.",
            "Egy másik cég ugyanabban az irodában hozzáadhatja ezt a tárgyalót, és ugyanabban a beosztásban foglalhat. Ez a példány marad a tulajdonos, és minden foglalást ellenőriz.",
          )}
        </span>
      </div>

      <label className="flex items-center gap-2.5">
        <Switch
          checked={share.enabled}
          disabled={busy}
          onChange={(v) => void run(() => roomsApi.shareSave({ roomId: room.id, enabled: v }))}
          label={t("Share this room", "Zdieľať túto zasadačku", "A tárgyaló megosztása")}
          testId="room-share-enabled"
        />
        <span className="text-ui font-semibold text-gray-900">{t("Share this room", "Zdieľať túto zasadačku", "A tárgyaló megosztása")}</span>
        {busy && <LoaderCircle className="size-4 animate-spin text-gray-400" />}
      </label>

      {share.enabled && (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Share URL", "Zdieľacia adresa", "Megosztási cím")}</span>
            <div className="flex gap-2">
              <input className={`${ROOM_INPUT_CLS} font-mono text-caption`} readOnly value={share.url} onFocus={(e) => e.currentTarget.select()} data-testid="room-share-url" />
              <button
                type="button"
                onClick={() => void copyText(share.url, t)}
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300"
              >
                <Copy className="size-4" />
                {t("Copy", "Kopírovať", "Másolás")}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Key", "Kľúč", "Kulcs")}</span>
            {key ? (
              <div className="flex flex-col gap-2 rounded-md border border-amber-200 bg-amber-50 p-2.5" data-testid="room-share-key">
                <div className="flex gap-2">
                  <input className={`${ROOM_INPUT_CLS} font-mono text-caption`} readOnly value={key} onFocus={(e) => e.currentTarget.select()} />
                  <button
                    type="button"
                    onClick={() => void copyText(key, t)}
                    className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300"
                  >
                    <Copy className="size-4" />
                    {t("Copy", "Kopírovať", "Másolás")}
                  </button>
                </div>
                <span className="flex items-start gap-2 text-caption text-amber-800">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  {t(
                    "This key is shown only now. Copy it and hand it to the partner together with the URL. If it is lost, generate a new one; the old key then stops working.",
                    "Tento kľúč sa zobrazí iba teraz. Skopírujte ho a odovzdajte partnerovi spolu s adresou. Ak sa stratí, vygenerujte nový; starý prestane fungovať.",
                    "Ez a kulcs csak most látható. Másolja ki, és a címmel együtt adja át a partnernek. Ha elveszik, generáljon újat; a régi ekkor érvényét veszti.",
                  )}
                </span>
              </div>
            ) : (
              <span className="type-meta font-normal text-gray-500">
                {share.hasSecret
                  ? t("The key is stored in a form that cannot be read back. It was shown once when it was made.", "Kľúč je uložený v tvare, ktorý sa nedá prečítať späť. Zobrazil sa raz pri vytvorení.", "A kulcs olyan formában van tárolva, amely nem olvasható vissza. Létrehozáskor egyszer látható volt.")
                  : t("No key yet.", "Zatiaľ bez kľúča.", "Még nincs kulcs.")}
              </span>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void generate()}
              className="inline-flex h-9 w-fit items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-ui font-semibold text-gray-700 shadow-xs hover:border-gray-300 disabled:opacity-50"
              data-testid="room-share-generate"
            >
              <KeyRound className="size-4" />
              {t("Generate new key", "Vygenerovať nový kľúč", "Új kulcs generálása")}
            </button>
          </div>

          <label className="flex items-start gap-2.5">
            <Switch
              checked={share.showTitles}
              disabled={busy}
              onChange={(v) => void run(() => roomsApi.shareSave({ roomId: room.id, showTitles: v }))}
              label={t("Show meeting names to partners", "Zobrazovať partnerom názvy porád", "Megbeszélések nevének mutatása a partnereknek")}
              className="mt-0.5"
            />
            <span className="text-ui">
              <b className="text-gray-900">{t("Show meeting names to partners", "Zobrazovať partnerom názvy porád", "Megbeszélések nevének mutatása a partnereknek")}</b>
              <span className="type-meta block font-normal text-gray-500">
                {t(
                  "Off: partners see only “Booked” and the company. Their own bookings always show in full.",
                  "Vypnuté: partneri vidia iba „Obsadené“ a firmu. Svoje vlastné rezervácie vidia vždy celé.",
                  "Kikapcsolva: a partnerek csak a „Foglalt” szöveget és a céget látják. Saját foglalásaikat mindig teljesen látják.",
                )}
              </span>
            </span>
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="type-label text-gray-700">{t("Connected partners", "Pripojení partneri", "Csatlakozott partnerek")}</span>
            {share.partners.length === 0 ? (
              <span className="type-meta font-normal text-gray-500">{t("No partner has connected yet.", "Zatiaľ sa nepripojil žiadny partner.", "Még egy partner sem csatlakozott.")}</span>
            ) : (
              <ul className="flex flex-col divide-y divide-gray-200 rounded-md border border-gray-200 bg-white">
                {share.partners.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="truncate text-ui font-semibold text-gray-900">{p.name}</span>
                    <span className="type-meta shrink-0 font-normal tabular-nums text-gray-500">
                      {p.lastSeenAt
                        ? t("Last contact", "Posledný kontakt", "Utolsó kapcsolat") + " " + new Date(p.lastSeenAt).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })
                        : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {confirmNode}
    </div>
  );
};
