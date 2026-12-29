<?php
/**
 * Unit + loopback RFC 3501 mock-server test suite for public/api/imap_client.php.
 *
 *   php scripts/test-imap-client.php
 *   CCRM_API_DIR=/var/www/html/api php /tmp/test-imap-client.php
 *
 * Zero external dependencies and zero network traffic (binds 127.0.0.1 ephemeral port only).
 */

$api = getenv('CCRM_API_DIR') ?: __DIR__ . '/../public/api';
require_once $api . '/imap_client.php';
require_once $api . '/mail_broker.php';

$fails = 0;
$pass = 0;
$check = function (string $name, bool $ok, string $detail = '') use (&$fails, &$pass) {
    if ($ok) {
        $pass++;
        echo "ok   $name\n";
    } else {
        $fails++;
        echo "FAIL $name" . ($detail !== '' ? "  [$detail]" : '') . "\n";
    }
};

// ── 1. Unit tests (no sockets) ────────────────────────────────────────────────
$p1 = ccrm_imap_parse_mailbox('{imap.example.com:993/imap/ssl/validate-cert}INBOX');
$check('parse ssl validate-cert mailbox',
    $p1['host'] === 'imap.example.com' && $p1['port'] === 993 && $p1['ssl'] === true && $p1['tls'] === false && $p1['validate_cert'] === true && $p1['folder'] === 'INBOX',
    json_encode($p1));

$p2 = ccrm_imap_parse_mailbox('{mail.internal:143/imap/tls/novalidate-cert}[Gmail]/Sent Mail');
$check('parse tls novalidate-cert mailbox',
    $p2['host'] === 'mail.internal' && $p2['port'] === 143 && $p2['ssl'] === false && $p2['tls'] === true && $p2['validate_cert'] === false && $p2['folder'] === '[Gmail]/Sent Mail',
    json_encode($p2));

$p3 = ccrm_imap_parse_mailbox('{[::1]:1143/imap/notls}');
$check('parse IPv6 notls mailbox',
    $p3['host'] === '::1' && $p3['port'] === 1143 && $p3['ssl'] === false && $p3['tls'] === false && $p3['validate_cert'] === true && $p3['folder'] === '',
    json_encode($p3));

$skFolder = '[Gmail]/Odoslaná pošta';
$huFolder = '[Gmail]/Elküldött levelek';
$ampFolder = 'R&D / Notes';
$check('MUTF-7 round-trip Slovak folder', ccrm_imap_mutf7_decode(ccrm_imap_mutf7_encode($skFolder)) === $skFolder, ccrm_imap_mutf7_encode($skFolder));
$check('MUTF-7 round-trip Hungarian folder', ccrm_imap_mutf7_decode(ccrm_imap_mutf7_encode($huFolder)) === $huFolder, ccrm_imap_mutf7_encode($huFolder));
$check('MUTF-7 escapes literal ampersand', ccrm_imap_mutf7_encode($ampFolder) === 'R&-D / Notes' && ccrm_imap_mutf7_decode('R&-D / Notes') === $ampFolder);
$check('ccrm_imap_utf8 decodes MUTF-7 Sent folder', ccrm_imap_utf8(ccrm_imap_mutf7_encode($skFolder)) === $skFolder);
$check('ccrm_imap_utf8 decodes RFC 2047 B/Q words', ccrm_imap_utf8('=?UTF-8?B?UMOhbiBOb3bDoWs=?= =?UTF-8?Q?_=C5=A1t=C3=BAdia?=') === 'Pán Novák štúdia');

// S-expression parser with bracketed header-field key + literal
$segs = [
    ['text' => '* 7 FETCH (UID 42 FLAGS (\Seen \Flagged) BODY[HEADER.FIELDS (REFERENCES)] ', 'literal' => false],
    ['text' => "References: <a@x> <b@y>\r\n\r\n", 'literal' => true],
    ['text' => ' BODY[1.2] ', 'literal' => false],
    ['text' => "NIL (not atom)", 'literal' => true],
    ['text' => ')', 'literal' => false],
];
$parsedFetch = ccrm_imap_parse_fetch_line($segs);
$check('S-expression parser keeps bracketed keys and literals distinct from NIL/parens',
    $parsedFetch !== null
    && $parsedFetch['msgno'] === 7
    && CcrmImapSexpParser::unwrapString($parsedFetch['items']['UID']) === '42'
    && CcrmImapSexpParser::unwrapString($parsedFetch['items']['BODY[1.2]']) === 'NIL (not atom)'
    && str_contains((string)CcrmImapSexpParser::unwrapString($parsedFetch['items']['BODY[HEADER.FIELDS (REFERENCES)]']), '<b@y>'),
    json_encode($parsedFetch));

