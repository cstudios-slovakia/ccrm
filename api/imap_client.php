<?php
/**
 * Pure-PHP RFC 3501 IMAP client with an ext-imap-compatible helper surface (`ccrm_imap_*`).
 *
 * Replaces PHP's abandoned C `ext-imap` (`libc-client2007e`, removed from PHP 8.4 core)
 * with zero external Composer dependencies. Supports TLS (IMAPS), STARTTLS, certificate
 * validation by default, modified UTF-7 mailbox names, literal-safe S-expression parsing,
 * `BODYSTRUCTURE` + RFC 2231 parameter reconstruction, `BODY.PEEK`, `MOVE` with
 * `COPY`+`\Deleted` fallback, and `APPEND` with synchronized literals.
 */

defined('CCRM_IMAP_OP_HALFOPEN') || define('CCRM_IMAP_OP_HALFOPEN', 64);
defined('CCRM_IMAP_OP_READONLY') || define('CCRM_IMAP_OP_READONLY', 2);

defined('CCRM_IMAP_FT_UID') || define('CCRM_IMAP_FT_UID', 1);
defined('CCRM_IMAP_FT_PEEK') || define('CCRM_IMAP_FT_PEEK', 2);

defined('CCRM_IMAP_SE_UID') || define('CCRM_IMAP_SE_UID', 1);
defined('CCRM_IMAP_ST_UID') || define('CCRM_IMAP_ST_UID', 1);
defined('CCRM_IMAP_CP_UID') || define('CCRM_IMAP_CP_UID', 1);

defined('CCRM_IMAP_SA_MESSAGES') || define('CCRM_IMAP_SA_MESSAGES', 1);
defined('CCRM_IMAP_SA_RECENT') || define('CCRM_IMAP_SA_RECENT', 2);
defined('CCRM_IMAP_SA_UNSEEN') || define('CCRM_IMAP_SA_UNSEEN', 4);
defined('CCRM_IMAP_SA_UIDNEXT') || define('CCRM_IMAP_SA_UIDNEXT', 8);
defined('CCRM_IMAP_SA_UIDVALIDITY') || define('CCRM_IMAP_SA_UIDVALIDITY', 16);
defined('CCRM_IMAP_SA_ALL') || define('CCRM_IMAP_SA_ALL', 31);

defined('CCRM_IMAP_OPENTIMEOUT') || define('CCRM_IMAP_OPENTIMEOUT', 1);
defined('CCRM_IMAP_READTIMEOUT') || define('CCRM_IMAP_READTIMEOUT', 2);
defined('CCRM_IMAP_WRITETIMEOUT') || define('CCRM_IMAP_WRITETIMEOUT', 3);
defined('CCRM_IMAP_CLOSETIMEOUT') || define('CCRM_IMAP_CLOSETIMEOUT', 4);

defined('CCRM_IMAP_LATT_NOINFERIORS') || define('CCRM_IMAP_LATT_NOINFERIORS', 1);
defined('CCRM_IMAP_LATT_NOSELECT') || define('CCRM_IMAP_LATT_NOSELECT', 2);
defined('CCRM_IMAP_LATT_MARKED') || define('CCRM_IMAP_LATT_MARKED', 4);
defined('CCRM_IMAP_LATT_UNMARKED') || define('CCRM_IMAP_LATT_UNMARKED', 8);

defined('CCRM_IMAP_MAX_LITERAL_BYTES') || define('CCRM_IMAP_MAX_LITERAL_BYTES', 33554432); // 32 MiB

if (!class_exists('CcrmImapState')) {
    final class CcrmImapState
    {
        /** @var array<int, int> */
        public static array $timeouts = [
            CCRM_IMAP_OPENTIMEOUT => 8,
            CCRM_IMAP_READTIMEOUT => 8,
            CCRM_IMAP_WRITETIMEOUT => 8,
            CCRM_IMAP_CLOSETIMEOUT => 4,
        ];

        /** @var string[] */
        public static array $errors = [];

        public static string $lastError = '';

        /** @var string[] */
        public static array $alerts = [];

        public static function recordError(string $message, ?string $redactSecret = null): void
        {
            $clean = trim($message);
            if ($redactSecret !== null && $redactSecret !== '') {
                $clean = str_replace($redactSecret, '[REDACTED]', $clean);
            }
            if ($clean === '') {
                return;
            }
            self::$errors[] = $clean;
            self::$lastError = $clean;
        }

        public static function recordAlert(string $message): void
        {
            $clean = trim($message);
            if ($clean !== '') {
                self::$alerts[] = $clean;
            }
        }
    }
}

if (!class_exists('CcrmImapLiteral')) {
    /** Wrapper so literal bytes are never mistaken for NIL, atoms, or lists during parsing. */
    final class CcrmImapLiteral
    {
        public string $value;

        public function __construct(string $value)
        {
            $this->value = $value;
        }
    }
}

if (!class_exists('CcrmImapSexpParser')) {
    /**
     * Literal-safe RFC 3501 S-expression parser over logical-line segments.
     * Each segment is ['text' => string, 'literal' => bool].
     */
    final class CcrmImapSexpParser
    {
        /** @var array<int, array{text: string, literal: bool}> */
        private array $segments;
        private int $segIdx = 0;
        private int $pos = 0;

        /** @param array<int, array{text: string, literal: bool}> $segments */
        public function __construct(array $segments)
        {
            $this->segments = array_values($segments);
        }

        /** @return array<int, mixed> */
        public function parseAll(): array
        {
            $items = [];
            while (!$this->eof()) {
                $this->skipSpaces();
                if ($this->eof()) {
                    break;
                }
                $tok = $this->parseValue();
                if ($tok === null && $this->eof()) {
                    break;
                }
                $items[] = $tok;
            }
            return $items;
        }

        private function eof(): bool
        {
            while ($this->segIdx < count($this->segments)) {
                if ($this->pos < strlen($this->segments[$this->segIdx]['text'])) {
                    return false;
                }
                $this->segIdx++;
                $this->pos = 0;
            }
            return true;
        }

        private function currentSegmentIsLiteral(): bool
        {
            return $this->segIdx < count($this->segments) && !empty($this->segments[$this->segIdx]['literal']);
        }

        private function peek(): string
        {
            if ($this->eof()) {
                return '';
            }
            return $this->segments[$this->segIdx]['text'][$this->pos];
        }

        private function consume(): string
        {
            $ch = $this->peek();
            $this->pos++;
            return $ch;
        }

        private function skipSpaces(): void
        {
            while (!$this->eof() && !$this->currentSegmentIsLiteral()) {
                $ch = $this->peek();
                if ($ch === ' ' || $ch === "\t" || $ch === "\r" || $ch === "\n") {
                    $this->pos++;
                } else {
                    break;
                }
            }
        }

        /** @return mixed */
        private function parseValue()
        {
            $this->skipSpaces();
            if ($this->eof()) {
                return null;
            }

            if ($this->currentSegmentIsLiteral()) {
                $lit = $this->segments[$this->segIdx]['text'];
                $this->segIdx++;
                $this->pos = 0;
                return new CcrmImapLiteral($lit);
            }

            $ch = $this->peek();
            if ($ch === '(') {
                return $this->parseList();
            }
            if ($ch === ')') {
                $this->consume();
                return null;
            }
            if ($ch === '"') {
                return $this->parseQuoted();
            }
            return $this->parseAtom();
        }

        /** @return array<int, mixed> */
        private function parseList(): array
        {
            $this->consume(); // '('
            $list = [];
            while (!$this->eof()) {
                $this->skipSpaces();
                if ($this->eof()) {
                    break;
                }
                if (!$this->currentSegmentIsLiteral() && $this->peek() === ')') {
                    $this->consume();
                    break;
                }
                $list[] = $this->parseValue();
            }
            return $list;
        }

        private function parseQuoted(): string
        {
            $this->consume(); // opening '"'
            $out = '';
            while (!$this->eof() && !$this->currentSegmentIsLiteral()) {
                $ch = $this->consume();
                if ($ch === '\\') {
                    if (!$this->eof() && !$this->currentSegmentIsLiteral()) {
                        $out .= $this->consume();
                    }
                    continue;
                }
                if ($ch === '"') {
                    break;
                }
                $out .= $ch;
            }
            return $out;
        }

        /** @return string|null */
        private function parseAtom(): ?string
        {
            $out = '';
            $bracketDepth = 0;
            while (!$this->eof() && !$this->currentSegmentIsLiteral()) {
                $ch = $this->peek();
                if ($ch === '[') {
                    $bracketDepth++;
                    $out .= $this->consume();
                    continue;
                }
                if ($ch === ']' && $bracketDepth > 0) {
                    $bracketDepth--;
                    $out .= $this->consume();
                    continue;
                }
                if ($bracketDepth === 0 && ($ch === ' ' || $ch === "\t" || $ch === "\r" || $ch === "\n" || $ch === '(' || $ch === ')' || $ch === '"')) {
                    break;
                }
                $out .= $this->consume();
            }
            if (strcasecmp($out, 'NIL') === 0) {
                return null;
            }
            return $out;
        }

        /** @param mixed $val */
        public static function unwrapString($val): ?string
        {
            if ($val instanceof CcrmImapLiteral) {
                return $val->value;
            }
            if (is_string($val)) {
                return $val;
            }
            return null;
        }

        /** @param mixed $val */
        public static function isNil($val): bool
        {
            return $val === null;
        }
    }
}

