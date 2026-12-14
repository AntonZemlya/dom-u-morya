<?php
declare(strict_types=1);

namespace SiteLeads;

use PDO;

require_once __DIR__.'/lead-relay.php';

const JOURNAL_DAYS = 14;
const JOURNAL_ROWS = 4096;
const JOURNAL_BYTES = 4 * 1024 * 1024;

function journal(string $dir): PDO
{
    $db = privateDatabase($dir.'/lead-journal.sqlite3');
    $db->exec('PRAGMA busy_timeout=350; PRAGMA auto_vacuum=INCREMENTAL');
    $pageSize = (int)$db->query('PRAGMA page_size')->fetchColumn();
    $db->exec('PRAGMA max_page_count='.intdiv(JOURNAL_BYTES, $pageSize));
    $db->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, site TEXT NOT NULL, id TEXT NOT NULL,
    stage TEXT NOT NULL, code TEXT NOT NULL, mail TEXT, telegram TEXT
);
CREATE TABLE IF NOT EXISTS incidents (
    stage TEXT PRIMARY KEY, hits INTEGER NOT NULL, last INTEGER NOT NULL, active INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notices (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, site TEXT NOT NULL, stage TEXT NOT NULL, code TEXT NOT NULL,
    published INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS health (stage TEXT PRIMARY KEY, ts INTEGER NOT NULL, code TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS coverage (kind TEXT PRIMARY KEY, cutoff INTEGER NOT NULL);
SQL);
    return $db;
}

function rotate(PDO $journal, int $now): void
{
    $cutoff = $now - JOURNAL_DAYS * 86400;
    $last = sql($journal, 'SELECT MAX(ts) FROM (SELECT ts FROM events ORDER BY seq DESC LIMIT -1 OFFSET ?)', [JOURNAL_ROWS])->fetchColumn();
    $cutoff = max($cutoff, (int)$last);
    sql($journal, "INSERT INTO coverage VALUES ('journal',?) ON CONFLICT(kind) DO UPDATE SET cutoff=MAX(cutoff,excluded.cutoff)", [$cutoff]);
    sql($journal, 'DELETE FROM events WHERE ts<=? OR seq<=COALESCE((SELECT MAX(seq)-? FROM events),0)', [$cutoff, JOURNAL_ROWS]);
    sql($journal, 'DELETE FROM notices WHERE ts<=? OR seq<=COALESCE((SELECT MAX(seq)-? FROM notices),0)',
        [$now - JOURNAL_DAYS * 86400, JOURNAL_ROWS]);
}

function states(PDO $db, string $id): array
{
    $states = [];
    foreach (sql($db, "SELECT channel, GROUP_CONCAT(state) AS states FROM lead_deliveries WHERE id=? GROUP BY channel", [$id]) as $row) {
        $parts = explode(',', $row['states']);
        foreach (['UNCERTAIN', 'FAILED', 'SENDING', 'PENDING', 'SENT'] as $state) {
            if (in_array($state, $parts, true)) {
                $states[$row['channel']] = $state;
                break;
            }
        }
    }
    return $states;
}

function logEvent(string $dir, string $site, string $id, string $stage, string $code, array $states = [], ?bool $healthy = null): void
{
    try {
        $journal = journal($dir);
        $now = time();
        transaction($journal, static function () use ($journal, $site, $id, $stage, $code, $states, $healthy, $now) {
            sql($journal, 'INSERT INTO events(ts,site,id,stage,code,mail,telegram) VALUES(?,?,?,?,?,?,?)',
                [$now, $site, $id, $stage, $code, $states['mail'] ?? null, $states['telegram'] ?? null]);
            rotate($journal, $now);
            if ($healthy === null) {
                return;
            }
            $stage = $stage === 'captcha_probe' ? 'captcha' : $stage;
            $current = sql($journal, 'SELECT * FROM incidents WHERE stage=?', [$stage])->fetch(PDO::FETCH_ASSOC);
            $active = !empty($current['active']);
            $hits = $healthy ? 0 : (1 + (($current && ($active || $current['last'] >= $now - 1800)) ? $current['hits'] : 0));
            $next = !$healthy && ($active || $hits >= 3);
            if ($next !== $active) {
                sql($journal, 'INSERT INTO notices(ts,site,stage,code) VALUES(?,?,?,?)',
                    [$now, $site, $stage, $next ? 'incident' : 'recovered']);
            }
            sql($journal, 'INSERT OR REPLACE INTO incidents VALUES(?,?,?,?)', [$stage, $hits, $now, (int)$next]);
        });
    } catch (\Throwable) {
        error_log('SiteLeads: journal unavailable for '.$site);
    }
}

function recordProbe(PDO $journal, string $dir, string $site, string $probe, bool $healthy): void
{
    [$stage, $success, $failure] = match ($probe) {
        'captcha_probe' => ['captcha_probe', 'reachable', 'unavailable'],
        'mail' => ['smtp_config', 'ok', 'unavailable'],
        'telegram' => ['telegram_check', 'verified', 'group_unavailable'],
    };
    $code = $healthy ? $success : $failure;
    $last = sql($journal, 'SELECT code FROM health WHERE stage=?', [$probe])->fetchColumn();
    if (!$healthy || $last !== $code) {
        logEvent($dir, $site, '-', $stage, $code, [], $healthy);
    }
    sql($journal, 'INSERT OR REPLACE INTO health VALUES(?,?,?)', [$probe, time(), $code]);
}

function trapReason(array $body, string $field): string
{
    if (!array_key_exists($field, $body)) return 'trap_missing';
    return is_string($body[$field]) ? 'honeypot' : 'trap_invalid';
}

function attemptId(string $key): string
{
    return substr(hash('sha256', $key), 0, 20);
}

/** Browser fallback is an unverified signal and never overrides a submitted token. */
function verify(array $cfg, array $request, string $host, string $dir, string $site, string $id, ?callable $http = null, array $server = []): string
{
    $token = $request['captchaToken'] ?? null;
    $legacy = !array_key_exists('captchaToken', $request) && !array_key_exists('captchaFallback', $request);
    $code = ($token === null || $token === '') ? match ($request['captchaFallback'] ?? null) {
        'settings' => 'captcha_settings_unavailable',
        'widget' => 'captcha_widget_unavailable',
        default => null,
    } : null;
    $code ??= $legacy ? 'captcha_legacy_unverified' : captcha($cfg, $token, $host, $http, $server['REMOTE_ADDR'] ?? null);
    logEvent($dir, $site, $id, 'captcha', $code, [], match ($code) {
        'verified', 'captcha_rejected' => true,
        'captcha_unavailable', 'captcha_settings_unavailable', 'captcha_widget_unavailable' => false,
        default => null,
    });
    return $code;
}

const REVIEW_CHANNELS = ['private_review_verified','private_review_unverified'];

function ownerReady(mixed $bcc, mixed $to, mixed $from, ?string $state = null): bool
{
    if (!$state) return false;
    foreach ([$bcc, $to, $from] as $address) {
        if (!is_string($address) || !filter_var($address, FILTER_VALIDATE_EMAIL)) return false;
    }
    if (!strcasecmp($bcc, $to) || !strcasecmp($bcc, $from)) return false;
    try {
        $base = dirname($state, 2).'/.realty-lead-protection';
        riskDirectory($base);
        return hash_equals(riskRead($base.'/owner.sha256', 65), ownerFingerprint($bcc));
    } catch (\Throwable) {
        return false;
    }
}

function mailOutcome(string $state): array
{
    return match ($state) {
        'accepted' => ['SENT', 'confirmed'],
        'failed' => ['PENDING', 'smtp_rejected'],
        default => ['UNCERTAIN', 'smtp_unconfirmed'],
    };
}

function worker(PDO $db, string $dir, string $site, array $cfg, callable $mail, array $args, ?callable $owner = null): int
{
    schema($db);
    $mode = $args[1] ?? '';
    $now = time();
    if ($mode === 'retention' && array_slice($args, 2) === ['--apply']) {
        echo json_encode(maintenance($db, $now, LEAD_PAYLOAD_DAYS), JSON_THROW_ON_ERROR)."\n";
        return 0;
    }
    $journal = journal($dir);
    if ($mode === 'status') {
        $relay = null;
        if (telegramMode($cfg) === 'vps' && sql($db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='lead_relay_state'")->fetchColumn()) {
            $relay = sql($db, 'SELECT heartbeat,health FROM lead_relay_state WHERE singleton=1')->fetch(PDO::FETCH_ASSOC);
        }
        echo json_encode([
            'queue' => sql($db, 'SELECT channel,state,COUNT(*) AS total,MIN(due) AS oldest_due FROM lead_deliveries GROUP BY channel,state')->fetchAll(PDO::FETCH_ASSOC),
            'telegram_transport' => telegramMode($cfg),
            'telegram_relay' => $relay,
            'health' => sql($journal, 'SELECT * FROM health')->fetchAll(PDO::FETCH_ASSOC),
            'incidents' => sql($journal, 'SELECT stage,hits,last FROM incidents WHERE active=1')->fetchAll(PDO::FETCH_ASSOC),
            'notices' => sql($journal, 'SELECT ts,site,stage,code FROM notices WHERE published=0 ORDER BY seq')->fetchAll(PDO::FETCH_ASSOC),
        ], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)."\n";
        return 0;
    }
    if ($mode === 'inspect' && preg_match('/\A[a-f0-9-]{20,64}\z/', $args[2] ?? '')) {
        echo json_encode(sql($db, 'SELECT id,channel,part,state,attempts,due,code,message_id FROM lead_deliveries WHERE id=? ORDER BY channel,part',
            [$args[2]])->fetchAll(PDO::FETCH_ASSOC), JSON_THROW_ON_ERROR)."\n";
        foreach (sql($journal, 'SELECT ts,site,id,stage,code,mail,telegram FROM events WHERE id=? ORDER BY seq', [$args[2]]) as $row) {
            echo json_encode($row, JSON_THROW_ON_ERROR)."\n";
        }
        return 0;
    }
    if ($mode === 'relay-disarm') {
        return relayDisarm($db, $dir, $cfg);
    }
    if ($mode === 'resolve') {
        $result = reconcile($db, $args);
        if ($result === 0) {
            $unresolved = sql($db, "SELECT 1 FROM lead_deliveries WHERE channel=? AND state <> 'SENT' LIMIT 1", [$args[3]])->fetchColumn();
            logEvent($dir, $site, $args[2], $args[3], 'operator_'.$args[5], states($db, $args[2]), $unresolved ? null : true);
        }
        return $result;
    }
    if ($mode === 'maintenance') {
        relayMaintenance($db, $dir, $site, $cfg, $now);
        maintenance($db, $now, null);
        rotate($journal, $now);
        $journal->exec('PRAGMA incremental_vacuum(128)');
        sql($journal, 'INSERT OR REPLACE INTO health VALUES(?,?,?)', [$mode, $now, 'ok']);
        if (($cfg['delivery_enabled'] ?? false) === true) {
            $health = captcha($cfg, 'operational-invalid-token', '');
            recordProbe($journal, $dir, $site, 'captcha_probe', $health === 'captcha_rejected');
        }
        return 0;
    }
    if (!in_array($mode, ['mail', 'telegram'], true)) {
        fwrite(STDERR, "Usage: mail | telegram | maintenance | retention --apply | status | relay-disarm | inspect ID | resolve ID CHANNEL PART sent|retry [MESSAGE_ID]\n");
        return 2;
    }
    if (($cfg['delivery_enabled'] ?? false) !== true) {
        return 0;
    }
    $record = static function (string $id, string $stage, string $code, string $state) use ($db, $dir, $site): void {
        $unresolved = sql($db, "SELECT 1 FROM lead_deliveries WHERE channel=? AND state IN ('FAILED','UNCERTAIN') LIMIT 1", [$stage])->fetchColumn();
        logEvent($dir, $site, $id, $stage, $code, states($db, $id),
            $state === 'SENT' ? ($unresolved ? null : true) : false);
    };
    $send = static fn(array $payload): array => mailOutcome($mail($payload['mail']));
    if ($mode === 'mail') {
        $ready = ($cfg['smtp_ready'] ?? false) === true;
        recordProbe($journal, $dir, $site, 'mail', $ready);
        foreach (REVIEW_CHANNELS as $channel) {
            if (!sql($db, "SELECT 1 FROM lead_deliveries WHERE channel=? AND
                (state='SENDING' OR (state='PENDING' AND due<=?)) LIMIT 1", [$channel, $now])->fetchColumn()) continue;
            $available = $ready && $owner !== null;
            if (!$available) logEvent($dir, $site, '-', 'owner_config', 'owner_unavailable', [], false);
            drain($db, $dir, $channel, static function (array $payload) use ($owner, $channel, $dir, $site): array {
                if (($payload['channel'] ?? null) !== $channel || !isset($payload['owner']['id'],
                    $payload['owner']['subject'], $payload['owner']['body'])) {
                    throw new \RuntimeException('route_mismatch');
                }
                if (($payload['reason'] ?? '') === 'risk_unavailable') {
                    logEvent($dir, $site, $payload['owner']['id'], 'risk', 'risk_unavailable');
                }
                return mailOutcome($owner($payload['owner']));
            }, $record, $available ? 10 : 0);
        }
        if (!$ready) return 1;
        if ($owner !== null && sql($journal, "SELECT 1 FROM incidents WHERE stage='owner_config' AND hits>0")->fetchColumn()) {
            logEvent($dir, $site, '-', 'owner_config', 'ok', [], true);
        }
    }
    if ($mode === 'telegram') {
        if (telegramMode($cfg) !== 'direct' || !relayGuardDirect($db)) {
            return 0;
        }
        $configured = (string)($cfg['chat_id'] ?? '');
        $last = sql($db, 'SELECT verified FROM lead_destination WHERE configured=?', [$configured])->fetchColumn();
        $chat = ($cfg['access_approved'] ?? false) === true
            ? group($cfg['bot_token'] ?? '', $last ?: $configured, $cfg['bot_username'] ?? '') : null;
        recordProbe($journal, $dir, $site, 'telegram', (bool)$chat);
        if (!$chat) {
            return 1;
        }
        sql($db, 'INSERT OR REPLACE INTO lead_destination VALUES(1,?,?)', [$configured, $chat]);
        $send = static function (array $payload, int $part) use ($db, $cfg, $configured, &$chat): array {
            $result = telegram($cfg, $payload['telegram'][$part], $chat, resolved: $resolved);
            if ($resolved) {
                $chat = $resolved;
                sql($db, 'INSERT OR REPLACE INTO lead_destination VALUES(1,?,?)', [$configured, $chat]);
            }
            return $result;
        };
    }
    drain($db, $dir, $mode, $send, $record,
        guard: $mode === 'telegram' ? static fn(): bool => relayGuardDirect($db) : null);
    return 0;
}

function reconcile(PDO $db, array $args): int
{
    [, , $id, $channel, $part, $choice, $message] = array_pad($args, 7, '');
    if (!preg_match('/\A[a-f0-9-]{20,64}\z/', $id) || !in_array($channel, ['mail', 'telegram', ...REVIEW_CHANNELS], true)
        || !ctype_digit($part) || !in_array($choice, ['sent', 'retry'], true)
        || ($choice === 'sent' && $channel === 'telegram' && !preg_match('/\A[1-9][0-9]{0,15}\z/', $message))) {
        return 2;
    }
    return transaction($db, static function () use ($db, $id, $channel, $part, $choice, $message): int {
        $query = sql($db, "UPDATE lead_deliveries SET state=?,attempts=0,due=?,updated=?,code=?,message_id=?
            WHERE id=? AND channel=? AND part=? AND state IN ('UNCERTAIN','FAILED')",
            [$choice === 'sent' ? 'SENT' : 'PENDING', time(), time(), 'operator_'.$choice, $message ?: null, $id, $channel, $part]);
        if ($query->rowCount() !== 1) {
            return 1;
        }
        if ($channel === 'telegram') {
            relayRevoke($db, $id, (int)$part);
        }
        finish($db, $id);
        return 0;
    });
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}
