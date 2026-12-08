<?php
declare(strict_types=1);

ini_set('display_errors', '0');
ini_set('log_errors', '0');
umask(0077);
$staged = null;
$stage = 'input';
try {
    $request = json_decode(stream_get_contents(STDIN, 16384), true, 10, JSON_THROW_ON_ERROR);
    if (!in_array($request['action'] ?? null, ['install', 'check'], true) || !is_array($request['values'] ?? null)) {
        throw new RuntimeException();
    }
    $new = $request['values'];
    $stage = 'curl';
    if (!extension_loaded('curl')) {
        throw new RuntimeException();
    }
    if ($request['kind'] === 'telegram') {
        $stage = 'telegram';
        $method = '';
        $status = 0;
        $error = 0;
        $probe = static function (string $url, array $fields) use (&$method, &$status, &$error): array {
            $method = basename($url);
            $result = \SiteLeads\post($url, $fields);
            [$error, $status] = $result;
            return $result;
        };
        $id = \SiteLeads\group($new['bot_token'], $new['chat_id'], $new['bot_username'], $probe, $info);
        if (!$id) {
            $message = match (true) {
                $error !== 0 => 'Telegram API недоступен с этой машины.',
                $status === 429 => 'Telegram временно ограничил запросы. Повторите позже.',
                $status >= 500 => 'Telegram API вернул техническую ошибку. Повторите позже.',
                $method === 'getMe' && in_array($status, [401, 404], true) => 'Telegram отклонил токен. Проверьте актуальный токен в @BotFather.',
                $method === 'getMe' && $status === 200 => 'Токен относится к другому боту. Откройте нужного бота в @BotFather.',
                $method === 'getChat' && $status !== 200 => 'Telegram не показал сохранённую группу этому боту. Проверьте членство бота в группе.',
                $method === 'getChat' => 'Группа не прошла проверку названия, типа или приватности.',
                $method === 'getChatMember' => 'Telegram не подтвердил право бота писать в эту группу.',
                default => 'Telegram не подтвердил данные бота.',
            };
            fwrite(STDERR, $message."\n");
            exit(1);
        }
        $new['chat_id'] = $id;
        printf("Бот: %s\nГруппа: %s (%s)\nПраво отправки: подтверждено\n",
            $info['username'], $info['title'], $info['type']);
    } elseif ($request['kind'] === 'captcha') {
        $stage = 'captcha';
        if (!preg_match('/\Aysc1_[a-zA-Z0-9_-]+\z/', $new['site_key'])
            || !preg_match('/\Aysc2_[a-zA-Z0-9_-]+\z/', $new['server_key'])
            || substr($new['site_key'], 5, 20) !== substr($new['server_key'], 5, 20)
            || \SiteLeads\captcha($new, 'operational-invalid-token', '') !== 'captcha_rejected') {
            throw new RuntimeException();
        }
        echo "SmartCaptcha: пара ключей соответствует по префиксу, API ответил на диагностический запрос. Домен проверяется при браузерной приёмке.\n";
    } else {
        throw new RuntimeException();
    }
    if ($request['action'] !== 'install') {
        exit(0);
    }
    $stage = 'private';
    $roots = [
        'dom-u-morya' => '/.dom-u-morya',
        'sadovye-kvartaly' => '/.sadovye-kvartaly/private',
        'zhk-u' => '/.zhk-u',
    ];
    $private = getenv('HOME').($roots[$request['site']] ?? throw new RuntimeException());
    if (!is_dir($private) || realpath($private) !== $private || (fileperms($private) & 0077)
        || fileowner($private) !== posix_geteuid()) {
        throw new RuntimeException();
    }
    $controls = \SiteLeads\privateJson($private.'/lead-controls.json');
    if ($request['kind'] === 'telegram' && ($controls['telegram_transport'] ?? 'direct') !== 'direct') {
        fwrite(STDERR, "Токен Telegram для этого режима вводится только на VPS.\n");
        exit(1);
    }
    $lockPath = $private.'/lead-protection.lock';
    $lock = is_link($lockPath) ? false : fopen($lockPath, 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        throw new RuntimeException();
    }
    $current = \SiteLeads\settings($private, strictVault: true);
    $new += $current;
    $new = array_intersect_key($new, array_flip(['site_key','server_key','bot_token','bot_username','chat_id']));
    $path = $private.'/lead-protection.json';
    if (is_file($path) && fileowner($path) !== posix_geteuid()) {
        throw new RuntimeException();
    }
    $staged = $private.'/.lead-protection-'.bin2hex(random_bytes(12));
    $file = fopen($staged, 'xb');
    $encrypted = \SiteLeads\encryptSecrets($private, $new);
    if (!$file || fwrite($file, $encrypted) !== strlen($encrypted) || !fflush($file) || !fsync($file)
        || !fclose($file) || (fileperms($staged) & 0777) !== 0600 || !rename($staged, $path)) {
        throw new RuntimeException();
    }
    $staged = null;
    fclose($lock);
    echo "Настройки сохранены. Флаги включения не изменены.\n";
} catch (Throwable) {
    if ($staged !== null && is_file($staged)) {
        unlink($staged);
    }
    $message = match ($stage) {
        'curl' => 'В PHP отсутствует модуль cURL.',
        'captcha' => 'SmartCaptcha не подтвердила пару ключей или API недоступен.',
        'private' => 'Проверка прошла, но запись закрытой конфигурации не удалась.',
        default => 'Проверка не выполнена. Проверьте формат настроек.',
    };
    fwrite(STDERR, $message."\n");
    exit(1);
}
