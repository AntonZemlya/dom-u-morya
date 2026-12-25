<?php
declare(strict_types=1);

namespace DomLead;

require_once __DIR__.'/catalog-view.php';

function protection(): array {
    $path = localTest() && getenv('LEAD_CONFIG') ? dirname(getenv('LEAD_CONFIG')) : dirname(__DIR__, 3).'/.dom-u-morya';
    if (!file_exists($path.'/lead-controls.json') && !is_link($path.'/lead-controls.json')
        && !file_exists($path.'/lead-protection.json') && !is_link($path.'/lead-protection.json')) return [];
    require_once __DIR__.'/lead-delivery.php';
    return \SiteLeads\settings($path);
}

const CONSENT_VERSION = '2026-12-16';
// Receipts and the private approval refer to the original approved edition.
const CONSENT_MAIN_SHA256 = 'f956b794910c24f1768a567cb8acfc681ba0c18e3b515ad264bb5c6e3ceb3f62';
const CONSENT_SHA256 = '52af4d95dbb64e2e19b76eb51adb0c002daa1e8e8ccc921fc588e03415d6853e';
const PREVIOUS_CONSENT_VERSION = '2026-10-31';
const PREVIOUS_CONSENT_SHA256 = 'da6f6c8f70d810d174bcd3ce473ba9051efd2e5669ce3dd5f9406219df39a959';
const MAIL_FROM = 'sales@zhk-dom-umorya.ru';
const MAIL_TO = 'info@anyara.ru';
const MAIL_BCC = 'azm1982@yandex.ru';
const ORIGIN = 'https://zhk-dom-umorya.ru';
const MAX_BODY = 8192;

final class Rejection extends \RuntimeException {
    public function __construct(public int $status, public string $reason) { parent::__construct($reason); }
}

function reject(int $status, string $reason): never { throw new Rejection($status, $reason); }
function localTest(): bool { return in_array(PHP_SAPI, ['cli', 'cli-server'], true); }

// The heading and edition are outside <article>. Bind the entire unique <main>.
function consentContentMatches(string $html): bool {
    return preg_match_all('~<main\\b~i', $html) === 1
        && preg_match_all('~</main\\s*>~i', $html) === 1
        && preg_match('~<main\\b.*?</main>~s', $html, $match) === 1
        && hash('sha256', $match[0]) === CONSENT_MAIN_SHA256;
}

function config(): array {
    $path = dirname(__DIR__, 3) . '/.dom-u-morya/config.php';
    if (localTest() && getenv('LEAD_CONFIG')) $path = getenv('LEAD_CONFIG');
    if (!is_file($path) || is_link($path) || (fileperms($path) & 0777) !== 0600
        || (fileperms(dirname($path)) & 0777) !== 0700) return [];
    $real = realpath($path);
    $root = realpath(dirname(__DIR__));
    if (!$real || str_starts_with($real, $root . DIRECTORY_SEPARATOR)) return [];
    $value = require $real;
    if (!is_array($value)) return [];
    // Only the isolated CLI fixtures can supply the approval in their test config.
    if (!localTest() || !getenv('LEAD_CONFIG')) unset($value['LEGAL_APPROVED']);
    $document = dirname(__DIR__).'/consent-personal-data.html';
    $approval = dirname($real).'/consent-'.CONSENT_VERSION.'-'.CONSENT_SHA256.'.sha256';
    if (is_file($approval) && !is_link($approval) && (fileperms($approval) & 0777) === 0600
        && fileowner($approval) === fileowner($real)
        && trim((string)file_get_contents($approval)) === CONSENT_SHA256
        && is_file($document) && !is_link($document)
        && consentContentMatches((string)file_get_contents($document))) {
        $value['LEGAL_APPROVED'] = CONSENT_VERSION;
    }
    return $value;
}