if (!class_exists('CcrmImapConnection')) {
    final class CcrmImapConnection
    {
        /** @var resource|null */
        public $socket = null;
        public string $host = '';
        public int $port = 993;
        public bool $ssl = false;
        public bool $tls = false;
        public bool $validateCert = true;
        public string $rootSpec = '';
        public string $selectedFolder = '';
        public int $exists = 0;
        public int $recent = 0;
        public int $uidvalidity = 0;
        public int $uidnext = 0;
        /** @var string[] */
        public array $capabilities = [];
        public bool $closed = false;
        private int $tagCounter = 0;

        public function __destruct()
        {
            if (!$this->closed && is_resource($this->socket)) {
                @fclose($this->socket);
            }
        }

        public function nextTag(): string
        {
            $this->tagCounter++;
            return 'A' . str_pad((string)$this->tagCounter, 4, '0', STR_PAD_LEFT);
        }

        public function writeRaw(string $bytes): bool
        {
            if (!is_resource($this->socket) || $this->closed) {
                CcrmImapState::recordError('IMAP connection is closed.');
                return false;
            }
            $total = strlen($bytes);
            $written = 0;
            while ($written < $total) {
                $n = @fwrite($this->socket, substr($bytes, $written));
                if ($n === false || $n === 0) {
                    $meta = @stream_get_meta_data($this->socket);
                    if (!empty($meta['timed_out'])) {
                        CcrmImapState::recordError('IMAP write timed out.');
                    } else {
                        CcrmImapState::recordError('IMAP write failed.');
                    }
                    return false;
                }
                $written += $n;
            }
            return true;
        }

        public function readLine(): ?string
        {
            if (!is_resource($this->socket) || $this->closed) {
                return null;
            }
            $line = @fgets($this->socket);
            if ($line === false) {
                $meta = @stream_get_meta_data($this->socket);
                if (!empty($meta['timed_out'])) {
                    CcrmImapState::recordError('IMAP read timed out.');
                }
                return null;
            }
            return $line;
        }

        public function readExact(int $length): ?string
        {
            if ($length < 0 || $length > CCRM_IMAP_MAX_LITERAL_BYTES) {
                CcrmImapState::recordError('IMAP literal exceeded maximum allowed size.');
                return null;
            }
            if ($length === 0) {
                return '';
            }
            $buf = '';
            $remaining = $length;
            while ($remaining > 0) {
                $chunk = @fread($this->socket, min($remaining, 65536));
                if ($chunk === false || $chunk === '') {
                    $meta = @stream_get_meta_data($this->socket);
                    if (!empty($meta['timed_out'])) {
                        CcrmImapState::recordError('IMAP read timed out while reading literal.');
                    } else {
                        CcrmImapState::recordError('IMAP connection closed unexpectedly while reading literal.');
                    }
                    return null;
                }
                $buf .= $chunk;
                $remaining -= strlen($chunk);
            }
            return $buf;
        }

        /**
         * Reads one complete logical IMAP response line, capturing any `{N}\r\n<N bytes>` literals
         * as separate literal segments so binary payloads are never re-parsed as protocol syntax.
         *
         * @return array<int, array{text: string, literal: bool}>|null
         */
        public function readLogicalLine(): ?array
        {
            $segments = [];
            while (true) {
                $line = $this->readLine();
                if ($line === null) {
                    return $segments ? $segments : null;
                }
                $trimmed = rtrim($line, "\r\n");
                if (preg_match('/^(.*)\{(\d+)\+?\}$/', $trimmed, $m)) {
                    if ($m[1] !== '') {
                        $segments[] = ['text' => $m[1], 'literal' => false];
                    }
                    $len = (int)$m[2];
                    $bytes = $this->readExact($len);
                    if ($bytes === null) {
                        return null;
                    }
                    $segments[] = ['text' => $bytes, 'literal' => true];
                    // Continue reading the rest of the logical line after the literal.
                    continue;
                }
                $segments[] = ['text' => $trimmed, 'literal' => false];
                return $segments;
            }
        }

        /**
         * Sends a command with quoted/literal-safe arguments and collects untagged + tagged responses.
         *
         * @param array<int, string|array{raw: string}> $args
         * @return array{ok: bool, status: string, text: string, untagged: array<int, array<int, array{text: string, literal: bool}>>}
         */
        public function sendCommand(string $verb, array $args = [], ?string $redactSecret = null): array
        {
            $tag = $this->nextTag();
            $parts = [$tag . ' ' . $verb];
            foreach ($args as $arg) {
                if (is_array($arg) && array_key_exists('raw', $arg)) {
                    $raw = (string)$arg['raw'];
                    if (preg_match('/[\r\n\0]/', $raw)) {
                        CcrmImapState::recordError('Invalid control character in IMAP command.');
                        return ['ok' => false, 'status' => 'BAD', 'text' => 'Invalid control character.', 'untagged' => []];
                    }
                    $parts[] = $raw;
                    continue;
                }
                $str = (string)$arg;
                if ($this->needsLiteral($str)) {
                    // Flush prefix up to literal count, wait for '+' continuation, then send bytes.
                    $line = implode(' ', $parts) . ' {' . strlen($str) . "}\r\n";
                    if (!$this->writeRaw($line)) {
                        return ['ok' => false, 'status' => 'ERR', 'text' => CcrmImapState::$lastError, 'untagged' => []];
                    }
                    $cont = $this->readLine();
                    if ($cont === null || strncmp($cont, '+', 1) !== 0) {
                        $err = $cont !== null ? trim($cont) : 'Server rejected synchronized literal.';
                        CcrmImapState::recordError($err, $redactSecret);
                        return ['ok' => false, 'status' => 'NO', 'text' => $err, 'untagged' => []];
                    }
                    if (!$this->writeRaw($str)) {
                        return ['ok' => false, 'status' => 'ERR', 'text' => CcrmImapState::$lastError, 'untagged' => []];
                    }
                    $parts = [''];
                } else {
                    $parts[] = self::quoteString($str);
                }
            }

            $tail = implode(' ', $parts);
            if ($tail === '' || substr($tail, -1) === ' ') {
                $tail = rtrim($tail, ' ');
            }
            if (!$this->writeRaw($tail . "\r\n")) {
                return ['ok' => false, 'status' => 'ERR', 'text' => CcrmImapState::$lastError, 'untagged' => []];
            }

            return $this->readCommandResponse($tag, $redactSecret);
        }

        /**
         * Reads untagged responses until the matching tagged OK/NO/BAD line arrives.
         *
         * @return array{ok: bool, status: string, text: string, untagged: array<int, array<int, array{text: string, literal: bool}>>}
         */
        public function readCommandResponse(string $tag, ?string $redactSecret = null): array
        {
            $untagged = [];
            while (true) {
                $segments = $this->readLogicalLine();
                if ($segments === null) {
                    $msg = CcrmImapState::$lastError !== '' ? CcrmImapState::$lastError : 'IMAP server closed the connection.';
                    return ['ok' => false, 'status' => 'ERR', 'text' => $msg, 'untagged' => $untagged];
                }
                $first = $segments[0]['literal'] ? '' : $segments[0]['text'];
                if (strncmp($first, '* ', 2) === 0) {
                    $this->inspectUntagged($first);
                    $untagged[] = $segments;
                    continue;
                }
                $tagPrefix = $tag . ' ';
                if (strncmp($first, $tagPrefix, strlen($tagPrefix)) === 0) {
                    $rest = substr($first, strlen($tagPrefix));
                    if (preg_match('/^(OK|NO|BAD)\b\s*(.*)$/i', $rest, $m)) {
                        $status = strtoupper($m[1]);
                        $text = trim($m[2]);
                        $this->inspectResponseCode($text);
                        if ($status !== 'OK') {
                            CcrmImapState::recordError($text !== '' ? $text : ('IMAP command failed: ' . $status), $redactSecret);
                        }
                        return ['ok' => $status === 'OK', 'status' => $status, 'text' => $text, 'untagged' => $untagged];
                    }
                }
            }
        }

        public function inspectUntagged(string $line): void
        {
            if (preg_match('/^\*\s+(\d+)\s+EXISTS\b/i', $line, $m)) {
                $this->exists = (int)$m[1];
            } elseif (preg_match('/^\*\s+(\d+)\s+RECENT\b/i', $line, $m)) {
                $this->recent = (int)$m[1];
            } elseif (preg_match('/^\*\s+CAPABILITY\s+(.+)$/i', $line, $m)) {
                $this->setCapabilities($m[1]);
            }
            $this->inspectResponseCode($line);
        }

        public function inspectResponseCode(string $text): void
        {
            if (preg_match('/\[ALERT\]\s*(.*)$/i', $text, $m)) {
                CcrmImapState::recordAlert($m[1]);
            }
            if (preg_match('/\[CAPABILITY\s+([^\]]+)\]/i', $text, $m)) {
                $this->setCapabilities($m[1]);
            }
            if (preg_match('/\[UIDVALIDITY\s+(\d+)\]/i', $text, $m)) {
                $this->uidvalidity = (int)$m[1];
            }
            if (preg_match('/\[UIDNEXT\s+(\d+)\]/i', $text, $m)) {
                $this->uidnext = (int)$m[1];
            }
        }

        public function setCapabilities(string $raw): void
        {
            $caps = [];
            foreach (preg_split('/\s+/', strtoupper(trim($raw))) ?: [] as $cap) {
                if ($cap !== '') {
                    $caps[$cap] = true;
                }
            }
            if (!empty($caps)) {
                $this->capabilities = array_keys($caps);
            }
        }

        public function hasCapability(string $cap): bool
        {
            return in_array(strtoupper($cap), $this->capabilities, true);
        }

        private function needsLiteral(string $str): bool
        {
            return (bool)preg_match('/[\r\n\0\x80-\xFF]/', $str);
        }

        public static function quoteString(string $str): string
        {
            return '"' . str_replace(['\\', '"'], ['\\\\', '\\"'], $str) . '"';
        }
    }
}

