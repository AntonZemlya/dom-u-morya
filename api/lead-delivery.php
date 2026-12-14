<?php
declare(strict_types=1);

namespace SiteLeads;

use PDO;

const CAPTCHA_URL = 'https://smartcaptcha.cloud.yandex.ru/validate';
const GROUP_TITLE = 'Входящие заявки ЖК';

function privateJson(string $file): array
{
    if (!file_exists($file) && !is_link($file)) {
        return [];
    }
    if (!is_file($file) || is_link($file) || (fileperms($file) & 0777) !== 0600
        || filesize($file) > 16384 || stat($file)['nlink'] !== 1) {
        throw new \RuntimeException('private_settings');
    }
    $value = json_decode(file_get_contents($file), true, 12, JSON_THROW_ON_ERROR);
    if (!is_array($value)) {
        throw new \RuntimeException('private_settings');
    }
    return $value;
}

function vaultKey(string $private): string
{
    $file = $private.'/config.php';
    if (!is_file($file) || is_link($file) || (fileperms($file) & 0077) !== 0 || stat($file)['nlink'] !== 1) {
        throw new \RuntimeException('private_config');
    }
    $cfg = require $file;
    $key = $cfg['HMAC_SECRET'] ?? $cfg['secret'] ?? $cfg['key'] ?? null;
    if (!is_string($key) || strlen($key) < 32) {
        throw new \RuntimeException('private_config');
    }
    return hash_hkdf('sha256', $key, 32, 'site-lead-protection:v1');
}

function settings(string $private, bool $strictVault = false): array
{
    $controls = array_intersect_key(privateJson($private.'/lead-controls.json'), array_flip([
        'active', 'delivery_enabled', 'access_approved', 'delivered_days', 'reporting_enabled', 'report_start',
        'telegram_transport', 'telegram_target',
    ]));
    try {
        $vault = privateJson($private.'/lead-protection.json');
        if (!$vault) {
            return $controls;
        }
        $transport = $controls['telegram_transport'] ?? 'direct';
        $direct = $transport === 'direct';
        if (!isset($vault['ciphertext']) && PHP_SAPI === 'cli-server' && ($_SERVER['REMOTE_ADDR'] ?? '') === '127.0.0.1'
            && defined('SITE_LEADS_TEST_CAPTCHA')) {
            return $controls + ($direct ? $vault : array_intersect_key($vault, array_flip(['site_key','server_key']))); // Loopback fixture only.
        }
        $plain = openssl_decrypt(base64_decode($vault['ciphertext'] ?? '', true), 'aes-256-gcm', vaultKey($private),
            OPENSSL_RAW_DATA, base64_decode($vault['nonce'] ?? '', true), base64_decode($vault['tag'] ?? '', true), 'lead-protection-v1');
        if ($plain === false) {
            throw new \RuntimeException('private_settings');
        }
        $fields = $direct ? ['site_key','server_key','bot_token','bot_username','chat_id'] : ['site_key','server_key'];
        return $controls + array_intersect_key(json_decode($plain, true, 12, JSON_THROW_ON_ERROR), array_flip($fields));
    } catch (\Throwable $error) {
        if ($strictVault || ($controls['active'] ?? false) !== true) {
            throw $error;
        }
        // The protected queue uses the active controls even if the optional secrets are unreadable.
        return $controls;
    }
}

function encryptSecrets(string $private, array $new): string
{
    $nonce = random_bytes(12);
    $plain = json_encode($new, JSON_THROW_ON_ERROR);
    $cipher = openssl_encrypt($plain, 'aes-256-gcm', vaultKey($private), OPENSSL_RAW_DATA, $nonce, $tag, 'lead-protection-v1');
    if ($cipher === false) {
        throw new \RuntimeException('private_settings');
    }
    return json_encode(['ciphertext' => base64_encode($cipher), 'nonce' => base64_encode($nonce), 'tag' => base64_encode($tag)],
        JSON_THROW_ON_ERROR)."\n";
}

