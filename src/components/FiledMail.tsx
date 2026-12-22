import React, { useState } from "react";
import { Building2, Inbox, Paperclip } from "lucide-react";
import type { TimelineEvent } from "../types";
import type { Language } from "../utils/translations";
import { fetchFiledMail, filedMailAttachmentUrl, type FiledMailBody as FiledMailBodyData } from "../utils/filedMail";
import { isInheritedMail } from "../utils/leadMailSource";

/*
  Mail that the background job filed onto a timeline (api/mail_filing.php) comes from a
  mailbox the viewer may not have: a company mailbox, or a colleague's. So each such
  entry says which mailbox it came from, and its stored body is read on demand — the
  sync carries only the header lines, because the whole timeline table is read on every load.
*/

const tr = (lang: Language, en: string, sk: string, hu: string) => (lang === "sk" ? sk : lang === "hu" ? hu : en);

/** The small "from this mailbox" label on a mail entry; nothing for an entry with no recorded mailbox. */
export const MailAccountBadge: React.FC<{ event: TimelineEvent; language: Language }> = ({ event, language }) => {
  if (event.type !== "email" || !event.mailAccount) return null;
  return (
    <span
      data-testid="mail-account-badge"
      title={tr(language, "Mailbox this message was read from", "Schránka, z ktorej bola správa načítaná", "A postafiók, amelyből az üzenetet beolvastuk")}
      className="inline-flex items-center gap-1 type-overline px-2 py-0.5 rounded-full border border-slate-200 bg-white text-slate-600"
    >
      <Inbox className="h-3 w-3" />
      <span className="truncate max-w-40">{event.mailAccount}</span>
    </span>
  );
};

/** On a lead without its own e-mail: this message belongs to the lead's client. Nothing for any other entry. */
export const ClientMailBadge: React.FC<{ event: TimelineEvent; language: Language }> = ({ event, language }) => {
  if (!isInheritedMail(event)) return null;
  const name = event.inheritedFromClient;
  return (
    <span
      data-testid="client-mail-badge"
      title={tr(
        language,
        `This lead has no e-mail address, so the e-mails of its client ${name} are shown. They can be edited or deleted on the client.`,
        `Tento lead nemá e-mailovú adresu, preto sa zobrazujú e-maily jeho klienta ${name}. Upraviť alebo odstrániť ich môžete pri klientovi.`,
        `Ennek a leadnek nincs e-mail címe, ezért az ügyfele (${name}) e-mailjei láthatók. Szerkeszteni vagy törölni az ügyfélnél lehet őket.`,
      )}
      className="inline-flex items-center gap-1 type-overline px-2 py-0.5 rounded-full border border-slate-200 bg-white text-slate-600"
    >
      <Building2 className="h-3 w-3" />
      {tr(language, "Client's e-mail", "E-mail klienta", "Ügyfél e-mailje")}
    </span>
  );
};

/** "Show message" under a mail entry that has a stored body; the body is fetched when it is first opened. */
export const FiledMailBody: React.FC<{ event: TimelineEvent; language: Language }> = ({ event, language }) => {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ loading: boolean; body: FiledMailBodyData | null; error: string | null }>({
    loading: false,
    body: null,
    error: null,
  });
  if (event.type !== "email" || !event.hasStoredBody) return null;

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && !state.body && !state.loading) {
      setState({ loading: true, body: null, error: null });
      try {
        setState({ loading: false, body: await fetchFiledMail(event.id), error: null });
      } catch (e) {
        setState({ loading: false, body: null, error: e instanceof Error ? e.message : String(e) });
      }
    }
  };

  return (
    <div className="mt-2" data-testid="filed-mail-body">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void toggle();
        }}
        aria-expanded={open}
        className="text-caption font-bold text-indigo-600 hover:text-indigo-700 underline underline-offset-2 cursor-pointer"
      >
        {open ? tr(language, "Hide message", "Skryť správu", "Üzenet elrejtése") : tr(language, "Show message", "Zobraziť správu", "Üzenet megjelenítése")}
      </button>
      {open && (
        <div
          className="mt-2 p-3 rounded-xl bg-white border border-slate-200 text-caption text-slate-700 whitespace-pre-wrap break-words max-h-96 overflow-y-auto select-text"
          onClick={(e) => e.stopPropagation()}
        >
          {state.loading && tr(language, "Loading…", "Načítava sa…", "Betöltés…")}
          {state.error && <span className="text-rose-600">{state.error}</span>}
          {state.body && (
            <>
              {state.body.text || tr(language, "No message content.", "Správa nemá obsah.", "Az üzenetnek nincs tartalma.")}
              {state.body.attachments.length > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-100 space-y-0.5 text-slate-500" data-testid="filed-mail-attachments">
                  {state.body.attachments.map((a) => (
                    <div key={`${a.name}-${a.index}`} className="flex items-center gap-1.5">
                      <Paperclip className="h-3 w-3 shrink-0" />
                      {a.stored ? (
                        <a
                          href={filedMailAttachmentUrl(event.id, a.index)}
                          target="_blank"
                          rel="noreferrer"
                          data-testid="filed-mail-attachment-link"
                          className="truncate text-indigo-600 hover:text-indigo-700 underline underline-offset-2"
                        >
                          {a.name}
                        </a>
                      ) : (
                        <span
                          className="truncate"
                          title={tr(
                            language,
                            "This file was not kept (too large, an unsupported type or an embedded image). Open the message in the mailbox it came from.",
                            "Tento súbor sa neuložil (je príliš veľký, nepodporovaný typ alebo vložený obrázok). Otvorte správu v schránke, z ktorej prišla.",
                            "Ezt a fájlt nem őriztük meg (túl nagy, nem támogatott típus vagy beágyazott kép). Nyissa meg az üzenetet abban a postafiókban, ahonnan érkezett.",
                          )}
                        >
                          {a.name}
                        </span>
                      )}
                      {a.size > 0 && <span className="text-slate-400 shrink-0">({Math.max(1, Math.round(a.size / 1024))} kB)</span>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
