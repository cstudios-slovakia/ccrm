import { formatDateLocalized } from "../../../utils/localTime";
import type { Language } from "../../../utils/translations";

/** The WhatsApp panels carry their language as a plain string ("sk", "hu-HU", ...). */
export function whatsappUiLanguage(language: string | undefined | null): Language {
  const code = String(language ?? "").slice(0, 2).toLowerCase();
  return code === "sk" ? "sk" : code === "hu" ? "hu" : "en";
}

/** A task's `due_at` ("YYYY-MM-DD" or with a time) in the panel language's regional format. */
export function formatDueDate(dueAt: string | undefined | null, language: string | undefined | null): string {
  return formatDateLocalized(dueAt, whatsappUiLanguage(language));
}