function publicSettings(array $cfg): array
{
    if (($cfg['active'] ?? false) !== true) {
        return ['captchaRequired' => false];
    }
    $key = $cfg['site_key'] ?? '';
    return ['captchaRequired' => true, 'siteKey' => is_string($key) && preg_match('/\Aysc1_[a-zA-Z0-9_-]+\z/', $key) ? $key : null];
}

/** No request/response bodies, URLs or cURL messages leave this adapter. */
function post(string $url, array $fields): array
{
    $response = '';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => http_build_query($fields, '', '&'),
        CURLOPT_CONNECTTIMEOUT_MS => 1800,
        CURLOPT_TIMEOUT_MS => 4000,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_PROXY => '',
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$response): int {
            if (strlen($response) + strlen($chunk) > 32768) {
                return 0;
            }
            $response .= $chunk;
            return strlen($chunk);
        },
    ]);
    curl_exec($ch);
    $error = curl_errno($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return [$error, $status, json_decode($response, true, 20)];
}

function captcha(array $cfg, mixed $token, string $host, ?callable $http = null, mixed $peer = null): string
{
    if (!is_string($token) || $token === '' || strlen($token) > 4096) {
        return 'captcha_required';
    }
    $secret = $cfg['server_key'] ?? '';
    if (!is_string($secret) || !preg_match('/\Aysc2_[a-zA-Z0-9_-]+\z/', $secret)) {
        return 'captcha_unavailable';
    }
    if ($http === null && PHP_SAPI === 'cli-server' && ($_SERVER['REMOTE_ADDR'] ?? '') === '127.0.0.1'
        && defined('SITE_LEADS_TEST_CAPTCHA') && is_callable(SITE_LEADS_TEST_CAPTCHA)) {
        $http = SITE_LEADS_TEST_CAPTCHA;
    }
    try {
        $fields = ['secret' => $secret, 'token' => $token];
        // Только адрес соединения. Заголовки клиента и адрес процесса диагностики не используем.
        if (is_string($peer) && filter_var($peer, FILTER_VALIDATE_IP, FILTER_FLAG_GLOBAL_RANGE)) {
            // FILTER_FLAG_GLOBAL_RANGE в PHP 8.4 пропускает multicast.
            $bytes = inet_pton($peer);
            if (strlen($bytes) === 4 ? ord($bytes[0]) < 224 : ord($bytes[0]) !== 255) {
                $fields['ip'] = $peer;
            }
        }
        [$error, $status, $body] = ($http ?? post(...))(CAPTCHA_URL, $fields);
    } catch (\Throwable) {
        return 'captcha_unavailable';
    }
    if ($error || $status !== 200 || !is_array($body)) {
        return 'captcha_unavailable';
    }
    if (($body['status'] ?? '') === 'ok') {
        $domain = $body['host'] ?? null;
        if (!is_string($domain) || $domain === '') {
            return 'captcha_unavailable';
        }
        return $domain === $host ? 'verified' : 'captcha_rejected';
    }
    $message = $body['message'] ?? null;
    return ($body['status'] ?? '') === 'failed' && is_string($message)
        && ($message === '' || rtrim($message, '.') === 'Invalid or expired Token')
        ? 'captcha_rejected' : 'captcha_unavailable';
}

function sql(PDO $db, string $sql, array $params = []): \PDOStatement
{
    $query = $db->prepare($sql);
    $query->execute($params);
    return $query;
}

function transaction(PDO $db, callable $operation): mixed
{
    $db->exec('BEGIN IMMEDIATE');
    try {
        $result = $operation();
        $db->exec('COMMIT');
        return $result;
    } catch (\Throwable $error) {
        $db->exec('ROLLBACK');
        throw $error;
    }
}

function privateDatabase(string $path): PDO
{
    $dir = dirname($path);
    if (!is_dir($dir) || is_link($dir) || (fileperms($dir) & 0077) !== 0) {
        throw new \RuntimeException('private_state');
    }
    foreach (['', '-journal', '-wal', '-shm'] as $suffix) {
        $file = $path.$suffix;
        if (is_link($file) || (file_exists($file) && (!is_file($file) || (fileperms($file) & 0077) !== 0
            || stat($file)['nlink'] !== 1))) {
            throw new \RuntimeException('private_state');
        }
    }
    $old = umask(0077);
    try {
        $db = new PDO('sqlite:'.$path);
        $db->exec('PRAGMA busy_timeout=6500; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON');
        return $db;
    } finally {
        umask($old);
    }
}

