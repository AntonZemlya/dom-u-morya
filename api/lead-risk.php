<?php
declare(strict_types=1);

namespace SiteLeads;

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}

function riskCheck(bool $ok): void
{
    if (!$ok) throw new \RuntimeException('risk_unavailable');
}

function canonicalRisk(string $kind, string $input): string
{
    if ($kind === 'ip') {
        riskCheck(filter_var($input, FILTER_VALIDATE_IP) !== false);
        $bytes = inet_pton($input);
        if (strlen($bytes) === 16 && str_starts_with($bytes, str_repeat("\0", 10)."\xff\xff")) {
            $bytes = substr($bytes, 12);
        }
        return inet_ntop($bytes);
    }
    riskCheck($kind === 'phone' && (bool)preg_match('/\A\+?[0-9 ().-]{7,32}\z/', $input));
    $number = str_replace([' ', '(', ')', '.', '-'], '', $input);
    if (preg_match('/\A[78]?[0-9]{10}\z/', $number)) $number = '+7'.substr($number, -10);
    riskCheck((bool)preg_match('/\A\+[1-9][0-9]{6,14}\z/', $number));
    return $number;
}

function riskDigest(string $key, string $kind, string $input): string
{
    return hash_hmac('sha256', "lead-risk/v1\0".$kind."\0".canonicalRisk($kind, $input), $key);
}

function riskTime(mixed $value): int
{
    if (is_int($value) && $value > 0) return $value;
    riskCheck(is_string($value) && (bool)preg_match('/\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)\z/', $value));
    $time = new \DateTimeImmutable($value);
    riskCheck(\DateTimeImmutable::getLastErrors() === false);
    return $time->getTimestamp();
}

function riskDirectory(string $path): void
{
    clearstatcache(true);
    riskCheck(realpath($path) === $path && is_dir($path) && (fileperms($path) & 07777) === 0700);
    if (function_exists('posix_geteuid')) riskCheck(fileowner($path) === posix_geteuid());
}

function riskRead(string $path, int $limit): string
{
    clearstatcache(true);
    $info = @lstat($path);
    riskCheck($info && ($info['mode'] & 0177777) === 0100600 && $info['nlink'] === 1
        && $info['uid'] === fileowner(dirname($path)) && $info['size'] <= $limit);
    $file = @fopen($path, 'rb');
    riskCheck((bool)$file);
    try {
        $actual = fstat($file);
        riskCheck($actual['ino'] === $info['ino'] && $actual['dev'] === $info['dev']);
        $data = stream_get_contents($file, $limit + 1);
        riskCheck(is_string($data) && strlen($data) === $info['size']);
        return $data;
    } finally {
        fclose($file);
    }
}

/** Общая привязка получателя независима от состояния реестра. */
function ownerFingerprint(string $address): string
{
    return hash('sha256', "lead-owner/v1\0".strtolower($address))."\n";
}

function riskMac(array $data, string $key): string
{
    return hash_hmac('sha256', "lead-risk/registry/v1\0".json_encode($data, JSON_THROW_ON_ERROR), $key);
}

function validateRisk(array $data): void
{
    riskCheck(count($data) === 4 && ($data['schema'] ?? '') === 'realty-lead-risk/v1'
        && is_string($data['key_id'] ?? null) && (bool)preg_match('/\A[\w.:-]{1,128}\z/', $data['key_id'])
        && is_array($data['entries'] ?? null) && array_is_list($data['entries']));
    riskTime($data['created_at'] ?? null);
    $seen = [];
    foreach ($data['entries'] as $row) {
        riskCheck(is_array($row) && count($row) === 6 && in_array($row['kind'] ?? '', ['ip','phone'], true)
            && ($row['reason'] ?? '') === 'owner_confirmed_spam'
            && is_string($row['digest'] ?? null) && (bool)preg_match('/\A[a-f0-9]{64}\z/', $row['digest'])
            && !isset($seen[$row['digest']])
            && riskTime($row['expires_at'] ?? null) > riskTime($row['confirmed_at'] ?? null));
        $seen[$row['digest']] = true;
        $proof = $row['evidence'] ?? null;
        riskCheck(is_array($proof) && $proof !== []);
        foreach (array_is_list($proof) ? $proof : [$proof] as $item) {
            riskCheck(is_array($item) && count($item) === 2 && is_string($item['site'] ?? null)
                && (bool)preg_match('/\A[a-z0-9.-]{1,64}\z/i', $item['site']));
            riskTime($item['received_at'] ?? null);
        }
    }
}

