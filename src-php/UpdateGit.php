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
 *     the remote                      -> branch kprnq-backup/<time>
 *
 * (.git/ is never served: the docroot .htaccess answers 404 for it.)
 *
 * Handled automatically:
 *
 *   - Switching branches. `git config ccrm.deployBranch <new>` on a checkout that sits on
 *     another branch's history (e.g. 1.14-css -> 1.14-orange) used to die on "Not possible
 *     to fast-forward". Now the checkout moves to origin/<new>.
 *   - Retired branches. A branch whose last commit carries deploy/branch-successor.txt
 *     (one line: the successor branch) is followed to that successor, and the install's
 *     ccrm.deployBranch is rewritten, so retiring a branch upstream moves every install
 *     on it at its next update.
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
 *
 * Failures throw RuntimeException; kprnq prints the message and exits 1.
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

    echo "Checking git status...\n";
    ccrm_ug_set_aside_tracked_changes($root);

    $branch = ccrm_ug_follow_successors($root, $branch, $branchSource);
    $target = 'refs/remotes/origin/' . $branch;

    ccrm_ug_set_aside_colliding_untracked($root, $target);
    ccrm_ug_move_to_target($root, $branch, $target, $branchSource);

    return $branch;
}

/**
 * Run git's housekeeping once, in the foreground, with small memory limits. Never fatal:
 * a repository that is not repacked works exactly the same, only a little bigger.
 */
