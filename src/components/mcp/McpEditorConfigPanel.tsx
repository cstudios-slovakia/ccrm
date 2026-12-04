import React, { useState } from "react";
import { EDITOR_APPS, EDITOR_CONFIG_FILES, buildEditorConfig, type EditorApp } from "../../utils/mcpConnect";
import { CopyField, type T } from "./mcpUi";

/**
 * Settings → AI Assistant (MCP) → "Code editors & config files": one snippet per editor,
 * because each reads the server URL from a differently named field (see buildEditorConfig).
 */

const APP_LABELS: Record<EditorApp, string> = {
  cursor: "Cursor",
  vscode: "VS Code",
  windsurf: "Windsurf",
  antigravity: "Antigravity",
};

export interface McpEditorConfigPanelProps {
  t: T;
  origin: string;
  newKey: string | null;
  replaceWarning?: string;
}

export const McpEditorConfigPanel: React.FC<McpEditorConfigPanelProps> = ({ t, origin, newKey, replaceWarning }) => {
  const [app, setApp] = useState<EditorApp>("cursor");
  const file = EDITOR_CONFIG_FILES[app];
  const block = app === "vscode" ? "servers" : "mcpServers";

  return (
    <>
      <div
        role="group"
        aria-label={t("Your editor", "Váš editor", "Az Ön szerkesztője")}
        className="flex flex-wrap items-center gap-1.5"
        data-testid="mcp-editor-apps"
      >
        {EDITOR_APPS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={app === id}
            onClick={() => setApp(id)}
            className={`px-3 py-1.5 text-caption font-bold rounded-md border transition-all cursor-pointer ${
              app === id
                ? "bg-white text-entity-text border-entity-border shadow-xs"
                : "bg-gray-50 text-gray-600 border-gray-200 hover:text-gray-900 hover:bg-gray-100"
            }`}
          >
            {APP_LABELS[id]}
          </button>
        ))}
      </div>
      <p className="text-caption text-gray-500 font-medium">
        {app === "vscode"
          ? t(
              `Run the command “MCP: Open User Configuration” and add this to the file. If it already has a ${block} block, add only the ccrm entry.`,
              `Spustite príkaz „MCP: Open User Configuration“ a pridajte toto do súboru. Ak už obsahuje blok ${block}, pridajte iba položku ccrm.`,
              `Futtassa az „MCP: Open User Configuration” parancsot, és adja hozzá ezt a fájlhoz. Ha már van benne ${block} blokk, csak a ccrm bejegyzést adja hozzá.`
            )
          : t(
              `Add this to ${file}. If the file already has a ${block} block, add only the ccrm entry.`,
              `Pridajte toto do ${file}. Ak súbor už obsahuje blok ${block}, pridajte iba položku ccrm.`,
              `Adja hozzá ezt a(z) ${file} fájlhoz. Ha a fájlban már van ${block} blokk, csak a ccrm bejegyzést adja hozzá.`
            )}
      </p>
      <CopyField
        testId="mcp-field-editor"
        t={t}
        label={t(`MCP configuration for ${APP_LABELS[app]} (JSON)`, `Konfigurácia MCP pre ${APP_LABELS[app]} (JSON)`, `MCP konfiguráció – ${APP_LABELS[app]} (JSON)`)}
        value={buildEditorConfig(origin, newKey, app)}
        placeholderWarning={replaceWarning}
      />
      <p className="text-caption text-gray-500 font-medium">
        {t(
          "Cursor, VS Code and Antigravity can also connect by signing in: leave out the headers part and the app opens the sign-in page the first time it connects. For Claude Desktop, use “Connect by signing in” above.",
          "Cursor, VS Code a Antigravity sa vedia pripojiť aj prihlásením: vynechajte časť headers a aplikácia pri prvom pripojení otvorí stránku na prihlásenie. Pre Claude Desktop použite „Pripojenie prihlásením“ vyššie.",
          "A Cursor, a VS Code és az Antigravity bejelentkezéssel is tud csatlakozni: hagyja ki a headers részt, és az alkalmazás az első csatlakozáskor megnyitja a bejelentkezési oldalt. A Claude Desktophoz használja fent a „Csatlakozás bejelentkezéssel” részt."
        )}
      </p>
    </>
  );
};
