<?php
declare(strict_types=1);
require __DIR__.'/../api/lead-delivery.php';
require __DIR__.'/../api/lead-operations.php';
require __DIR__.'/../api/lead-reporting.php';
use function SiteLeads\{enqueue, journal, reportBoundary, reportDocument, reportingSchema, schema, sendReports, siteSummary, sql, stageNotices, stageReport};

function check(bool $test, string $failure): void
{
    if (!$test) throw new RuntimeException($failure);
}
function when(string $time): int
{
    return (new DateTimeImmutable($time, new DateTimeZone('Europe/Moscow')))->getTimestamp();
}
$active = when('2026-12-08 17:00');
$first = when('2026-12-09 09:30');
check(reportBoundary($first-1) === $first-86400, '09:29:59 MSK');
check(reportBoundary($first) === $first && gmdate('H:i', $first) === '06:30', '09:30 MSK');
$db = new PDO('sqlite::memory:');
reportingSchema($db);
$zero = array_fill_keys(['delivered', 'waiting', 'failed', 'uncertain'], 0);
$healthy = ['counts' => ['honeypot'=>0,'captcha_required'=>0,'captcha_rejected'=>0,'captcha_unavailable'=>0],
    'accepted'=>0, 'delivery'=>['mail'=>$zero,'telegram'=>$zero], 'attention'=>false, 'technical'=>0,
    'check'=>['SmartCaptcha — API ответил на диагностический запрос','Почта — обработчик доступен','Telegram — проверены группа и права']];
$rows = array_fill_keys(array_keys(SiteLeads\REPORT_SITES), $healthy);
$lookup = static fn() => $rows;
$count = static fn() => (int)sql($db, 'SELECT COUNT(*) FROM report_mail')->fetchColumn();
stageReport($db, $active, $first-1, $lookup);
check($count() === 0, 'No report before 09:30');
for ($day = 0; $day < 4; $day++) {
    stageReport($db, $active, $first+$day*86400, $lookup);
    stageReport($db, $active, $first+$day*86400+60, $lookup);
}
check($count() === 3, 'First three even when quiet; fourth silent; reruns idempotent');
check((int)sql($db, 'SELECT periods FROM report_cursor')->fetchColumn() === 4, 'Quiet periods advance');
check(str_contains(sql($db,'SELECT body FROM report_mail ORDER BY ts LIMIT 1')->fetchColumn(),
    'с 08.12.2026 17:00 до 09.12.2026 09:30'), 'First period starts with activation');
unset($rows['zhk-u']);
$rows['dom-u-morya']['counts']['captcha_unavailable'] = 2;
$rows['dom-u-morya']['delivery']['mail']['waiting'] = 1;
$rows['dom-u-morya']['delivery']['telegram']['uncertain'] = 1;
$rows['dom-u-morya']['attention'] = true;
stageReport($db, $active, $first+6*86400+3600, static fn() => $rows);
check($count() === 4, 'One report covers missed boundaries');
$overdue = sql($db,'SELECT body FROM report_mail ORDER BY ts DESC LIMIT 1')->fetchColumn();
check(str_contains($overdue,'просроченный') && str_contains($overdue,'с 12.12.2026 09:30 до 15.12.2026 09:30'), 'Explicit catch-up period');
check(str_contains($overdue,'Данные недоступны') && str_contains($overdue,'ошибки проверки SmartCaptcha: 2'), 'Missing site and technical errors');
$attempts = [];
sendReports($db, $first+7*86400, static function ($message) use (&$attempts) {
    $attempts[] = $message['id'];
    return count($attempts) === 1 ? 'uncertain' : 'accepted';
});
sendReports($db, $first+8*86400, static function ($message) use (&$attempts) {
    $attempts[] = $message['id'];
    return 'accepted';
});
check(count($attempts) === 4 && count(array_unique($attempts)) === 4, 'Confirmed and uncertain SMTP are never blindly replayed');
check((int)sql($db,"SELECT COUNT(*) FROM report_mail WHERE state='UNCERTAIN'")->fetchColumn() === 1, 'Uncertain state kept');
$dir = sys_get_temp_dir().'/lead-report-'.bin2hex(random_bytes(6));
mkdir($dir, 0700);
try {
    $persistent = SiteLeads\privateDatabase($dir.'/report-state.sqlite3');
    reportingSchema($persistent);
    stageReport($persistent, $active, $first, $lookup);
    $persistent = SiteLeads\privateDatabase($dir.'/report-state.sqlite3');
    stageReport($persistent, $active, $first+900, $lookup);
    check((int)sql($persistent, 'SELECT periods FROM report_cursor')->fetchColumn() === 1
        && (int)sql($persistent, 'SELECT COUNT(*) FROM report_mail')->fetchColumn() === 1, 'Cursor and staged delivery survive restart');
    unset($persistent);
    check(siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first) === null, 'Missing journal is unavailable');
    $journal = journal($dir);
    $journal->exec("INSERT INTO coverage VALUES ('journal', 0)");
    $queue = new PDO('sqlite:'.$dir.'/queue.sqlite3');
    chmod($dir.'/queue.sqlite3', 0600);
    schema($queue);
    enqueue($queue, ['id'=>'at-start','body'=>'fixture'], 'ЖК', $active);
    enqueue($queue, ['id'=>'at-end','body'=>'fixture'], 'ЖК', $first);
    $summary = siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first);
    check($summary['accepted'] === 1 && $summary['delivery']['telegram']['waiting'] === 1, 'Half-open period; unique leads');
    $journal->exec("UPDATE coverage SET cutoff=$first WHERE kind='journal'");
    check(siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first) === null, 'Truncated period is unavailable');
    sql($journal, "INSERT INTO notices(ts,site,stage,code) VALUES(?,'dom-u-morya','captcha','incident'),(?,'dom-u-morya','captcha','recovered')", [$first, $first+1]);
    stageNotices($db, ['dom-u-morya'=>$dir], $active, $first+2);
    stageNotices($db, ['dom-u-morya'=>$dir], $active, $first+3);
    check((int)sql($db, "SELECT COUNT(*) FROM report_mail WHERE category='incident'")->fetchColumn() === 2, 'Incident and recovery staged once');
} finally {
    unset($queue, $journal);
    foreach (glob($dir.'/*') as $file) unlink($file);
    rmdir($dir);
}
if (!empty($argv[1])) {
    $normal = array_fill_keys(array_keys(SiteLeads\REPORT_SITES), $healthy);
    $normal['dom-u-morya']['accepted'] = 2;
    $normal['dom-u-morya']['delivery']['mail']['delivered'] = 2;
    $normal['dom-u-morya']['delivery']['telegram']['delivered'] = 2;
    file_put_contents($argv[1].'/report-normal.txt', reportDocument($active, $first, 1, false, $normal)['body']."\n");
    file_put_contents($argv[1].'/report-problems.txt', $overdue."\n");
}
echo "PASS: Moscow cutoffs, startup, conditional/report catch-up, missing data, SMTP dedup and incidences\n";
