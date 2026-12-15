<?php
/**
 * Pure checks of the task notification preferences (public/api/task_notify.php,
 * docs/TASK-NOTIFICATIONS.md C1-C4). No database. Run: php scripts/test-task-notify.php
 * (scripts/agent/task-notify.test.mjs runs it when a PHP binary is available).
 */
require __DIR__ . '/../public/api/task_notify.php';

$failures = 0;
$check = static function (bool $ok, string $label) use (&$failures): void {
    if (!$ok) {
        $failures++;
        fwrite(STDERR, "FAIL: {$label}\n");
    }
};

$catalog = ccrm_task_notify_catalog();
$check(count($catalog) === 17, 'catalog has the 13 events of C1 and the 4 meeting room events');
foreach (array_keys($catalog) as $id) {
    $check(strlen($id) <= 24, "{$id} fits notifications.kind");
}

$def = ccrm_task_notify_default_prefs();
$check($def['preset'] === 'recommended', 'default preset is recommended');
$check($def['events']['task_assigned'] === ['inapp' => true, 'push' => true, 'email' => true], 'task_assigned on/on/on');
$check($def['events']['task_unassigned'] === ['inapp' => true, 'push' => false, 'email' => false], 'task_unassigned on/off/off');
$check($def['events']['task_comment'] === ['inapp' => true, 'push' => true, 'email' => false], 'task_comment on/on/off');
$check(ccrm_task_notify_digest_counts(7, 0, 'en') === '7 overdue', 'digest subject leaves out an empty list');
$check(ccrm_task_notify_digest_counts(0, 2, 'sk') === 'dnes 2', 'digest subject: only due today');
$check(ccrm_task_notify_digest_counts(3, 1, 'hu') === '3 lejárt, 1 ma esedékes', 'digest subject: both lists');
$check(ccrm_task_notify_digest_counts(1, 0, 'sk', 3) === 'po termíne 1, 3 leady bez pohybu', 'digest subject: own quiet leads');
$check(ccrm_task_notify_digest_counts(0, 0, 'sk', 3, 2) === '3 leady bez pohybu, 2 bez vlastníka', 'digest subject: own quiet leads and the ones with no owner');
$check(ccrm_task_notify_digest_counts(0, 0, 'en', 0, 1) === '1 lead without movement with no owner', 'digest subject: only quiet leads with no owner');
$check(ccrm_task_notify_digest_counts(0, 0, 'hu', 0, 0) === '', 'digest subject: no quiet leads, no part');
$check(strpos(ccrm_task_notify_digest_html([], [], 'sk', 'https://crm.example.test/', 0, 5), '5 leadov bez pohybu bez vlastníka') !== false, 'digest body has the line when only leads with no owner are quiet');
require_once __DIR__ . '/../public/api/lead_quiet_lib.php';
$quietRoles = [
    ['name' => 'Sales', 'permissions' => ['leads' => 'view']],
    ['name' => 'Warehouse', 'permissions' => ['leads' => 'nothing']],
];
$check(ccrm_lead_quiet_role_sees_leads($quietRoles, 'Admin') === true, 'quiet leads: Admin sees leads');
$check(ccrm_lead_quiet_role_sees_leads($quietRoles, 'sales') === true, 'quiet leads: a role with leads view sees them');
$check(ccrm_lead_quiet_role_sees_leads($quietRoles, 'Warehouse') === false, 'quiet leads: a role without the leads permission does not');
$check(ccrm_lead_quiet_role_sees_leads($quietRoles, 'Gone') === false, 'quiet leads: an unknown role sees nothing');
$check($def['events']['task_completed'] === ['inapp' => true, 'push' => true, 'email' => true], 'completion e-mail on by default');
$check($def['events']['daily_digest'] === ['inapp' => false, 'push' => false, 'email' => true], 'digest is e-mail only');
$check($def['options']['digestTime'] === '08:00' && $def['options']['smartEmail'] === true && $def['options']['emailLowPriorityAssigned'] === false, 'default options');