if (!function_exists('ccrm_imap_available')) {
    function ccrm_imap_available(): bool
    {
        return function_exists('stream_socket_client');
    }
}

if (!function_exists('ccrm_imap_timeout')) {
    function ccrm_imap_timeout(int $timeout_type, int $timeout = -1)
    {
        if (!in_array($timeout_type, [CCRM_IMAP_OPENTIMEOUT, CCRM_IMAP_READTIMEOUT, CCRM_IMAP_WRITETIMEOUT, CCRM_IMAP_CLOSETIMEOUT], true)) {
            return false;
        }
        if ($timeout === -1) {
            return CcrmImapState::$timeouts[$timeout_type] ?? 8;
        }
        CcrmImapState::$timeouts[$timeout_type] = max(1, $timeout);
        return true;
    }
}

if (!function_exists('ccrm_imap_errors')) {
    /** @return string[]|false */
    function ccrm_imap_errors()
    {
        if (empty(CcrmImapState::$errors)) {
            return false;
        }
        $errs = CcrmImapState::$errors;
        CcrmImapState::$errors = [];
        return $errs;
    }
}

if (!function_exists('ccrm_imap_last_error')) {
    /** @return string|false */
    function ccrm_imap_last_error()
    {
        return CcrmImapState::$lastError !== '' ? CcrmImapState::$lastError : false;
    }
}

if (!function_exists('ccrm_imap_alerts')) {
    /** @return string[]|false */
    function ccrm_imap_alerts()
    {
        if (empty(CcrmImapState::$alerts)) {
            return false;
        }
        $alerts = CcrmImapState::$alerts;
        CcrmImapState::$alerts = [];
        return $alerts;
    }
}

if (!function_exists('ccrm_imap_parse_mailbox')) {
    /**
     * Parses an ext-imap mailbox spec: `{host:port/imap[/ssl|/tls|/notls][/validate-cert|/novalidate-cert]}folder`.
     *
     * @return array{host: string, port: int, ssl: bool, tls: bool, validate_cert: bool, folder: string, root: string}
     */
    function ccrm_imap_parse_mailbox(string $mailbox): array
    {
        if (!preg_match('/^\{([^}]+)\}(.*)$/s', $mailbox, $m)) {
            return [
                'host' => '',
                'port' => 0,
                'ssl' => false,
                'tls' => false,
                'validate_cert' => true,
                'folder' => $mailbox,
                'root' => '',
            ];
        }
        $spec = $m[1];
        $folder = $m[2];
        $root = '{' . $spec . '}';

        $parts = explode('/', $spec);
        $hostPort = trim(array_shift($parts));
        $flags = array_map(static fn($p) => strtolower(trim($p)), $parts);

        $host = $hostPort;
        $port = 0;
        if (preg_match('/^\[([^\]]+)\](?::(\d+))?$/', $hostPort, $hm)) {
            $host = $hm[1];
            $port = isset($hm[2]) ? (int)$hm[2] : 0;
        } elseif (preg_match('/^([^:]+):(\d+)$/', $hostPort, $hm)) {
            $host = $hm[1];
            $port = (int)$hm[2];
        }

        $ssl = in_array('ssl', $flags, true);
        $tls = in_array('tls', $flags, true);
        if (in_array('notls', $flags, true)) {
            $tls = false;
        }
        $validateCert = !in_array('novalidate-cert', $flags, true);
        if ($port <= 0) {
            $port = $ssl ? 993 : 143;
        }

        return [
            'host' => $host,
            'port' => $port,
            'ssl' => $ssl,
            'tls' => $tls,
            'validate_cert' => $validateCert,
            'folder' => $folder,
            'root' => $root,
        ];
    }
}

if (!function_exists('ccrm_imap_has_mb_mutf7')) {
    function ccrm_imap_has_mb_mutf7(): bool
    {
        static $has = null;
        if ($has === null) {
            $has = function_exists('mb_list_encodings') && in_array('UTF7-IMAP', mb_list_encodings(), true);
        }
        return $has;
    }
}

if (!function_exists('ccrm_imap_mutf7_encode')) {
    /** RFC 3501 §5.1.3 modified UTF-7 encoder for mailbox names. */
    function ccrm_imap_mutf7_encode(string $utf8): string
    {
        if ($utf8 === '') {
            return '';
        }
        if (ccrm_imap_has_mb_mutf7()) {
            $enc = @mb_convert_encoding($utf8, 'UTF7-IMAP', 'UTF-8');
            if (is_string($enc)) {
                return $enc;
            }
        }
        $out = '';
        $nonAscii = '';
        $len = strlen($utf8);
        $i = 0;
        while ($i < $len) {
            $byte = ord($utf8[$i]);
            if ($byte >= 0x20 && $byte <= 0x7E) {
                if ($nonAscii !== '') {
                    $utf16 = @mb_convert_encoding($nonAscii, 'UTF-16BE', 'UTF-8');
                    $b64 = rtrim(str_replace('/', ',', base64_encode((string)$utf16)), '=');
                    $out .= '&' . $b64 . '-';
                    $nonAscii = '';
                }
                $out .= ($byte === 0x26) ? '&-' : $utf8[$i];
                $i++;
            } else {
                // Consume one full UTF-8 character.
                if (($byte & 0xE0) === 0xC0) $clen = 2;
                elseif (($byte & 0xF0) === 0xE0) $clen = 3;
                elseif (($byte & 0xF8) === 0xF0) $clen = 4;
                else $clen = 1;
                $nonAscii .= substr($utf8, $i, $clen);
                $i += $clen;
            }
        }
        if ($nonAscii !== '') {
            $utf16 = @mb_convert_encoding($nonAscii, 'UTF-16BE', 'UTF-8');
            $b64 = rtrim(str_replace('/', ',', base64_encode((string)$utf16)), '=');
            $out .= '&' . $b64 . '-';
        }
        return $out;
    }
}