function ccrm_update_git_housekeeping($root) {
    $rc = ccrm_ug_git($root, CCRM_UG_LOW_MEMORY . ' -c gc.autoDetach=false gc --auto --quiet', $out);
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

// ---- steps ------------------------------------------------------------------------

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
    ccrm_ug_git($root, 'diff --name-only --no-renames HEAD', $dirty);
    $dirty = array_values(array_unique(array_filter(array_map('trim', $dirty), 'strlen')));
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
        $rc = ccrm_ug_git($root, 'diff --binary --no-renames --output=' . escapeshellarg($patch)
            . ' HEAD -- ' . ccrm_ug_args($local), $out);
        if ($rc !== 0 || !is_file($patch)) {
            throw new RuntimeException(
                "could not save the local changes to tracked files before discarding them:\n"
                . "  - " . implode("\n  - ", $local) . "\n"
                . implode("\n", $out)
            );
        }
        echo ccrm_ug_warn('Local changes to tracked files were saved and then discarded') . " (git is the source of truth):\n";
        foreach ($local as $file) {
            echo "  - $file\n";
        }
        echo "  Saved in: $patch\n";
        echo "  To look at them again: git apply --check " . escapeshellarg($patch) . "\n";
    }

    // Back to HEAD: files HEAD has are checked out from it (index and working tree);
    // files only staged here (not in HEAD) are unstaged and stay on disk as untracked.
    $inHead = [];
    foreach ($dirty as $file) {
        if (ccrm_ug_git($root, 'cat-file -e ' . escapeshellarg('HEAD:' . $file), $o) === 0) {
            $inHead[] = $file;
        } else {
            ccrm_ug_git($root, 'rm --cached -q --ignore-unmatch -- ' . escapeshellarg($file), $o);
        }
    }
    foreach (array_chunk($inHead, 100) as $chunk) {
        if (ccrm_ug_git($root, 'checkout HEAD -- ' . ccrm_ug_args($chunk), $out) !== 0) {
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
 * Fetch origin/$branch and follow deploy/branch-successor.txt from branch to branch.
 */
function ccrm_ug_follow_successors($root, $branch, $branchSource) {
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
        if ($branchSource === 'CCRM_DEPLOY_BRANCH') {
            echo "Following '$successor' for this run. CCRM_DEPLOY_BRANCH still says '$branch': update or remove it.\n";
        } elseif (ccrm_ug_git($root, 'config ccrm.deployBranch ' . escapeshellarg($successor), $o) === 0) {
            echo "This install follows '$successor' from now on (git config ccrm.deployBranch).\n";
        } else {
            echo ccrm_ug_warn('Warning:') . " could not record it in git config; following '$successor' for this run.\n";
        }
        $branch = $successor;
    }
}

function ccrm_ug_fetch($root, $branch) {
    echo "Fetching origin/$branch...\n";
    $refspec = '+refs/heads/' . $branch . ':refs/remotes/origin/' . $branch;
    $rc = ccrm_ug_git_passthru($root, CCRM_UG_NO_AUTO_GC . ' fetch origin ' . escapeshellarg($refspec));
    if ($rc !== 0) {
        throw new RuntimeException(
            "could not fetch branch '$branch' from origin. Check the network, and that the branch exists:\n"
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
            && ccrm_ug_git($root, 'check-ref-format --branch ' . escapeshellarg($line), $o) === 0;
        if (!$valid) {
            echo ccrm_ug_warn('Warning:') . " ignoring an invalid successor '$line' in origin/$branch:" . CCRM_UG_SUCCESSOR_FILE . ".\n";
            return '';
        }
        return $line;
    }
    return '';
}

/**
 * Untracked files at paths the target commit adds would make the checkout refuse
 * ("untracked working tree files would be overwritten"). Move them aside.
 */
function ccrm_ug_set_aside_colliding_untracked($root, $target) {
    ccrm_ug_git($root, 'diff --name-only --no-renames --diff-filter=A HEAD ' . escapeshellarg($target), $added);
    $moved = [];
    foreach ($added as $file) {
        $file = trim($file);
        $path = $root . '/' . $file;
        if ($file === '' || (!file_exists($path) && !is_link($path))) {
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
 * a commit made on the server), the switch is still made unless it is unsafe.
 */
function ccrm_ug_move_to_target($root, $branch, $target, $branchSource) {
    $head = ccrm_ug_rev($root, 'HEAD');
    $new = ccrm_ug_rev($root, $target);
    $current = ccrm_ug_current_branch($root);

    if ($head === $new && $current === $branch) {
        echo "Already up to date.\n";
        ccrm_ug_set_upstream($root, $branch);
        return;
    }

    $fastForward = ccrm_ug_git($root, 'merge-base --is-ancestor HEAD ' . escapeshellarg($target), $o) === 0;
    if (!$fastForward) {
        ccrm_ug_check_switch_allowed($root, $branch, $target, $branchSource);

        ccrm_ug_git($root, 'log --oneline --no-decorate -n 10 HEAD --not --remotes', $unpublished);
        if (!empty($unpublished)) {
            $backup = 'kprnq-backup/' . ccrm_ug_stamp();
            if (ccrm_ug_git($root, 'branch ' . escapeshellarg($backup) . ' HEAD', $out) !== 0) {
                throw new RuntimeException("could not back up the local commits to branch '$backup':\n" . implode("\n", $out));
            }
            echo ccrm_ug_warn('This checkout had commits that are not on GitHub') . "; they are kept in branch '$backup':\n";
            foreach ($unpublished as $line) {
                echo "  $line\n";
            }
        } else {
            echo "This checkout is on other history (all of it already on GitHub, e.g. an earlier deploy\n";
            echo "branch); moving it to origin/$branch.\n";
        }
        echo "Previous commit: " . substr($head, 0, 12) . " (`git checkout " . substr($head, 0, 12) . "` shows it again).\n";
    }

    $rc = ccrm_ug_git($root, 'checkout -q -B ' . escapeshellarg($branch) . ' ' . escapeshellarg($target), $out);
    if ($rc !== 0) {
        throw new RuntimeException("could not check out origin/$branch:\n" . implode("\n", $out));
    }
    ccrm_ug_set_upstream($root, $branch);
    echo "Checked out origin/$branch (" . substr($new, 0, 8) . ").\n";
}

function ccrm_ug_check_switch_allowed($root, $branch, $target, $branchSource) {
    if ($branchSource === 'CCRM_DEPLOY_BRANCH') {
        throw new RuntimeException(
            "origin/$branch is not a fast-forward of this checkout, and the branch comes from\n"
            . "CCRM_DEPLOY_BRANCH. That variable is a one-off override and never moves a checkout to\n"
            . "other history (left exported in a shell profile it goes stale unnoticed). To make\n"
            . "this install follow '$branch', record it once:\n"
            . "  git config ccrm.deployBranch " . escapeshellarg($branch) . "\n"
            . "  unset CCRM_DEPLOY_BRANCH"
        );
    }

    $from = ccrm_ug_version_at($root, 'HEAD');
    $to = ccrm_ug_version_at($root, $target);
    if ($from !== null && $to !== null && version_compare($to, $from, '<') && getenv('CCRM_UPDATE_ALLOW_DOWNGRADE') !== '1') {
        throw new RuntimeException(
            "origin/$branch has version $to, older than the $from this checkout runs.\n"
            . "Moving to older code is refused: database migrations only go forward. Check\n"
            . "`git config ccrm.deployBranch` (now '$branch'). To downgrade anyway, once:\n"
            . "  CCRM_UPDATE_ALLOW_DOWNGRADE=1 php kprnq update"
        );
    }
}

// ---- helpers ----------------------------------------------------------------------

/** Run git in $root; output lines (stdout + stderr) into $out; returns the exit code. */
function ccrm_ug_git($root, $args, &$out) {
    $out = [];
    exec('git -C ' . escapeshellarg($root) . ' ' . $args . ' 2>&1', $out, $rc);
    return $rc;
}

/** Same, with git's output shown to the operator (progress of a fetch). */
function ccrm_ug_git_passthru($root, $args) {
    passthru('git -C ' . escapeshellarg($root) . ' ' . $args, $rc);
    return $rc;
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
    $rc = ccrm_ug_git($root, 'rev-parse --absolute-git-dir', $out);
    $dir = $rc === 0 ? trim((string) reset($out)) : '';
    return $dir !== '' ? $dir : $root . '/.git';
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
