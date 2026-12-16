<?php
/**
 * Cancelling meeting-room bookings and deleting rooms on behalf of one user. api/rooms.php and the
 * MCP tool cancel_room_reservation (mcp_ext_rooms.php) both call these functions, so a booking is
 * removed by one set of rules wherever the request comes from (docs/MCP-DELETES.md rule 2).
 *
 * A cancelled booking is deleted and leaves a `deleted_records` tombstone (table in
 * ccrm_deleted_entities()). Returns ccrm_delete_result() with a machine `code` for the UI.
 */

require_once __DIR__ . '/record_delete_lib.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/read_scope.php';
require_once __DIR__ . '/deleted_records.php';
require_once __DIR__ . '/rooms_lib.php';

if (!function_exists('ccrm_delete_room_reservation_for_user')) {
    /**
     * Cancel one booking, or for a series this-and-following / the whole series (ended
     * occurrences stay). The booker may cancel their own; anyone else needs rooms.others.
     * The booker and the attendees are told when someone else cancelled.
     */
    function ccrm_delete_room_reservation_for_user(\PDO $pdo, array $sessionUser, string $id, string $scopeName = 'one', string $auditPrefix = '', ?array $partner = null, bool $remoteDone = false): array {
        if ($partner !== null) {
            // A partner instance (api/rooms_share.php): no session, no capabilities.
            $scope = [];
            $caps = ['view' => true, 'book' => true, 'manageOthers' => false, 'manageRooms' => false, 'seeMeetings' => false];
        } else {
            $scope = ccrm_read_scope($pdo, $sessionUser);
            $caps = ccrm_rooms_caps($scope);
        }
        $userId = (string)($sessionUser['id'] ?? '');
        $userName = (string)($sessionUser['name'] ?? $sessionUser['email'] ?? 'System');
        $id = trim($id);
        if ($id === '') return ccrm_delete_result(false, 400, 'Missing reservation id', ['code' => 'invalid_input']);
        if (!in_array($scopeName, ['one', 'following', 'all'], true)) $scopeName = 'one';

        if ($partner === null && !$remoteDone) {
            // A mirror of a booking made in a room of another instance: cancel it at the host first.
            $peek = ccrm_rooms_get_reservation($pdo, $id);
            if ($peek && !empty($peek['remote_id'])) {
                if (!ccrm_rooms_may_change($caps, $peek, $userId)) return ccrm_delete_result(false, 403, 'Forbidden', ['code' => 'forbidden']);
                require_once __DIR__ . '/rooms_remote_lib.php';
                $remote = ccrm_rooms_remote_cancel($pdo, $peek, $scopeName);
                if (!$remote['ok']) return ccrm_delete_result(false, (int)$remote['status'], 'Remote cancel failed.', ['code' => $remote['code']]);
                $remoteDone = true;
            }
        }

        $owns = !$pdo->inTransaction();
        if ($owns) $pdo->beginTransaction();
        try {
            $row = ccrm_rooms_get_reservation($pdo, $id, true);
            if (!$row) {
                if ($owns) $pdo->rollBack();
                return ccrm_delete_result(false, 404, 'Reservation not found.', ['code' => 'not_found']);
            }
            if (!ccrm_rooms_may_change($caps, $row, $userId, $partner)) {
                if ($owns) $pdo->rollBack();
                return ccrm_delete_result(false, 403, 'Forbidden', ['code' => 'forbidden']);
            }
            $targets = ccrm_rooms_scope_rows($pdo, $row, $scopeName, true);
            $ids = array_map(fn($r) => (string)$r['id'], $targets);
            $attendees = ccrm_rooms_load_attendees($pdo, $ids);
            $snaps = [];
            foreach ($ids as $rid) $snaps[$rid] = ccrm_deleted_snapshot($pdo, 'room_reservations', $rid);
            $delAtt = $pdo->prepare("DELETE FROM `room_reservation_attendees` WHERE `reservation_id` = ?");
            $delRow = $pdo->prepare("DELETE FROM `room_reservations` WHERE `id` = ?");
            foreach ($ids as $rid) {
                $delAtt->execute([$rid]);
                $delRow->execute([$rid]);
                if ($delRow->rowCount() > 0 && $snaps[$rid]) ccrm_record_deleted($pdo, 'room_reservations', $rid, $snaps[$rid], $userName, isset($sessionUser['id']) ? (string)$sessionUser['id'] : null);
            }
            if ($owns) $pdo->commit();
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }

        $roomName = '';
        try {
            $stmt = $pdo->prepare("SELECT `name` FROM `rooms` WHERE `id` = ?");
            $stmt->execute([(string)$row['room_id']]);
            $roomName = (string)($stmt->fetchColumn() ?: '');
        } catch (\Throwable $e) {}
        $s = ccrm_rooms_ts_from_sql((string)$row['starts_at']);
        $e = ccrm_rooms_ts_from_sql((string)$row['ends_at']);
        $authorId = (string)$row['user_id'];
        if ($authorId !== $userId && $partner === null) {
            $people = [$authorId];
            foreach ($attendees as $list) foreach ($list as $a) $people[] = $a;
            ccrm_rooms_notify($pdo, $people, [
                'kind' => 'room_cancelled',
                'entityId' => $id,
                'title' => (string)$row['title'],
                'body' => ccrm_rooms_when_label($roomName, $s, $e) . (count($ids) > 1 ? ' (+' . (count($ids) - 1) . ')' : ''),
                'url' => '/#rooms/mine',
                'actorName' => $userName,
            ], $userId);
        }
        $detail = count($ids) . " reservation(s) ({$scopeName}) from {$id} \"" . (string)$row['title'] . '"';
        ccrm_audit_log($pdo, $sessionUser, 'rooms.reservation_cancel', $auditPrefix . $detail);
        return ccrm_delete_result(true, 200, 'Cancelled.', ['ids' => $ids, 'title' => (string)$row['title']]);
    }
}