// BODYSTRUCTURE parsing: multipart/mixed containing multipart/alternative + PDF with RFC 2231 filename*
$bsRaw = [
    ['text' => '((("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "QUOTED-PRINTABLE" 42 2 NIL NIL NIL)("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "7BIT" 60 3 NIL NIL NIL) "ALTERNATIVE" ("BOUNDARY" "alt") NIL NIL)("APPLICATION" "PDF" ("NAME*" "UTF-8\'\'ponuka_%C5%A1pec.pdf") NIL NIL "BASE64" 512 NIL ("ATTACHMENT" ("FILENAME*" "UTF-8\'\'ponuka_%C5%A1pec.pdf")) NIL) "MIXED" ("BOUNDARY" "mix") NIL NIL)', 'literal' => false],
];
$bsTokens = (new CcrmImapSexpParser($bsRaw))->parseAll();
$bsObj = ccrm_imap_parse_bodystructure($bsTokens[0]);
$atts = $bsObj ? get_attachments_from_structure($bsObj) : [];
$part11 = $bsObj ? find_structure_part($bsObj, '1.1') : null;
$part2 = $bsObj ? find_structure_part($bsObj, '2') : null;
$check('BODYSTRUCTURE parses nested multipart/alternative + RFC 2231 UTF-8 attachment filename',
    $bsObj !== null && $bsObj->type === 1 && $bsObj->subtype === 'MIXED'
    && count($bsObj->parts) === 2
    && $part11 && $part11->type === 0 && $part11->subtype === 'PLAIN' && $part11->encoding === 4
    && $part2 && $part2->type === 3 && $part2->subtype === 'PDF' && $part2->encoding === 3
    && count($atts) === 1 && $atts[0]['part_num'] === 2 && $atts[0]['name'] === 'ponuka_špec.pdf',
    json_encode([$atts, $bsObj]));

// message/rfc822 embedded body
$rfc822Raw = [
    ['text' => '("MESSAGE" "RFC822" NIL NIL NIL "7BIT" 256 NIL ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 10 1) 12 NIL NIL NIL)', 'literal' => false],
];
$rfc822Tokens = (new CcrmImapSexpParser($rfc822Raw))->parseAll();
$rfc822Obj = ccrm_imap_parse_bodystructure($rfc822Tokens[0]);
$check('BODYSTRUCTURE parses embedded message/rfc822 part',
    $rfc822Obj !== null && $rfc822Obj->type === 2 && $rfc822Obj->subtype === 'RFC822'
    && isset($rfc822Obj->parts[0]) && $rfc822Obj->parts[0]->type === 0 && $rfc822Obj->parts[0]->subtype === 'PLAIN',
    json_encode($rfc822Obj));

// ── 2. Loopback RFC 3501 mock IMAP server ─────────────────────────────────────
$serverCode = <<<'PHP'
<?php
$caps = getenv('MOCK_NO_MOVE') ? 'IMAP4rev1 AUTH=PLAIN' : 'IMAP4rev1 MOVE AUTH=PLAIN';
$skSentMutf7 = getenv('MOCK_SK_SENT');
$sock = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
if (!$sock) { fwrite(STDERR, "bind failed: $errstr\n"); exit(1); }
$name = stream_socket_get_name($sock, false);
echo $name . "\n";
fflush(STDOUT);

$pdfBytes = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n";
$pdfB64 = rtrim(chunk_split(base64_encode($pdfBytes), 76, "\r\n"));
$plainText = "Dobrý deň, posielam ponuku.";
$htmlText = "<p>Dobrý deň, posielam <b>ponuku</b>.</p>";

$mailboxes = [
    'INBOX' => [
        'uidvalidity' => 1001,
        'nextuid' => 12,
        'messages' => [
            10 => [
                'uid' => 10,
                'flags' => ['\\Recent'],
                'internaldate' => '29-Dec-2026 10:00:00 +0100',
                'date' => 'Tue, 29 Dec 2026 10:00:00 +0100',
                'from_personal' => 'Ján Novák',
                'from_mailbox' => 'jan',
                'from_host' => 'cust.sk',
                'to_personal' => 'Sales',
                'to_mailbox' => 'info',
                'to_host' => 'test.local',
                'subject' => '=?UTF-8?B?UMOhbiBub3bDoSBwb251a2E=?=',
                'message_id' => '<msg10@cust.sk>',
                'in_reply_to' => '<orig1@test.local>',
                'references' => '<root0@test.local> <orig1@test.local>',
                'size' => 1024,
                'plain' => $plainText,
                'html' => $htmlText,
                'pdf_name' => 'ponuka.pdf',
                'pdf_b64' => $pdfB64,
                'multipart' => true,
            ],
            11 => [
                'uid' => 11,
                'flags' => ['\\Seen'],
                'internaldate' => '28-Dec-2026 09:00:00 +0100',
                'date' => 'Mon, 28 Dec 2026 09:00:00 +0100',
                'from_personal' => '',
                'from_mailbox' => 'old',
                'from_host' => 'cust.sk',
                'to_personal' => '',
                'to_mailbox' => 'info',
                'to_host' => 'test.local',
                'subject' => 'Old plain message',
                'message_id' => '<msg11@cust.sk>',
                'in_reply_to' => '',
                'references' => '',
                'size' => 180,
                'plain' => 'Plain single part body',
                'html' => '',
                'multipart' => false,
            ],
        ],
    ],
    $skSentMutf7 => ['uidvalidity' => 2002, 'nextuid' => 1, 'messages' => []],
    'Trash' => ['uidvalidity' => 3003, 'nextuid' => 1, 'messages' => []],
];

