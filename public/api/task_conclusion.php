<?php
/**
 * Who stored a task's conclusion: `tasks.conclusion_source`.
 *
 *   'ai'  the current text was stored through an AI assistant (the MCP gateway), whether the
 *         assistant wrote it itself or passed on what the user dictated;
 *   NULL  a person wrote it in the app, or there is no conclusion.
 *
 * The mark belongs to the text, so every writer keeps the two together:
 *   - the MCP sets 'ai' when it stores a new conclusion and NULL when it clears one;
 *   - sync.php (the app) clears the mark in its task upsert whenever the saved text differs from
 *     the stored one, and never takes the mark from the client;
 *   - the machine API (integration_tasks.php) clears it when it stores a new conclusion.
 *
 * The app shows the mark next to the conclusion (src/utils/taskConclusion.ts: conclusionViaAi).
 */

if (!function_exists('ccrm_tasks_have_conclusion_source')) {
    /**
     * Whether `tasks.conclusion_source` exists yet. Writers outside sync.php ask first, so no statement
     * names a missing column during a rollout window (the migration and sync.php's healing add the
     * column, never these callers): one lookup per process, no DDL.
     */
    function ccrm_tasks_have_conclusion_source(\PDO $pdo): bool {
        static $has = null;
        if ($has === null) {
            $q = $pdo->prepare("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND COLUMN_NAME = 'conclusion_source'");
            $q->execute();
            $has = (int)$q->fetchColumn() > 0;
        }
        return $has;
    }
}

if (!function_exists('ccrm_task_conclusion_source_after')) {
    /**
     * The mark a writer leaves after storing `$newText` over `$storedText`: `$writer` ('ai' or null)
     * when the text changed, NULL when the conclusion is now empty, and the stored mark when the
     * text is the same (repeating a conclusion does not change who wrote it).
     */
    function ccrm_task_conclusion_source_after($storedText, $newText, $storedSource, ?string $writer): ?string {
        $new = trim((string)$newText);
        if ($new === '') return null;
        if ($new === trim((string)$storedText)) {
            $s = trim((string)$storedSource);
            return $s === '' ? null : $s;
        }
        return $writer;
    }
}