$p = ccrm_task_notify_presets();
$check(array_keys($p) === ['recommended', 'focused', 'all', 'minimal'], 'four presets');
$check($p['focused']['task_status'] === ['inapp' => true, 'push' => false, 'email' => false], 'focused: other events in-app only');
$check($p['focused']['mention'] === $p['recommended']['mention'], 'focused keeps mention');
$check($p['all']['task_tags'] === ['inapp' => true, 'push' => true, 'email' => true], 'all: every channel');
$check($p['all']['daily_digest'] === ['inapp' => false, 'push' => false, 'email' => true], 'all: digest has only e-mail');
$check($p['minimal']['task_reminder'] === ['inapp' => true, 'push' => false, 'email' => true], 'minimal keeps reminder e-mail');
$check($p['minimal']['daily_digest']['email'] === false, 'minimal: digest off');
$check($p['minimal']['task_assigned'] === ['inapp' => true, 'push' => false, 'email' => false], 'minimal: in-app only');
$check($def['events']['room_reminder'] === ['inapp' => true, 'push' => true, 'email' => false], 'room_reminder on/on, no e-mail');
$check($p['all']['room_cancelled']['email'] === false, 'room events never e-mail');

// Merge: a stored custom map missing an event gets that event's default.
$merged = ccrm_task_notify_merge_prefs(['preset' => 'custom', 'events' => ['task_status' => ['push' => true], 'bogus' => ['inapp' => true]], 'options' => ['digestTime' => '07:30', 'smartEmail' => false]]);
$check($merged['preset'] === 'custom', 'custom preset kept');
$check($merged['events']['task_status'] === ['inapp' => true, 'push' => true, 'email' => false], 'stored channel overlays the default');
$check(!isset($merged['events']['bogus']), 'unknown event dropped');
$check($merged['events']['task_overdue'] === $p['recommended']['task_overdue'], 'missing event gets its default');
$check($merged['options']['digestTime'] === '07:30' && $merged['options']['smartEmail'] === false && $merged['options']['autoFollowCreated'] === true, 'options merged');

$check(ccrm_task_notify_merge_prefs(['preset' => 'minimal'])['events']['mention']['push'] === false, 'named preset is the base');
$check(ccrm_task_notify_merge_prefs(['events' => ['daily_digest' => ['inapp' => true]]])['events']['daily_digest']['inapp'] === false, 'unsupported channel forced off');
$check(ccrm_task_notify_merge_prefs(null) === $def, 'no row = defaults');
$check(ccrm_task_notify_merge_prefs(['preset' => 'weird'])['preset'] === 'custom', 'unknown preset becomes custom');

$threw = false;
try { ccrm_task_notify_validate_prefs(['options' => ['digestTime' => '25:00']]); } catch (InvalidArgumentException $e) { $threw = true; }
$check($threw, 'invalid digestTime rejected');
$threw = false;
try { ccrm_task_notify_validate_prefs('nope'); } catch (InvalidArgumentException $e) { $threw = true; }
$check($threw, 'non-object prefs rejected');
$check(ccrm_task_notify_validate_prefs(['options' => ['digestTime' => '06:45']])['options']['digestTime'] === '06:45', 'valid digestTime kept');

$check(ccrm_task_notify_mail_headers('<!--ccrm-priority:high--><p>x</p>')['Importance'] === 'High', 'priority marker -> headers');
$check(ccrm_task_notify_mail_headers('<p>x</p>') === [], 'no marker -> no headers');
$layout = ccrm_task_notify_email_layout(['<p>a</p>', '<p>b</p>'], 'en', 'https://crm.example.test/');
$check(strpos($layout, 'https://crm.example.test/#personal-settings/notifications') !== false, 'footer links the notifications settings');
$check(substr_count($layout, '<hr') === 1, 'two fragments, one separator');

// Deferred pushes: only jobs collected before a commit become ready.
$GLOBALS['ccrm_task_notify_push_jobs'] = [['uid' => 'u1']];
ccrm_task_notify_mark_committed();
$GLOBALS['ccrm_task_notify_push_jobs'][] = ['uid' => 'u2'];
$check(array_column($GLOBALS['ccrm_task_notify_push_ready'], 'uid') === ['u1'] && array_column($GLOBALS['ccrm_task_notify_push_jobs'], 'uid') === ['u2'], 'mark_committed readies only earlier jobs');
$GLOBALS['ccrm_task_notify_push_ready'] = $GLOBALS['ccrm_task_notify_push_jobs'] = [];

if ($failures > 0) {
    fwrite(STDERR, "{$failures} check(s) failed\n");
    exit(1);
}
echo "task notify prefs: all checks passed\n";