function enabled(array $config): bool {
    return ($config['FORM_ENABLED'] ?? false) === true
        && ($config['SMTP_TRANSPORT_VERIFIED'] ?? false) === true
        && (($config['protection']['active'] ?? false) === true || (($config['CONTROL_MAILBOX_VERIFIED'] ?? '') === MAIL_BCC
            && ($config['MAIL_BCC'] ?? '') === MAIL_BCC))
        && ($config['OWNER_CONFIRMED_TO'] ?? '') === MAIL_TO
        && ($config['ACCEPT_UNTESTED_MAIN'] ?? false) === true
        && ($config['LEGAL_APPROVED'] ?? '') === CONSENT_VERSION
        && ($config['MAIL_TO'] ?? '') === MAIL_TO
        && ($config['LEGAL_MAIL_TO'] ?? '') === MAIL_TO
        && ($config['LEGAL_MAIL_BCC'] ?? '') === MAIL_BCC;
}

/** Read-only readiness: never create a state file or contact SMTP. */
function stateReady(array $cfg): bool {
    $dir = $cfg['STATE_DIR'] ?? '';
    $real = is_string($dir) ? realpath($dir) : false;
    $secret = $cfg['HMAC_SECRET'] ?? '';
    if (!is_string($secret) || strlen($secret) < 32 || !$real || is_link($dir)
        || str_starts_with($real.'/', realpath(dirname(__DIR__)).'/')
        || !is_writable($real) || (fileperms($real) & 0077)) return false;
    $file = $real.'/state.json';
    if (is_link($file)) return false;
    if (!file_exists($file)) return true;
    if (!is_file($file) || !is_writable($file) || (fileperms($file) & 0777) !== 0600
        || filesize($file) > 2 * 1024 * 1024) return false;
    $handle = fopen($file, 'r');
    if (!$handle) return false;
    try {
        if (!flock($handle, LOCK_SH | LOCK_NB)) return false;
        $state = json_decode(stream_get_contents($handle, 2 * 1024 * 1024 + 1), true, 12, JSON_THROW_ON_ERROR);
        return is_array($state) && is_array($state['items'] ?? null) && is_array($state['rates'] ?? null);
    } catch (\Throwable) { return false; }
    finally { flock($handle, LOCK_UN); fclose($handle); }
}

function text(mixed $value, int $max, bool $required = false): string {
    if (!is_string($value) || !preg_match('//u', $value)
        || preg_match('/[\p{C}<>]/u', $value)) reject(422, 'invalid_fields');
    $value = trim($value);
    if (($required && $value === '') || preg_match_all('/./us', $value) > $max) reject(422, 'invalid_fields');
    return $value;
}

