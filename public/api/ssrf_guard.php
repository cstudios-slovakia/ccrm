<?php
/**
 * Outbound SSRF Guard for user-supplied and external integration URLs.
 *
 * Always hard-blocks cloud metadata endpoints (169.254.0.0/16, 100.100.100.200,
 * fd00:ec2::254), unspecified addresses (0.0.0.0/8, ::), multicast and reserved ranges.
 * Blocks loopback (127.0.0.0/8, ::1) unless $allowLoopback is true.
 * Blocks private LAN ranges (RFC1918, CGNAT 100.64.0.0/10, fc00::/7, fe80::/10)
 * unless $allowPrivateLan is true.
 */

if (!function_exists('ccrm_ssrf_ip_in_cidr')) {
    function ccrm_ssrf_ip_in_cidr(string $ip, string $cidr): bool {
        $slashPos = strpos($cidr, '/');
        if ($slashPos === false) {
            $subnet = $cidr;
            $maskBits = strpos($ip, ':') !== false ? 128 : 32;
        } else {
            $subnet = substr($cidr, 0, $slashPos);
            $maskBits = (int)substr($cidr, $slashPos + 1);
        }

        $ipBin = @inet_pton($ip);
        $subnetBin = @inet_pton($subnet);
        if ($ipBin === false || $subnetBin === false || strlen($ipBin) !== strlen($subnetBin)) {
            return false;
        }

        $maxBits = strlen($ipBin) * 8;
        if ($maskBits < 0 || $maskBits > $maxBits) {
            return false;
        }

        $fullBytes = intdiv($maskBits, 8);
        $remBits = $maskBits % 8;

        if ($fullBytes > 0 && substr($ipBin, 0, $fullBytes) !== substr($subnetBin, 0, $fullBytes)) {
            return false;
        }
        if ($remBits > 0) {
            $mask = (0xFF << (8 - $remBits)) & 0xFF;
            if ((ord($ipBin[$fullBytes]) & $mask) !== (ord($subnetBin[$fullBytes]) & $mask)) {
                return false;
            }
        }
        return true;
    }
}

if (!function_exists('ccrm_ssrf_normalize_ip')) {
    /**
     * Normalize bracketed IPv6 and unwrap IPv4-mapped IPv6 literals (::ffff:a.b.c.d).
     */
    function ccrm_ssrf_normalize_ip(string $ip): ?string {
        $ip = trim($ip, "[] \t\r\n");
        // Strip IPv6 zone ID if present (e.g. fe80::1%eth0)
        $pct = strpos($ip, '%');
        if ($pct !== false) {
            $ip = substr($ip, 0, $pct);
        }
        if (!filter_var($ip, FILTER_VALIDATE_IP)) {
            return null;
        }
        $bin = @inet_pton($ip);
        if ($bin === false) {
            return null;
        }
        // Unwrap IPv4-mapped IPv6 (::ffff:0:0/96)
        if (strlen($bin) === 16 && substr($bin, 0, 12) === "\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\xff\xff") {
            $v4 = @inet_ntop(substr($bin, 12, 4));
            if (is_string($v4)) {
                return $v4;
            }
        }
        return @inet_ntop($bin) ?: $ip;
    }
}

