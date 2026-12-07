<?php
/**
 * The git half of `php kprnq update`: bring the checkout to origin/<deploy branch>
 * and solve, without stopping, every problem a deployment checkout can solve alone.
 *
 * A deployment checkout holds no work of its own. Git (GitHub) is the source of truth,
 * so anything local that stands in the way is SAVED and then set aside, never merged
 * back in and never silently thrown away:
 *
 *   - local edits to tracked files    -> .git/kprnq-backups/<time>/local-changes.patch
 *   - untracked files the new code
 *     would overwrite                 -> .git/kprnq-backups/<time>/untracked/<path>
 *   - local commits found nowhere on
 *     the remote                      -> branch kprnq-backup/<time>[-n]
 *
 * (The bundled docroot .htaccess answers 404 for .git/. A server that serves .git/
 * exposes the whole repository anyway; the backups add nothing to that.)
 *
 * Handled automatically:
 *
 *   - Switching branches. `git config ccrm.deployBranch <new>` on a checkout that sits on
 *     another branch's history (e.g. 1.14-css -> 1.14-orange) used to die on "Not possible
 *     to fast-forward". Now the checkout moves to origin/<new>.
 *   - Retired branches. A branch whose last commit carries deploy/branch-successor.txt
 *     (one line: the successor branch) is followed to that successor, and the install's
 *     ccrm.deployBranch is rewritten once the move succeeded, so retiring a branch
 *     upstream moves every install on it at its next update.
 *   - Low-memory hosts. git's own housekeeping (`gc`) is killed by shared hosts' memory
 *     limits ("pack-objects died of signal 9") and then leaves .git/gc.log behind, which
 *     blocks every later automatic cleanup. The stale log is removed, and housekeeping
 *     runs in the foreground with small memory limits at the end of the update.
 *
 * Still refused, because no automatic answer is safe:
 *
 *   - moving to OLDER code (a lower version number) than the checkout runs. Migrations
 *     only go forward. CCRM_UPDATE_ALLOW_DOWNGRADE=1 overrides it for one run.
 *   - leaving the current history because of CCRM_DEPLOY_BRANCH. That variable is a
 *     one-off override that, left exported in a shell profile, goes stale unnoticed; it
 *     may fast-forward but never switches a checkout to another history. Use
 *     `git config ccrm.deployBranch` for that.
 *   - a detached HEAD with no deploy branch configured (an install pinned to a commit or
 *     tag is not silently moved to main).
 *
 * Order matters: everything that can refuse (fetch, successor chain, the guards above)
 * runs first and only reads. The checkout is changed only once the update is going ahead.
 *
 * Failures throw RuntimeException; kprnq prints the message and exits 1.
 * Plain `git` in the checkout's directory, no `git -C`: shared hosts still run git 1.8.3.
 * Tests: scripts/test/update-git-sync.php.
 */

if (PHP_SAPI !== 'cli') {
    return;
}

if (!defined('CCRM_UG_SUCCESSOR_FILE')) {
    define('CCRM_UG_SUCCESSOR_FILE', 'deploy/branch-successor.txt');
    // Small enough for a shared host's memory limit, still fine on a big server.
    define('CCRM_UG_LOW_MEMORY', '-c pack.threads=1 -c pack.windowMemory=64m -c pack.deltaCacheSize=32m');
    // No background gc/maintenance while the update runs; it is run once, in the
    // foreground, by ccrm_update_git_housekeeping() at the end.
    define('CCRM_UG_NO_AUTO_GC', '-c gc.auto=0 -c maintenance.auto=false');
}

/**
 * Bring the checkout at $root to origin/$branch.
 *
 * @param string $branchSource as returned by ccrm_deploy_branch() in kprnq
 * @return string the branch the checkout follows now (differs from $branch after a
 *                retirement redirect)
 * @throws RuntimeException when the update must stop
 */