function validate(string $raw): array {
    try { $data = json_decode($raw, false, 12, JSON_THROW_ON_ERROR); }
    catch (\JsonException) { reject(400, 'invalid_json'); }
    if (!$data instanceof \stdClass) reject(400, 'invalid_json');
    $d = (array)$data;
    $allowed = ['name','phone','consent','consentVersion','lotId','lotPrice','catalogVersion','category','planView','requestKind','email','channel','callTime','calculation','website','captchaToken','captchaFallback'];
    if (array_diff(array_keys($d), $allowed)) reject(422, 'unknown_fields');
    if (($d['consent'] ?? false) !== true || ($d['consentVersion'] ?? '') !== CONSENT_VERSION) reject(422, 'consent_required');
    $v = ['name'=>text($d['name'] ?? null, 80, true), 'phone'=>text($d['phone'] ?? null, 12, true)];
    if (!preg_match('/^\+7[0-9]{10}$/D', $v['phone'])) reject(422, 'invalid_fields');
    foreach (['email'=>254,'lotId'=>16,'category'=>8,'planView'=>16,'requestKind'=>8,'channel'=>16,'callTime'=>8,'website'=>100] as $k=>$max) $v[$k] = text($d[$k] ?? '', $max);
    if ($v['website'] !== '') reject(422, 'invalid_fields');
    if ($v['email'] !== '' && !filter_var($v['email'], FILTER_VALIDATE_EMAIL)) reject(422, 'invalid_fields');
    foreach (['category'=>['','studio','1k','2k','3k','unsure'], 'planView'=>['','furnished','unfurnished','floor'], 'requestKind'=>['','general','plan','calc','full','remote','rental'], 'channel'=>['','Звонок','MAX','Telegram'], 'callTime'=>['','9-12','12-15','15-18']] as $key=>$values) {
        if (!in_array($v[$key], $values, true)) reject(422, 'invalid_fields');
    }
    $v['lot'] = null;
    $active = null;
    if ($v['lotId'] !== '' || isset($d['calculation'])) {
        try { $active = \DomCatalog\current(); }
        catch (\Throwable) { reject(503, 'catalog_unconfirmed'); }
        // A tab belongs to the complete catalog version, even when its selected price is unchanged.
        // The bundled public release retains its pre-publisher contract until private state exists.
        if ($active && ($d['catalogVersion'] ?? null) !== $active['version']) {
            reject(409, 'catalog_reload_required');
        }
        if ($active && $active['status'] === 'unconfirmed') reject(409, 'catalog_unconfirmed');
    }
    if ($v['lotId'] !== '') {
        $catalog = $active['snapshot']['lots'] ?? (require __DIR__.'/lead-catalog.php');
        foreach ($catalog as $lot) {
            if ($lot['id'] === $v['lotId']) {
                $v['lot'] = $lot;
                break;
            }
        }
        if (!$v['lot']) reject($active ? 409 : 422, $active ? 'catalog_price_changed' : 'unknown_lot');
        if ($active && ($active['status'] === 'unconfirmed' || $v['lot']['developer_availability'] !== 'InStock')) {
            reject(409, 'catalog_unconfirmed');
        }
        if (!array_key_exists('lotPrice', $d)) reject(409, 'catalog_reload_required');
        if ($d['lotPrice'] !== $v['lot']['price_rub']) {
            reject(409, 'catalog_price_changed');
        }
        $category = ['studio','1k','2k','3k'][$v['lot']['bedrooms']];
        if ($v['category'] !== '' && $v['category'] !== $category) reject(422, 'invalid_fields');
        $v['category'] = $category;
    }
    $v['calculation'] = null;
    if (isset($d['calculation'])) {
        if (!$d['calculation'] instanceof \stdClass) reject(422, 'invalid_fields');
        $c = (array)$d['calculation'];
        $exact = array_key_exists('cash', $c);
        $fields = $exact ? ['price','cash','capital','term','rate','program'] : ['price','downPct','term','rate','program'];
        if (array_diff(array_keys($c), $fields) || count($c) !== count($fields)) reject(422, 'invalid_fields');
        if ($exact) {
            if (!$v['lot'] || $v['requestKind'] !== 'calc' || !is_int($c['cash']) || !is_int($c['capital'])
                || $c['cash'] < 0 || $c['capital'] < 0 || $c['cash'] + $c['capital'] >= $v['lot']['price_rub']) reject(422, 'invalid_fields');
        }
        $prices = array_column($active['snapshot']['lots'] ?? [], 'price_rub');
        $priceBounds = [min([6_978_183, ...$prices]), max([20_000_000, ...$prices])];
        $bounds = $exact ? ['price'=>$priceBounds,'term'=>[1,30],'rate'=>[0,50]]
            : ['price'=>$priceBounds,'downPct'=>[10,70],'term'=>[3,30],'rate'=>[2,20]];
        foreach ($bounds as $key=>[$min,$max]) {
            if ((!is_int($c[$key] ?? null) && !is_float($c[$key] ?? null)) || !is_finite((float)$c[$key]) || $c[$key] < $min || $c[$key] > $max) reject(422, 'invalid_fields');
        }
        if (!is_int($c['price']) || !is_int($c['term']) || (!$exact && !is_int($c['downPct'])) || !in_array($c['program'], ['regional','family','custom',null], true)) reject(422, 'invalid_fields');
        $c['program'] ??= 'custom'; // The existing manual-rate UI sends null.
        if ($v['lot'] && $c['price'] !== $v['lot']['price_rub']) reject(422, 'price_mismatch');
        $v['calculation'] = $c;
    }
    return $v;
}

