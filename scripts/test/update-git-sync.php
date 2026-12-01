<?php
/**
 * Tests for src-php/UpdateGit.php, the git half of `php kprnq update`, against real
 * repositories: a bare "GitHub" and a deployment clone of it, in a temp folder.
 *
 *   php scripts/test/update-git-sync.php
 *
 * Needs php and git. Without a local PHP (Windows dev machines), from the repo root:
 *   docker run --rm -v "$PWD":/app -w /app ccrm-web sh -c \
 *     'apt-get update -qq && apt-get install -y -qq git >/dev/null && php scripts/test/update-git-sync.php'
 */

require __DIR__ . '/../../src-php/UpdateGit.php';

putenv('GIT_AUTHOR_NAME=test');
putenv('GIT_AUTHOR_EMAIL=test@example.test');
putenv('GIT_COMMITTER_NAME=test');
putenv('GIT_COMMITTER_EMAIL=test@example.test');
putenv('GIT_CONFIG_NOSYSTEM=1');
putenv('CCRM_UPDATE_ALLOW_DOWNGRADE');

$base = sys_get_temp_dir() . '/kprnq-update-test-' . getmypid();
$failures = 0;
$count = 0;

function sh($cmd, $cwd = null) {
    $full = ($cwd !== null ? 'cd ' . escapeshellarg($cwd) . ' && ' : '') . $cmd . ' 2>&1';
    exec($full, $out, $rc);
    if ($rc !== 0) {
        throw new Exception("command failed ($rc): $cmd\n" . implode("\n", $out));
    }
    return trim(implode("\n", $out));
}

function write_file($path, $content) {
    if (!is_dir(dirname($path))) {
        mkdir(dirname($path), 0777, true);
    }
    file_put_contents($path, $content);
}

function version_file($v) {
    return "export const VERSION = \"$v\";\n";
}

/** A commit on a branch of the bare origin, made through a scratch clone. */
function origin_commit($origin, $branch, array $files, $message, $from = null) {
    global $base;
    $work = $base . '/scratch-' . uniqid();
    sh('git clone -q ' . escapeshellarg($origin) . ' ' . escapeshellarg($work));
    $exists = sh('git ls-remote --heads origin ' . escapeshellarg($branch), $work) !== '';
    if ($exists) {
        sh('git checkout -q ' . escapeshellarg($branch), $work);
    } else {
        sh('git checkout -q -b ' . escapeshellarg($branch) . ' ' . escapeshellarg($from ? 'origin/' . $from : 'HEAD'), $work);
    }
    foreach ($files as $path => $content) {
        if ($content === null) {
            sh('git rm -q ' . escapeshellarg($path), $work);
        } else {
            write_file("$work/$path", $content);
            sh('git add ' . escapeshellarg($path), $work);
        }
    }
    sh('git commit -q -m ' . escapeshellarg($message), $work);
    sh('git push -q origin ' . escapeshellarg($branch), $work);
    return sh('git rev-parse HEAD', $work);
}

/** Fresh origin with main at version 1.0.0, and a server clone of it on main. */
function setup($name) {
    global $base;
    $origin = "$base/$name/origin.git";
    $server = "$base/$name/server";
    mkdir(dirname($origin), 0777, true);
    sh('git init -q --bare -b main ' . escapeshellarg($origin));
    $seed = "$base/$name/seed";
    sh('git init -q -b main ' . escapeshellarg($seed));
    write_file("$seed/src/utils/version.ts", version_file('1.0.0'));
    write_file("$seed/public/api/x.php", "<?php // v1\n");
    write_file("$seed/api/x.php", "<?php // v1\n");
    write_file("$seed/index.html", "<html>1</html>\n");
    write_file("$seed/app.php", "<?php // app v1\n");
    sh('git add -A && git commit -q -m seed && git remote add origin ' . escapeshellarg($origin) . ' && git push -q origin main', $seed);
    sh('git clone -q ' . escapeshellarg($origin) . ' ' . escapeshellarg($server));
    return [$origin, $server];
}

function run_sync($server, $branch, $source = 'git config ccrm.deployBranch') {
    ob_start();
    $error = null;
    $result = null;
    try {
        $result = ccrm_update_git_sync($server, $branch, $source);
    } catch (RuntimeException $e) {
        $error = $e->getMessage();
    }
    $output = ob_get_clean();
    return [$result, $error, $output];
}

function check($name, $condition, $detail = '') {
    global $failures, $count;
    $count++;
    if ($condition) {
        echo "  ok   $name\n";
    } else {
        $failures++;
        echo "  FAIL $name\n" . ($detail !== '' ? '       ' . str_replace("\n", "\n       ", rtrim($detail)) . "\n" : '');
    }
}

function head_of($server) {
    return sh('git rev-parse HEAD', $server);
}

