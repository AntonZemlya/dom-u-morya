<?php
declare(strict_types=1);

require __DIR__.'/../api/lead-delivery.php';
require __DIR__.'/../api/lead-operations.php';

$dir = sys_get_temp_dir().'/captcha-'.bin2hex(random_bytes(6));
mkdir($dir, 0700);
try {
    $cfg = ['server_key'=>'ysc2_fixture'];
    $http = static function ($url, $fields) use (&$sent) {
        $sent = $fields;
        return [0, 200, ['status'=>'ok', 'host'=>'fixture.invalid']];
    };
    $_SERVER['HTTP_X_FORWARDED_FOR'] = $_SERVER['HTTP_X_REAL_IP'] = '8.8.4.4';
    foreach (['8.8.8.8', '2606:4700:4700::1111', '127.0.0.1', '10.0.0.1', '::1', '224.0.0.1', 'ff02::1', 'bad', '8.8.8.8, 1.1.1.1', null] as $i => $ip) {
        $_SERVER['REMOTE_ADDR'] = $ip;
        $sent = [];
        $code = SiteLeads\verify($cfg, ['captchaToken'=>'fixture-token'], 'fixture.invalid', $dir, 'test', 'attempt', $http, $_SERVER);
        $expected = ['secret'=>'ysc2_fixture', 'token'=>'fixture-token'];
        if ($i < 2) $expected['ip'] = $ip;
        if ($code !== 'verified' || $sent !== $expected) throw new RuntimeException('ip '.$i);
    }
    $_SERVER['REMOTE_ADDR'] = '8.8.8.8';
    SiteLeads\captcha($cfg, 'operational-invalid-token', '', $http);
    if (isset($sent['ip'])) throw new RuntimeException('probe');
    $log = file_get_contents($dir.'/lead-journal.sqlite3');
    foreach (['fixture-token','8.8.8.8','2606:4700'] as $value) {
        if (str_contains($log, $value)) throw new RuntimeException('journal');
    }
    echo "PASS SmartCaptcha IP, proxy headers, probe, journal\n";
} finally {
    foreach (glob($dir.'/*') as $file) unlink($file);
    rmdir($dir);
}