/** Manager-facing plain text; delivery/consent identifiers remain in private state and Message-ID. */
function message(array $v, string $id, int $now): array {
    $date = (new \DateTimeImmutable('@'.$now))->setTimezone(new \DateTimeZone('Europe/Moscow'));
    $money = static fn(int $rub): string => number_format($rub, 0, ',', ' ').' ₽';
    $number = static fn(int|float $value): string => str_replace('.', ',', (string)$value);
    $categories = ['studio'=>'Студия','1k'=>'1 спальня','2k'=>'2 спальни','3k'=>'3 спальни','unsure'=>'Пока не определена'];
    $views = ['furnished'=>'с мебелью','unfurnished'=>'без мебели','floor'=>'на этаже'];
    $times = ['9-12'=>'09:00–12:00','12-15'=>'12:00–15:00','15-18'=>'15:00–18:00'];
    $programs = ['family'=>'Семейная ипотека','regional'=>'Льготная ипотека','custom'=>'Индивидуальный расчёт'];
    $lines = ['ЖК «Дом у моря» · Новая заявка', $date->format('d.m.Y, H:i').' МСК',
        '', 'Контакты', 'Имя: '.$v['name'], 'Телефон: '.$v['phone']];
    if ($v['email'] !== '') $lines[] = 'E-mail: '.$v['email'];
    if ($v['channel'] !== '') $lines[] = 'Способ связи: '.$v['channel'];
    if ($v['callTime'] !== '') $lines[] = 'Удобное время: '.$times[$v['callTime']];
    if ($v['requestKind'] === 'remote') $lines[] = 'Запрос на дистанционную покупку';
    if ($v['requestKind'] === 'rental') $lines[] = 'Запрос на покупку для аренды';
    if ($v['requestKind'] === 'full') array_push($lines, '', 'Запрос', 'Полная оплата: актуальный прайс и условия.');
    if ($v['lot']) {
        $lot = $v['lot'];
        array_push($lines, '', 'Квартира', 'Категория: '.$categories[$v['category']],
            'Квартира № '.$lot['number'].' (лот '.$lot['id'].')', 'Этаж: '.$lot['floor'],
            'Площадь: '.$number($lot['area_m2']).' м²', 'Стоимость по каталогу: '.$money($lot['price_rub']));
        if ($v['planView'] !== '') $lines[] = 'Вид планировки: '.$views[$v['planView']];
    } elseif ($v['category'] !== '' || $v['planView'] !== '') {
        array_push($lines, '', 'Предпочтения');
        if ($v['category'] !== '') $lines[] = 'Интересующая категория: '.$categories[$v['category']];
        if ($v['planView'] !== '') $lines[] = 'Вид планировки: '.$views[$v['planView']];
    }
    if ($v['calculation']) {
        $c = $v['calculation'];
        $term = $c['term'];
        $years = $term % 100 >= 11 && $term % 100 <= 14 ? 'лет' : match ($term % 10) { 1=>'год', 2,3,4=>'года', default=>'лет' };
        array_push($lines, '', 'Ипотечный расчёт', 'Стоимость для расчёта: '.$money($c['price']),
            isset($c['cash']) ? 'Собственные средства: '.$money($c['cash']).($c['capital'] ? ', маткапитал: '.$money($c['capital']) : '')
                : 'Первоначальный взнос: '.$c['downPct'].'%', 'Срок: '.$term.' '.$years,
            'Ставка: '.$number($c['rate']).'%', 'Программа: '.$programs[$c['program']],
            '', 'Расчёт предварительный и не является предложением банка.');
    }
    if ($v['lot']) array_push($lines, '', 'Стоимость и наличие квартиры требуют подтверждения агентством.');

    return ['subject'=>'ЖК «Дом у моря» — новая заявка',
        'body'=>implode("\r\n", $lines), 'id'=>$id, 'replyTo'=>$v['email']];
}