if (!function_exists('ccrm_delete_room_for_user')) {
    /**
     * Delete a room with all its bookings. Needs rooms.manage. While the room still has future
     * bookings the call is refused with `room_has_reservations` (and their count) unless
     * $force is set: the UI asks first. Authors of those future bookings are told.
     */
    function ccrm_delete_room_for_user(\PDO $pdo, array $sessionUser, string $id, bool $force = false, string $auditPrefix = ''): array {
        $scope = ccrm_read_scope($pdo, $sessionUser);
        if (!ccrm_rooms_caps($scope)['manageRooms']) return ccrm_delete_result(false, 403, 'Forbidden', ['code' => 'forbidden']);
        $id = trim($id);
        if ($id === '') return ccrm_delete_result(false, 400, 'Missing room id', ['code' => 'invalid_input']);
        $userName = (string)($sessionUser['name'] ?? $sessionUser['email'] ?? 'System');
        $nowSql = ccrm_rooms_utc_sql(time());

        $stmt = $pdo->prepare("SELECT * FROM `rooms` WHERE `id` = ?");
        $stmt->execute([$id]);
        $room = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$room) return ccrm_delete_result(false, 404, 'Room not found.', ['code' => 'not_found']);
        $futureStmt = $pdo->prepare("SELECT `id`, `user_id`, `title` FROM `room_reservations` WHERE `room_id` = ? AND `ends_at` > ?");
        $futureStmt->execute([$id, $nowSql]);
        $future = $futureStmt->fetchAll(\PDO::FETCH_ASSOC);
        if ($future && !$force) {
            return ccrm_delete_result(false, 409, 'The room has future reservations.', ['code' => 'room_has_reservations', 'count' => count($future)]);
        }

        if ($future && !empty($room['external_url'])) {
            require_once __DIR__ . '/rooms_remote_lib.php';
            ccrm_rooms_remote_cancel_all($pdo, $room); // best effort: the host may be unreachable
        }
        $snap = ccrm_deleted_snapshot($pdo, 'rooms', $id);
        $owns = !$pdo->inTransaction();
        if ($owns) $pdo->beginTransaction();
        try {
            $pdo->prepare("DELETE a FROM `room_reservation_attendees` a JOIN `room_reservations` r ON r.`id` = a.`reservation_id` WHERE r.`room_id` = ?")->execute([$id]);
            $pdo->prepare("DELETE FROM `room_reservations` WHERE `room_id` = ?")->execute([$id]);
            $pdo->prepare("DELETE FROM `meeting_room_partners` WHERE `room_id` = ?")->execute([$id]);
            $pdo->prepare("DELETE FROM `room_remote_cache` WHERE `room_id` = ?")->execute([$id]);
            $del = $pdo->prepare("DELETE FROM `rooms` WHERE `id` = ?");
            $del->execute([$id]);
            if ($del->rowCount() > 0 && $snap) ccrm_record_deleted($pdo, 'rooms', $id, $snap, $userName, isset($sessionUser['id']) ? (string)$sessionUser['id'] : null);
            if ($owns) $pdo->commit();
        } catch (\Throwable $e) {
            if ($owns && $pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        if ($future) {
            ccrm_rooms_notify($pdo, array_map(fn($r) => (string)$r['user_id'], $future), [
                'kind' => 'room_cancelled',
                'entityId' => $id,
                'title' => (string)$room['name'],
                'body' => '',
                'url' => '/#rooms/mine',
                'actorName' => $userName,
            ], (string)($sessionUser['id'] ?? ''));
        }
        ccrm_audit_log($pdo, $sessionUser, 'rooms.room_delete', $auditPrefix . "Room {$id} \"" . (string)$room['name'] . '" with ' . count($future) . ' future reservation(s)');
        return ccrm_delete_result(true, 200, 'Deleted.', ['id' => $id, 'name' => (string)$room['name'], 'cancelled' => count($future)]);
    }
}