function schema(PDO $db): void
{
    $db->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS lead_outbox (
    id TEXT PRIMARY KEY, created INTEGER NOT NULL, payload TEXT NOT NULL, finished INTEGER
);
CREATE TABLE IF NOT EXISTS lead_deliveries (
    id TEXT NOT NULL REFERENCES lead_outbox(id) ON DELETE CASCADE,
    channel TEXT NOT NULL, part INTEGER NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    due INTEGER NOT NULL, updated INTEGER NOT NULL DEFAULT 0, code TEXT NOT NULL DEFAULT 'queued', message_id TEXT, chat_id TEXT,
    PRIMARY KEY (id, channel, part)
);
CREATE INDEX IF NOT EXISTS lead_delivery_due ON lead_deliveries (channel,state,due);
CREATE TABLE IF NOT EXISTS lead_destination (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), configured TEXT NOT NULL, verified TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lead_cooldown (channel TEXT PRIMARY KEY, due INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lead_replays (
    request_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL
);
SQL);
}

function fingerprint(array $raw, string $secret): string
{
    unset($raw['website'], $raw['company'], $raw['captchaToken'], $raw['captchaFallback']);
    return hash_hmac('sha256', json_encode($raw, JSON_THROW_ON_ERROR), $secret);
}

function replay(PDO $db, string $key, string $fingerprint, int $now): ?array
{
    $existing = sql($db, 'SELECT * FROM lead_replays WHERE request_key=? AND expires>?', [$key, $now])->fetch(PDO::FETCH_ASSOC);
    if (!$existing) {
        return null;
    }
    if (!hash_equals($existing['fingerprint'], $fingerprint)) {
        return ['conflict' => true];
    }
    return receipt($db, $existing['id'], true);
}

function remember(PDO $db, string $key, string $fingerprint, string $id, int $expires): void
{
    sql($db, 'INSERT OR REPLACE INTO lead_replays VALUES (?,?,?,?)', [$key, $fingerprint, $id, $expires]);
}

function receipt(PDO $db, string $id, bool $duplicate = false): array
{
    $waiting = sql($db, "SELECT 1 FROM lead_deliveries WHERE id=? AND state <> 'SENT' LIMIT 1", [$id])->fetchColumn();
    return ['id' => $id, 'duplicate' => $duplicate, 'delivery' => $waiting ? 'pending' : 'accepted'];
}