function ccrm_update_git_sync($root, $branch, $branchSource) {
    ccrm_ug_clear_gc_log($root);

    // --- plan: read-only, may refuse --------------------------------------------------
    if ($branchSource === 'default' && ccrm_ug_current_branch($root) === '') {
        throw new RuntimeException(
            "this checkout has a detached HEAD (" . substr(ccrm_ug_rev($root, 'HEAD'), 0, 12) . ") and no deploy branch is configured,\n"
            . "so there is no branch to update from. Record the branch this install follows:\n"
            . "  git config ccrm.deployBranch <branch>"
        );
    }
    $requested = $branch;
    $branch = ccrm_ug_follow_successors($root, $branch);
    $target = 'refs/remotes/origin/' . $branch;
    $fastForward = ccrm_ug_git($root, 'merge-base --is-ancestor HEAD ' . escapeshellarg($target), $o) === 0;
    if (!$fastForward) {
        ccrm_ug_check_switch_allowed($root, $branch, $target, $branchSource);
    }

    // --- act ------------------------------------------------------------------------------
    echo "Checking git status...\n";
    ccrm_ug_set_aside_tracked_changes($root);
    ccrm_ug_set_aside_colliding_untracked($root, $target);
    ccrm_ug_move_to_target($root, $branch, $target, $fastForward);

    if ($branch !== $requested) {
        if ($branchSource === 'CCRM_DEPLOY_BRANCH') {
            echo "CCRM_DEPLOY_BRANCH still says '$requested': update or remove it.\n";
        } elseif (ccrm_ug_git($root, 'config ccrm.deployBranch ' . escapeshellarg($branch), $o, true) === 0) {
            echo "This install follows '$branch' from now on (git config ccrm.deployBranch).\n";
        } else {
            echo ccrm_ug_warn('Warning:') . " could not record '$branch' in git config ccrm.deployBranch; the next update follows the successor again.\n";
        }
    }

    return $branch;
}

/**
 * Run git's housekeeping once, in the foreground, with small memory limits. Never fatal:
 * a repository that is not repacked works exactly the same, only a little bigger.
 */
function ccrm_update_git_housekeeping($root) {
    $rc = ccrm_ug_git($root, CCRM_UG_LOW_MEMORY . ' -c gc.autoDetach=false gc --auto --quiet', $out, true);
    if ($rc !== 0) {
        ccrm_ug_clear_gc_log($root, false);
        echo "Note: git housekeeping (gc) did not finish, probably the host's memory limit.\n";
        echo "      Harmless: the code is updated; it is tried again at the next update.\n";
    }
}

/**
 * Fingerprint of the update tool itself (kprnq and this module), so kprnq can notice
 * that the pull brought a newer version of it and re-run with that version.
 */
function ccrm_update_tool_fingerprint($root) {
    $hash = '';
    foreach (['kprnq', 'src-php/UpdateGit.php'] as $file) {
        $path = $root . '/' . $file;
        $hash .= is_file($path) ? sha1_file($path) : '-';
    }
    return $hash;
}

// ---- plan ---------------------------------------------------------------------------

/**
 * Fetch origin/$branch and follow deploy/branch-successor.txt from branch to branch.
 * Reads only: the successor is recorded in git config by the caller once the move is done.
 */
function ccrm_ug_follow_successors($root, $branch) {
    $seen = [];
    while (true) {
        ccrm_ug_fetch($root, $branch);
        $seen[$branch] = true;

        $successor = ccrm_ug_successor($root, $branch);
        if ($successor === '') {
            return $branch;
        }
        if (isset($seen[$successor]) || count($seen) > 5) {
            echo ccrm_ug_warn('Warning:') . " the successor chain from origin/$branch loops; staying on '$branch'.\n";
            return $branch;
        }
        echo "Branch '$branch' is retired upstream; its successor is '$successor'.\n";
        $branch = $successor;
    }
}