$imapQ = fn(string $s) => '"' . str_replace(['\\', '"'], ['\\\\', '\\"'], $s) . '"';
$addrList = fn(string $p, string $m, string $h) => '((' . ($p !== '' ? $imapQ($p) : 'NIL') . ' NIL ' . $imapQ($m) . ' ' . $imapQ($h) . '))';

$readArg = function ($conn, string &$rest): string {
    $rest = ltrim($rest);
    if ($rest === '') return '';
    if (preg_match('/^\{(\d+)\}$/', $rest, $m)) {
        fwrite($conn, "+ Ready for literal data\r\n");
        $bytes = '';
        $rem = (int)$m[1];
        while ($rem > 0) {
            $c = fread($conn, $rem);
            if ($c === false || $c === '') break;
            $bytes .= $c;
            $rem -= strlen($c);
        }
        $tail = fgets($conn);
        $rest = $tail !== false ? rtrim($tail, "\r\n") : '';
        return $bytes;
    }
    if ($rest[0] === '"') {
        $out = '';
        $i = 1;
        $len = strlen($rest);
        while ($i < $len) {
            if ($rest[$i] === '\\' && $i + 1 < $len) {
                $out .= $rest[$i + 1];
                $i += 2;
                continue;
            }
            if ($rest[$i] === '"') {
                $rest = substr($rest, $i + 1);
                return $out;
            }
            $out .= $rest[$i];
            $i++;
        }
        $rest = '';
        return $out;
    }
    if (preg_match('/^([^\s]+)(.*)$/', $rest, $m)) {
        $rest = $m[2];
        return $m[1];
    }
    return '';
};

$seqSetMatch = function (string $spec, int $val): bool {
    foreach (explode(',', $spec) as $part) {
        if (str_contains($part, ':')) {
            [$lo, $hi] = explode(':', $part, 2);
            $loN = (int)$lo;
            $hiN = $hi === '*' ? PHP_INT_MAX : (int)$hi;
            if ($val >= $loN && $val <= $hiN) return true;
        } elseif ((int)$part === $val) {
            return true;
        }
    }
    return false;
};