if (!function_exists('ccrm_ssrf_is_forbidden_ip')) {
    /**
     * Check whether an IP address is forbidden for outbound requests.
     * Returns a human-readable reason string if blocked, or null if allowed.
     */
    function ccrm_ssrf_is_forbidden_ip(
        string $ip,
        bool $allowPrivateLan = false,
        bool $allowLoopback = false
    ): ?string {
        $norm = ccrm_ssrf_normalize_ip($ip);
        if ($norm === null) {
            return 'Invalid IP address.';
        }

        $isV4 = strpos($norm, ':') === false;

        if ($isV4) {
            // Hard-blocked ALWAYS (even with allowPrivateLan / allowLoopback)
            $alwaysBlockedV4 = [
                '169.254.0.0/16'     => 'Cloud metadata / link-local address blocked (169.254.0.0/16).',
                '100.100.100.200/32' => 'Cloud metadata address blocked (100.100.100.200).',
                '0.0.0.0/8'          => 'Unspecified / current-network address blocked (0.0.0.0/8).',
                '224.0.0.0/4'        => 'Multicast address blocked (224.0.0.0/4).',
                '240.0.0.0/4'        => 'Reserved address blocked (240.0.0.0/4).',
                '192.0.2.0/24'       => 'Documentation/reserved address blocked (192.0.2.0/24).',
                '198.51.100.0/24'    => 'Documentation/reserved address blocked (198.51.100.0/24).',
                '203.0.113.0/24'     => 'Documentation/reserved address blocked (203.0.113.0/24).',
            ];
            foreach ($alwaysBlockedV4 as $cidr => $reason) {
                if (ccrm_ssrf_ip_in_cidr($norm, $cidr)) {
                    return $reason;
                }
            }

            if (ccrm_ssrf_ip_in_cidr($norm, '127.0.0.0/8')) {
                return $allowLoopback ? null : 'Loopback address blocked (127.0.0.0/8).';
            }

            $privateV4 = [
                '10.0.0.0/8'     => 'Private network address blocked (10.0.0.0/8).',
                '172.16.0.0/12'  => 'Private network address blocked (172.16.0.0/12).',
                '192.168.0.0/16' => 'Private network address blocked (192.168.0.0/16).',
                '100.64.0.0/10'  => 'Carrier-grade NAT / shared private address blocked (100.64.0.0/10).',
            ];
            foreach ($privateV4 as $cidr => $reason) {
                if (ccrm_ssrf_ip_in_cidr($norm, $cidr)) {
                    return $allowPrivateLan ? null : $reason;
                }
            }

            return null;
        }

        // IPv6
        $alwaysBlockedV6 = [
            'fd00:ec2::254/128' => 'AWS EC2 IPv6 metadata address blocked (fd00:ec2::254).',
            '::/128'            => 'Unspecified IPv6 address blocked (::).',
            'ff00::/8'          => 'Multicast IPv6 address blocked (ff00::/8).',
            '100::/64'          => 'Discard IPv6 address blocked (100::/64).',
            '2001:db8::/32'     => 'Documentation IPv6 address blocked (2001:db8::/32).',
        ];
        foreach ($alwaysBlockedV6 as $cidr => $reason) {
            if (ccrm_ssrf_ip_in_cidr($norm, $cidr)) {
                return $reason;
            }
        }

        if (ccrm_ssrf_ip_in_cidr($norm, '::1/128')) {
            return $allowLoopback ? null : 'Loopback IPv6 address blocked (::1).';
        }

        $privateV6 = [
            'fc00::/7'  => 'Unique-local private IPv6 address blocked (fc00::/7).',
            'fe80::/10' => 'Link-local IPv6 address blocked (fe80::/10).',
        ];
        foreach ($privateV6 as $cidr => $reason) {
            if (ccrm_ssrf_ip_in_cidr($norm, $cidr)) {
                return $allowPrivateLan ? null : $reason;
            }
        }

        return null;
    }
}

if (!function_exists('ccrm_ssrf_default_resolver')) {
    /**
     * Resolve a hostname to IPv4 and IPv6 addresses via DNS.
     *
     * @return string[]
     */
    function ccrm_ssrf_default_resolver(string $host): array {
        $ips = [];
        if (function_exists('dns_get_record')) {
            $records = @dns_get_record($host, DNS_A | DNS_AAAA);
            if (is_array($records)) {
                foreach ($records as $r) {
                    if (!empty($r['ip'])) {
                        $ips[] = (string)$r['ip'];
                    }
                    if (!empty($r['ipv6'])) {
                        $ips[] = (string)$r['ipv6'];
                    }
                }
            }
        }
        if (!$ips && function_exists('gethostbynamel')) {
            $resolved = @gethostbynamel($host);
            if (is_array($resolved)) {
                foreach ($resolved as $ip) {
                    $ips[] = (string)$ip;
                }
            }
        }
        return array_values(array_unique($ips));
    }
}

if (!function_exists('ccrm_ssrf_should_block_private')) {
    /**
     * Read `security_policies.ssrf_block_private` (fail-closed default: true).
     */
    function ccrm_ssrf_should_block_private(?\PDO $pdo = null): bool {
        if ($pdo === null) {
            return true;
        }
        try {
            $stmt = $pdo->query("SELECT `ssrf_block_private` FROM `security_policies` WHERE `id` = 1 LIMIT 1");
            if ($stmt) {
                $val = $stmt->fetchColumn();
                if ($val !== false && $val !== null) {
                    return (bool)(int)$val;
                }
            }
        } catch (\Throwable $e) {
            // Table not created yet or query failed: default to strict blocking.
        }
        return true;
    }
}

if (!function_exists('ccrm_ssrf_decode_obfuscated_ipv4')) {
    /**
     * Detect decimal/hex/octal obfuscated IPv4 literals such as 2130706433,
     * 0x7f000001, or 0177.0.0.1 and convert them to canonical dotted-quad form.
     */
    function ccrm_ssrf_decode_obfuscated_ipv4(string $host): ?string {
        if (!preg_match('/^(?:0x[0-9a-f]+|[0-9]+)(?:\.(?:0x[0-9a-f]+|[0-9]+)){0,3}$/i', $host)) {
            return null;
        }
        if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            return $host;
        }
        $long = @ip2long($host);
        if ($long === false) {
            return null;
        }
        $dotted = @long2ip($long);
        return is_string($dotted) ? $dotted : null;
    }
}