function ccrm_ug_fetch($root, $branch) {
    echo "Fetching origin/$branch...\n";
    $refspec = '+refs/heads/' . $branch . ':refs/remotes/origin/' . $branch;
    $rc = ccrm_ug_git_passthru($root, CCRM_UG_NO_AUTO_GC . ' fetch origin ' . escapeshellarg($refspec));
    if ($rc !== 0) {
        throw new RuntimeException(
            "could not fetch branch '$branch' from origin. Nothing was changed. Check the network,\n"
            . "and that the branch exists:\n"
            . "  git ls-remote --heads origin " . escapeshellarg($branch) . "\n"
            . "The branch comes from `git config ccrm.deployBranch` (or CCRM_DEPLOY_BRANCH)."
        );
    }
}

/** The successor named by a retired branch's last commit, or ''. */
function ccrm_ug_successor($root, $branch) {
    $rc = ccrm_ug_git($root, 'show ' . escapeshellarg('refs/remotes/origin/' . $branch . ':' . CCRM_UG_SUCCESSOR_FILE), $out);
    if ($rc !== 0) {
        return '';
    }
    foreach ($out as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#') {
            continue;
        }
        $valid = $line !== $branch
            && preg_match('#^[A-Za-z0-9._/-]+$#', $line)
            && $line[0] !== '-'
            && ccrm_ug_git($root, 'check-ref-format --branch ' . escapeshellarg($line), $o) === 0;
        if (!$valid) {
            echo ccrm_ug_warn('Warning:') . " ignoring an invalid successor '$line' in origin/$branch:" . CCRM_UG_SUCCESSOR_FILE . ".\n";
            return '';
        }
        return $line;
    }
    return '';
}

function ccrm_ug_check_switch_allowed($root, $branch, $target, $branchSource) {
    if ($branchSource === 'CCRM_DEPLOY_BRANCH') {
        throw new RuntimeException(
            "origin/$branch is not a fast-forward of this checkout, and the branch comes from\n"
            . "CCRM_DEPLOY_BRANCH. That variable is a one-off override and never moves a checkout to\n"
            . "other history (left exported in a shell profile it goes stale unnoticed). Nothing was\n"
            . "changed. To make this install follow '$branch', record it once:\n"
            . "  git config ccrm.deployBranch " . escapeshellarg($branch) . "\n"
            . "  unset CCRM_DEPLOY_BRANCH"
        );
    }

    $from = ccrm_ug_version_at($root, 'HEAD');
    $to = ccrm_ug_version_at($root, $target);
    if ($from !== null && $to !== null && version_compare($to, $from, '<') && getenv('CCRM_UPDATE_ALLOW_DOWNGRADE') !== '1') {
        throw new RuntimeException(
            "origin/$branch has version $to, older than the $from this checkout runs.\n"
            . "Moving to older code is refused: database migrations only go forward. Nothing was\n"
            . "changed. Check `git config ccrm.deployBranch` (now pointing at '$branch'). To\n"
            . "downgrade anyway, once:\n"
            . "  CCRM_UPDATE_ALLOW_DOWNGRADE=1 php kprnq update"
        );
    }
}

// ---- act ----------------------------------------------------------------------------

/**
 * A background `git gc` that the host killed leaves .git/gc.log, and while it exists git
 * refuses to run automatic cleanup again ("Please correct the root cause and remove
 * .git/gc.log"). The root cause is the memory limit, handled by CCRM_UG_LOW_MEMORY.
 */
function ccrm_ug_clear_gc_log($root, $announce = true) {
    $log = ccrm_ug_git_dir($root) . '/gc.log';
    if (is_file($log) && @unlink($log) && $announce) {
        echo "Removed a stale .git/gc.log left by an earlier git cleanup that ran out of memory.\n";
    }
}

/**
 * Tracked files that differ from HEAD. Publish output (see ccrm_ug_is_publish_output())
 * is regenerated by every update and simply discarded; anything else is saved as a
 * patch first. Never stashed: a stash popped after the pull re-applies the stale edit on
 * top of the new code and silently reverts the fix being deployed (2026-07-10, sync.php).
 */
