<?php
declare(strict_types=1);

namespace SiteLeads;

use PDO;

const RELAY_VERSION = 1;
const RELAY_COMMAND = 'lead-telegram-v1';
const RELAY_LEASE = 300;
// Lost start ACK: allow PREPARED to recover on the next tick (300 + 5 + 65 + 20).
const RELAY_STARTED_LEASE = 390;
const RELAY_FRESH = 720;
const RELAY_ATTEMPTS = 8;
const RELAY_RETENTION = 30 * 86400;

final class RelayRejected extends \RuntimeException {}

function telegramMode(array $cfg): string
{
    $mode = $cfg['telegram_transport'] ?? 'direct';
    return in_array($mode, ['direct', 'vps'], true) ? $mode : 'unavailable';
}

function relaySchema(PDO $db): void
{
    $db->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS lead_relay_claims (
    fence TEXT PRIMARY KEY, operation TEXT NOT NULL, id TEXT NOT NULL, part INTEGER NOT NULL,
    digest TEXT NOT NULL, target TEXT NOT NULL, owner TEXT NOT NULL, phase TEXT NOT NULL,
    expires INTEGER NOT NULL, updated INTEGER NOT NULL, acknowledged TEXT, manual_retry INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS relay_active_part ON lead_relay_claims(id,part)
    WHERE phase IN ('CLAIMED','STARTED','LAPSED');
CREATE INDEX IF NOT EXISTS relay_owner ON lead_relay_claims(owner,phase,updated);
CREATE TABLE IF NOT EXISTS lead_relay_state (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), target TEXT,
    heartbeat INTEGER NOT NULL DEFAULT 0, health TEXT NOT NULL DEFAULT 'relay_missing'
);
INSERT OR IGNORE INTO lead_relay_state(singleton) VALUES(1);
SQL);
}

function relayGuardDirect(PDO $db): bool
{
    relaySchema($db);
    return sql($db, 'SELECT target FROM lead_relay_state WHERE singleton=1')->fetchColumn() === null;
}

function relayLock(string $dir): mixed
{
    $path = $dir.'/lead-telegram.lock';
    $stream = is_link($path) ? false : fopen($path, 'c');
    if (!$stream) {
        throw new RelayRejected('storage');
    }
    if (!flock($stream, LOCK_EX | LOCK_NB)) {
        fclose($stream);
        throw new RelayRejected('busy');
    }
    return $stream;
}