/** Presentation only: keep request IDs and consent evidence in private state. */
function notificationHtml(string $body): string
{
    $lines = preg_split('/\r\n|\r|\n/u', $body);
    foreach ($lines as $i => &$line) {
        $line = htmlspecialchars($line, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        if ($i === 0 || in_array($line, ['Контакты', 'Квартира', 'Подборка квартир', 'Выбранный корпус', 'Параметры покупки', 'Ипотечный расчёт', 'Запрос', 'Предпочтения'], true)) {
            $line = '<b>'.$line.'</b>';
        } elseif (preg_match('/^([\p{L}][\p{L} .-]{0,39}:)(.*)$/u', $line, $match)) {
            $line = '<b>'.$match[1].'</b>'.$match[2];
        }
    }
    unset($line);
    return implode("\n", $lines);
}

function telegramParts(array $message, string $title): array
{
    // Split plain text before HTML escaping; Telegram limits parsed UTF-16 units.
    $body = str_replace(["\r\n", "\r"], "\n", $message['body']);
    $chunks = [];
    $chunk = '';
    $units = 0;
    foreach (preg_split('//u', $body, -1, PREG_SPLIT_NO_EMPTY) as $character) {
        $width = strlen($character) === 4 ? 2 : 1;
        if ($units + $width > 3900) {
            $chunks[] = $chunk;
            $chunk = '';
            $units = 0;
        }
        $chunk .= $character;
        $units += $width;
    }
    $chunks[] = $chunk;
    $total = count($chunks);
    foreach ($chunks as $i => &$part) {
        $part = ($total > 1 ? 'Часть '.($i + 1).'/'.$total."\n\n" : '').$part;
    }
    return $chunks;
}

function enqueue(PDO $db, array $message, string $title, int $now): void
{
    $id = $message['id'];
    $parts = telegramParts($message, $title);
    $payload = json_encode(['mail' => $message, 'telegram' => $parts], JSON_THROW_ON_ERROR);
    sql($db, 'INSERT INTO lead_outbox (id,created,payload) VALUES (?,?,?)', [$id, $now, $payload]);
    sql($db, "INSERT INTO lead_deliveries (id,channel,part,state,due) VALUES (?,'mail',0,'PENDING',?)", [$id, $now]);
    $count = count($parts);
    for ($i = 0; $i < $count; $i++) {
        sql($db, "INSERT INTO lead_deliveries (id,channel,part,state,due) VALUES (?,'telegram',?,'PENDING',?)", [$id, $i, $now]);
    }
}

function group(string $token, string $id, string $bot, ?callable $http = null, ?array &$info = null): ?string
{
    $call = $http ?? post(...);
    if (!preg_match('/\A[0-9]+:[a-zA-Z0-9_-]+\z/', $token)
        || !preg_match('/\A-[0-9]{1,16}\z/', $id)) {
        return null;
    }
    $url = 'https://api.telegram.org/bot'.$token.'/';
    [, $code, $me] = $call($url.'getMe', []);
    if ($code !== 200 || ($me['ok'] ?? false) !== true
        || strcasecmp($bot, $me['result']['username'] ?? '') !== 0 || !is_int($me['result']['id'] ?? null)) {
        return null;
    }
    [, $code, $chat] = $call($url.'getChat', ['chat_id' => $id]);
    $new = $chat['parameters']['migrate_to_chat_id'] ?? null;
    if (is_int($new) && $new < 0 && (string)$new !== $id) {
        $id = (string)$new;
        [, $code, $chat] = $call($url.'getChat', ['chat_id' => $id]);
    }
    if ($code !== 200 || ($chat['ok'] ?? false) !== true || (string)($chat['result']['id'] ?? '') !== $id
        || ($chat['result']['title'] ?? null) !== GROUP_TITLE
        || !empty($chat['result']['username']) || !empty($chat['result']['active_usernames'])
        || !in_array($chat['result']['type'] ?? null, ['group', 'supergroup'], true)) {
        return null;
    }
    [, $code, $membership] = $call($url.'getChatMember', ['chat_id' => $id, 'user_id' => $me['result']['id']]);
    if ($code !== 200 || ($membership['ok'] ?? false) !== true
        || ($membership['result']['user']['id'] ?? null) !== $me['result']['id']) {
        return null;
    }
    $allowed = match ($membership['result']['status'] ?? '') {
        'creator', 'administrator' => true,
        'member' => ($chat['result']['permissions']['can_send_messages'] ?? false) === true,
        'restricted' => ($membership['result']['is_member'] ?? false) === true
            && ($membership['result']['can_send_messages'] ?? false) === true,
        default => false,
    };
    if ($allowed) {
        $info = ['username' => $me['result']['username'], 'title' => $chat['result']['title'], 'type' => $chat['result']['type']];
    }
    return $allowed ? $id : null;
}

function telegram(array $cfg, string $text, string $chat, ?callable $http = null, ?string &$resolved = null): array
{
    [$error, $status, $body] = ($http ?? post(...))('https://api.telegram.org/bot'.$cfg['bot_token'].'/sendMessage', [
        'chat_id' => $chat, 'text' => notificationHtml($text), 'parse_mode' => 'HTML', 'link_preview_options' => '{"is_disabled":true}',
    ]);
    $message = $body['result']['message_id'] ?? null;
    if (!$error && $status === 200 && ($body['ok'] ?? false) === true && is_int($message) && $message > 0) {
        return ['SENT', 'confirmed', 0, (string)$message, $chat];
    }
    if (in_array($error, [CURLE_COULDNT_RESOLVE_HOST, CURLE_COULDNT_CONNECT], true)) {
        return ['PENDING', 'connect_failed'];
    }
    if (!$error && ($body['ok'] ?? null) === false && ($body['error_code'] ?? null) === $status) {
        $after = $body['parameters']['retry_after'] ?? null;
        if ($status === 429) {
            return ['PENDING', 'retry_after', is_int($after) && $after > 0 ? $after : 60];
        }
        if ($status === 400 && is_int($body['parameters']['migrate_to_chat_id'] ?? null)) {
            $new = (string)$body['parameters']['migrate_to_chat_id'];
            if (empty($cfg['migration_followed']) && $new !== $chat
                && group($cfg['bot_token'], $new, $cfg['bot_username'], $http) === $new) {
                $resolved = $new;
                return telegram(['migration_followed' => true] + $cfg, $text, $new, $http);
            }
            return ['PENDING', 'group_migrated', 60];
        }
        if ($status >= 400 && $status < 500) {
            return ['FAILED', 'telegram_rejected'];
        }
    }
    return ['UNCERTAIN', 'telegram_unconfirmed'];
}

/** One worker per direction; an interrupted in-flight delivery must be reconciled. */
function drain(PDO $db, string $dir, string $channel, callable $send, callable $event, int $limit = 20, ?callable $guard = null): void
{
    $path = $dir.'/lead-'.$channel.'.lock';
    if (is_link($path)) {
        throw new \RuntimeException('private_lock');
    }
    $lock = fopen($path, 'c');
    if (!$lock) {
        throw new \RuntimeException('private_lock');
    }
    try {
        if (!flock($lock, LOCK_EX | LOCK_NB) || ($guard !== null && !$guard())) {
            return;
        }
        foreach (sql($db, "SELECT id,part FROM lead_deliveries WHERE channel=? AND state='SENDING'", [$channel])->fetchAll(PDO::FETCH_ASSOC) as $row) {
            sql($db, "UPDATE lead_deliveries SET state='UNCERTAIN',code='interrupted',updated=? WHERE id=? AND channel=? AND part=?",
                [time(), $row['id'], $channel, $row['part']]);
            $event($row['id'], $channel, 'interrupted', 'UNCERTAIN');
        }
        if ((int)sql($db, 'SELECT due FROM lead_cooldown WHERE channel=?', [$channel])->fetchColumn() > time()) {
            return;
        }
        for ($count = 0; $count < $limit; $count++) {
            $now = time();
            $job = transaction($db, static function () use ($db, $channel, $now) {
                $job = sql($db, "SELECT d.*, o.payload FROM lead_deliveries d JOIN lead_outbox o ON o.id=d.id
                    WHERE d.channel=? AND d.state='PENDING' AND d.due<=? AND NOT EXISTS (
                        SELECT 1 FROM lead_deliveries p WHERE p.id=d.id AND p.channel=d.channel AND p.part<d.part AND p.state<>'SENT'
                    ) ORDER BY d.due,o.created,d.part LIMIT 1", [$channel, $now])->fetch(PDO::FETCH_ASSOC);
                if ($job) {
                    sql($db, "UPDATE lead_deliveries SET state='SENDING',attempts=attempts+1 WHERE id=? AND channel=? AND part=?",
                        [$job['id'], $channel, $job['part']]);
                }
                return $job;
            });
            if (!$job) {
                return;
            }
            try {
                $payload = json_decode($job['payload'], true, 12, JSON_THROW_ON_ERROR);
                if (isset($payload['owner']) && (($payload['channel'] ?? null) !== $channel
                    || ($payload['owner']['id'] ?? null) !== $job['id'] || isset($payload['mail']) || isset($payload['telegram']))) {
                    throw new \RuntimeException('route_mismatch');
                }
                $result = $send($payload, (int)$job['part']);
            } catch (\Throwable) {
                $result = ['UNCERTAIN', 'unconfirmed'];
            }
            [$state, $code] = $result;
            if ($state === 'PENDING' && $job['attempts'] + 1 >= 8) {
                $state = 'FAILED';
                $code = 'retry_exhausted';
            }
            $due = time() + ($result[2] ?? min(3600, 60 * (2 ** $job['attempts'])));
            transaction($db, static function () use ($db, $state, $code, $due, $result, $channel, $job) {
                sql($db, 'UPDATE lead_deliveries SET state=?,code=?,due=?,updated=?,message_id=?,chat_id=? WHERE id=? AND channel=? AND part=?',
                    [$state, $code, $due, time(), $result[3] ?? null, $result[4] ?? null, $job['id'], $channel, $job['part']]);
                if ($code === 'retry_after') {
                    sql($db, 'INSERT OR REPLACE INTO lead_cooldown VALUES (?,?)', [$channel, $due]);
                }
                finish($db, $job['id']);
            });
            $event($job['id'], $channel, $code, $state);
            if ($code === 'retry_after' || $code === 'group_migrated') {
                return;
            }
        }
    } finally {
        fclose($lock);
    }
}

const LEAD_CONSENT_SECONDS = 180 * 86400;
const LEAD_PAYLOAD_DAYS = 30;

function hasTable(PDO $db, string $table): bool
{
    return (bool) sql($db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [$table])->fetchColumn();
}

/** Hold identifiers and SQL column names here come from the site's fixed maintenance rules. */
function retentionExclusion(PDO $db, string $kind, string $column, int $now): string
{
    return hasTable($db, 'retention_holds')
        ? " AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.kind='$kind'
             AND h.record_id=$column AND h.until_at>$now)" : '';
}

// У старых и обычных заявок обязательны оба канала. У приватных ровно одно письмо.
const DELIVERY_COMPLETE = "(SELECT COUNT(DISTINCT channel) = 2 AND MIN(channel IN ('mail','telegram'))
        OR COUNT(*) = 1 AND MIN(part=0 AND channel IN ('private_review_verified','private_review_unverified'))
        FROM lead_deliveries WHERE id=lead_outbox.id)
    AND NOT EXISTS (SELECT 1 FROM lead_deliveries WHERE id=lead_outbox.id AND state<>'SENT')";