if (!function_exists('ccrm_imap_mutf7_decode')) {
    /** RFC 3501 §5.1.3 modified UTF-7 decoder for mailbox names. */
    function ccrm_imap_mutf7_decode(string $mutf7): string
    {
        if ($mutf7 === '' || strpos($mutf7, '&') === false) {
            return $mutf7;
        }
        if (ccrm_imap_has_mb_mutf7()) {
            $dec = @mb_convert_encoding($mutf7, 'UTF-8', 'UTF7-IMAP');
            if (is_string($dec)) {
                return $dec;
            }
        }
        return (string)preg_replace_callback('/&([^-]*)-/', static function ($m) {
            if ($m[1] === '') {
                return '&';
            }
            $b64 = str_replace(',', '/', $m[1]);
            $pad = strlen($b64) % 4;
            if ($pad !== 0) {
                $b64 .= str_repeat('=', 4 - $pad);
            }
            $utf16 = base64_decode($b64, true);
            if ($utf16 === false) {
                return $m[0];
            }
            $utf8 = @mb_convert_encoding($utf16, 'UTF-8', 'UTF-16BE');
            return is_string($utf8) ? $utf8 : $m[0];
        }, $mutf7);
    }
}

if (!function_exists('ccrm_imap_utf8')) {
    /** Decodes RFC 2047 encoded-words or RFC 3501 modified UTF-7 mailbox names. */
    function ccrm_imap_utf8(string $text): string
    {
        if ($text === '') {
            return '';
        }
        if (strpos($text, '=?') !== false) {
            $collapsed = (string)preg_replace('/(\?=)\s+(=\?)/', '$1$2', $text);
            $decoded = (string)preg_replace_callback('/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/', static function ($m) {
                $charset = strtoupper(trim($m[1]));
                $bytes = strtoupper($m[2]) === 'B'
                    ? base64_decode($m[3])
                    : quoted_printable_decode(str_replace('_', ' ', $m[3]));
                if ($bytes === false) {
                    return $m[0];
                }
                if ($charset !== '' && $charset !== 'UTF-8' && $charset !== 'UTF8') {
                    $conv = @mb_convert_encoding($bytes, 'UTF-8', $charset);
                    if ($conv !== false) {
                        return $conv;
                    }
                }
                return $bytes;
            }, $collapsed);
            return mb_convert_encoding($decoded, 'UTF-8', 'UTF-8, ASCII, ISO-8859-1, ISO-8859-2, Windows-1252');
        }
        if (strpos($text, '&') !== false && strpos($text, '-') !== false) {
            return ccrm_imap_mutf7_decode($text);
        }
        return mb_convert_encoding($text, 'UTF-8', 'UTF-8, ASCII, ISO-8859-1, ISO-8859-2, Windows-1252');
    }
}

if (!function_exists('ccrm_imap_open')) {
    /**
     * @return CcrmImapConnection|false
     */
    function ccrm_imap_open(string $mailbox, string $user, string $password, int $flags = 0, int $n_retries = 0, array $options = [])
    {
        if (!ccrm_imap_available()) {
            CcrmImapState::recordError('PHP stream_socket_client is not available.');
            return false;
        }
        $parsed = ccrm_imap_parse_mailbox($mailbox);
        if ($parsed['host'] === '' || $parsed['port'] <= 0) {
            CcrmImapState::recordError('Invalid IMAP mailbox specification.');
            return false;
        }

        $openTimeout = CcrmImapState::$timeouts[CCRM_IMAP_OPENTIMEOUT] ?? 8;
        $readTimeout = CcrmImapState::$timeouts[CCRM_IMAP_READTIMEOUT] ?? 8;

        $ctx = stream_context_create([
            'ssl' => [
                'verify_peer' => $parsed['validate_cert'],
                'verify_peer_name' => $parsed['validate_cert'],
                'allow_self_signed' => !$parsed['validate_cert'],
                'peer_name' => $parsed['host'],
                'SNI_enabled' => true,
            ],
        ]);

        $hostForUri = (strpos($parsed['host'], ':') !== false) ? '[' . $parsed['host'] . ']' : $parsed['host'];
        $uri = ($parsed['ssl'] ? 'ssl://' : 'tcp://') . $hostForUri . ':' . $parsed['port'];

        $errno = 0;
        $errstr = '';
        $sock = @stream_socket_client($uri, $errno, $errstr, $openTimeout, STREAM_CLIENT_CONNECT, $ctx);
        if (!is_resource($sock)) {
            CcrmImapState::recordError("Can't connect to {$parsed['host']},{$parsed['port']}: " . ($errstr !== '' ? $errstr : "error $errno"));
            return false;
        }
        @stream_set_timeout($sock, $readTimeout);

        $conn = new CcrmImapConnection();
        $conn->socket = $sock;
        $conn->host = $parsed['host'];
        $conn->port = $parsed['port'];
        $conn->ssl = $parsed['ssl'];
        $conn->tls = $parsed['tls'];
        $conn->validateCert = $parsed['validate_cert'];
        $conn->rootSpec = $parsed['root'];

        $greeting = $conn->readLine();
        if ($greeting === null || !preg_match('/^\*\s+(OK|PREAUTH)\b/i', $greeting)) {
            CcrmImapState::recordError('IMAP greeting failed: ' . ($greeting !== null ? trim($greeting) : 'no response'));
            ccrm_imap_close($conn);
            return false;
        }
        $conn->inspectResponseCode($greeting);

        if ($conn->tls && !$conn->ssl) {
            $tlsRes = $conn->sendCommand('STARTTLS');
            if (!$tlsRes['ok']) {
                ccrm_imap_close($conn);
                return false;
            }
            $crypto = 0;
            if (defined('STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT')) {
                $crypto |= STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT;
            }
            if (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT')) {
                $crypto |= STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT;
            }
            if ($crypto === 0) {
                $crypto = STREAM_CRYPTO_METHOD_TLS_CLIENT;
            }
            if (!@stream_socket_enable_crypto($conn->socket, true, $crypto)) {
                CcrmImapState::recordError('IMAP STARTTLS negotiation failed.');
                ccrm_imap_close($conn);
                return false;
            }
            $conn->sendCommand('CAPABILITY');
        }

        $loginRes = $conn->sendCommand('LOGIN', [$user, $password], $password);
        if (!$loginRes['ok']) {
            if (stripos(CcrmImapState::$lastError, 'auth') === false && stripos(CcrmImapState::$lastError, 'login') === false) {
                CcrmImapState::recordError('LOGIN failed: ' . ($loginRes['text'] !== '' ? $loginRes['text'] : 'invalid credentials'), $password);
            }
            ccrm_imap_close($conn);
            return false;
        }

        if (empty($conn->capabilities)) {
            $conn->sendCommand('CAPABILITY');
        }

        if (($flags & CCRM_IMAP_OP_HALFOPEN) === 0) {
            $folder = $parsed['folder'] !== '' ? $parsed['folder'] : 'INBOX';
            $encFolder = ccrm_imap_mutf7_encode($folder);
            $cmd = ($flags & CCRM_IMAP_OP_READONLY) ? 'EXAMINE' : 'SELECT';
            $selRes = $conn->sendCommand($cmd, [$encFolder]);
            if (!$selRes['ok']) {
                ccrm_imap_close($conn);
                return false;
            }
            $conn->selectedFolder = $folder;
        }

        return $conn;
    }
}