/** Single bounded state file contains HMACs and delivery metadata only; never raw IP or payload. */
function accept(array $v, string $key, string $ip, array $cfg, callable $mailer, int $now): array {
    $secret = $cfg['HMAC_SECRET'] ?? '';
    $dir = $cfg['STATE_DIR'] ?? '';
    $real = is_string($dir) ? realpath($dir) : false;
    $root = realpath(dirname(__DIR__));
    if (!is_string($secret) || strlen($secret) < 32 || !$real || is_link($dir)
        || str_starts_with($real.'/', $root.'/') || !is_writable($real) || (fileperms($real) & 0077)) reject(503, 'unavailable');
    $receipts = outboxDatabase($cfg);
    $path = $real.'/state.json';
    if (is_link($path)) reject(503, 'unavailable');
    $existed = is_file($path);
    $handle = fopen($path, 'c+');
    if (!$handle) reject(503, 'unavailable');
    chmod($path, 0600);
    $deadline = microtime(true) + 0.25;
    while (!flock($handle, LOCK_EX | LOCK_NB)) {
        if (microtime(true) > $deadline) { fclose($handle); reject(503, 'busy'); }
        usleep(10000);
    }
    try {
        $raw = stream_get_contents($handle, 2097153);
        if (strlen($raw) > 2097152) reject(503, 'unavailable');
        if ($raw === '' && $existed) reject(503, 'unavailable'); // Never reset truncated delivery history.
        $s = $raw === '' ? ['items'=>[], 'rates'=>[]] : json_decode($raw, true, 12, JSON_THROW_ON_ERROR);
        if (!is_array($s['items'] ?? null) || !is_array($s['rates'] ?? null)) reject(503, 'unavailable');
        $save = static function () use ($handle, &$s): void {
            $data = json_encode($s, JSON_THROW_ON_ERROR);
            rewind($handle);
            if (!ftruncate($handle, 0) || fwrite($handle, $data) !== strlen($data) || !fflush($handle)) reject(503, 'unavailable');
            if (function_exists('fsync') && !fsync($handle)) reject(503, 'unavailable');
        };
        $count = count($s['items']) + count($s['rates']);
        importConsentReceipts($receipts, array_filter($s['items'], static fn($item) => $item['expires'] <= $now));
        foreach ($s['items'] as $k=>$item) if ($item['expires'] <= $now) unset($s['items'][$k]);
        foreach ($s['rates'] as $k=>$rate) if ($rate['until'] <= $now) unset($s['rates'][$k]);
        if (count($s['items']) + count($s['rates']) !== $count) $save();
        $hash = fn(string $value): string => hash_hmac('sha256', $value, $secret);
        $k = $hash('key:'.$key);
        $fingerprint = $hash('body:'.$cfg['MAIL_TO'].':'.$cfg['MAIL_BCC'].':'.json_encode($v, JSON_THROW_ON_ERROR));
        if (isset($s['items'][$k])) {
            $item = $s['items'][$k];
            if (!hash_equals($item['fingerprint'], $fingerprint)) reject(409, 'idempotency_conflict');
            if ($item['status'] !== 'accepted') reject(409, 'delivery_uncertain');
            return ['id'=>$item['id'], 'duplicate'=>true];
        }
        // Also prevent an accidental second send with a new key in another tab (10 minutes).
        foreach ($s['items'] as $item) if ($item['fingerprint'] === $fingerprint && $item['created'] + 600 > $now) {
            if ($item['status'] !== 'accepted') reject(409, 'delivery_uncertain');
            return ['id'=>$item['id'], 'duplicate'=>true];
        }
        if (count($s['items']) >= 2000 || count($s['rates']) >= 2000) reject(503, 'busy');
        foreach ([$hash('ip:'.$ip)=>3, 'global'=>100] as $r=>$limit) {
            $rate = $s['rates'][$r] ?? ['count'=>0,'until'=>$now+600];
            if ($rate['count'] >= $limit) reject(429, 'rate_limited');
            $s['rates'][$r] = ['count'=>$rate['count']+1,'until'=>$rate['until']];
        }
        $id = gmdate('Ymd', $now).'-'.bin2hex(random_bytes(8));
        $s['items'][$k] = ['id'=>$id,'fingerprint'=>$fingerprint,'created'=>$now,'expires'=>$now+604800,'status'=>'pending','consentVersion'=>CONSENT_VERSION];
        recordConsent($receipts, $id, $now, 'mail_unresolved');
        $save(); // A crash or timeout leaves pending: never silently retry an uncertain mail.
        $sent = $mailer(message($v, $id, $now));
        $s['items'][$k]['status'] = $sent === true ? 'accepted' : 'failed';
        if ($sent === true) {
            $s['items'][$k]['expires'] = $now + 86400;
            \SiteLeads\sql($receipts, "UPDATE dom_consent_receipts SET delivery='mail_delivered' WHERE id=?", [$id]);
        }
        $save();
        if ($sent !== true) reject(502, 'mail_unavailable');
        return ['id'=>$id];
    } finally { flock($handle, LOCK_UN); fclose($handle); }
}

