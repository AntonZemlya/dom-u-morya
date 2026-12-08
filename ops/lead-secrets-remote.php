<?php
declare(strict_types=1);

ini_set('display_errors', '0');
ini_set('log_errors', '0');
umask(0077);
$staged = null;
try {
    $request = json_decode(stream_get_contents(STDIN, 16384), true, 10, JSON_THROW_ON_ERROR);
    $base = getenv('HOME');
    $roots = [
        'dom-u-morya' => '/.dom-u-morya',
        'sadovye-kvartaly' => '/.sadovye-kvartaly/private',
        'zhk-u' => '/.zhk-u',
    ];
    $site = $request['site'];
    $private = $base.($roots[$site] ?? throw new RuntimeException());
    if (!is_dir($private) || realpath($private) !== $private || (fileperms($private) & 0077)
        || fileowner($private) !== posix_geteuid()) {
        throw new RuntimeException();
    }
    $old = \SiteLeads\settings($private);
    $new = $request['values'] + $old;
    if ($request['kind'] === 'telegram') {
        $id = \SiteLeads\group($new['bot_token'], $new['chat_id'], $new['bot_username'], null, $info);
        if (!$id) {
            throw new RuntimeException();
        }
        $new['chat_id'] = $id;
        printf("Бот: %s\nГруппа: %s (%s)\nПраво отправки: подтверждено\n",
            $info['username'], $info['title'], $info['type']);
    } elseif ($request['kind'] === 'captcha') {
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
    $lockPath = $private.'/lead-protection.lock';
    $lock = is_link($lockPath) ? false : fopen($lockPath, 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        throw new RuntimeException();
    }
    $current = \SiteLeads\settings($private);
    $new = array_intersect_key($new, $request['values']) + $current;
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
    fwrite(STDERR, "Проверка или сохранение не выполнены. Проверьте SSH, профиль сайта, права и введённые данные.\n");
    exit(1);
}