if (!function_exists('ccrm_imap_close')) {
    /** @param CcrmImapConnection|mixed $imap */
    function ccrm_imap_close($imap, int $flags = 0): bool
    {
        if (!$imap instanceof CcrmImapConnection || $imap->closed) {
            return false;
        }
        if (is_resource($imap->socket)) {
            $closeTimeout = CcrmImapState::$timeouts[CCRM_IMAP_CLOSETIMEOUT] ?? 4;
            @stream_set_timeout($imap->socket, $closeTimeout);
            @$imap->writeRaw($imap->nextTag() . " LOGOUT\r\n");
            @fclose($imap->socket);
        }
        $imap->socket = null;
        $imap->closed = true;
        return true;
    }
}

if (!function_exists('ccrm_imap_num_msg')) {
    /** @param CcrmImapConnection $imap */
    function ccrm_imap_num_msg($imap): int
    {
        return ($imap instanceof CcrmImapConnection) ? max(0, $imap->exists) : 0;
    }
}

if (!function_exists('ccrm_imap_getmailboxes')) {
    /**
     * @param CcrmImapConnection $imap
     * @return array<int, stdClass>|false
     */
    function ccrm_imap_getmailboxes($imap, string $ref, string $pattern)
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $res = $imap->sendCommand('LIST', ['', $pattern]);
        if (!$res['ok']) {
            return false;
        }
        $boxes = [];
        foreach ($res['untagged'] as $segments) {
            $first = $segments[0]['literal'] ? '' : $segments[0]['text'];
            if (!preg_match('/^\*\s+LIST\s+(.*)$/is', $first, $m)) {
                continue;
            }
            $segs = $segments;
            $segs[0]['text'] = $m[1];
            $tokens = (new CcrmImapSexpParser($segs))->parseAll();
            if (count($tokens) < 3) {
                continue;
            }
            $attrsRaw = is_array($tokens[0]) ? $tokens[0] : [];
            $delim = CcrmImapSexpParser::unwrapString($tokens[1]) ?? '';
            $rawName = CcrmImapSexpParser::unwrapString($tokens[2]);
            if ($rawName === null) {
                continue;
            }
            $attrMask = 0;
            foreach ($attrsRaw as $a) {
                $al = strtolower((string)CcrmImapSexpParser::unwrapString($a));
                if ($al === '\\noinferiors') $attrMask |= CCRM_IMAP_LATT_NOINFERIORS;
                elseif ($al === '\\noselect') $attrMask |= CCRM_IMAP_LATT_NOSELECT;
                elseif ($al === '\\marked') $attrMask |= CCRM_IMAP_LATT_MARKED;
                elseif ($al === '\\unmarked') $attrMask |= CCRM_IMAP_LATT_UNMARKED;
            }
            $obj = new stdClass();
            $obj->name = $ref . $rawName;
            $obj->delimiter = $delim;
            $obj->attributes = $attrMask;
            $boxes[] = $obj;
        }
        return $boxes;
    }
}

if (!function_exists('ccrm_imap_status')) {
    /**
     * @param CcrmImapConnection $imap
     * @return stdClass|false
     */
    function ccrm_imap_status($imap, string $mailbox, int $options)
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $parsed = ccrm_imap_parse_mailbox($mailbox);
        $folder = $parsed['folder'] !== '' ? $parsed['folder'] : ($imap->selectedFolder !== '' ? $imap->selectedFolder : 'INBOX');
        $items = [];
        if ($options & CCRM_IMAP_SA_MESSAGES) $items[] = 'MESSAGES';
        if ($options & CCRM_IMAP_SA_RECENT) $items[] = 'RECENT';
        if ($options & CCRM_IMAP_SA_UNSEEN) $items[] = 'UNSEEN';
        if ($options & CCRM_IMAP_SA_UIDNEXT) $items[] = 'UIDNEXT';
        if ($options & CCRM_IMAP_SA_UIDVALIDITY) $items[] = 'UIDVALIDITY';
        if (empty($items)) {
            $items = ['MESSAGES', 'UNSEEN'];
        }

        $res = $imap->sendCommand('STATUS', [ccrm_imap_mutf7_encode($folder), ['raw' => '(' . implode(' ', $items) . ')']]);
        if (!$res['ok']) {
            return false;
        }
        $out = new stdClass();
        $out->flags = 0;
        $found = false;
        foreach ($res['untagged'] as $segments) {
            $first = $segments[0]['literal'] ? '' : $segments[0]['text'];
            if (!preg_match('/^\*\s+STATUS\s+(.*)$/is', $first, $m)) {
                continue;
            }
            $segs = $segments;
            $segs[0]['text'] = $m[1];
            $tokens = (new CcrmImapSexpParser($segs))->parseAll();
            if (count($tokens) < 2 || !is_array($tokens[1])) {
                continue;
            }
            $pairs = $tokens[1];
            for ($i = 0; $i + 1 < count($pairs); $i += 2) {
                $k = strtolower((string)CcrmImapSexpParser::unwrapString($pairs[$i]));
                $v = (int)(CcrmImapSexpParser::unwrapString($pairs[$i + 1]) ?? 0);
                if (in_array($k, ['messages', 'recent', 'unseen', 'uidnext', 'uidvalidity'], true)) {
                    $out->{$k} = $v;
                    $found = true;
                }
            }
        }
        return $found ? $out : false;
    }
}

if (!function_exists('ccrm_imap_search')) {
    /**
     * @param CcrmImapConnection $imap
     * @return int[]|false
     */
    function ccrm_imap_search($imap, string $criteria, int $options = 0)
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $criteria = trim($criteria);
        if ($criteria === '' || preg_match('/[\r\n\0]/', $criteria)) {
            CcrmImapState::recordError('Invalid IMAP search criteria.');
            return false;
        }
        $verb = ($options & CCRM_IMAP_SE_UID) ? 'UID SEARCH' : 'SEARCH';
        $res = $imap->sendCommand($verb, [['raw' => $criteria]]);
        if (!$res['ok']) {
            return false;
        }
        $ids = [];
        foreach ($res['untagged'] as $segments) {
            $first = $segments[0]['literal'] ? '' : $segments[0]['text'];
            if (preg_match('/^\*\s+SEARCH(?:\s+(.*))?$/i', $first, $m)) {
                $rest = isset($m[1]) ? trim($m[1]) : '';
                if ($rest !== '') {
                    foreach (preg_split('/\s+/', $rest) ?: [] as $tok) {
                        if (ctype_digit($tok)) {
                            $ids[] = (int)$tok;
                        }
                    }
                }
            }
        }
        return !empty($ids) ? $ids : false;
    }
}

if (!function_exists('ccrm_imap_parse_fetch_line')) {
    /**
     * Parses `* <seqno> FETCH (<items>)` into ['msgno' => int, 'items' => array<string, mixed>].
     *
     * @param array<int, array{text: string, literal: bool}> $segments
     * @return array{msgno: int, items: array<string, mixed>}|null
     */
    function ccrm_imap_parse_fetch_line(array $segments): ?array
    {
        $first = $segments[0]['literal'] ? '' : $segments[0]['text'];
        if (!preg_match('/^\*\s+(\d+)\s+FETCH\s+(.*)$/is', $first, $m)) {
            return null;
        }
        $msgno = (int)$m[1];
        $segs = $segments;
        $segs[0]['text'] = $m[2];
        $tokens = (new CcrmImapSexpParser($segs))->parseAll();
        if (empty($tokens) || !is_array($tokens[0])) {
            return null;
        }
        $pairs = $tokens[0];
        $items = [];
        for ($i = 0; $i + 1 < count($pairs); $i += 2) {
            $key = strtoupper((string)CcrmImapSexpParser::unwrapString($pairs[$i]));
            if ($key !== '') {
                $items[$key] = $pairs[$i + 1];
            }
        }
        return ['msgno' => $msgno, 'items' => $items];
    }
}

if (!function_exists('ccrm_imap_msgno')) {
    /** @param CcrmImapConnection $imap */
    function ccrm_imap_msgno($imap, int $uid): int
    {
        if (!$imap instanceof CcrmImapConnection || $uid <= 0) {
            return 0;
        }
        $res = $imap->sendCommand('UID FETCH', [['raw' => $uid . ' (UID)']]);
        if (!$res['ok']) {
            return 0;
        }
        foreach ($res['untagged'] as $segments) {
            $parsed = ccrm_imap_parse_fetch_line($segments);
            if (!$parsed) {
                continue;
            }
            $returnedUid = (int)(CcrmImapSexpParser::unwrapString($parsed['items']['UID'] ?? null) ?? 0);
            if ($returnedUid === $uid) {
                return $parsed['msgno'];
            }
        }
        return 0;
    }
}