function relayExpire(PDO $db, int $now): array
{
    sql($db, "UPDATE lead_relay_claims SET phase='EXPIRED',updated=? WHERE phase='CLAIMED' AND expires<=?", [$now, $now]);
    $stale = sql($db, "SELECT fence,id,part FROM lead_relay_claims WHERE phase='STARTED' AND expires<=?", [$now])->fetchAll(PDO::FETCH_ASSOC);
    foreach ($stale as $row) {
        sql($db, "UPDATE lead_relay_claims SET phase='LAPSED',updated=? WHERE fence=?", [$now, $row['fence']]);
        sql($db, "UPDATE lead_deliveries SET state='UNCERTAIN',code='relay_lease_expired',updated=?
            WHERE id=? AND part=? AND channel='telegram' AND state='SENDING'", [$now, $row['id'], $row['part']]);
    }
    return array_column($stale, 'id');
}

function relayMaintenance(PDO $db, string $dir, string $site, array $cfg, int $now): void
{
    if (telegramMode($cfg) !== 'vps') {
        return;
    }
    relaySchema($db);
    $events = transaction($db, static function () use ($db, $now) {
        $stale = relayExpire($db, $now);
        sql($db, "DELETE FROM lead_relay_claims WHERE phase IN ('RECEIVED','EXPIRED','REVOKED') AND updated<=?
            AND NOT EXISTS (SELECT 1 FROM lead_outbox WHERE id=lead_relay_claims.id)", [$now - RELAY_RETENTION]);
        return $stale;
    });
    foreach (array_unique($events) as $id) {
        logEvent($dir, $site, $id, 'telegram', 'relay_lease_expired', states($db, $id), false);
    }
    if (($cfg['delivery_enabled'] ?? false) !== true || ($cfg['access_approved'] ?? false) !== true) {
        return;
    }
    $seen = (int)sql($db, 'SELECT heartbeat FROM lead_relay_state WHERE singleton=1')->fetchColumn();
    if ($seen > $now || $seen < $now - RELAY_FRESH) {
        relayProbe($dir, $site, 'relay_missing', $now);
    }
}

function relayProbe(string $dir, string $site, string $code, int $now): void
{
    $journal = journal($dir);
    $last = sql($journal, "SELECT code FROM health WHERE stage='telegram'")->fetchColumn();
    $healthy = in_array($code, ['relay_verified', 'relay_cooldown'], true);
    if (!$healthy || (!in_array($last, ['relay_verified', 'relay_cooldown'], true))) {
        logEvent($dir, $site, '-', 'telegram_check', $code, [], $healthy);
    }
    sql($journal, 'INSERT OR REPLACE INTO health VALUES(?,?,?)', ['telegram', $now, $code]);
}

function relayDisarm(PDO $db, string $dir, array $cfg): int
{
    if (telegramMode($cfg) !== 'vps' || ($cfg['delivery_enabled'] ?? false) === true) {
        return 2;
    }
    relaySchema($db);
    $lock = relayLock($dir);
    try {
        return transaction($db, static function () use ($db) {
            relayExpire($db, time());
            if (sql($db, "SELECT 1 FROM lead_relay_claims WHERE phase IN ('CLAIMED','STARTED','LAPSED') LIMIT 1")->fetchColumn()) {
                return 1;
            }
            sql($db, "UPDATE lead_relay_state SET target=NULL,heartbeat=0,health='relay_missing' WHERE singleton=1");
            return 0;
        });
    } finally {
        fclose($lock);
    }
}

/** Checked by the operator's ordinary CLI only, never by the forced command. */
function relayRevoke(PDO $db, string $id, int $part): void
{
    if (sql($db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='lead_relay_claims'")->fetchColumn()) {
        sql($db, "UPDATE lead_relay_claims SET phase='REVOKED',updated=? WHERE id=? AND part=? AND phase IN ('LAPSED','RECEIVED')",
            [time(), $id, $part]);
    }
}

function relayOperation(string $site, string $id, int $part, string $digest, string $target): string
{
    return hash('sha256', implode("\n", ['lead-telegram-v1', $site, $id, $part, $digest, $target]));
}

function relayToken(mixed $value, int $size = 64): bool
{
    return is_string($value) && strlen($value) === $size && ctype_xdigit($value) && strtolower($value) === $value;
}

function relayValidate(array $request, string $site): string
{
    $op = $request['op'] ?? '';
    $base = ['v','site','target','owner','op'];
    $specific = match ($op) {
        'status', 'claim' => [],
        'heartbeat', 'poll' => ['health'],
        'start' => ['operation','digest','fence'],
        'receipt' => ['operation','digest','fence','outcome','code','retry','message_id'],
        default => throw new RelayRejected('protocol'),
    };
    $keys = [...$base, ...$specific];
    if (array_diff($keys, array_keys($request)) || array_diff(array_keys($request), $keys)
        || $request['v'] !== RELAY_VERSION || $request['site'] !== $site
        || !relayToken($request['target']) || !relayToken($request['owner'], 32)) {
        throw new RelayRejected('protocol');
    }
    if ($op === 'poll' && $request['health'] !== 'relay_verified') {
        throw new RelayRejected('protocol');
    }
    if ($op === 'heartbeat' && !in_array($request['health'],
        ['relay_verified','relay_group_unavailable','relay_api_unavailable','relay_cooldown','relay_storage'], true)) {
        throw new RelayRejected('protocol');
    }
    if (in_array($op, ['start','receipt'], true) && (!relayToken($request['operation'])
        || !relayToken($request['digest']) || !relayToken($request['fence'], 32))) {
        throw new RelayRejected('protocol');
    }
    if ($op === 'receipt') {
        $code = $request['code'];
        $allowed = match ($request['outcome']) {
            'SENT' => $code === 'confirmed' && is_string($request['message_id'])
                && preg_match('/\A[1-9][0-9]{0,15}\z/D', $request['message_id']),
            'PENDING' => in_array($code, ['connect_failed','retry_after','group_migrated'], true) && $request['message_id'] === null,
            'FAILED' => $code === 'telegram_rejected' && $request['message_id'] === null,
            'UNCERTAIN' => in_array($code, ['telegram_unconfirmed','relay_interrupted','relay_ledger_missing'], true) && $request['message_id'] === null,
            default => false,
        };
        if (!$allowed || !is_int($request['retry']) || $request['retry'] < 0 || $request['retry'] > 2147483647
            || ($request['outcome'] !== 'PENDING' && $request['retry'] !== 0)) {
            throw new RelayRejected('protocol');
        }
    }
    return $op;
}

function relayText(array $row): string
{
    $value = json_decode($row['payload'], true, 12, JSON_THROW_ON_ERROR);
    $text = $value['telegram'][$row['part']] ?? null;
    if (!is_string($text) || $text === '' || strlen($text) > 16384
        || strlen(mb_convert_encoding($text, 'UTF-16LE', 'UTF-8')) > 8192) {
        throw new RelayRejected('payload');
    }
    return $text;
}

function relayClaim(PDO $db, string $site, string $target, string $owner, int $now): ?array
{
    // One active part per site and operator. Foreign owners cannot create a second
    // stream while a previous command may still be in flight.
    $row = sql($db, "SELECT c.*,o.payload FROM lead_relay_claims c JOIN lead_outbox o ON c.id=o.id
        WHERE c.phase IN ('CLAIMED','STARTED') LIMIT 1")->fetch(PDO::FETCH_ASSOC);
    if ($row) {
        if ($row['owner'] !== $owner || $row['target'] !== $target) {
            return null;
        }
        $text = relayText($row);
        if (!hash_equals($row['digest'], hash('sha256', $text))) {
            throw new RelayRejected('conflict');
        }
    } else {
        $row = sql($db, "SELECT d.id,d.part,d.code AS delivery_code,o.payload FROM lead_deliveries d JOIN lead_outbox o ON o.id=d.id
            WHERE d.channel='telegram' AND d.state='PENDING' AND d.due<=? AND NOT EXISTS (
                SELECT 1 FROM lead_deliveries p WHERE p.id=d.id AND p.channel='telegram' AND p.part<d.part AND p.state<>'SENT'
            ) ORDER BY d.due,o.created,d.id,d.part LIMIT 1", [$now])->fetch(PDO::FETCH_ASSOC);
        if (!$row) {
            return null;
        }
        $text = relayText($row);
        $row['digest'] = hash('sha256', $text);
        $row['phase'] = 'CLAIMED';
        $row['manual_retry'] = (int)($row['delivery_code'] === 'operator_retry');
        $row['fence'] = bin2hex(random_bytes(16));
        $row['operation'] = relayOperation($site, $row['id'], (int)$row['part'], $row['digest'], $target);
        sql($db, "INSERT INTO lead_relay_claims
            (fence,operation,id,part,digest,target,owner,phase,expires,updated,manual_retry) VALUES (?,?,?,?,?,?,?,'CLAIMED',?,?,?)",
            [$row['fence'],$row['operation'],$row['id'],$row['part'],$row['digest'],$target,$owner,$now + RELAY_LEASE,$now,$row['manual_retry']]);
    }
    return ['id'=>$row['id'],'part'=>(int)$row['part'],'digest'=>$row['digest'],'fence'=>$row['fence'],
        'operation'=>$row['operation'],'phase'=>$row['phase'],'text'=>$text,
        'operator_retry'=>(bool)$row['manual_retry']];
}

function relayClaimFor(PDO $db, array $request): array
{
    $row = sql($db, 'SELECT * FROM lead_relay_claims WHERE fence=?', [$request['fence']])->fetch(PDO::FETCH_ASSOC);
    if (!$row) {
        throw new RelayRejected('claim_missing');
    }
    foreach (['operation','digest','target','owner'] as $name) {
        if (!hash_equals($row[$name], $request[$name])) {
            throw new RelayRejected('conflict');
        }
    }
    return $row;
}

function relayStart(PDO $db, array $row, int $now): array
{
    if ($row['expires'] <= $now || !in_array($row['phase'], ['CLAIMED','STARTED'], true)) {
        throw new RelayRejected('lease');
    }
    if ($row['phase'] === 'CLAIMED') {
        $job = sql($db, "SELECT d.state,o.payload FROM lead_deliveries d JOIN lead_outbox o ON o.id=d.id
            WHERE d.id=? AND d.part=? AND d.channel='telegram'", [$row['id'],$row['part']])->fetch(PDO::FETCH_ASSOC);
        if (!$job || $job['state'] !== 'PENDING'
            || !hash_equals($row['digest'], hash('sha256', relayText($row + $job)))) {
            throw new RelayRejected('conflict');
        }
        sql($db, "UPDATE lead_deliveries SET state='SENDING',attempts=attempts+1,code='relay_started',updated=?
            WHERE id=? AND part=? AND channel='telegram'", [$now,$row['id'],$row['part']]);
        sql($db, "UPDATE lead_relay_claims SET phase='STARTED',expires=?,updated=? WHERE fence=?",
            [$now + RELAY_STARTED_LEASE,$now,$row['fence']]);
    }
    return ['started'=>true];
}

function relayReceipt(PDO $db, array $row, array $request, int $now): array
{
    $fields = ['outcome','code','retry','message_id'];
    $receipt = array_intersect_key($request, array_flip($fields));
    ksort($receipt);
    $ack = hash('sha256', json_encode($receipt, JSON_THROW_ON_ERROR));
    if ($row['phase'] === 'RECEIVED' && hash_equals($row['acknowledged'], $ack)) {
        return [true, null];
    }
    if (!in_array($row['phase'], ['STARTED','LAPSED'], true)) {
        throw new RelayRejected($row['phase'] === 'REVOKED' ? 'operator_resolved' : 'conflict');
    }
    $job = sql($db, "SELECT state,attempts FROM lead_deliveries WHERE id=? AND part=? AND channel='telegram'",
        [$row['id'],$row['part']])->fetch(PDO::FETCH_ASSOC);
    if (!$job || !in_array($job['state'], ['SENDING','UNCERTAIN'], true)) {
        throw new RelayRejected('conflict');
    }
    $state = $receipt['outcome'];
    $code = $receipt['code'];
    if ($state === 'PENDING' && $job['attempts'] >= RELAY_ATTEMPTS) {
        $state = 'FAILED';
        $code = 'retry_exhausted';
    }
    $due = $now + max($receipt['retry'], min(3600, 60 * 2 ** max(0, min(6, $job['attempts'] - 1))));
    sql($db, "UPDATE lead_deliveries SET state=?,code=?,due=?,updated=?,message_id=?,chat_id=NULL
        WHERE id=? AND part=? AND channel='telegram'", [$state,$code,$due,$now,$receipt['message_id'],$row['id'],$row['part']]);
    sql($db, "UPDATE lead_relay_claims SET phase='RECEIVED',acknowledged=?,updated=? WHERE fence=?",
        [$ack,$now,$row['fence']]);
    finish($db, $row['id']);
    return [true, [$row['id'],$code,$state]];
}

function relayHandle(?PDO $db, string $dir, string $site, array $cfg, array $request): array
{
    $op = relayValidate($request, $site);
    if (telegramMode($cfg) !== 'vps' || !relayToken($cfg['telegram_target'] ?? null)
        || !hash_equals($cfg['telegram_target'], $request['target'])) {
        throw new RelayRejected('route');
    }
    $enabled = ($cfg['delivery_enabled'] ?? false) === true && ($cfg['access_approved'] ?? false) === true;
    if ($op === 'status') {
        if (!extension_loaded('pdo_sqlite') || !is_dir($dir) || realpath($dir) !== $dir || (fileperms($dir) & 0077) !== 0) {
            throw new RelayRejected('storage');
        }
        return ['enabled'=>$enabled,'mode'=>'vps'];
    }
    if ($db === null) {
        throw new RelayRejected('storage');
    }
    if (!$enabled && in_array($op, ['claim','poll','start'], true)) {
        throw new RelayRejected('paused');
    }
    $probe = $enabled && in_array($op, ['heartbeat','poll'], true);
    relaySchema($db);
    $lock = relayLock($dir);
    $event = null;
    try {
        $now = time();
        $result = transaction($db, static function () use ($db, $site, $op, $request, $now, $probe, &$event) {
            $target = sql($db, 'SELECT target FROM lead_relay_state WHERE singleton=1')->fetchColumn();
            if ($target !== null && !hash_equals($target, $request['target'])) {
                throw new RelayRejected('route');
            }
            if (($op === 'claim' || $probe) && $target === null) {
                sql($db, 'UPDATE lead_relay_state SET target=? WHERE singleton=1', [$request['target']]);
            }
            if ($probe) {
                sql($db, 'UPDATE lead_relay_state SET heartbeat=?,health=? WHERE singleton=1', [$now,$request['health']]);
            }
            $expired = in_array($op, ['claim','poll'], true) ? relayExpire($db, $now) : [];
            if ($expired) {
                $event = [reset($expired),'relay_lease_expired','UNCERTAIN'];
            }
            return match ($op) {
                'heartbeat' => ['received'=>true],
                'claim', 'poll' => ['job'=>relayClaim($db,$site,$request['target'],$request['owner'],$now)],
                'start' => relayStart($db, relayClaimFor($db,$request), $now),
                'receipt' => (static function () use ($db,$request,$now,&$event) {
                    [$received,$event] = relayReceipt($db,relayClaimFor($db,$request),$request,$now);
                    return ['received'=>$received];
                })(),
            };
        });
    } finally {
        fclose($lock);
    }
    if ($probe) {
        relayProbe($dir,$site,$request['health'],$now);
    }
    if ($event) {
        [$id,$code,$state] = $event;
        $unresolved = sql($db, "SELECT 1 FROM lead_deliveries WHERE channel='telegram' AND state IN ('FAILED','UNCERTAIN') LIMIT 1")->fetchColumn();
        logEvent($dir,$site,$id,'telegram',$code,states($db,$id),$state === 'SENT' ? ($unresolved ? null : true) : false);
    }
    return $result;
}

function relayEntry(string $site, callable $runtime): never
{
    if (PHP_SAPI !== 'cli' || ($_SERVER['SSH_ORIGINAL_COMMAND'] ?? '') !== RELAY_COMMAND) {
        http_response_code(404);
        exit(1);
    }
    ini_set('display_errors', '0');
    ini_set('log_errors', '0');
    umask(0077);
    $response = ['v'=>RELAY_VERSION,'site'=>$site,'ok'=>false,'error'=>'protocol'];
    try {
        $input = stream_get_contents(STDIN, 8193);
        if ($input === false || strlen($input) > 8192 || !feof(STDIN)) {
            throw new RelayRejected('protocol');
        }
        $request = json_decode($input, true, 8, JSON_THROW_ON_ERROR);
        if (!is_array($request)) {
            throw new RelayRejected('protocol');
        }
        $method = relayValidate($request,$site);
        [$db,$dir,$cfg] = $runtime($method === 'status');
        $result = relayHandle($db,$dir,$site,$cfg,$request);
        $response = ['v'=>RELAY_VERSION,'site'=>$site,'ok'=>true,'result'=>$result];
    } catch (RelayRejected $error) {
        $response['error'] = $error->getMessage();
    } catch (\JsonException) {
        // Invalid JSON responses contain only the protocol error code.
    } catch (\Throwable) {
        $response['error'] = 'storage';
    }
    echo json_encode($response, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)."\n";
    exit(0);
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}
