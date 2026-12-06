<?php
/**
 * CCRM MCP gateway — delete tools for the modules area (docs/MCP-DELETES.md). Wired in through
 * mcp_ext_deletes.php. The deletes themselves are app functions in a record_delete_*_lib.php file;
 * this file holds no SQL that deletes.
 */

function mcp_ext_deletes_modules_permissions(): array {
    return [];
}

function mcp_ext_deletes_modules_tool_definitions(): array {
    return [];
}

function mcp_ext_deletes_modules_execute(\PDO $pdo, array $user, string $tool, array $args) {
    return MCP_NOT_MINE;
}