$serveConn = function ($conn) use (&$mailboxes, $caps, $imapQ, $addrList, $readArg, $seqSetMatch) {
    fwrite($conn, "* OK [CAPABILITY $caps] Mock IMAP ready\r\n");
    $selected = null;
    while (($rawLine = fgets($conn)) !== false) {
        $line = rtrim($rawLine, "\r\n");
        if ($line === '') continue;
        if (!preg_match('/^(\S+)\s+(\S+)(?:\s+(.*))?$/', $line, $m)) {
            fwrite($conn, "* BAD malformed\r\n");
            continue;
        }
        $tag = $m[1];
        $cmd = strtoupper($m[2]);
        $rest = $m[3] ?? '';

        if ($cmd === 'LOGOUT') {
            fwrite($conn, "* BYE logging out\r\n$tag OK LOGOUT completed\r\n");
            break;
        }
        if ($cmd === 'CAPABILITY') {
            fwrite($conn, "* CAPABILITY $caps\r\n$tag OK CAPABILITY completed\r\n");
            continue;
        }
        if ($cmd === 'LOGIN') {
            $u = $readArg($conn, $rest);
            $p = $readArg($conn, $rest);
            if ($u === 'info@test.local' && $p === 'super-secret-pass') {
                fwrite($conn, "$tag OK [CAPABILITY $caps] LOGIN completed\r\n");
            } else {
                fwrite($conn, "$tag NO [AUTHENTICATIONFAILED] Invalid credentials\r\n");
            }
            continue;
        }
        if ($cmd === 'LIST') {
            $readArg($conn, $rest);
            $readArg($conn, $rest);
            foreach (array_keys($mailboxes) as $boxName) {
                fwrite($conn, '* LIST (\\HasNoChildren) "/" ' . $imapQ($boxName) . "\r\n");
            }
            fwrite($conn, "$tag OK LIST completed\r\n");
            continue;
        }
        if ($cmd === 'SELECT' || $cmd === 'EXAMINE') {
            $box = $readArg($conn, $rest);
            if (!isset($mailboxes[$box])) {
                fwrite($conn, "$tag NO Mailbox does not exist\r\n");
                continue;
            }
            $selected = $box;
            $mb = $mailboxes[$box];
            $cnt = count($mb['messages']);
            fwrite($conn, "* $cnt EXISTS\r\n* 0 RECENT\r\n");
            fwrite($conn, "* OK [UIDVALIDITY {$mb['uidvalidity']}] UIDs valid\r\n");
            fwrite($conn, "* OK [UIDNEXT {$mb['nextuid']}] Predicted next UID\r\n");
            fwrite($conn, "$tag OK [READ-WRITE] $cmd completed\r\n");
            continue;
        }
        if ($cmd === 'STATUS') {
            $box = $readArg($conn, $rest);
            if (!isset($mailboxes[$box])) {
                fwrite($conn, "$tag NO No such mailbox\r\n");
                continue;
            }
            $mb = $mailboxes[$box];
            $unseen = 0;
            foreach ($mb['messages'] as $msg) {
                if (!in_array('\\Seen', $msg['flags'], true)) $unseen++;
            }
            $parts = [];
            if (stripos($rest, 'MESSAGES') !== false) $parts[] = 'MESSAGES ' . count($mb['messages']);
            if (stripos($rest, 'RECENT') !== false) $parts[] = 'RECENT 0';
            if (stripos($rest, 'UNSEEN') !== false) $parts[] = 'UNSEEN ' . $unseen;
            if (stripos($rest, 'UIDNEXT') !== false) $parts[] = 'UIDNEXT ' . $mb['nextuid'];
            if (stripos($rest, 'UIDVALIDITY') !== false) $parts[] = 'UIDVALIDITY ' . $mb['uidvalidity'];
            fwrite($conn, '* STATUS ' . $imapQ($box) . ' (' . implode(' ', $parts) . ")\r\n$tag OK STATUS completed\r\n");
            continue;
        }
        if ($cmd === 'APPEND') {
            $box = $readArg($conn, $rest);
            $flags = [];
            if (preg_match('/^\s*\(([^)]*)\)(.*)$/', $rest, $fm)) {
                $flags = array_filter(preg_split('/\s+/', trim($fm[1])));
                $rest = $fm[2];
            }
            $idate = '29-Dec-2026 11:00:00 +0100';
            if (preg_match('/^\s*"([^"]+)"(.*)$/', $rest, $dm)) {
                $idate = $dm[1];
                $rest = $dm[2];
            }
            if (!preg_match('/\{(\d+)\}\s*$/', $rest, $lm)) {
                fwrite($conn, "$tag BAD missing literal\r\n");
                continue;
            }
            fwrite($conn, "+ Ready for literal data\r\n");
            $len = (int)$lm[1];
            $rawMsg = '';
            while (strlen($rawMsg) < $len) {
                $c = fread($conn, $len - strlen($rawMsg));
                if ($c === false || $c === '') break;
                $rawMsg .= $c;
            }
            fgets($conn); // trailing CRLF
            if (!isset($mailboxes[$box])) {
                fwrite($conn, "$tag NO [TRYCREATE] Mailbox missing\r\n");
                continue;
            }
            $uid = $mailboxes[$box]['nextuid']++;
            $subj = '';
            if (preg_match('/^Subject:\s*(.+)$/mi', $rawMsg, $sm)) $subj = trim($sm[1]);
            $mid = '<appended-' . $uid . '@test.local>';
            if (preg_match('/^Message-ID:\s*(.+)$/mi', $rawMsg, $mm)) $mid = trim($mm[1]);
            $bodySplit = preg_split('/\r?\n\r?\n/', $rawMsg, 2);
            $bodyTxt = $bodySplit[1] ?? '';
            $mailboxes[$box]['messages'][$uid] = [
                'uid' => $uid,
                'flags' => array_values($flags),
                'internaldate' => $idate,
                'date' => $idate,
                'from_personal' => 'CRM User',
                'from_mailbox' => 'info',
                'from_host' => 'test.local',
                'to_personal' => 'Client',
                'to_mailbox' => 'client',
                'to_host' => 'cust.sk',
                'subject' => $subj,
                'message_id' => $mid,
                'in_reply_to' => '',
                'references' => '',
                'size' => strlen($rawMsg),
                'plain' => $bodyTxt,
                'html' => '',
                'multipart' => false,
            ];
            fwrite($conn, "$tag OK [APPENDUID {$mailboxes[$box]['uidvalidity']} $uid] APPEND completed\r\n");
            continue;
        }
        $isUid = false;
        if ($cmd === 'UID' && preg_match('/^\s*(\S+)(?:\s+(.*))?$/', $rest, $um)) {
            $isUid = true;
            $cmd = strtoupper($um[1]);
            $rest = $um[2] ?? '';
        }
        if ($selected === null) {
            fwrite($conn, "$tag BAD No mailbox selected\r\n");
            continue;
        }
        $mb = &$mailboxes[$selected];
        $ordered = array_values($mb['messages']);

        if ($cmd === 'SEARCH') {
            $out = [];
            $wantUnseen = stripos($rest, 'UNSEEN') !== false;
            $sinceTs = null;
            if (preg_match('/SINCE\s+"?([^"\s]+)"?/i', $rest, $sm)) {
                $sinceTs = strtotime($sm[1] . ' 00:00:00');
            }
            foreach ($ordered as $idx => $msg) {
                if ($wantUnseen && in_array('\\Seen', $msg['flags'], true)) continue;
                if ($sinceTs !== null && strtotime($msg['internaldate']) < $sinceTs) continue;
                $out[] = $isUid ? $msg['uid'] : ($idx + 1);
            }
            fwrite($conn, '* SEARCH' . ($out ? ' ' . implode(' ', $out) : '') . "\r\n$tag OK SEARCH completed\r\n");
            continue;
        }
        if ($cmd === 'FETCH') {
            if (!preg_match('/^\s*([0-9,:.*]+)\s+\((.+)\)\s*$/', $rest, $fm)) {
                fwrite($conn, "$tag BAD bad fetch\r\n");
                continue;
            }
            $seqSpec = $fm[1];
            $want = strtoupper($fm[2]);
            foreach ($ordered as $idx => $msg) {
                $seqno = $idx + 1;
                $keyVal = $isUid ? $msg['uid'] : $seqno;
                if (!$seqSetMatch($seqSpec, $keyVal)) continue;
                $respParts = [];
                if (str_contains($want, 'UID')) {
                    $respParts[] = 'UID ' . $msg['uid'];
                }
                if (str_contains($want, 'FLAGS')) {
                    $respParts[] = 'FLAGS (' . implode(' ', $msg['flags']) . ')';
                }
                if (str_contains($want, 'INTERNALDATE')) {
                    $respParts[] = 'INTERNALDATE ' . $imapQ($msg['internaldate']);
                }
                if (str_contains($want, 'RFC822.SIZE')) {
                    $respParts[] = 'RFC822.SIZE ' . $msg['size'];
                }
                if (str_contains($want, 'ENVELOPE')) {
                    $env = '(' . $imapQ($msg['date']) . ' ' . $imapQ($msg['subject'])
                        . ' ' . $addrList($msg['from_personal'], $msg['from_mailbox'], $msg['from_host'])
                        . ' ' . $addrList($msg['from_personal'], $msg['from_mailbox'], $msg['from_host'])
                        . ' ' . $addrList($msg['from_personal'], $msg['from_mailbox'], $msg['from_host'])
                        . ' ' . $addrList($msg['to_personal'], $msg['to_mailbox'], $msg['to_host'])
                        . ' NIL NIL '
                        . ($msg['in_reply_to'] !== '' ? $imapQ($msg['in_reply_to']) : 'NIL') . ' '
                        . $imapQ($msg['message_id']) . ')';
                    $respParts[] = 'ENVELOPE ' . $env;
                }
                if (str_contains($want, 'BODY[HEADER.FIELDS') || str_contains($want, 'BODY.PEEK[HEADER.FIELDS')) {
                    $refHdr = $msg['references'] !== '' ? "References: {$msg['references']}\r\n\r\n" : "\r\n";
                    $respParts[] = 'BODY[HEADER.FIELDS (REFERENCES)] {' . strlen($refHdr) . "}\r\n" . $refHdr;
                }
                if (str_contains($want, 'BODYSTRUCTURE')) {
                    if (!empty($msg['multipart'])) {
                        $bs = '((("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "8BIT" ' . strlen($msg['plain']) . ' 1 NIL NIL NIL)'
                            . '("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "8BIT" ' . strlen($msg['html']) . ' 1 NIL NIL NIL) "ALTERNATIVE" ("BOUNDARY" "alt") NIL NIL)'
                            . '("APPLICATION" "PDF" ("NAME" ' . $imapQ($msg['pdf_name']) . ') NIL NIL "BASE64" ' . strlen($msg['pdf_b64']) . ' NIL ("ATTACHMENT" ("FILENAME" ' . $imapQ($msg['pdf_name']) . ')) NIL) "MIXED" ("BOUNDARY" "mix") NIL NIL)';
                    } else {
                        $bs = '("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "8BIT" ' . strlen($msg['plain']) . ' 1 NIL NIL NIL)';
                    }
                    $respParts[] = 'BODYSTRUCTURE ' . $bs;
                }
                if (preg_match('/BODY(?:\.PEEK)?\[([0-9.]+|TEXT)\]/i', $want, $bm)) {
                    $sec = strtoupper($bm[1]);
                    $isPeek = stripos($want, 'BODY.PEEK[') !== false;
                    if (!$isPeek && !in_array('\\Seen', $msg['flags'], true)) {
                        $mb['messages'][$msg['uid']]['flags'][] = '\\Seen';
                    }
                    $payload = '';
                    if ($sec === '1.1' || $sec === 'TEXT') $payload = $msg['plain'];
                    elseif ($sec === '1.2') $payload = $msg['html'];
                    elseif ($sec === '2' && !empty($msg['pdf_b64'])) $payload = $msg['pdf_b64'];
                    $respParts[] = "BODY[$sec] {" . strlen($payload) . "}\r\n" . $payload;
                }
                fwrite($conn, "* $seqno FETCH (" . implode(' ', $respParts) . ")\r\n");
            }
            fwrite($conn, "$tag OK FETCH completed\r\n");
            continue;
        }
        if ($cmd === 'STORE') {
            if (preg_match('/^\s*([0-9,:.*]+)\s+([+-])FLAGS(?:\.SILENT)?\s+\(([^)]*)\)/i', $rest, $sm)) {
                $seqSpec = $sm[1];
                $op = $sm[2];
                $flag = trim($sm[3]);
                foreach ($ordered as $idx => $msg) {
                    $keyVal = $isUid ? $msg['uid'] : ($idx + 1);
                    if (!$seqSetMatch($seqSpec, $keyVal)) continue;
                    $uid = $msg['uid'];
                    $cur = &$mb['messages'][$uid]['flags'];
                    if ($op === '+' && !in_array($flag, $cur, true)) {
                        $cur[] = $flag;
                    } elseif ($op === '-') {
                        $cur = array_values(array_filter($cur, fn($f) => strcasecmp($f, $flag) !== 0));
                    }
                }
                fwrite($conn, "$tag OK STORE completed\r\n");
            } else {
                fwrite($conn, "$tag BAD store\r\n");
            }
            continue;
        }
        if ($cmd === 'MOVE' || $cmd === 'COPY') {
            $seqSpec = $readArg($conn, $rest);
            $dest = $readArg($conn, $rest);
            if (!isset($mailboxes[$dest])) {
                fwrite($conn, "$tag NO no destination\r\n");
                continue;
            }
            foreach ($ordered as $idx => $msg) {
                $keyVal = $isUid ? $msg['uid'] : ($idx + 1);
                if (!$seqSetMatch($seqSpec, $keyVal)) continue;
                $newUid = $mailboxes[$dest]['nextuid']++;
                $copy = $msg;
                $copy['uid'] = $newUid;
                $mailboxes[$dest]['messages'][$newUid] = $copy;
                if ($cmd === 'MOVE') {
                    unset($mb['messages'][$msg['uid']]);
                }
            }
            fwrite($conn, "$tag OK $cmd completed\r\n");
            continue;
        }
        if ($cmd === 'EXPUNGE') {
            foreach ($mb['messages'] as $uid => $msg) {
                if (in_array('\\Deleted', $msg['flags'], true)) {
                    unset($mb['messages'][$uid]);
                }
            }
            fwrite($conn, "$tag OK EXPUNGE completed\r\n");
            continue;
        }
        fwrite($conn, "$tag BAD unknown command $cmd\r\n");
    }
    fclose($conn);
};

