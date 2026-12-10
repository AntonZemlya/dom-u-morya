<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
ini_set('display_errors', '0');
ini_set('log_errors', '0');
umask(0077);
try {
    require __DIR__.'/lead-core.php';
    require __DIR__.'/lead-smtp.php';
    require_once __DIR__.'/lead-delivery.php';
    require_once __DIR__.'/lead-operations.php';
    require __DIR__.'/lead-reporting.php';

    $home = getenv('HOME');
    $cfg = \DomLead\config();
    $state = $cfg['STATE_DIR'] ?? '';
    $settings = \DomLead\protection();
    $start = $settings['report_start'] ?? null;
    if (($settings['reporting_enabled'] ?? false) !== true || !is_int($start) || $start < 1) {
        exit(0);
    }
    $sk = $home.'/.sadovye-kvartaly/private';
    $yu = $home.'/.zhk-u';
    $gardarika = $home.'/.gardarika-club/private';
    $paths = ['dom-u-morya' => $state, 'sadovye-kvartaly' => $sk, 'zhk-u' => $yu.'/state', 'gardarika-club' => $gardarika];
    $controlRoots = ['sadovye-kvartaly' => $sk, 'zhk-u' => $yu, 'gardarika-club' => $gardarika];
    $db = \SiteLeads\privateDatabase($state.'/lead-report.sqlite3');
    $lockfile = $state.'/lead-report.lock';
    $lock = is_link($lockfile) ? false : fopen($lockfile, 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        exit($lock ? 0 : 1);
    }
    \SiteLeads\reportingSchema($db);
    $mode = $argv[1] ?? '';
    if ($mode === 'status') {
        echo json_encode(\SiteLeads\sql($db, 'SELECT id,category,ts,state,attempts,due FROM report_mail WHERE state<>\'SENT\' ORDER BY ts')->fetchAll(PDO::FETCH_ASSOC))."\n";
        exit(0);
    }
    if ($mode === 'resolve' && preg_match('/\A[a-z0-9-]{1,60}\z/', $argv[2] ?? '')
        && in_array($argv[3] ?? '', ['sent','retry'], true)) {
        $status = $argv[3] === 'sent' ? 'SENT' : 'PENDING';
        $query = \SiteLeads\sql($db, "UPDATE report_mail SET state=?,due=?,attempts=0 WHERE id=? AND state IN ('UNCERTAIN','FAILED')",
            [$status, time(), $argv[2]]);
        exit($query->rowCount() === 1 ? 0 : 1);
    }
    if ($mode !== 'run') {
        exit(2);
    }
    $now = time();
    \SiteLeads\stageNotices($db, $paths, $start, $now);
    \SiteLeads\stageReport($db, $start, $now, static function (int $from, int $to) use ($paths, $now, $settings, $controlRoots): array {
        $results = [];
        foreach ($paths as $site => $dir) {
            $file = $site === 'dom-u-morya' ? '/lead-outbox.sqlite3' : '/leads.sqlite3';
            try {
                $controls = $site === 'dom-u-morya' ? $settings : \SiteLeads\privateJson($controlRoots[$site].'/lead-controls.json');
                $results[$site] = \SiteLeads\siteSummary($dir, $dir.$file, $from, $to, $now, $controls);
            } catch (\Throwable) {
                $results[$site] = null;
            }
        }
        return $results;
    });
    $bcc = $cfg['MAIL_BCC'] ?? '';
    foreach ([$sk, $yu, $gardarika] as $private) {
        $file = $private.'/config.php';
        if (!is_file($file) || is_link($file) || (fileperms($file) & 0077) !== 0) {
            throw new \RuntimeException('bcc_unconfirmed');
        }
        $other = require $file;
        if (!filter_var($bcc, FILTER_VALIDATE_EMAIL) || strcasecmp($bcc, $other['smtp']['bcc'] ?? '') !== 0) {
            throw new \RuntimeException('bcc_unconfirmed');
        }
    }
    if (strcasecmp($bcc, $cfg['CONTROL_MAILBOX_VERIFIED'] ?? '') !== 0) {
        throw new \RuntimeException('bcc_unconfirmed');
    }
    \SiteLeads\sendReports($db, $now, static fn(array $message): string =>
        \DomLead\smtpTransport($message, $cfg, controlOnly: true, reportState: true));
    fclose($lock);
} catch (\Throwable) {
    fwrite(STDERR, "lead-report: reports may be queued; verify private settings, BCC and state\n");
    exit(1);
}
