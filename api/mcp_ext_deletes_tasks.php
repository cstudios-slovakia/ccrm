<?php
/**
 * CCRM MCP gateway — delete tools for the tasks area (docs/MCP-DELETES.md). Wired in through
 * mcp_ext_deletes.php. The deletes themselves are app functions in a record_delete_*_lib.php file;
 * this file holds no SQL that deletes.
 */

function mcp_ext_deletes_tasks_permissions(): array {
    return [];
}

function mcp_ext_deletes_tasks_tool_definitions(): array {
    return [];
}

function mcp_ext_deletes_tasks_execute(\PDO $pdo, array $user, string $tool, array $args) {
    return MCP_NOT_MINE;
}
