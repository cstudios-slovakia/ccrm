import React from "react";
import { Sparkles } from "lucide-react";
import type { Task } from "../../types";
import { conclusionTextViaAi, conclusionViaAi } from "../../utils/taskConclusion";

type Translate = (en: string, sk: string, hu: string) => string;

/**
 * "via AI assistant" next to a conclusion that was stored through an AI assistant (the MCP tools),
 * so nobody takes it for something a colleague typed. Renders nothing for a conclusion a person
 * wrote. `shownText` is what an editor currently holds: a rewritten text loses the mark at once.
 * `compact` is the list-row chip: just "AI", with the whole sentence in the tooltip.
 * Whose assistant it was is in the task's activity timeline ("updated conclusion via AI assistant").
 */
export const ConclusionAiMark: React.FC<{
  task: Pick<Task, "conclusion" | "conclusionSource">;
  t: Translate;
  shownText?: string;
  compact?: boolean;
  className?: string;
}> = ({ task, t, shownText, compact = false, className = "" }) => {
  if (!(shownText === undefined ? conclusionViaAi(task) : conclusionTextViaAi(task, shownText))) return null;
  const label = t("via AI assistant", "cez AI asistenta", "MI asszisztensen keresztül");
  const title = t(
    "This conclusion was stored through an AI assistant, not typed in the app.",
    "Tento záver bol uložený cez AI asistenta, nie napísaný v aplikácii.",
    "Ezt az összegzést egy MI asszisztens mentette, nem az alkalmazásban írták.",
  );
  return (
    <span
      data-testid="conclusion-ai-mark"
      title={title}
      className={`inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-micro font-bold normal-case tracking-normal text-violet-700 shrink-0 ${className}`}
    >
      <Sparkles className="h-2.5 w-2.5 shrink-0" />
      {compact ? "AI" : <span>{label}</span>}
    </span>
  );
};