if (!function_exists('ccrm_imap_parse_envelope_addresses')) {
    /**
     * Converts an RFC 3501 ENVELOPE address list into ext-imap stdClass entries.
     *
     * @param mixed $list
     * @return array<int, stdClass>
     */
    function ccrm_imap_parse_envelope_addresses($list): array
    {
        if (!is_array($list)) {
            return [];
        }
        $out = [];
        foreach ($list as $addr) {
            if (!is_array($addr) || count($addr) < 4) {
                continue;
            }
            $personal = CcrmImapSexpParser::unwrapString($addr[0]);
            $mailbox = CcrmImapSexpParser::unwrapString($addr[2]) ?? '';
            $host = CcrmImapSexpParser::unwrapString($addr[3]) ?? '';
            if ($mailbox === '' && $host === '') {
                continue;
            }
            $obj = new stdClass();
            if ($personal !== null && $personal !== '') {
                $obj->personal = $personal;
            }
            $obj->mailbox = $mailbox;
            $obj->host = $host;
            $out[] = $obj;
        }
        return $out;
    }
}

if (!function_exists('ccrm_imap_format_address_list')) {
    /** @param array<int, stdClass> $addrs */
    function ccrm_imap_format_address_list(array $addrs): string
    {
        $parts = [];
        foreach ($addrs as $a) {
            $email = ($a->mailbox ?? '') . (isset($a->host) && $a->host !== '' ? '@' . $a->host : '');
            if (isset($a->personal) && $a->personal !== '') {
                $parts[] = $a->personal . ' <' . $email . '>';
            } else {
                $parts[] = $email;
            }
        }
        return implode(', ', $parts);
    }
}

if (!function_exists('ccrm_imap_fetch_overview')) {
    /**
     * @param CcrmImapConnection $imap
     * @return array<int, stdClass>|false
     */
    function ccrm_imap_fetch_overview($imap, string $sequence, int $flags = 0)
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $sequence = trim($sequence);
        if ($sequence === '' || preg_match('/[^0-9,:.*]/', $sequence)) {
            CcrmImapState::recordError('Invalid IMAP sequence set.');
            return false;
        }
        $verb = ($flags & CCRM_IMAP_FT_UID) ? 'UID FETCH' : 'FETCH';
        $res = $imap->sendCommand($verb, [['raw' => $sequence . ' (UID FLAGS INTERNALDATE RFC822.SIZE ENVELOPE BODY.PEEK[HEADER.FIELDS (REFERENCES)])']]);
        if (!$res['ok']) {
            return false;
        }
        $out = [];
        foreach ($res['untagged'] as $segments) {
            $parsed = ccrm_imap_parse_fetch_line($segments);
            if (!$parsed) {
                continue;
            }
            $items = $parsed['items'];
            $env = is_array($items['ENVELOPE'] ?? null) ? $items['ENVELOPE'] : [];
            $dateStr = CcrmImapSexpParser::unwrapString($env[0] ?? null)
                ?? CcrmImapSexpParser::unwrapString($items['INTERNALDATE'] ?? null)
                ?? '';
            $subject = CcrmImapSexpParser::unwrapString($env[1] ?? null) ?? '';
            $fromList = ccrm_imap_parse_envelope_addresses($env[2] ?? null);
            $toList = ccrm_imap_parse_envelope_addresses($env[5] ?? null);
            $inReplyTo = CcrmImapSexpParser::unwrapString($env[8] ?? null) ?? '';
            $messageId = CcrmImapSexpParser::unwrapString($env[9] ?? null) ?? '';

            $references = '';
            foreach ($items as $k => $v) {
                if (str_starts_with($k, 'BODY[HEADER.FIELDS') && str_contains($k, 'REFERENCES')) {
                    $rawRef = (string)(CcrmImapSexpParser::unwrapString($v) ?? '');
                    $unfolded = (string)preg_replace('/\r?\n[ \t]+/', ' ', $rawRef);
                    if (preg_match('/^References:\s*(.+)$/im', $unfolded, $rm)) {
                        $references = trim($rm[1]);
                    }
                    break;
                }
            }

            $flagSet = [];
            if (is_array($items['FLAGS'] ?? null)) {
                foreach ($items['FLAGS'] as $fl) {
                    $flStr = strtolower((string)CcrmImapSexpParser::unwrapString($fl));
                    if ($flStr !== '') {
                        $flagSet[$flStr] = true;
                    }
                }
            }

            $o = new stdClass();
            $o->subject = $subject;
            $o->from = ccrm_imap_format_address_list($fromList);
            $o->to = ccrm_imap_format_address_list($toList);
            $o->date = $dateStr;
            $o->udate = $dateStr !== '' ? ((int)@strtotime($dateStr) ?: 0) : 0;
            $o->message_id = trim($messageId);
            $o->references = $references;
            $o->in_reply_to = trim($inReplyTo);
            $o->size = (int)(CcrmImapSexpParser::unwrapString($items['RFC822.SIZE'] ?? null) ?? 0);
            $o->uid = (int)(CcrmImapSexpParser::unwrapString($items['UID'] ?? null) ?? 0);
            $o->msgno = $parsed['msgno'];
            $o->recent = isset($flagSet['\\recent']) ? 1 : 0;
            $o->flagged = isset($flagSet['\\flagged']) ? 1 : 0;
            $o->answered = isset($flagSet['\\answered']) ? 1 : 0;
            $o->deleted = isset($flagSet['\\deleted']) ? 1 : 0;
            $o->seen = isset($flagSet['\\seen']) ? 1 : 0;
            $o->draft = isset($flagSet['\\draft']) ? 1 : 0;
            $out[] = $o;
        }
        return $out;
    }
}

if (!function_exists('ccrm_imap_headerinfo')) {
    /**
     * @param CcrmImapConnection $imap
     * @return stdClass|false
     */
    function ccrm_imap_headerinfo($imap, int $msgno)
    {
        if (!$imap instanceof CcrmImapConnection || $msgno <= 0) {
            return false;
        }
        $res = $imap->sendCommand('FETCH', [['raw' => $msgno . ' (UID FLAGS INTERNALDATE RFC822.SIZE ENVELOPE)']]);
        if (!$res['ok']) {
            return false;
        }
        foreach ($res['untagged'] as $segments) {
            $parsed = ccrm_imap_parse_fetch_line($segments);
            if (!$parsed) {
                continue;
            }
            $items = $parsed['items'];
            $env = is_array($items['ENVELOPE'] ?? null) ? $items['ENVELOPE'] : [];
            $dateStr = CcrmImapSexpParser::unwrapString($env[0] ?? null)
                ?? CcrmImapSexpParser::unwrapString($items['INTERNALDATE'] ?? null)
                ?? '';
            $from = ccrm_imap_parse_envelope_addresses($env[2] ?? null);
            $sender = ccrm_imap_parse_envelope_addresses($env[3] ?? null);
            $replyTo = ccrm_imap_parse_envelope_addresses($env[4] ?? null);
            $to = ccrm_imap_parse_envelope_addresses($env[5] ?? null);
            $cc = ccrm_imap_parse_envelope_addresses($env[6] ?? null);
            $bcc = ccrm_imap_parse_envelope_addresses($env[7] ?? null);

            $h = new stdClass();
            $h->date = $dateStr;
            $h->udate = $dateStr !== '' ? ((int)@strtotime($dateStr) ?: 0) : 0;
            $h->subject = CcrmImapSexpParser::unwrapString($env[1] ?? null) ?? '';
            $h->message_id = trim(CcrmImapSexpParser::unwrapString($env[9] ?? null) ?? '');
            $h->in_reply_to = trim(CcrmImapSexpParser::unwrapString($env[8] ?? null) ?? '');
            $h->Size = (string)(CcrmImapSexpParser::unwrapString($items['RFC822.SIZE'] ?? null) ?? '0');
            $h->Msgno = (string)$parsed['msgno'];
            $h->from = $from;
            $h->sender = $sender;
            $h->reply_to = $replyTo;
            $h->to = $to;
            $h->cc = $cc;
            $h->bcc = $bcc;
            $h->fromaddress = ccrm_imap_format_address_list($from);
            $h->toaddress = ccrm_imap_format_address_list($to);
            $h->ccaddress = ccrm_imap_format_address_list($cc);
            return $h;
        }
        return false;
    }
}