if (!function_exists('ccrm_ssrf_validate_url')) {
    /**
     * Validate an outbound URL against SSRF policy and resolve/pin its target IPs.
     *
     * Options:
     *  - allowedSchemes: string[] (default ['https', 'http'])
     *  - allowPrivateLan: bool (default false)
     *  - allowLoopback: bool (default false)
     *  - allowCredentials: bool (default false)
     *  - allowedPorts: int[]|null (default null = any valid 1..65535)
     *  - resolver: callable(string $host): string[] (optional seam for tests)
     *
     * @return array{ok:true,url:string,host:string,port:int,ips:string[],curlResolve:string[]}
     * @throws \RuntimeException
     */
    function ccrm_ssrf_validate_url(string $url, array $opts = []): array {
        $url = trim($url);
        if ($url === '' || strlen($url) > 4096) {
            throw new \RuntimeException('URL is empty or exceeds maximum length.');
        }

        $parts = @parse_url($url);
        if (!is_array($parts) || empty($parts['scheme'])) {
            throw new \RuntimeException('Invalid URL format.');
        }

        $scheme = strtolower((string)$parts['scheme']);
        $allowedSchemes = array_map('strtolower', (array)($opts['allowedSchemes'] ?? ['https', 'http']));
        if (!in_array($scheme, $allowedSchemes, true)) {
            throw new \RuntimeException('Disallowed URL scheme: ' . $scheme);
        }

        if (empty($parts['host'])) {
            throw new \RuntimeException('Invalid URL format.');
        }

        $allowCredentials = !empty($opts['allowCredentials']);
        if (!$allowCredentials && (isset($parts['user']) || isset($parts['pass']))) {
            throw new \RuntimeException('Embedded credentials in URL are not allowed.');
        }

        $rawHost = strtolower(trim((string)$parts['host'], "[] \t\r\n"));
        if ($rawHost === '' || preg_match('/[\s\/\\\\@#?]/', $rawHost)) {
            throw new \RuntimeException('Invalid URL host.');
        }

        $defaultPorts = [
            'https' => 443,
            'http'  => 80,
            'sftp'  => 22,
            'ftps'  => 990,
            'ftp'   => 21,
        ];
        $port = isset($parts['port']) ? (int)$parts['port'] : ($defaultPorts[$scheme] ?? 0);
        if ($port < 1 || $port > 65535) {
            throw new \RuntimeException('Invalid URL port.');
        }
        if (isset($opts['allowedPorts']) && is_array($opts['allowedPorts'])) {
            $allowedPorts = array_map('intval', $opts['allowedPorts']);
            if (!in_array($port, $allowedPorts, true)) {
                throw new \RuntimeException('Disallowed URL port: ' . $port);
            }
        }

        $allowPrivateLan = !empty($opts['allowPrivateLan']);
        $allowLoopback = !empty($opts['allowLoopback']);

        // Check literal IP (including IPv6 and obfuscated decimal/hex/octal IPv4 forms).
        $literalIp = null;
        if (filter_var($rawHost, FILTER_VALIDATE_IP)) {
            $literalIp = $rawHost;
        } else {
            $decodedV4 = ccrm_ssrf_decode_obfuscated_ipv4($rawHost);
            if ($decodedV4 !== null) {
                $literalIp = $decodedV4;
            }
        }

        if ($literalIp !== null) {
            $norm = ccrm_ssrf_normalize_ip($literalIp);
            if ($norm === null) {
                throw new \RuntimeException('Invalid IP literal in URL.');
            }
            $ips = [$norm];
        } else {
            $resolver = isset($opts['resolver']) && is_callable($opts['resolver'])
                ? $opts['resolver']
                : 'ccrm_ssrf_default_resolver';
            $resolved = (array)$resolver($rawHost);
            $ips = [];
            foreach ($resolved as $cand) {
                if (!is_string($cand)) {
                    continue;
                }
                $norm = ccrm_ssrf_normalize_ip($cand);
                if ($norm !== null) {
                    $ips[] = $norm;
                }
            }
            $ips = array_values(array_unique($ips));
            if (!$ips) {
                throw new \RuntimeException('Unable to resolve host: ' . $rawHost);
            }
        }

        foreach ($ips as $ip) {
            $reason = ccrm_ssrf_is_forbidden_ip($ip, $allowPrivateLan, $allowLoopback);
            if ($reason !== null) {
                throw new \RuntimeException('SSRF blocked (' . $rawHost . ' -> ' . $ip . '): ' . $reason);
            }
        }

        $firstIp = $ips[0];
        $pinAddr = strpos($firstIp, ':') !== false ? '[' . $firstIp . ']' : $firstIp;
        $curlResolve = [$rawHost . ':' . $port . ':' . $pinAddr];

        return [
            'ok'          => true,
            'url'         => $url,
            'host'        => $rawHost,
            'port'        => $port,
            'ips'         => $ips,
            'curlResolve' => $curlResolve,
        ];
    }
}