function handle(array $server, string $raw, array $cfg, callable $mailer, ?int $now = null): array {
    if (($server['REQUEST_METHOD'] ?? '') !== 'POST') reject(405, 'method_not_allowed');
    if (strlen($raw) > MAX_BODY || (int)($server['CONTENT_LENGTH'] ?? 0) > MAX_BODY) reject(413, 'payload_too_large');
    if (!preg_match('/^application\/json(?:\s*;\s*charset=utf-8)?$/iD', $server['CONTENT_TYPE'] ?? '')) reject(415, 'json_required');
    $origin = localTest() ? ($cfg['ORIGIN'] ?? ORIGIN) : ORIGIN;
    if (($server['HTTP_ORIGIN'] ?? '') !== $origin || ($server['HTTP_X_LEAD_REQUEST'] ?? '') !== '1'
        || (isset($server['HTTP_SEC_FETCH_SITE']) && $server['HTTP_SEC_FETCH_SITE'] !== 'same-origin')) reject(403, 'origin_rejected');
    if (!enabled($cfg)) reject(503, 'form_disabled');
    $key = $server['HTTP_IDEMPOTENCY_KEY'] ?? '';
    if (!preg_match('/^[a-f0-9-]{32,64}$/D', $key)) reject(400, 'idempotency_required');
    if (($cfg['protection']['active'] ?? false) === true) {
        return protectedAccept($server, $raw, $key, $cfg, $now ?? time());
    }
    return accept(validate($raw), $key, $server['REMOTE_ADDR'] ?? '', $cfg, $mailer, $now ?? time());
}

function response(int $code, array $data): never {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, max-age=0');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    if ($code === 405) header('Allow: '.(basename($_SERVER['SCRIPT_NAME'] ?? '') === 'form-status.php' ? 'GET' : 'POST'));
    if ($code === 429 || $code === 503) header('Retry-After: 600');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    exit;
}

function serve(bool $statusOnly = false): never {
    ini_set('display_errors', '0');
    ini_set('log_errors', '0'); // Errors must never serialize visitor data/paths to shared logs.
    set_time_limit(10);
    try {
        require_once __DIR__.'/lead-smtp.php';
        $cfg = config();
        $cfg['protection'] = protection();
        // При утрате настроек в production запрещён переход к старой прямой отправке.
        if (!localTest() && ($cfg['protection']['active'] ?? false) !== true) {
            $cfg['protection'] = ['active'=>true];
        }
        if ($statusOnly) {
            if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') reject(405, 'method_not_allowed');
            $ready = stateReady($cfg) && (($cfg['protection']['active'] ?? false) === true || smtpReady($cfg));
            response(200, ['enabled'=>enabled($cfg) && $ready, 'ready'=>$ready, 'consentVersion'=>CONSENT_VERSION] + (($cfg['protection']['active'] ?? false) ? \SiteLeads\publicSettings($cfg['protection']) : []));
        }
        if (enabled($cfg) && ($cfg['protection']['active'] ?? false) !== true && !smtpReady($cfg)) reject(503, 'unavailable');
        $raw = file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
        $result = handle($_SERVER, $raw === false ? '' : $raw, $cfg, static fn(array $m): bool => smtpTransport($m, $cfg));
        response(202, ['ok'=>true] + $result);
    } catch (Rejection $e) { response($e->status, ['ok'=>false,'error'=>$e->reason]); }
    catch (\Throwable) { response(503, ['ok'=>false,'error'=>'unavailable']); }
}