function ccrm_ug_set_aside_tracked_changes($root) {
    $dirty = ccrm_ug_paths($root, 'diff --name-only --no-renames -z HEAD');
    if (empty($dirty)) {
        return;
    }

    $local = [];
    foreach ($dirty as $file) {
        if (ccrm_ug_is_publish_output($root, $file)) {
            echo "Restoring $file to avoid conflict...\n";
        } else {
            $local[] = $file;
        }
    }

    if (!empty($local)) {
        $patch = ccrm_ug_backup_dir($root) . '/local-changes.patch';
        $rc = ccrm_ug_in($root, function () use ($local, $patch) {
            exec('git diff --binary --no-renames HEAD -- ' . ccrm_ug_args($local)
                . ' > ' . escapeshellarg($patch) . ' 2>/dev/null', $o, $rc);
            return $rc;
        });
        if ($rc !== 0 || !is_file($patch) || filesize($patch) === 0) {
            throw new RuntimeException(
                "could not save the local changes to tracked files, so they were left as they are:\n"
                . "  - " . implode("\n  - ", $local)
            );
        }
        echo ccrm_ug_warn('Local changes to tracked files were saved and then discarded') . " (git is the source of truth):\n";
        foreach ($local as $file) {
            echo "  - $file\n";
        }
        echo "  Saved in: $patch\n";
        echo "  To look at them again: git apply --stat " . escapeshellarg($patch) . "\n";
    }

    // Back to HEAD: files HEAD has are checked out from it (index and working tree);
    // files only staged here (not in HEAD) are unstaged and stay on disk as untracked.
    $inHead = [];
    foreach ($dirty as $file) {
        if (ccrm_ug_git($root, 'cat-file -e ' . escapeshellarg('HEAD:' . $file), $o) === 0) {
            $inHead[] = $file;
        } else {
            ccrm_ug_git($root, 'rm --cached -q --ignore-unmatch -- ' . escapeshellarg($file), $o, true);
        }
    }
    foreach (array_chunk($inHead, 100) as $chunk) {
        if (ccrm_ug_git($root, 'checkout HEAD -- ' . ccrm_ug_args($chunk), $out, true) !== 0) {
            throw new RuntimeException("could not restore tracked files:\n" . implode("\n", $out));
        }
    }
}

/**
 * Files that are expected to go dirty on the server and are always safe to discard:
 *
 *  - index.html: overwritten every publish by the dist/ copy with build-specific markup.
 *  - vendor/composer/installed.php: `composer install` re-stamps it on every run.
 *  - dist/: generated build output committed from the build machine; the server has no
 *    build step, so the pulled version is always authoritative.
 *  - every root file that also exists under public/ (api/*.php, sync.php, sw.js, ...):
 *    the repo root IS the docroot and the publish step copies public/ -> dist/ -> root on
 *    every run, so the root copy is publish OUTPUT. If a commit ever edits
 *    public/api/x.php without mirroring api/x.php, the root copy stays "modified"
 *    forever; that blocked deploys after v1.8.28/v1.8.30 (api/agent_utils.php).
 *
 * Files under public/ itself are not publish output (nothing writes there).
 */
function ccrm_ug_is_publish_output($root, $file) {
    if (in_array($file, ['index.html', 'vendor/composer/installed.php'], true) || strpos($file, 'dist/') === 0) {
        return true;
    }
    return strpos($file, 'public/') !== 0 && $file !== '' && file_exists($root . '/public/' . $file);
}

/**
 * Untracked files at paths the target commit adds would make the checkout refuse
 * ("untracked working tree files would be overwritten"). Move them aside.
 */