if (!function_exists('ccrm_imap_parse_params')) {
    /**
     * Parses a BODYSTRUCTURE parameter list into ext-imap stdClass{attribute, value} entries
     * and reconstructs RFC 2231 `name*` / `filename*` continuations when plain names are absent.
     *
     * @param mixed $raw
     * @return array<int, stdClass>
     */
    function ccrm_imap_parse_params($raw): array
    {
        if (!is_array($raw)) {
            return [];
        }
        $out = [];
        $plainKeys = [];
        $rfc2231 = [];

        for ($i = 0; $i + 1 < count($raw); $i += 2) {
            $attr = CcrmImapSexpParser::unwrapString($raw[$i]);
            $val = CcrmImapSexpParser::unwrapString($raw[$i + 1]);
            if ($attr === null || $val === null) {
                continue;
            }
            $obj = new stdClass();
            $obj->attribute = $attr;
            $obj->value = $val;
            $out[] = $obj;

            $lowAttr = strtolower($attr);
            $plainKeys[$lowAttr] = true;
            if (preg_match('/^([a-z0-9_-]+)\*(?:(\d+)\*?)?$/i', $attr, $m)) {
                $base = strtolower($m[1]);
                $idx = isset($m[2]) && $m[2] !== '' ? (int)$m[2] : 0;
                $encoded = str_ends_with($attr, '*');
                $rfc2231[$base][$idx] = ['val' => $val, 'enc' => $encoded];
            }
        }

        // Synthesize plain attribute for RFC 2231 parameters (e.g. filename*=UTF-8''ponuka.pdf)
        foreach ($rfc2231 as $base => $chunks) {
            if (isset($plainKeys[$base])) {
                continue;
            }
            ksort($chunks, SORT_NUMERIC);
            $combined = '';
            $charset = 'UTF-8';
            foreach ($chunks as $idx => $chunk) {
                $v = $chunk['val'];
                if ($chunk['enc']) {
                    if ($idx === 0 && preg_match("/^([^']*)'[^']*'(.*)$/s", $v, $em)) {
                        if ($em[1] !== '') {
                            $charset = strtoupper($em[1]);
                        }
                        $v = $em[2];
                    }
                    $v = rawurldecode($v);
                }
                $combined .= $v;
            }
            if ($charset !== 'UTF-8' && $charset !== 'UTF8') {
                $conv = @mb_convert_encoding($combined, 'UTF-8', $charset);
                if ($conv !== false) {
                    $combined = $conv;
                }
            }
            if ($combined !== '') {
                $syn = new stdClass();
                $syn->attribute = $base;
                $syn->value = $combined;
                $out[] = $syn;
            }
        }

        return $out;
    }
}

if (!function_exists('ccrm_imap_parse_bodystructure')) {
    /**
     * Converts a parsed RFC 3501 BODYSTRUCTURE S-expression into the exact stdClass shape of ext-imap.
     *
     * @param mixed $node
     */
    function ccrm_imap_parse_bodystructure($node): ?stdClass
    {
        if (!is_array($node) || empty($node)) {
            return null;
        }

        $part = new stdClass();
        $part->ifdescription = 0;
        $part->ifid = 0;
        $part->ifdisposition = 0;
        $part->ifdparameters = 0;
        $part->dparameters = [];
        $part->ifparameters = 0;
        $part->parameters = [];

        // Multipart: starts with one or more nested lists, followed by subtype string.
        if (is_array($node[0])) {
            $part->type = 1; // TYPEMULTIPART
            $part->encoding = 0; // ENC7BIT
            $parts = [];
            $i = 0;
            while ($i < count($node) && is_array($node[$i])) {
                $child = ccrm_imap_parse_bodystructure($node[$i]);
                if ($child !== null) {
                    $parts[] = $child;
                }
                $i++;
            }
            $part->parts = $parts;
            $subtype = CcrmImapSexpParser::unwrapString($node[$i] ?? null);
            $part->ifsubtype = $subtype !== null ? 1 : 0;
            $part->subtype = $subtype !== null ? strtoupper($subtype) : 'MIXED';

            // Extension data for multipart: params, disposition, language, location
            $params = ccrm_imap_parse_params($node[$i + 1] ?? null);
            if (!empty($params)) {
                $part->ifparameters = 1;
                $part->parameters = $params;
            }
            if (isset($node[$i + 2]) && is_array($node[$i + 2])) {
                $dispName = CcrmImapSexpParser::unwrapString($node[$i + 2][0] ?? null);
                if ($dispName !== null) {
                    $part->ifdisposition = 1;
                    $part->disposition = strtoupper($dispName);
                }
                $dparams = ccrm_imap_parse_params($node[$i + 2][1] ?? null);
                if (!empty($dparams)) {
                    $part->ifdparameters = 1;
                    $part->dparameters = $dparams;
                }
            }
            return $part;
        }

        // Single-part body: type, subtype, params, id, description, encoding, size, ...
        $typeStr = strtoupper((string)(CcrmImapSexpParser::unwrapString($node[0] ?? null) ?? 'TEXT'));
        $subtypeStr = CcrmImapSexpParser::unwrapString($node[1] ?? null);
        $params = ccrm_imap_parse_params($node[2] ?? null);
        $idStr = CcrmImapSexpParser::unwrapString($node[3] ?? null);
        $descStr = CcrmImapSexpParser::unwrapString($node[4] ?? null);
        $encStr = strtoupper((string)(CcrmImapSexpParser::unwrapString($node[5] ?? null) ?? '7BIT'));
        $bytes = (int)(CcrmImapSexpParser::unwrapString($node[6] ?? null) ?? 0);

        $typeMap = [
            'TEXT' => 0,
            'MULTIPART' => 1,
            'MESSAGE' => 2,
            'APPLICATION' => 3,
            'AUDIO' => 4,
            'IMAGE' => 5,
            'VIDEO' => 6,
            'MODEL' => 7,
        ];
        $encMap = [
            '7BIT' => 0,
            '8BIT' => 1,
            'BINARY' => 2,
            'BASE64' => 3,
            'QUOTED-PRINTABLE' => 4,
        ];

        $part->type = $typeMap[$typeStr] ?? 7;
        $part->ifsubtype = $subtypeStr !== null ? 1 : 0;
        $part->subtype = $subtypeStr !== null ? strtoupper($subtypeStr) : '';
        $part->ifparameters = !empty($params) ? 1 : 0;
        $part->parameters = $params;
        if ($idStr !== null) {
            $part->ifid = 1;
            $part->id = $idStr;
        }
        if ($descStr !== null) {
            $part->ifdescription = 1;
            $part->description = $descStr;
        }
        $part->encoding = $encMap[$encStr] ?? 5;
        $part->bytes = $bytes;

        $extIdx = 7;
        if ($part->type === 0) {
            // TEXT adds `lines`
            $part->lines = (int)(CcrmImapSexpParser::unwrapString($node[7] ?? null) ?? 0);
            $extIdx = 8;
        } elseif ($part->type === 2 && strcasecmp((string)$subtypeStr, 'RFC822') === 0) {
            // MESSAGE/RFC822 adds envelope, bodystructure, lines
            if (isset($node[8]) && is_array($node[8])) {
                $embedded = ccrm_imap_parse_bodystructure($node[8]);
                if ($embedded !== null) {
                    $part->parts = [$embedded];
                }
            }
            $part->lines = (int)(CcrmImapSexpParser::unwrapString($node[9] ?? null) ?? 0);
            $extIdx = 10;
        }

        // Extension fields: MD5 ($extIdx), disposition ($extIdx + 1), language, location
        $dispNode = $node[$extIdx + 1] ?? null;
        if (is_array($dispNode)) {
            $dispName = CcrmImapSexpParser::unwrapString($dispNode[0] ?? null);
            if ($dispName !== null) {
                $part->ifdisposition = 1;
                $part->disposition = strtoupper($dispName);
            }
            $dparams = ccrm_imap_parse_params($dispNode[1] ?? null);
            if (!empty($dparams)) {
                $part->ifdparameters = 1;
                $part->dparameters = $dparams;
            }
        }

        return $part;
    }
}

