<?php
/**
 * The labels every MCP tool carries in tools/list, derived here in one place so the tool
 * definitions themselves stay as they are:
 *
 *   title                         "List leads": the display name (`name` stays the identifier)
 *   annotations.readOnlyHint      true when the tool only reads
 *   annotations.destructiveHint   on a writing tool: false when it only adds a record, true when it
 *                                 changes existing ones
 *
 * AI apps use them to show a readable name and to decide what may run without asking: without
 * them every tool counts as one that may change data. They are hints for the app, not a
 * permission: what a key may call is still decided by mcp_tool_permissions() on every call.
 *
 * A tool is read-only only when BOTH signals say so: the permission table asks for no edit right,
 * and the name starts with a reading verb. When they disagree the tool is labelled as writing, the
 * safe side (the app asks first), and the probe fails so the verb list gets fixed
 * (scripts/probe-mcp/protocol.mjs, "tool labels").
 *
 * Pure: no database, no globals.
 */

const MCP_READ_VERBS = ['list', 'get', 'search', 'lookup', 'validate', 'preview', 'calculate', 'read', 'download'];
/** Writing verbs that only add a record; every other writing verb changes existing ones. */
const MCP_ADDITIVE_VERBS = ['create', 'add', 'log', 'record', 'schedule'];
/** Words a title does not get from plain capitalisation. */
const MCP_TITLE_WORDS = ['whatsapp' => 'WhatsApp', 'ai' => 'AI', 'eu' => 'EU', 'vat' => 'VAT', 'roi' => 'ROI', 'gantt' => 'Gantt'];

/** The verb of a tool name: its first word, or the second for the `whatsapp_*` family. */
function mcp_tool_verb(string $name): string {
    $words = explode('_', $name);
    return ($words[0] === 'whatsapp' && isset($words[1])) ? $words[1] : $words[0];
}

/** $need: the tool's row in mcp_tool_permissions(). */
function mcp_tool_is_read_only(string $name, array $need): bool {
    $needsEdit = !empty($need['edit']) || !empty($need['any_edit']);
    return !$needsEdit && in_array(mcp_tool_verb($name), MCP_READ_VERBS, true);
}

/** "validate_eu_vat" => "Validate EU VAT". */
function mcp_tool_title(string $name): string {
    $words = array_map(fn(string $w): string => MCP_TITLE_WORDS[$w] ?? $w, explode('_', $name));
    if (!in_array($words[0], MCP_TITLE_WORDS, true)) $words[0] = ucfirst($words[0]);
    return implode(' ', $words);
}

/** The definition with its labels added. A label the definition sets itself is kept. */
function mcp_tool_with_labels(array $tool, array $need): array {
    $name = (string)($tool['name'] ?? '');
    $title = mcp_tool_title($name);
    $hints = ['title' => $title, 'readOnlyHint' => mcp_tool_is_read_only($name, $need)];
    if (!$hints['readOnlyHint']) {
        $hints['destructiveHint'] = !in_array(mcp_tool_verb($name), MCP_ADDITIVE_VERBS, true);
    }
    $own = is_array($tool['annotations'] ?? null) ? $tool['annotations'] : [];
    $labelled = ['name' => $name, 'title' => $tool['title'] ?? $title] + $tool;
    $labelled['annotations'] = $own + $hints;
    return $labelled;
}