// Handle up to 12 client connections then exit cleanly.
for ($i = 0; $i < 12; $i++) {
    $c = @stream_socket_accept($sock, 5);
    if ($c === false) break;
    $serveConn($c);
}
fclose($sock);
PHP;

$runMock = function (bool $noMove) use ($serverCode, $skFolder, $check) {
    $tmpServer = tempnam(sys_get_temp_dir(), 'ccrm_mock_imap_');
    file_put_contents($tmpServer, $serverCode);
    $env = array_merge($_ENV, [
        'MOCK_SK_SENT' => ccrm_imap_mutf7_encode($skFolder),
        'MOCK_NO_MOVE' => $noMove ? '1' : '',
    ]);
    $proc = proc_open([PHP_BINARY, $tmpServer], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, $env);
    $addr = trim((string)fgets($pipes[1]));
    if (!preg_match('/^127\.0\.0\.1:(\d+)$/', $addr, $am)) {
        $err = stream_get_contents($pipes[2]);
        proc_terminate($proc);
        @unlink($tmpServer);
        throw new RuntimeException("Mock IMAP server failed to start: [$addr] $err");
    }
    $port = (int)$am[1];
    $root = "{127.0.0.1:$port/imap/notls}";
    $inbox = $root . 'INBOX';
    $user = 'info@test.local';
    $pass = 'super-secret-pass';
    $pdfExpected = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n";

    try {
        if (!$noMove) {
            // Wrong password must fail and NEVER leak password
            $bad = @ccrm_imap_open($root, $user, 'wrong-pw-leak-test', CCRM_IMAP_OP_HALFOPEN);
            $lastErr = (string)ccrm_imap_last_error();
            $check('bad login fails cleanly without leaking password',
                $bad === false && $lastErr !== '' && !str_contains($lastErr, 'wrong-pw-leak-test'),
                $lastErr);
            ccrm_imap_errors();

            // Half-open LIST + MUTF-7 Sent folder detection
            $ho = ccrm_imap_open($root, $user, $pass, CCRM_IMAP_OP_HALFOPEN);
            $check('half-open connect succeeds', $ho instanceof CcrmImapConnection, (string)ccrm_imap_last_error());
            $boxes = $ho ? ccrm_imap_getmailboxes($ho, $root, '*') : false;
            $names = array_map(fn($b) => str_replace($root, '', $b->name), is_array($boxes) ? $boxes : []);
            $decodedNames = array_map('ccrm_imap_utf8', $names);
            $check('LIST returns MUTF-7 Slovak Sent folder', in_array($skFolder, $decodedNames, true), json_encode($decodedNames));

            // APPEND to Sent folder with synchronized literal
            $rawMsg = "From: <info@test.local>\r\nTo: <client@cust.sk>\r\nSubject: Sent copy test\r\nMessage-ID: <sent99@test.local>\r\n\r\nAhoj klient!\r\n";
            $appOk = $ho ? ccrm_imap_append($ho, $root . $skFolder, $rawMsg, '\\Seen', '29-Dec-2026 12:00:00 +0100') : false;
            $check('APPEND stores message in MUTF-7 Sent folder', $appOk === true, (string)ccrm_imap_last_error());
            ccrm_imap_close($ho);

            // Open INBOX: NUM_MSG, STATUS, SEARCH, msgno, overview, headerinfo
            $c = ccrm_imap_open($inbox, $user, $pass);
            $check('SELECT INBOX returns 2 messages', $c instanceof CcrmImapConnection && ccrm_imap_num_msg($c) === 2);

            $status = ccrm_imap_status($c, $inbox, CCRM_IMAP_SA_UNSEEN | CCRM_IMAP_SA_UIDVALIDITY | CCRM_IMAP_SA_UIDNEXT);
            $check('STATUS returns unseen=1, uidvalidity=1001, uidnext=12',
                is_object($status) && $status->unseen === 1 && $status->uidvalidity === 1001 && $status->uidnext === 12,
                json_encode($status));

            $unseenUids = ccrm_imap_search($c, 'UNSEEN', CCRM_IMAP_SE_UID);
            $sinceSeqs = ccrm_imap_search($c, 'SINCE "29-Dec-2026"');
            $check('UID SEARCH UNSEEN returns [10]', $unseenUids === [10], json_encode($unseenUids));
            $check('SEARCH SINCE returns [1]', $sinceSeqs === [1], json_encode($sinceSeqs));

            $inj = ccrm_imap_search($c, "ALL\r\nA999 LOGOUT");
            $check('CRLF injection in SEARCH is rejected', $inj === false);
            ccrm_imap_errors();

            $msgno10 = ccrm_imap_msgno($c, 10);
            $check('ccrm_imap_msgno resolves UID 10 -> 1', $msgno10 === 1, (string)$msgno10);

            $ov = ccrm_imap_fetch_overview($c, '10', CCRM_IMAP_FT_UID);
            $check('fetch_overview returns full envelope, references, and unseen flag',
                is_array($ov) && count($ov) === 1
                && $ov[0]->uid === 10 && $ov[0]->msgno === 1 && $ov[0]->seen === 0
                && ccrm_decode_mime_header($ov[0]->subject) === 'Pán nová ponuka'
                && $ov[0]->message_id === '<msg10@cust.sk>'
                && $ov[0]->in_reply_to === '<orig1@test.local>'
                && str_contains($ov[0]->references, '<root0@test.local>'),
                json_encode($ov));

            $hdr = ccrm_imap_headerinfo($c, 1);
            $check('headerinfo returns parsed from/to objects and udate',
                is_object($hdr) && isset($hdr->from[0]) && $hdr->from[0]->mailbox === 'jan' && $hdr->from[0]->host === 'cust.sk'
                && $hdr->from[0]->personal === 'Ján Novák' && $hdr->udate > 0,
                json_encode($hdr));

            // Fetch structure + peek body + attachment bytes WITHOUT marking \Seen
            $struct = ccrm_imap_fetchstructure($c, 10, CCRM_IMAP_FT_UID);
            $atts = $struct ? get_attachments_from_structure($struct) : [];
            $plainBody = ccrm_imap_fetchbody($c, 10, '1.1', CCRM_IMAP_FT_UID | CCRM_IMAP_FT_PEEK);
            $htmlBody = ccrm_imap_fetchbody($c, 10, '1.2', CCRM_IMAP_FT_UID | CCRM_IMAP_FT_PEEK);
            $pdfRaw = ccrm_imap_fetchbody($c, 10, '2', CCRM_IMAP_FT_UID | CCRM_IMAP_FT_PEEK);
            $pdfDecoded = base64_decode((string)$pdfRaw);
            $singleBody = ccrm_imap_body($c, 11, CCRM_IMAP_FT_UID | CCRM_IMAP_FT_PEEK);
            $check('fetchstructure + PEEK decode nested text/html + exact PDF bytes',
                count($atts) === 1 && $atts[0]['name'] === 'ponuka.pdf'
                && $plainBody === 'Dobrý deň, posielam ponuku.'
                && str_contains((string)$htmlBody, '<b>ponuku</b>')
                && $pdfDecoded === $pdfExpected
                && $singleBody === 'Plain single part body',
                json_encode([$atts, $plainBody, $singleBody]));

            $ovAfterPeek = ccrm_imap_fetch_overview($c, '10', CCRM_IMAP_FT_UID);
            $check('BODY.PEEK never sets \\Seen', is_array($ovAfterPeek) && $ovAfterPeek[0]->seen === 0);

            // Toggle \Seen on and off
            $setOk = ccrm_imap_setflag_full($c, '10', '\\Seen', CCRM_IMAP_ST_UID);
            $ovSeen = ccrm_imap_fetch_overview($c, '10', CCRM_IMAP_FT_UID);
            $clrOk = ccrm_imap_clearflag_full($c, '10', '\\Seen', CCRM_IMAP_ST_UID);
            $ovUnseen = ccrm_imap_fetch_overview($c, '10', CCRM_IMAP_FT_UID);
            $check('STORE +FLAGS / -FLAGS toggles \\Seen cleanly',
                $setOk && $clrOk && $ovSeen[0]->seen === 1 && $ovUnseen[0]->seen === 0,
                json_encode([$setOk, $clrOk, $ovSeen, $ovUnseen]));

            // MOVE via RFC 6851 MOVE capability
            $moveOk = ccrm_imap_mail_move($c, '10', 'Trash', CCRM_IMAP_CP_UID);
            $remUids = ccrm_imap_search($c, 'ALL', CCRM_IMAP_SE_UID);
            $check('MOVE removes UID 10 from INBOX when server advertises MOVE',
                $moveOk && $remUids === [11],
                json_encode([$moveOk, $remUids]));
            ccrm_imap_close($c);

            // Verify UID moved to Trash
            $tr = ccrm_imap_open($root . 'Trash', $user, $pass);
            $check('moved message exists in Trash', $tr instanceof CcrmImapConnection && ccrm_imap_num_msg($tr) === 1);
            ccrm_imap_close($tr);
        } else {
            // Verify COPY + \Deleted + EXPUNGE fallback when server lacks MOVE capability
            $c = ccrm_imap_open($inbox, $user, $pass);
            $moveFallback = ccrm_imap_mail_move($c, '10', 'Trash', CCRM_IMAP_CP_UID);
            $expOk = ccrm_imap_expunge($c);
            $remUids = ccrm_imap_search($c, 'ALL', CCRM_IMAP_SE_UID);
            $check('COPY+\\Deleted+EXPUNGE fallback works when MOVE capability is absent',
                $moveFallback && $expOk && $remUids === [11],
                json_encode([$moveFallback, $expOk, $remUids]));
            ccrm_imap_close($c);
        }
    } finally {
        @fclose($pipes[0]);
        @fclose($pipes[1]);
        @fclose($pipes[2]);
        @proc_terminate($proc);
        @proc_close($proc);
        @unlink($tmpServer);
    }
};

$runMock(false);
$runMock(true);

echo "\n$pass passed, $fails failed\n";
exit($fails === 0 ? 0 : 1);
