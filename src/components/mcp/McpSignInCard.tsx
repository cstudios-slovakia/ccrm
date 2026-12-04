import React, { useEffect, useId, useState } from "react";
import { ExternalLink, LogIn, RefreshCw, Unplug } from "lucide-react";
import type { Language } from "../../utils/translations";
import { asLang } from "../../utils/undoMessages";
import { mcpServerUrl } from "../../utils/mcpConnect";
import { buildClaudeConnectorLink } from "../../utils/mcpOAuth";
import { PRODUCT_NAME, resolveTitleWithProduct, useSystemTitle } from "../../utils/brand";
import { HoldToConfirmButton } from "../ui/HoldToConfirm";
import { CopyField, showToast, type T } from "./mcpUi";

/**
 * Settings → AI Assistant (MCP): connecting by signing in (OAuth, public/api/oauth_lib.php).
 * The app gets only the Server URL, opens our consent page, and the user approves; no key is
 * copied. Below the steps: the apps this user connected that way, each with Disconnect.
 */

interface Grant {
  id: string;
  client_name: string;
  client_host: string | null;
  created_at: string;
  last_used_at: string | null;
}

const LOCALES: Record<Language, string> = { en: "en-GB", sk: "sk-SK", hu: "hu-HU" };
const formatWhen = (raw: string, lang: Language): string => {
  const date = new Date(raw.includes("T") ? raw : raw.replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString(LOCALES[lang] ?? LOCALES.en, { dateStyle: "medium", timeStyle: "short" });
};

export interface McpSignInCardProps {
  t: T;
  activeLang: Language;
  origin: string;
}

export const McpSignInCard: React.FC<McpSignInCardProps> = ({ t, activeLang, origin }) => {
  const brand = PRODUCT_NAME;
  const titleWithProduct = resolveTitleWithProduct(useSystemTitle());
  const headingId = useId();
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/oauth_grants.php");
      const data = await res.json();
      if (data.success) {
        setGrants(Array.isArray(data.grants) ? data.grants : []);
        setEnabled(data.enabled !== false);
      }
    } catch (e) {
      console.error("Failed to load connected apps:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const disconnect = async (grant: Grant) => {
    setRevoking(grant.id);
    try {
      const res = await fetch(`/api/oauth_grants.php?id=${encodeURIComponent(grant.id)}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        setGrants((prev) => (prev ? prev.filter((g) => g.id !== grant.id) : prev));
        showToast(t("Disconnected. The app no longer has access.", "Odpojené. Aplikácia už nemá prístup.", "Leválasztva. Az alkalmazás már nem fér hozzá."));
      } else {
        showToast(data.error || t("Could not disconnect the app.", "Aplikáciu sa nepodarilo odpojiť.", "Az alkalmazást nem sikerült leválasztani."), "error");
      }
    } catch {
      showToast(t("Could not disconnect the app.", "Aplikáciu sa nepodarilo odpojiť.", "Az alkalmazást nem sikerült leválasztani."), "error");
    } finally {
      setRevoking(null);
    }
  };

  const serverUrl = mcpServerUrl(origin);

  return (
    <section className="p-6 rounded-lg border border-emerald-200 bg-white shadow-xs space-y-4" aria-labelledby={headingId} data-testid="mcp-signin">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="h-7 w-7 shrink-0 rounded-full bg-emerald-600 text-white flex items-center justify-center">
          <LogIn className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <h4 id={headingId} className="text-ui font-bold text-gray-800 flex flex-wrap items-center gap-2">
            {t("Connect by signing in", "Pripojenie prihlásením", "Csatlakozás bejelentkezéssel")}
            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 text-micro font-bold">
              {t("Recommended", "Odporúčané", "Ajánlott")}
            </span>
          </h4>
          <p className="text-caption text-gray-500 font-medium mt-0.5">
            {t(
              `No key to copy: your AI app opens ${brand}, you sign in and allow access. Works in claude.ai, ChatGPT, Gemini and Grok, and in coding tools such as Claude Code, Cursor and VS Code.`,
              `Žiadny kľúč na kopírovanie: AI aplikácia otvorí ${brand}, prihlásite sa a povolíte prístup. Funguje v claude.ai, ChatGPT, Gemini a Grok aj v nástrojoch na programovanie, ako sú Claude Code, Cursor a VS Code.`,
              `Nem kell kulcsot másolni: az MI alkalmazás megnyitja a(z) ${brand} rendszert, Ön bejelentkezik és engedélyezi a hozzáférést. Működik a claude.ai, a ChatGPT, a Gemini és a Grok alkalmazásban, valamint olyan fejlesztőeszközökben, mint a Claude Code, a Cursor és a VS Code.`
            )}
          </p>
        </div>
      </div>

      {!enabled ? (
        <p className="text-ui font-medium text-amber-900 p-3 rounded-lg bg-amber-50 border border-amber-200" data-testid="mcp-signin-disabled">
          {t(
            "Sign-in for AI apps is switched off on this server. Connect with a personal key below.",
            "Prihlásenie AI aplikácií je na tomto serveri vypnuté. Pripojte sa osobným kľúčom nižšie.",
            "Az AI-alkalmazások bejelentkezése ezen a szerveren ki van kapcsolva. Csatlakozzon személyes kulccsal lent."
          )}
        </p>
      ) : (
        <>
          <ol className="list-decimal pl-5 space-y-1.5 text-ui text-slate-700 font-medium marker:font-bold marker:text-emerald-600">
            <li>
              {t(
                "In your AI app, add a custom connector (or MCP server) and paste the Server URL.",
                "V AI aplikácii pridajte vlastný konektor (alebo MCP server) a vložte URL servera.",
                "Az MI alkalmazásban adjon hozzá egyéni összekötőt (vagy MCP szervert), és illessze be a Szerver URL-t."
              )}
            </li>
            <li>
              {t(
                "If the app asks how to sign in, choose OAuth or sign-in, not an API key. Leave the client ID and secret empty.",
                "Ak sa aplikácia opýta na spôsob prihlásenia, zvoľte OAuth alebo prihlásenie, nie API kľúč. ID a tajomstvo klienta nechajte prázdne.",
                "Ha az alkalmazás rákérdez a bejelentkezés módjára, válassza az OAuth-ot vagy a bejelentkezést, ne az API-kulcsot. Az ügyfél-azonosítót és a titkos kulcsot hagyja üresen."
              )}
            </li>
            <li>
              {t(
                `A ${brand} page opens: sign in if asked, check the app's name and the address it returns to, and press Allow.`,
                `Otvorí sa stránka ${brand}: ak treba, prihláste sa, skontrolujte názov aplikácie a adresu, kam sa vráti, a stlačte Povoliť.`,
                `Megnyílik egy ${brand} oldal: ha kéri, jelentkezzen be, ellenőrizze az alkalmazás nevét és a visszatérési címet, majd nyomja meg az Engedélyezés gombot.`
              )}
            </li>
            <li>
              {t(
                `Test it: ask the assistant “List my open tasks in ${brand}”.`,
                `Vyskúšajte: opýtajte sa asistenta „Zobraz moje otvorené úlohy v ${brand}“.`,
                `Próbálja ki: kérdezze meg az asszisztenst: „Listázd a nyitott feladataimat a ${brand}-ben”.`
              )}
            </li>
          </ol>
          <CopyField testId="mcp-signin-url" t={t} label={t("Server URL", "URL servera", "Szerver URL")} value={serverUrl} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <a
              href={buildClaudeConnectorLink(origin, titleWithProduct)}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="mcp-signin-claude"
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-ui font-bold transition-all shadow-xs flex items-center gap-1.5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t("Add to Claude", "Pridať do Claude", "Hozzáadás a Claude-hoz")}
            </a>
            <span className="text-caption text-slate-500 font-medium">
              {t(
                "Opens claude.ai with the connector already filled in; you confirm it there.",
                "Otvorí claude.ai s už vyplneným konektorom; tam ho potvrdíte.",
                "Megnyitja a claude.ai-t a már kitöltött összekötővel; ott erősítse meg."
              )}
            </span>
          </div>
          <p className="text-caption text-slate-500 font-medium">
            {t(
              `A connected app can do what you can do in ${brand}, with your permissions. Changing your password disconnects every app.`,
              `Pripojená aplikácia môže v ${brand} robiť to, čo vy, s vašimi oprávneniami. Zmena hesla odpojí všetky aplikácie.`,
              `A csatlakoztatott alkalmazás azt teheti a(z) ${brand} rendszerben, amit Ön, az Ön jogosultságaival. A jelszó módosítása minden alkalmazást leválaszt.`
            )}
          </p>
        </>
      )}

      <div className="pt-3 border-t border-gray-100 space-y-2" data-testid="mcp-connected-apps">
        <div className="flex items-center justify-between gap-2">
          <h5 className="text-caption font-bold text-gray-700">
            {t("Apps connected by sign-in", "Aplikácie pripojené prihlásením", "Bejelentkezéssel csatlakoztatott alkalmazások")}
          </h5>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            title={t("Refresh", "Obnoviť", "Frissítés")}
            aria-label={t("Refresh the connected apps", "Obnoviť pripojené aplikácie", "Csatlakoztatott alkalmazások frissítése")}
            className="p-1.5 rounded-md text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-emerald-600" : ""}`} />
          </button>
        </div>
        {grants && grants.length === 0 && (
          <p className="text-caption text-slate-500 font-medium">{t("None yet.", "Zatiaľ žiadne.", "Még nincs.")}</p>
        )}
        {grants && grants.length > 0 && (
          <ul className="divide-y divide-gray-100 rounded-md border border-gray-200">
            {grants.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5" data-testid="mcp-connected-app">
                <div className="min-w-0">
                  <p className="text-ui font-bold text-gray-800 truncate">
                    {g.client_name}
                    {g.client_host && <span className="ml-1.5 text-caption font-medium text-gray-500">{g.client_host}</span>}
                  </p>
                  <p className="text-caption text-gray-500 font-medium">
                    {t("Connected", "Pripojené", "Csatlakoztatva")} {formatWhen(g.created_at, activeLang)} ·{" "}
                    {g.last_used_at
                      ? `${t("last used", "naposledy použité", "utoljára használva")} ${formatWhen(g.last_used_at, activeLang)}`
                      : t("not used yet", "zatiaľ nepoužité", "még nem használt")}
                  </p>
                </div>
                <HoldToConfirmButton
                  onConfirm={() => disconnect(g)}
                  disabled={revoking === g.id}
                  lang={asLang(activeLang)}
                  tone="danger"
                  hint={t("Hold to disconnect", "Podržte pre odpojenie", "Tartsa lenyomva a leválasztáshoz")}
                  aria-label={t(`Disconnect ${g.client_name}, hold to confirm`, `Odpojiť ${g.client_name}, podržte pre potvrdenie`, `${g.client_name} leválasztása, tartsa lenyomva a megerősítéshez`)}
                  icon={<Unplug className="h-3.5 w-3.5" />}
                  className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200/80 rounded-md text-caption font-bold transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  {t("Disconnect", "Odpojiť", "Leválasztás")}
                </HoldToConfirmButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