function branch_of($server) {
    return sh('git symbolic-ref --short HEAD', $server);
}

function test($title, callable $body) {
    echo "$title\n";
    try {
        $body();
    } catch (Exception $e) {
        check('no unexpected exception', false, $e->getMessage());
    }
}

// ---- scenarios ----------------------------------------------------------------------

test('fast-forward: new commits on the deploy branch arrive', function () {
    list($origin, $server) = setup('ff');
    $new = origin_commit($origin, 'main', ['app.php' => "<?php // app v2\n"], 'v2');
    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('HEAD is the new origin commit', head_of($server) === $new, $out);
    check('still on main', branch_of($server) === 'main');
});

test('already up to date', function () {
    list($origin, $server) = setup('uptodate');
    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error);
    check('says up to date', strpos($out, 'Already up to date') !== false, $out);
});

test('switching deploy branch onto other history whose commits are published (1.14-css -> 1.14-orange)', function () {
    list($origin, $server) = setup('switch');
    origin_commit($origin, 'css', ['src/utils/version.ts' => version_file('1.0.0-CSS'), 'css.txt' => "css\n"], 'css build', 'main');
    $orange = origin_commit($origin, 'orange', ['src/utils/version.ts' => version_file('1.0.1'), 'app.php' => "<?php // orange\n"], 'orange build', 'main');
    sh('git fetch -q origin && git checkout -q -b css origin/css', $server);

    list($branch, $error, $out) = run_sync($server, 'orange');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('HEAD is origin/orange', head_of($server) === $orange, $out);
    check('local branch is orange', branch_of($server) === 'orange');
    check('no backup branch (nothing unpublished)', sh('git branch --list "kprnq-backup/*"', $server) === '', $out);
    check('old css branch ref still there', sh('git branch --list css', $server) !== '');
    check('upstream set to origin/orange', sh('git rev-parse --abbrev-ref orange@{upstream}', $server) === 'origin/orange');
});

test('retired branch: successor file moves the install and rewrites ccrm.deployBranch', function () {
    list($origin, $server) = setup('retire');
    origin_commit($origin, 'css', ['css.txt' => "css\n"], 'css build', 'main');
    $orange = origin_commit($origin, 'orange', ['src/utils/version.ts' => version_file('1.0.1')], 'orange build', 'main');
    sh('git fetch -q origin && git checkout -q -b css origin/css && git config ccrm.deployBranch css', $server);
    origin_commit($origin, 'css', ['deploy/branch-successor.txt' => "# retired\norange\n"], 'retire css');

    list($branch, $error, $out) = run_sync($server, 'css');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('returns the successor', $branch === 'orange', var_export($branch, true));
    check('HEAD is origin/orange', head_of($server) === $orange, $out);
    check('ccrm.deployBranch rewritten', sh('git config ccrm.deployBranch', $server) === 'orange');
});

test('retired branch with CCRM_DEPLOY_BRANCH: follows for this run, config untouched', function () {
    list($origin, $server) = setup('retire-env');
    origin_commit($origin, 'next', ['app.php' => "<?php // next\n"], 'next', 'main');
    origin_commit($origin, 'main', ['deploy/branch-successor.txt' => "next\n"], 'retire main');
    // The server sits on the seed commit, which origin/next descends from: a fast-forward,
    // so the env-var source may take it.
    list($branch, $error, $out) = run_sync($server, 'main', 'CCRM_DEPLOY_BRANCH');
    check('follows the successor', $branch === 'next', (string) $error . "\n" . $out);
    check('config not written', trim((string) shell_exec('git -C ' . escapeshellarg($server) . ' config ccrm.deployBranch')) === '');
});

test('successor loop is ignored', function () {
    list($origin, $server) = setup('loop');
    origin_commit($origin, 'b', ['deploy/branch-successor.txt' => "main\n"], 'b -> main', 'main');
    origin_commit($origin, 'main', ['deploy/branch-successor.txt' => "b\n"], 'main -> b');
    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('warns about the loop', strpos($out, 'loops') !== false, $out);
});

test('commits made on the server are kept in a backup branch, then the update proceeds', function () {
    list($origin, $server) = setup('local-commit');
    write_file("$server/hotfix.php", "<?php // hand-made\n");
    sh('git add hotfix.php && git commit -q -m "server hotfix"', $server);
    $local = head_of($server);
    $new = origin_commit($origin, 'main', ['app.php' => "<?php // app v2\n"], 'v2');

    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('HEAD is origin/main', head_of($server) === $new, $out);
    $backups = sh('git for-each-ref --format="%(refname:short) %(objectname)" "refs/heads/kprnq-backup/*"', $server);
    check('backup branch holds the local commit', strpos($backups, $local) !== false, $backups . "\n" . $out);
    check('output names the commit', strpos($out, 'server hotfix') !== false, $out);
});