function finish(PDO $db, string $id): void
{
    sql($db, 'UPDATE lead_outbox SET finished=? WHERE id=? AND finished IS NULL AND '.DELIVERY_COMPLETE, [time(), $id]);
}

function maintenance(PDO $db, int $now, mixed $days, bool $apply = true): array
{
    $clean = static function () use ($db, $now, $days, $apply) {
        $replays = $apply ? sql($db, 'DELETE FROM lead_replays WHERE expires<=?', [$now])->rowCount()
            : (int)sql($db, 'SELECT COUNT(*) FROM lead_replays WHERE expires<=?', [$now])->fetchColumn();
        $result = ['lead_replays' => $replays];
        if (!is_int($days) || $days < 1 || $days > 365) return $result;
        $condition = "payload<>'' AND finished<=? AND ".DELIVERY_COMPLETE
            .retentionExclusion($db, 'lead_payload', 'lead_outbox.id', $now);
        $args = [$now - $days * 86400];
        $result['delivered_payloads'] = $apply ? sql($db, "UPDATE lead_outbox SET payload='' WHERE $condition", $args)->rowCount()
            : (int)sql($db, "SELECT COUNT(*) FROM lead_outbox WHERE $condition", $args)->fetchColumn();
        if ($apply) {
            $cut = $now - max($days, 14) * 86400;
            sql($db, "DELETE FROM lead_deliveries WHERE id IN (SELECT id FROM lead_outbox WHERE payload='' AND finished<=?)
                AND NOT EXISTS (SELECT 1 FROM lead_deliveries p WHERE p.id=lead_deliveries.id AND p.state<>'SENT')", [$cut]);
            sql($db, "DELETE FROM lead_outbox WHERE finished<=? AND payload='' AND NOT EXISTS
                (SELECT 1 FROM lead_deliveries WHERE lead_deliveries.id=lead_outbox.id)", [$cut]);
        }
        return $result;
    };
    return $apply ? transaction($db, $clean) : $clean();
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}