/** Только оператор при подготовке может читать исходный seed без MAC. */
function riskRegistry(string $dir, bool $seed = false): array
{
    riskDirectory(dirname($dir));
    riskDirectory($dir);
    $key = riskRead($dir.'/key.bin', 32);
    riskCheck(strlen($key) === 32);
    $raw = riskRead($dir.'/registry.json', 1048576);
    $data = json_decode($raw, true, 12, JSON_THROW_ON_ERROR);
    if (!$seed) {
        riskCheck($raw === json_encode($data, JSON_THROW_ON_ERROR)."\n");
        $mac = $data['mac'] ?? '';
        unset($data['mac']);
        riskCheck(is_string($mac) && hash_equals(riskMac($data, $key), $mac));
    }
    validateRisk($data);
    return [$data, $key];
}

function riskReason(string $dir, mixed $peer, string $phone, int $now): string
{
    try {
        [$data, $key] = riskRegistry($dir);
        $lookup = ['ip'=>riskDigest($key, 'ip', $peer), 'phone'=>riskDigest($key, 'phone', $phone)];
        foreach ($data['entries'] as $entry) {
            if (riskTime($entry['expires_at']) > $now && hash_equals($lookup[$entry['kind']], $entry['digest'])) {
                return 'risk_match';
            }
        }
        return 'normal';
    } catch (\Throwable) {
        return 'risk_unavailable';
    }
}

/** Вызов только в транзакции новой заявки, после проверок и дедупликации. */
function routeLead(\PDO $db, string $state, string $captcha, mixed $peer, array $contact,
                   array $message, string $title, int $now): void
{
    $verified = $captcha === 'verified';
    $reason = $verified
        ? riskReason(dirname($state, 2).'/.realty-lead-protection/active', $peer, $contact['phone'], $now)
        : $captcha;
    if ($reason === 'normal' && $verified) {
        enqueue($db, $message, $title, $now);
        return;
    }
    $label = match ($reason) {
        'risk_match' => 'Совпадение с отметкой владельца',
        'risk_unavailable' => 'Проверка реестра недоступна',
        'captcha_legacy_unverified' => 'Старая форма без проверки',
        'captcha_settings_unavailable' => 'Настройки проверки недоступны',
        'captcha_widget_unavailable' => 'Виджет проверки недоступен',
        'captcha_unavailable' => 'Сервис проверки недоступен',
        default => throw new \LogicException('unexpected_captcha'),
    };
    $id = $message['id'];
    $channel = $verified ? 'private_review_verified' : 'private_review_unverified';
    $subject = '[На проверку] '.$title.' — '.($verified ? 'сомнительная' : 'непроверенная').' заявка';
    $owner = ['id'=>$id, 'subject'=>$subject, 'replyTo'=>'',
        'body'=>$subject."\r\n".$label."\r\nID: ".$id."\r\n\r\n".$message['body']];
    $payload = json_encode(compact('owner', 'channel', 'reason'), JSON_THROW_ON_ERROR);
    sql($db, 'INSERT INTO lead_outbox (id,created,payload) VALUES (?,?,?)', [$id, $now, $payload]);
    sql($db, "INSERT INTO lead_deliveries (id,channel,part,state,due) VALUES (?,?,0,'PENDING',?)", [$id, $channel, $now]);
}