test('local edits to tracked files are saved as a patch and discarded', function () {
    list($origin, $server) = setup('dirty');
    write_file("$server/app.php", "<?php // edited on the server\n");
    write_file("$server/index.html", "<html>published</html>\n");
    write_file("$server/api/x.php", "<?php // published copy\n");
    $new = origin_commit($origin, 'main', ['app.php' => "<?php // app v2\n"], 'v2');

    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('HEAD is origin/main', head_of($server) === $new, $out);
    check('app.php has the new code', file_get_contents("$server/app.php") === "<?php // app v2\n");
    check('working tree clean', sh('git status --porcelain --untracked-files=no', $server) === '');
    $patches = glob(sh('git rev-parse --absolute-git-dir', $server) . '/kprnq-backups/*/local-changes.patch');
    check('patch saved', count($patches) === 1, $out);
    $patch = $patches ? file_get_contents($patches[0]) : '';
    check('patch holds the server edit', strpos($patch, 'edited on the server') !== false, $patch);
    check('publish output is not in the patch', strpos($patch, 'index.html') === false && strpos($patch, 'api/x.php') === false, $patch);
});

test('publish output alone leaves no backup', function () {
    list($origin, $server) = setup('noise');
    write_file("$server/index.html", "<html>published</html>\n");
    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error);
    check('no backup folder', !is_dir(sh('git rev-parse --absolute-git-dir', $server) . '/kprnq-backups'), $out);
    check('index.html restored', file_get_contents("$server/index.html") === "<html>1</html>\n");
});

test('untracked files at paths the new code adds are moved aside', function () {
    list($origin, $server) = setup('untracked');
    write_file("$server/newfile.php", "<?php // stray upload\n");
    write_file("$server/keep-me.txt", "unrelated\n");
    $new = origin_commit($origin, 'main', ['newfile.php' => "<?php // tracked now\n"], 'adds newfile');

    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('HEAD is origin/main', head_of($server) === $new, $out);
    check('tracked version checked out', file_get_contents("$server/newfile.php") === "<?php // tracked now\n");
    $moved = glob(sh('git rev-parse --absolute-git-dir', $server) . '/kprnq-backups/*/untracked/newfile.php');
    check('stray file saved', count($moved) === 1 && file_get_contents($moved[0]) === "<?php // stray upload\n", $out);
    check('unrelated untracked file untouched', file_get_contents("$server/keep-me.txt") === "unrelated\n");
});

test('CCRM_DEPLOY_BRANCH never moves a checkout to other history', function () {
    list($origin, $server) = setup('env-switch');
    origin_commit($origin, 'other', ['src/utils/version.ts' => version_file('2.0.0')], 'other', 'main');
    write_file("$server/hotfix.php", "<?php\n");
    sh('git add hotfix.php && git commit -q -m local', $server);
    $before = head_of($server);
    list($branch, $error, $out) = run_sync($server, 'other', 'CCRM_DEPLOY_BRANCH');
    check('refused', $error !== null && strpos($error, 'CCRM_DEPLOY_BRANCH') !== false, (string) $error . "\n" . $out);
    check('checkout untouched', head_of($server) === $before);
});

test('moving to an older version is refused', function () {
    list($origin, $server) = setup('downgrade');
    // 'old' forks from the seed at 0.9.0; main moves on to 1.5.0 and the server follows it.
    origin_commit($origin, 'old', ['src/utils/version.ts' => version_file('0.9.0')], 'old line', 'main');
    origin_commit($origin, 'main', ['src/utils/version.ts' => version_file('1.5.0')], 'v1.5');
    sh('git pull -q --ff-only origin main', $server);
    $before = head_of($server);
    list($branch, $error, $out) = run_sync($server, 'old');
    check('refused', $error !== null && strpos($error, 'older') !== false, (string) $error . "\n" . $out);
    check('checkout untouched', head_of($server) === $before);

    putenv('CCRM_UPDATE_ALLOW_DOWNGRADE=1');
    list($branch, $error, $out) = run_sync($server, 'old');
    putenv('CCRM_UPDATE_ALLOW_DOWNGRADE');
    check('CCRM_UPDATE_ALLOW_DOWNGRADE=1 allows it', $error === null && head_of($server) !== $before, (string) $error . "\n" . $out);
});

test('missing branch on origin fails with a clear message', function () {
    list($origin, $server) = setup('missing');
    list($branch, $error, $out) = run_sync($server, 'no-such-branch');
    check('refused with fetch message', $error !== null && strpos($error, "could not fetch branch 'no-such-branch'") !== false, (string) $error);
});

test('stale .git/gc.log is removed', function () {
    list($origin, $server) = setup('gclog');
    $log = sh('git rev-parse --absolute-git-dir', $server) . '/gc.log';
    file_put_contents($log, "error: pack-objects died of signal 9\n");
    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error);
    check('gc.log gone', !is_file($log), $out);
    ob_start();
    ccrm_update_git_housekeeping($server);
    $hk = ob_get_clean();
    check('housekeeping runs quietly', $hk === '', $hk);
});

