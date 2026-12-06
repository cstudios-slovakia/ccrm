import React, { useState } from "react";
import { AppWindow, Bell, Loader2, MonitorSmartphone } from "lucide-react";
import { PRODUCT_NAME } from "../../utils/brand";
import { playNotificationChime, type PushUserIdentity } from "../../utils/browserNotifications";
import type { PushTestOutcome } from "../../utils/notificationDevice";
import { Switch } from "../ui/Switch";
import { useBrowserPush } from "./useBrowserPush";

type Tr = (en: string, sk: string, hu: string) => string;

const testBtn =
  "px-2.5 py-1 rounded-md border border-gray-200 bg-white text-micro font-bold text-gray-700 shadow-2xs hover:bg-gray-100 active:scale-95 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100";

function Row({
  icon,
  title,
  desc,
  children,
  note,
  testId,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  children: React.ReactNode;
  note?: React.ReactNode;
  testId: string;
}) {
  return (
    <div className="p-3.5 space-y-2" data-testid={testId}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-entity-text shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-ui font-semibold text-gray-900">{title}</div>
          <p className="text-micro text-gray-500 leading-relaxed">{desc}</p>
        </div>
        <div className="shrink-0 flex items-center gap-2">{children}</div>
      </div>
      {note}
    </div>
  );
}

/**
 * The two per-browser notification switches, kept apart because they are different things:
 * in-app alerts (toast + chime while the app is open) and browser notifications (Web Push,
 * shown by the operating system). Each has its own test that exercises only that channel.
 */
export function DeviceNotificationSettings({ user, t }: { user?: PushUserIdentity | null; t: Tr }) {
  const { status, busy, inApp, setInAppEnabled, setPushEnabled, sendPushTest } = useBrowserPush(user);
  const [outcome, setOutcome] = useState<PushTestOutcome | null>(null);

  const testInApp = () => {
    playNotificationChime();
    (window as any).showToast?.(
      t("Test: this is how a new notification appears in the app.", "Test: takto sa v aplikácii zobrazí nové upozornenie.", "Teszt: így jelenik meg egy új értesítés az alkalmazásban."),
      "info"
    );
  };

  const testPush = async () => {
    setOutcome(null);
    setOutcome(await sendPushTest());
  };

  const togglePush = async (on: boolean) => {
    setOutcome(null);
    await setPushEnabled(on);
  };

  const pushNote =
    status === "blocked" ? (
      <p className="text-micro text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-2.5 py-1.5" role="status">
        {t(
          "Blocked by the browser. Allow notifications in the site settings (the lock icon in the address bar), then switch this on.",
          "Prehliadač ich blokuje. Povoľte upozornenia v nastaveniach stránky (ikona zámku v paneli adries) a potom ich tu zapnite.",
          "A böngésző letiltotta. Engedélyezze az értesítéseket az oldal beállításaiban (lakat ikon a címsorban), majd kapcsolja be itt."
        )}
      </p>
    ) : status === "unsupported" ? (
      <p className="text-micro text-gray-500" role="status">
        {t("This browser does not support push notifications.", "Tento prehliadač nepodporuje push upozornenia.", "Ez a böngésző nem támogatja a push értesítéseket.")}
      </p>
    ) : outcome === "delivered" ? (
      <p className="text-micro text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5" role="status" data-testid="push-test-delivered">
        {t(
          "Sent to this browser. If no system notification appeared, the operating system is hiding it: on Windows check Settings › System › Notifications (allow your browser, turn off Do not disturb); on macOS, System Settings › Notifications.",
          "Odoslané do tohto prehliadača. Ak sa systémové upozornenie nezobrazilo, skrýva ho operačný systém: vo Windows skontrolujte Nastavenia › Systém › Oznámenia (povoľte prehliadač, vypnite Nerušiť); v macOS Systémové nastavenia › Hlásenia.",
          "Elküldve ebbe a böngészőbe. Ha nem jelent meg rendszerértesítés, az operációs rendszer rejti el: Windowson nézze meg a Gépház › Rendszer › Értesítések részt (engedélyezze a böngészőt, kapcsolja ki a Ne zavarjanak módot); macOS-en a Rendszerbeállítások › Értesítések részt."
        )}
      </p>
    ) : outcome === "no-device" ? (
      <p className="text-micro text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5" role="status">
        {t("This browser is not registered for notifications yet. Switch them off and on again.", "Tento prehliadač ešte nie je zaregistrovaný na upozornenia. Vypnite ich a znova zapnite.", "Ez a böngésző még nincs regisztrálva az értesítésekre. Kapcsolja ki, majd újra be.")}
      </p>
    ) : outcome === "failed" ? (
      <p className="text-micro text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-2.5 py-1.5" role="status">
        {t("The test notification could not be sent. Try again later.", "Testovacie upozornenie sa nepodarilo odoslať. Skúste to neskôr.", "A tesztértesítést nem sikerült elküldeni. Próbálja újra később.")}
      </p>
    ) : null;

  return (
    <div className="space-y-2" data-testid="device-notification-settings">
      <div className="type-overline text-gray-600 flex items-center gap-1.5">
        <Bell className="h-3.5 w-3.5 text-entity-text" />
        {t("Notifications in this browser", "Upozornenia v tomto prehliadači", "Értesítések ebben a böngészőben")}
      </div>
      <div className="bg-white border border-gray-200/80 rounded-lg divide-y divide-gray-100">
        <Row
          testId="inapp-alerts-row"
          icon={<AppWindow className="h-4 w-4" />}
          title={t("In-app alerts", "Upozornenia v aplikácii", "Alkalmazáson belüli jelzések")}
          desc={t(
            `A pop-up and a sound when a new notification arrives while ${PRODUCT_NAME} is open.`,
            `Vyskakovacie okno a zvuk, keď príde nové upozornenie a ${PRODUCT_NAME} je otvorený.`,
            `Felugró üzenet és hang, ha új értesítés érkezik, miközben a ${PRODUCT_NAME} nyitva van.`
          )}
        >
          <button type="button" className={testBtn} onClick={testInApp} disabled={!inApp}>
            {t("Test", "Test", "Teszt")}
          </button>
          <Switch
            checked={inApp}
            onChange={setInAppEnabled}
            label={t("In-app alerts", "Upozornenia v aplikácii", "Alkalmazáson belüli jelzések")}
            testId="inapp-alerts-switch"
          />
        </Row>
        <Row
          testId="browser-push-row"
          icon={<MonitorSmartphone className="h-4 w-4" />}
          title={t("Browser notifications", "Upozornenia prehliadača", "Böngészőértesítések")}
          desc={t(
            `System notifications from this browser, also when ${PRODUCT_NAME} is in the background or closed.`,
            `Systémové upozornenia z tohto prehliadača, aj keď je ${PRODUCT_NAME} na pozadí alebo zatvorený.`,
            `Rendszerértesítések ebből a böngészőből, akkor is, ha a ${PRODUCT_NAME} a háttérben van vagy be van zárva.`
          )}
          note={pushNote}
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" aria-hidden />}
          <button type="button" className={testBtn} onClick={() => void testPush()} disabled={status !== "on" || busy}>
            {t("Test", "Test", "Teszt")}
          </button>
          <Switch
            checked={status === "on"}
            onChange={(on) => void togglePush(on)}
            disabled={busy || status === "blocked" || status === "unsupported"}
            label={t("Browser notifications", "Upozornenia prehliadača", "Böngészőértesítések")}
            testId="browser-push-switch"
          />
        </Row>
      </div>
    </div>
  );
}