function ccrm_ug_set_aside_colliding_untracked($root, $target) {
    $moved = [];
    foreach (ccrm_ug_paths($root, 'diff --name-only --no-renames -z --diff-filter=A HEAD ' . escapeshellarg($target)) as $file) {
        $path = $root . '/' . $file;
        if (!file_exists($path) && !is_link($path)) {
            continue;
        }
        $dest = ccrm_ug_backup_dir($root) . '/untracked/' . $file;
        if (!is_dir(dirname($dest))) {
            mkdir(dirname($dest), 0700, true);
        }
        if (!@rename($path, $dest)) {
            throw new RuntimeException("could not move the untracked file '$file' out of the way of the new code.");
        }
        $moved[] = $file;
    }
    if (!empty($moved)) {
        echo ccrm_ug_warn('Untracked files the new code adds were moved aside') . ":\n";
        foreach ($moved as $file) {
            echo "  - $file\n";
        }
        echo "  Saved in: " . ccrm_ug_backup_dir($root) . "/untracked/\n";
    }
}

/**
 * Check out $target as local branch $branch. A fast-forward is the normal case. When the
 * checkout has history the target does not (another branch's builds, a rewritten branch,
 * a commit made on the server), the switch was already cleared by the plan.
 */
function ccrm_ug_move_to_target($root, $branch, $target, $fastForward) {
    $head = ccrm_ug_rev($root, 'HEAD');
    $new = ccrm_ug_rev($root, $target);

    if ($head === $new && ccrm_ug_current_branch($root) === $branch) {
        echo "Already up to date.\n";
        ccrm_ug_set_upstream($root, $branch);
        return;
    }

    // `checkout -B` moves HEAD off its commit and resets the local branch $branch: keep
    // whatever either holds that the remote does not.
    ccrm_ug_keep_unpublished($root, 'HEAD', 'This checkout had commits that are not on GitHub');
    $local = ccrm_ug_rev($root, 'refs/heads/' . $branch);
    if ($local !== '' && $local !== $head) {
        ccrm_ug_keep_unpublished($root, 'refs/heads/' . $branch, "Local branch '$branch' had commits that are not on GitHub");
    }

    if (!$fastForward) {
        echo "This checkout is on other history (e.g. an earlier deploy branch); moving it to origin/$branch.\n";
        echo "Previous commit: " . substr($head, 0, 12) . " (`git checkout " . substr($head, 0, 12) . "` shows it again).\n";
    }

    $rc = ccrm_ug_git($root, 'checkout -q -B ' . escapeshellarg($branch) . ' ' . escapeshellarg($target), $out, true);
    if ($rc !== 0) {
        throw new RuntimeException("could not check out origin/$branch:\n" . implode("\n", $out));
    }
    ccrm_ug_set_upstream($root, $branch);
    echo "Checked out origin/$branch (" . substr($new, 0, 8) . ").\n";
}

/** Commits reachable from $ref and from no remote-tracking ref get a backup branch. */
function ccrm_ug_keep_unpublished($root, $ref, $headline) {
    ccrm_ug_git($root, 'log --oneline --no-decorate -n 10 ' . escapeshellarg($ref) . ' --not --remotes', $unpublished);
    $unpublished = array_values(array_filter($unpublished, 'strlen'));
    if (empty($unpublished)) {
        return;
    }
    $name = 'kprnq-backup/' . ccrm_ug_stamp();
    for ($n = 2; ccrm_ug_rev($root, 'refs/heads/' . $name) !== ''; $n++) {
        $name = 'kprnq-backup/' . ccrm_ug_stamp() . '-' . $n;
    }
    if (ccrm_ug_git($root, 'branch ' . escapeshellarg($name) . ' ' . escapeshellarg($ref), $out, true) !== 0) {
        throw new RuntimeException("could not back up the local commits to branch '$name', so nothing was moved:\n" . implode("\n", $out));
    }
    echo ccrm_ug_warn($headline) . "; they are kept in branch '$name':\n";
    foreach ($unpublished as $line) {
        echo "  $line\n";
    }
}

// ---- helpers ------------------------------------------------------------------------