test('tool fingerprint changes when kprnq changes', function () {
    list($origin, $server) = setup('fingerprint');
    $a = ccrm_update_tool_fingerprint($server);
    write_file("$server/kprnq", "<?php // tool\n");
    check('fingerprint differs', ccrm_update_tool_fingerprint($server) !== $a);
});

test('a refusal changes nothing: local edits and stray files stay where they are', function () {
    list($origin, $server) = setup('refuse-untouched');
    origin_commit($origin, 'old', ['src/utils/version.ts' => version_file('0.9.0'), 'stray.php' => "<?php // tracked on old\n"], 'old line', 'main');
    origin_commit($origin, 'main', ['src/utils/version.ts' => version_file('1.5.0')], 'v1.5');
    sh('git pull -q --ff-only origin main', $server);
    write_file("$server/app.php", "<?php // hot fix on the server\n");
    write_file("$server/stray.php", "<?php // untracked here\n");

    list($branch, $error, $out) = run_sync($server, 'old');
    check('refused (downgrade)', $error !== null && strpos($error, 'older') !== false, (string) $error . "\n" . $out);
    check('local edit still on disk', file_get_contents("$server/app.php") === "<?php // hot fix on the server\n");
    check('stray file still in place', file_get_contents("$server/stray.php") === "<?php // untracked here\n");
    check('no backup folder', !is_dir(sh('git rev-parse --absolute-git-dir', $server) . '/kprnq-backups'), $out);

    list($branch, $error, $out) = run_sync($server, 'no-such-branch');
    check('refused (fetch)', $error !== null, $out);
    check('local edit still on disk after a failed fetch', file_get_contents("$server/app.php") === "<?php // hot fix on the server\n");
});

test('a successor that does not exist is not recorded in git config', function () {
    list($origin, $server) = setup('bad-successor');
    sh('git config ccrm.deployBranch main', $server);
    origin_commit($origin, 'main', ['deploy/branch-successor.txt' => "typo-branch\n"], 'retire main (typo)');
    list($branch, $error, $out) = run_sync($server, 'main');
    check('refused', $error !== null && strpos($error, 'typo-branch') !== false, (string) $error . "\n" . $out);
    check('config still main', sh('git config ccrm.deployBranch', $server) === 'main');
});

test('detached HEAD with no configured branch is refused', function () {
    list($origin, $server) = setup('detached');
    origin_commit($origin, 'main', ['app.php' => "<?php // v2\n"], 'v2');
    sh('git checkout -q --detach HEAD', $server);
    $before = head_of($server);
    list($branch, $error, $out) = run_sync($server, 'main', 'default');
    check('refused', $error !== null && strpos($error, 'detached HEAD') !== false, (string) $error . "\n" . $out);
    check('checkout untouched', head_of($server) === $before);
});

test('a local branch named like the target keeps its unpublished commits', function () {
    list($origin, $server) = setup('local-branch');
    write_file("$server/hotfix.php", "<?php\n");
    sh('git add hotfix.php && git commit -q -m "hotfix on local main"', $server);
    $hotfix = head_of($server);
    sh('git checkout -q -b other origin/main', $server);   // HEAD: other, at origin/main
    $new = origin_commit($origin, 'main', ['app.php' => "<?php // v2\n"], 'v2');

    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('main is origin/main', head_of($server) === $new && branch_of($server) === 'main', $out);
    $backups = sh('git for-each-ref --format="%(objectname)" "refs/heads/kprnq-backup/*"', $server);
    check('old local main kept in a backup branch', strpos($backups, $hotfix) !== false, $backups . "\n" . $out);
});

test('unusual file names are saved and restored', function () {
    list($origin, $server) = setup('unicode');
    origin_commit($origin, 'main', ['café é.php' => "<?php // v1\n"], 'unicode file');
    sh('git pull -q --ff-only origin main', $server);
    write_file("$server/café é.php", "<?php // edited\n");
    list($branch, $error, $out) = run_sync($server, 'main');
    check('no error', $error === null, (string) $error . "\n" . $out);
    check('file restored', file_get_contents("$server/café é.php") === "<?php // v1\n");
    $patches = glob(sh('git rev-parse --absolute-git-dir', $server) . '/kprnq-backups/*/local-changes.patch');
    check('edit saved', $patches && strpos(file_get_contents($patches[0]), 'edited') !== false, $out);
});

// ---- done -------------------------------------------------------------------------

exec('rm -rf ' . escapeshellarg($base));
echo "\n" . ($failures === 0 ? "All $count checks passed." : "$failures of $count checks FAILED.") . "\n";
exit($failures === 0 ? 0 : 1);