if (!function_exists('ccrm_imap_fetchstructure')) {
    /**
     * @param CcrmImapConnection $imap
     * @return stdClass|false
     */
    function ccrm_imap_fetchstructure($imap, int $msgNum, int $flags = 0)
    {
        if (!$imap instanceof CcrmImapConnection || $msgNum <= 0) {
            return false;
        }
        $verb = ($flags & CCRM_IMAP_FT_UID) ? 'UID FETCH' : 'FETCH';
        $res = $imap->sendCommand($verb, [['raw' => $msgNum . ' (BODYSTRUCTURE)']]);
        if (!$res['ok']) {
            return false;
        }
        foreach ($res['untagged'] as $segments) {
            $parsed = ccrm_imap_parse_fetch_line($segments);
            if (!$parsed || !isset($parsed['items']['BODYSTRUCTURE'])) {
                continue;
            }
            $struct = ccrm_imap_parse_bodystructure($parsed['items']['BODYSTRUCTURE']);
            if ($struct !== null) {
                return $struct;
            }
        }
        return false;
    }
}

if (!function_exists('ccrm_imap_fetchbody')) {
    /**
     * @param CcrmImapConnection $imap
     * @return string|false
     */
    function ccrm_imap_fetchbody($imap, int $msgNum, string $section, int $flags = 0)
    {
        if (!$imap instanceof CcrmImapConnection || $msgNum <= 0) {
            return false;
        }
        $section = trim($section);
        if ($section === '' || preg_match('/[\r\n\0\[\]]/', $section)) {
            CcrmImapState::recordError('Invalid IMAP body section.');
            return false;
        }
        $verb = ($flags & CCRM_IMAP_FT_UID) ? 'UID FETCH' : 'FETCH';
        $bodyCmd = ($flags & CCRM_IMAP_FT_PEEK) ? 'BODY.PEEK' : 'BODY';
        $wantKey = 'BODY[' . strtoupper($section) . ']';

        $res = $imap->sendCommand($verb, [['raw' => $msgNum . ' (' . $bodyCmd . '[' . $section . '])']]);
        if (!$res['ok']) {
            return false;
        }
        foreach ($res['untagged'] as $segments) {
            $parsed = ccrm_imap_parse_fetch_line($segments);
            if (!$parsed) {
                continue;
            }
            foreach ($parsed['items'] as $k => $v) {
                if (strcasecmp($k, $wantKey) === 0 || str_starts_with(strtoupper($k), $wantKey)) {
                    $str = CcrmImapSexpParser::unwrapString($v);
                    return $str !== null ? $str : '';
                }
            }
        }
        return false;
    }
}

if (!function_exists('ccrm_imap_body')) {
    /**
     * @param CcrmImapConnection $imap
     * @return string|false
     */
    function ccrm_imap_body($imap, int $msgNum, int $flags = 0)
    {
        return ccrm_imap_fetchbody($imap, $msgNum, 'TEXT', $flags);
    }
}

if (!function_exists('ccrm_imap_setflag_full')) {
    /** @param CcrmImapConnection $imap */
    function ccrm_imap_setflag_full($imap, string $sequence, string $flag, int $options = 0): bool
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $sequence = trim($sequence);
        $flag = trim($flag);
        if ($sequence === '' || preg_match('/[^0-9,:.*]/', $sequence) || $flag === '' || preg_match('/[\r\n\0()]/', $flag)) {
            CcrmImapState::recordError('Invalid IMAP STORE arguments.');
            return false;
        }
        $verb = ($options & CCRM_IMAP_ST_UID) ? 'UID STORE' : 'STORE';
        $res = $imap->sendCommand($verb, [['raw' => $sequence . ' +FLAGS.SILENT (' . $flag . ')']]);
        return $res['ok'];
    }
}

if (!function_exists('ccrm_imap_clearflag_full')) {
    /** @param CcrmImapConnection $imap */
    function ccrm_imap_clearflag_full($imap, string $sequence, string $flag, int $options = 0): bool
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $sequence = trim($sequence);
        $flag = trim($flag);
        if ($sequence === '' || preg_match('/[^0-9,:.*]/', $sequence) || $flag === '' || preg_match('/[\r\n\0()]/', $flag)) {
            CcrmImapState::recordError('Invalid IMAP STORE arguments.');
            return false;
        }
        $verb = ($options & CCRM_IMAP_ST_UID) ? 'UID STORE' : 'STORE';
        $res = $imap->sendCommand($verb, [['raw' => $sequence . ' -FLAGS.SILENT (' . $flag . ')']]);
        return $res['ok'];
    }
}

if (!function_exists('ccrm_imap_mail_move')) {
    /** @param CcrmImapConnection $imap */
    function ccrm_imap_mail_move($imap, string $msglist, string $mailbox, int $options = 0): bool
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $msglist = trim($msglist);
        if ($msglist === '' || preg_match('/[^0-9,:.*]/', $msglist)) {
            CcrmImapState::recordError('Invalid IMAP message list.');
            return false;
        }
        $encBox = ccrm_imap_mutf7_encode($mailbox);
        $isUid = (bool)($options & CCRM_IMAP_CP_UID);

        if ($imap->hasCapability('MOVE')) {
            $res = $imap->sendCommand($isUid ? 'UID MOVE' : 'MOVE', [['raw' => $msglist], $encBox]);
            return $res['ok'];
        }

        $copyRes = $imap->sendCommand($isUid ? 'UID COPY' : 'COPY', [['raw' => $msglist], $encBox]);
        if (!$copyRes['ok']) {
            return false;
        }
        $storeRes = $imap->sendCommand($isUid ? 'UID STORE' : 'STORE', [['raw' => $msglist . ' +FLAGS.SILENT (\Deleted)']]);
        return $storeRes['ok'];
    }
}

if (!function_exists('ccrm_imap_expunge')) {
    /** @param CcrmImapConnection $imap */
    function ccrm_imap_expunge($imap): bool
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $res = $imap->sendCommand('EXPUNGE');
        return $res['ok'];
    }
}

if (!function_exists('ccrm_imap_append')) {
    /** @param CcrmImapConnection $imap */
    function ccrm_imap_append($imap, string $mailbox, string $message, ?string $options = null, ?string $internal_date = null): bool
    {
        if (!$imap instanceof CcrmImapConnection) {
            return false;
        }
        $parsed = ccrm_imap_parse_mailbox($mailbox);
        $folder = $parsed['folder'] !== '' ? $parsed['folder'] : 'INBOX';
        $encFolder = ccrm_imap_mutf7_encode($folder);

        $tag = $imap->nextTag();
        $cmd = $tag . ' APPEND ' . CcrmImapConnection::quoteString($encFolder);
        if ($options !== null && trim($options) !== '') {
            $opt = trim($options);
            if (!str_starts_with($opt, '(')) {
                $opt = '(' . $opt . ')';
            }
            if (preg_match('/[\r\n\0]/', $opt)) {
                CcrmImapState::recordError('Invalid IMAP APPEND flags.');
                return false;
            }
            $cmd .= ' ' . $opt;
        }
        if ($internal_date !== null && trim($internal_date) !== '') {
            if (preg_match('/[\r\n\0"]/', $internal_date)) {
                CcrmImapState::recordError('Invalid IMAP APPEND internal date.');
                return false;
            }
            $cmd .= ' "' . trim($internal_date) . '"';
        }
        $cmd .= ' {' . strlen($message) . "}\r\n";

        if (!$imap->writeRaw($cmd)) {
            return false;
        }
        $cont = $imap->readLine();
        if ($cont === null || strncmp($cont, '+', 1) !== 0) {
            CcrmImapState::recordError($cont !== null ? trim($cont) : 'IMAP server rejected APPEND literal.');
            return false;
        }
        if (!$imap->writeRaw($message . "\r\n")) {
            return false;
        }
        $res = $imap->readCommandResponse($tag);
        return $res['ok'];
    }
}