function outboxDatabase(array $cfg): \PDO {
    require_once __DIR__.'/lead-delivery.php';
    require_once __DIR__.'/lead-operations.php';
    if (!stateReady($cfg)) reject(503, 'unavailable');
    $db = \SiteLeads\privateDatabase(realpath($cfg['STATE_DIR']).'/lead-outbox.sqlite3');
    \SiteLeads\schema($db);
    $db->exec("CREATE TABLE IF NOT EXISTS dom_attempts (
        request_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, id TEXT NOT NULL,
        created INTEGER NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS dom_attempt_fingerprint ON dom_attempts(fingerprint,created);
    CREATE TABLE IF NOT EXISTS dom_rates (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dom_migration (done INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS dom_consent_receipts (
        id TEXT PRIMARY KEY, accepted_at INTEGER NOT NULL, version TEXT NOT NULL, document_sha256 TEXT NOT NULL,
        purpose TEXT NOT NULL, action TEXT NOT NULL, delivery TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS dom_consent_age ON dom_consent_receipts(accepted_at);");
    return $db;
}

function recordConsent(\PDO $db, string $id, int $at, string $delivery, string $version = CONSENT_VERSION): void {
    $hash = match ($version) { CONSENT_VERSION => CONSENT_SHA256, PREVIOUS_CONSENT_VERSION => PREVIOUS_CONSENT_SHA256 };
    \SiteLeads\sql($db, "INSERT INTO dom_consent_receipts VALUES (?,?,?,?,'respond_to_enquiry','checkbox_and_submit',?)
        ON CONFLICT(id) DO UPDATE SET delivery='mail_delivered'
        WHERE excluded.delivery='mail_delivered' AND dom_consent_receipts.delivery='mail_unresolved'",
        [$id, $at, $version, $hash, $delivery]);
}

/** Recover only facts actually recorded by the old form. */
function importConsentReceipts(\PDO $db, array $items): int {
    $missing = 0;
    foreach ($items as $item) {
        if (!in_array($item['consentVersion'] ?? null, [CONSENT_VERSION, PREVIOUS_CONSENT_VERSION], true)
            || !is_int($item['created'] ?? null) || $item['created'] <= 0
            || !preg_match('/\A[0-9]{8}-[a-f0-9]{16}\z/', $item['id'] ?? '')) {
            ++$missing;
            continue;
        }
        recordConsent($db, $item['id'], $item['created'],
            $item['status'] === 'accepted' ? 'mail_delivered' : 'mail_unresolved', $item['consentVersion']);
    }
    return $missing;
}

/** Import the unexpired legacy HMACs and rate buckets once, during durable acceptance. */
function importLegacy(\PDO $db, string $dir, int $now): void {
    if (\SiteLeads\sql($db, 'SELECT 1 FROM dom_migration')->fetchColumn()) return;
    $path = $dir.'/state.json';
    if (is_file($path)) {
        $file = fopen($path, 'r');
        if (!$file) reject(503, 'unavailable');
        try {
            if (!flock($file, LOCK_SH | LOCK_NB)) reject(503, 'busy');
            $old = json_decode(stream_get_contents($file, 2097153), true, 12, JSON_THROW_ON_ERROR);
            foreach ($old['items'] as $key => $record) {
                if ($record['expires'] > $now) {
                    \SiteLeads\sql($db, 'INSERT INTO dom_attempts VALUES (?,?,?,?,?,?)',
                        [$key,$record['fingerprint'],$record['id'],$record['created'],$record['expires'],$record['status']]);
                }
            }
            foreach ($old['rates'] as $key => $rate) {
                if ($rate['until'] > $now) {
                    \SiteLeads\sql($db, 'INSERT INTO dom_rates VALUES (?,?,?)', [$key,$rate['count'],$rate['until']]);
                }
            }
        } finally {
            fclose($file);
        }
    }
    \SiteLeads\sql($db, 'INSERT INTO dom_migration VALUES (1)');
}

function protectedAccept(array $server, string $raw, string $key, array $cfg, int $now): array {
    try { $object = json_decode($raw, false, 12, JSON_THROW_ON_ERROR); }
    catch (\JsonException) { reject(400, 'invalid_json'); }
    if (!$object instanceof \stdClass) reject(400, 'invalid_json');
    $body = (array)$object;
    $dir = $cfg['STATE_DIR'] ?? '';
    $db = outboxDatabase($cfg);
    $attempt = \SiteLeads\attemptId($key);
    if (($body['website'] ?? null) !== '') {
        \SiteLeads\logEvent($dir, 'dom-u-morya', $attempt, 'form', \SiteLeads\trapReason($body, 'website'));
        reject(422, 'invalid_fields');
    }
    $hash = fn(string $value): string => hash_hmac('sha256', $value, $cfg['HMAC_SECRET']);
    $keyHash = $hash('key:'.$key);
    $proof = \SiteLeads\fingerprint($body, $cfg['HMAC_SECRET']);
    $code = null;
    $result = \SiteLeads\transaction($db, static function () use (&$code, $db, $dir, $now, $raw, $body, $keyHash, $proof, $hash, $server, $cfg, $attempt) {
        if ($replay = \SiteLeads\replay($db, $keyHash, $proof, $now)) {
            if (isset($replay['conflict'])) reject(409, 'idempotency_conflict');
            return $replay;
        }
        try {
            $lead = validate($raw);
        } catch (Rejection $error) {
            \SiteLeads\logEvent($dir, 'dom-u-morya', $attempt, 'form', 'other_attempts');
            throw $error;
        }
        importLegacy($db, $dir, $now);
        \SiteLeads\sql($db, 'DELETE FROM dom_attempts WHERE expires<=?', [$now]);
        \SiteLeads\sql($db, 'DELETE FROM dom_rates WHERE expires<=?', [$now]);
        $fingerprint = $hash('body:'.$cfg['MAIL_TO'].':'.MAIL_BCC.':'.json_encode($lead, JSON_THROW_ON_ERROR));
        $existing = \SiteLeads\sql($db, 'SELECT * FROM dom_attempts WHERE request_key=?', [$keyHash])->fetch(\PDO::FETCH_ASSOC);
        if ($existing && !hash_equals($existing['fingerprint'], $fingerprint)) reject(409, 'idempotency_conflict');
        $existing = $existing ?: \SiteLeads\sql($db, 'SELECT * FROM dom_attempts WHERE fingerprint=? AND created>?
            ORDER BY created DESC LIMIT 1', [$fingerprint, $now - 600])->fetch(\PDO::FETCH_ASSOC);
        if ($existing) {
            if ($existing['status'] !== 'accepted') reject(409, 'delivery_uncertain');
            \SiteLeads\remember($db, $keyHash, $proof, $existing['id'], $existing['expires']);
            return \SiteLeads\receipt($db, $existing['id'], true);
        }
        if ((int)\SiteLeads\sql($db, 'SELECT COUNT(*) FROM dom_attempts')->fetchColumn() >= 2000
            || (int)\SiteLeads\sql($db, 'SELECT COUNT(*) FROM dom_rates')->fetchColumn() >= 2000) reject(503, 'busy');
        foreach ([$hash('ip:'.($server['REMOTE_ADDR'] ?? ''))=>3, 'global'=>100] as $bucket => $limit) {
            $hits = (int)\SiteLeads\sql($db, 'SELECT hits FROM dom_rates WHERE bucket=?', [$bucket])->fetchColumn();
            if ($hits >= $limit) reject(429, 'rate_limited');
            \SiteLeads\sql($db, 'INSERT INTO dom_rates VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1',
                [$bucket, $now + 600]);
        }
        $code = \SiteLeads\verify($cfg['protection'], $body, parse_url(ORIGIN, PHP_URL_HOST),
            $dir, 'dom-u-morya', $attempt, server: $server);
        if (in_array($code, ['captcha_required', 'captcha_rejected'], true)) reject(422, $code);
        $id = gmdate('Ymd', $now).'-'.bin2hex(random_bytes(8));
        \SiteLeads\sql($db, "INSERT INTO dom_attempts VALUES (?,?,?,?,?,'accepted')",
            [$keyHash,$fingerprint,$id,$now,$now+86400]);
        recordConsent($db, $id, $now, 'queued');
        require_once __DIR__.'/lead-risk.php';
        \SiteLeads\routeLead($db, $dir, $code, $server['REMOTE_ADDR'] ?? null,
            $lead, message($lead, $id, $now), 'ЖК «Дом у моря»', $now);
        \SiteLeads\remember($db, $keyHash, $proof, $id, $now+86400);
        return \SiteLeads\receipt($db, $id);
    });
    if ($code !== null) \SiteLeads\logEvent($dir, 'dom-u-morya', $result['id'], 'accepted_captcha', $code);
    \SiteLeads\logEvent($dir, 'dom-u-morya', $result['id'], 'accept', $result['duplicate'] ? 'replay' : 'queued',
        \SiteLeads\states($db, $result['id']));
    return $result;
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) response(404, ['ok'=>false,'error'=>'not_found']);
