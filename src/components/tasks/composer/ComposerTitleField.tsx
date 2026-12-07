import { TaskTagMentionInput } from "../../TaskTagMentionInput";
import { extractTagsFromText, type MentionEntity } from "../../TaskPillText";
import { FieldLabel, Kbd } from "./ComposerBits";
import { countLabel, type Translate } from "./composerModel";
import type { ComposerTitleRows } from "./useComposerTitleRows";

/**
 * "Názov úlohy": one line, or one numbered row per task once Shift+Enter (or a paste) adds more.
 * The keyboard flow lives in `useComposerTitleRows`; this draws it.
 */
export function ComposerTitleField({
  t,
  title,
  setTitle,
  clearTitleDictation,
  dictated,
  fillKey,
  autoFocus,
  lineCount,
  rows: titleRows,
  existingTags,
  mentionEntities,
  onAssignEntity,
}: {
  t: Translate;
  title: string;
  setTitle: (next: string) => void;
  clearTitleDictation: () => void;
  dictated: boolean;
  /** Bumped when a dictation lands, so the field re-mounts and plays its fill animation. */
  fillKey: number;
  autoFocus: boolean;
  lineCount: number;
  rows: ComposerTitleRows;
  existingTags: string[];
  mentionEntities: MentionEntity[];
  onAssignEntity: (entity: MentionEntity) => void;
}) {
  const { rows, singleRef, rowRefs, focusedRow, setFocusedRow, focusRow, setRows, onSingleKeyDown, onRowKeyDown } = titleRows;
  const isMulti = rows.length > 1;
  const manyTasks = lineCount > 1;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={isMulti ? undefined : "nt-name"} badge={dictated && t("From dictation", "Z diktátu", "Diktálásból")}>
          {manyTasks ? t("Task titles", "Názvy úloh", "Feladatok címei") : t("Task title", "Názov úlohy", "Feladat címe")}
        </FieldLabel>
        {manyTasks && (
          <span className="flex h-5.5 items-center rounded-md border border-entity-border bg-entity-subtle px-2.5 text-micro font-semibold text-entity-text">
            {countLabel(lineCount, t)}
          </span>
        )}
      </div>

      {isMulti ? (
        <div
          key={`rows-${fillKey}`}
          className={`rounded-md py-1.5 transition-[border-color,box-shadow] duration-150 ${
            dictated
              ? "border border-blue-200 bg-blue-50/70 nt-fill"
              : "border border-gray-200 bg-white focus-within:border-entity-solid focus-within:ring-3 focus-within:ring-entity-ring"
          }`}
        >
          {rows.map((line, i) => {
            const tags = extractTagsFromText(line);
            const plain = line.replace(/(^|\s)#[^\s#]+/g, " ").replace(/\s+/g, " ").trim();
            const editing = focusedRow === i;
            return (
              <div key={i} className="flex items-center gap-3 px-3 py-1.75">
                <span className="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full bg-gray-100 text-micro font-bold tabular-nums text-gray-600">
                  {i + 1}
                </span>
                {editing ? (
                  <div className="min-w-0 grow">
                    <TaskTagMentionInput
                      value={line}
                      onChange={(v) => {
                        if (v.includes("\n")) {
                          const parts = v.split("\n");
                          const next = [...rows];
                          next.splice(i, 1, ...parts);
                          setRows(next);
                          focusRow(i + parts.length - 1, parts[parts.length - 1].length);
                          return;
                        }
                        const next = [...rows];
                        next[i] = v;
                        setRows(next);
                      }}
                      inputRef={(el) => {
                        rowRefs.current[i] = el;
                      }}
                      onFocus={() => setFocusedRow(i)}
                      onBlur={() => setFocusedRow((cur) => (cur === i ? null : cur))}
                      onKeyDown={onRowKeyDown(i)}
                      ariaLabel={t(`Task ${i + 1}`, `Úloha ${i + 1}`, `${i + 1}. feladat`)}
                      existingTags={existingTags}
                      mentionEntities={mentionEntities}
                      onAssignEntity={onAssignEntity}
                      placeholder={t("Next task…", "Ďalšia úloha…", "Következő feladat…")}
                      className="w-full border-0 bg-transparent p-0 text-body font-semibold text-gray-900 outline-none placeholder:text-gray-400"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      focusRow(i, line.length);
                    }}
                    onFocus={() => focusRow(i, line.length)}
                    className="min-w-0 grow cursor-text truncate text-left text-body font-semibold text-gray-900"
                  >
                    {plain || <span className="font-normal text-gray-400">{t("Next task…", "Ďalšia úloha…", "Következő feladat…")}</span>}
                  </button>
                )}
                {!editing &&
                  tags.map((tag) => (
                    <span key={tag} className="flex h-5.5 shrink-0 items-center rounded-full bg-gray-100 px-2 text-micro font-semibold text-gray-600">
                      #{tag}
                    </span>
                  ))}
              </div>
            );
          })}
        </div>
      ) : (
        <TaskTagMentionInput
          key={`title-${fillKey}`}
          id="nt-name"
          multiline
          rows={1}
          autoFocus={autoFocus}
          required
          value={title}
          onChange={(v) => {
            setTitle(v);
            clearTitleDictation();
            if (v.includes("\n")) {
              const parts = v.split("\n");
              focusRow(parts.length - 1, parts[parts.length - 1].length);
            }
          }}
          inputRef={(el) => {
            singleRef.current = el;
          }}
          onKeyDown={onSingleKeyDown}
          existingTags={existingTags}
          mentionEntities={mentionEntities}
          onAssignEntity={onAssignEntity}
          placeholder={t("What needs to be done?", "Čo treba urobiť?", "Mit kell tenni?")}
          className={`box-border min-h-11 w-full resize-y rounded-md px-3 py-2.5 text-title-sm font-semibold leading-[1.4] text-gray-900 outline-none transition-[border-color,box-shadow] duration-150 placeholder:font-medium placeholder:text-gray-400 ${
            dictated
              ? "border border-blue-200 bg-blue-50/70 nt-fill"
              : "border border-gray-200 bg-white shadow-2xs focus:border-entity-solid focus:ring-3 focus:ring-entity-ring"
          }`}
        />
      )}

      {manyTasks ? (
        <p className="m-0 text-micro text-gray-500">
          {t(
            `The description is hidden for several tasks. Deadline, priority, assignment and the details below apply to all ${lineCount}.`,
            `Popis sa pri viacerých úlohách skryje. Termín, priorita, priradenie a detaily nižšie platia pre všetky ${lineCount}.`,
            `Több feladatnál a leírás rejtve marad. A határidő, a prioritás, a hozzárendelés és az alábbi részletek mind a(z) ${lineCount} feladatra érvényesek.`,
          )}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-gray-500">
          <span className="flex items-center gap-1">
            <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd>
            <span className="ml-0.5">{t("next task", "ďalšia úloha", "következő feladat")}</span>
          </span>
          <span className="flex items-center gap-1">
            <Kbd>#</Kbd>
            <span className="ml-0.5">{t("tag", "tag", "címke")}</span>
          </span>
          <span className="flex items-center gap-1">
            <Kbd>@</Kbd>
            <span className="ml-0.5">{t("mention", "zmienka", "említés")}</span>
          </span>
        </div>
      )}
    </div>
  );
}