/** Run $fn with the checkout as working directory (git 1.8.3 has no `git -C`). */
function ccrm_ug_in($root, callable $fn) {
    $cwd = getcwd();
    if (!@chdir($root)) {
        throw new RuntimeException("cannot enter the checkout directory $root.");
    }
    try {
        return $fn();
    } finally {
        if ($cwd !== false) {
            chdir($cwd);
        }
    }
}

/**
 * Run git in $root. $out gets stdout lines; with $withStderr also stderr (for commands
 * whose output is only shown in an error, never parsed). Returns the exit code.
 */
function ccrm_ug_git($root, $args, &$out, $withStderr = false) {
    $out = [];
    return ccrm_ug_in($root, function () use ($args, &$out, $withStderr) {
        exec('git ' . $args . ($withStderr ? ' 2>&1' : ' 2>/dev/null'), $out, $rc);
        return $rc;
    });
}

/** Same, with git's output shown to the operator (progress of a fetch). */
function ccrm_ug_git_passthru($root, $args) {
    return ccrm_ug_in($root, function () use ($args) {
        passthru('git ' . $args, $rc);
        return $rc;
    });
}

/** Paths from a `-z` git command: NUL-separated, so no quoting of unusual names. */
function ccrm_ug_paths($root, $args) {
    if (ccrm_ug_git($root, $args, $out) !== 0) {
        return [];
    }
    return array_values(array_unique(array_filter(explode("\0", implode("\n", $out)), 'strlen')));
}

function ccrm_ug_args(array $files) {
    return implode(' ', array_map('escapeshellarg', $files));
}

function ccrm_ug_rev($root, $ref) {
    ccrm_ug_git($root, 'rev-parse --verify -q ' . escapeshellarg($ref . '^{commit}'), $out);
    return trim((string) reset($out));
}

function ccrm_ug_current_branch($root) {
    $rc = ccrm_ug_git($root, 'symbolic-ref -q --short HEAD', $out);
    return $rc === 0 ? trim((string) reset($out)) : '';
}

function ccrm_ug_set_upstream($root, $branch) {
    ccrm_ug_git($root, 'branch -q --set-upstream-to=' . escapeshellarg('origin/' . $branch) . ' ' . escapeshellarg($branch), $o);
}

/** The numeric part of VERSION in src/utils/version.ts at $ref ("1.14.24"), or null. */
function ccrm_ug_version_at($root, $ref) {
    if (ccrm_ug_git($root, 'show ' . escapeshellarg($ref . ':src/utils/version.ts'), $out) !== 0) {
        return null;
    }
    return preg_match('/VERSION\s*=\s*"(\d+(?:\.\d+)*)/', implode("\n", $out), $m) ? $m[1] : null;
}

function ccrm_ug_git_dir($root) {
    ccrm_ug_git($root, 'rev-parse --git-dir', $out);
    $dir = trim((string) reset($out));
    if ($dir === '') {
        return $root . '/.git';
    }
    if ($dir[0] !== '/' && !preg_match('#^[A-Za-z]:[\\\\/]#', $dir)) {
        $dir = $root . '/' . $dir;
    }
    return is_dir($dir) ? $dir : $root . '/.git';
}

/** One backup folder per update run, created on first use. */
function ccrm_ug_backup_dir($root) {
    static $dirs = [];
    if (!isset($dirs[$root])) {
        $dir = ccrm_ug_git_dir($root) . '/kprnq-backups/' . ccrm_ug_stamp();
        if (!is_dir($dir) && !mkdir($dir, 0700, true)) {
            throw new RuntimeException("could not create the backup folder $dir.");
        }
        $dirs[$root] = $dir;
    }
    return $dirs[$root];
}

function ccrm_ug_stamp() {
    static $stamp = null;
    if ($stamp === null) {
        $stamp = date('Ymd-His');
    }
    return $stamp;
}

function ccrm_ug_warn($text) {
    $isTty = function_exists('posix_isatty') && defined('STDOUT') && posix_isatty(STDOUT);
    return $isTty ? "\033[33m{$text}\033[0m" : $text;
}
