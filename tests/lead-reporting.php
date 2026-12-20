<?php
declare(strict_types=1);
require __DIR__.'/../api/lead-delivery.php';
require __DIR__.'/../api/lead-operations.php';
require __DIR__.'/../api/lead-reporting.php';
use function SiteLeads\{enqueue, journal, reportBoundary, reportDocument, reportingSchema, relaySchema, schema, sendReports, siteSummary, sql, stageNotices, stageReport};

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
    'check'=>['SmartCaptcha — API ответил на диагностический запрос','Почта — обработчик доступен','Telegram — VPS, связь с Jino и права группы подтверждены (09.12.2026 09:29 МСК)']];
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
$sample = $rows;
$sample['dom-u-morya']['accepted'] = 1;
$sample['dom-u-morya']['recovered'] = ['mail'=>'Почта снова работает. Неудачных попыток — 6.'];
$sample['dom-u-morya']['technical'] = 6;
$sample['dom-u-morya']['delivery']['mail']['delivered'] = 1;
$sample['dom-u-morya']['delivery']['telegram']['delivered'] = 1;
$brief = reportDocument($active, $first, 7, false, $sample);
check($brief['send'] && str_contains($brief['subject'], 'Действий не требуется')
    && str_contains($brief['body'], 'Почта снова работает. Неудачных попыток — 6')
    && str_contains($brief['body'], 'Принято заявок — 1') && !str_contains($brief['body'], 'кварталы')
    && str_contains($brief['body'], 'Почта — 1 · Telegram — 1') && strlen($brief['body']) < 700, 'Six retries are not six leads, quiet sites omitted');
$sample['zhk-u']['accepted'] = 1;
$sample['zhk-u']['routes']['private_review_verified'] = 1;
$sample['dom-u-morya']['routes']['private_review_unverified'] = 1;
$brief = reportDocument($active,$first,7,false,$sample);
check(str_contains($brief['subject'],'Проверьте заявки') && str_contains($brief['body'],'Из них на проверку — 2')
    && str_contains($brief['body'],'на проверку с капчей 1') && str_contains($brief['body'],'на проверку без капчи 1'),
    'Private reviews included in total exactly once');
unset($rows['zhk-u']);
$rows['dom-u-morya']['counts']['captcha_unavailable'] = 2;
$rows['dom-u-morya']['delivery']['mail']['waiting'] = 1;
$rows['dom-u-morya']['delivery']['telegram']['uncertain'] = 1;
$rows['dom-u-morya']['attention'] = true;
$rows['dom-u-morya']['check'][2] = 'Telegram — нет свежего сигнала VPS';
$rows['sadovye-kvartaly']['check'][2] = 'Telegram — VPS не подтвердил группу или права бота (15.12.2026 10:28 МСК)';
$rows['sadovye-kvartaly']['attention'] = true;
$rows['sadovye-kvartaly']['problems'] = ['Telegram — VPS не подтвердил группу или права бота'];
stageReport($db, $active, $first+6*86400+3600, static fn() => $rows);
check($count() === 4, 'One report covers missed boundaries');
$overdue = sql($db,'SELECT body FROM report_mail ORDER BY ts DESC LIMIT 1')->fetchColumn();
check(str_contains($overdue,'просроченный') && str_contains($overdue,'с 12.12.2026 09:30 до 15.12.2026 09:30'), 'Explicit catch-up period');
check(str_contains($overdue,'данные недоступны') && str_contains($overdue,'ошибок проверки капчи 2'), 'Missing site and technical errors');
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
    foreach (['captcha_unavailable', 'captcha_settings_unavailable', 'captcha_widget_unavailable', 'captcha_rejected', 'captcha_legacy_unverified'] as $code) {
        sql($journal, "INSERT INTO events(ts,site,id,stage,code) VALUES(?,'dom-u-morya','fixture','captcha',?)", [$active, $code]);
    }
    $summary = siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first);
    check($summary['accepted'] === 1 && $summary['counts']['captcha_unavailable'] === 3
        && $summary['counts']['captcha_rejected'] === 1
        && $summary['counts']['captcha_legacy_unverified'] === 1, 'Unverified requests, technical fallbacks and blocks are distinct');
    $document = reportDocument($active, $first, 4, false, array_fill_keys(array_keys(SiteLeads\REPORT_SITES), $summary));
    check($document['send'] && str_contains($document['body'], 'ошибок проверки капчи 3')
        && str_contains($document['body'], 'не прошли капчу 1')
        && str_contains($document['body'], 'запросов со старой формы 1'), 'Fallbacks and unverified requests appear in the report');
    $legacyOnly = $healthy;
    $legacyOnly['accepted'] = 1;
    $legacyOnly['counts']['captcha_legacy_unverified'] = 1;
    $document = reportDocument($active, $first, 4, false, array_fill_keys(array_keys(SiteLeads\REPORT_SITES), $legacyOnly));
    check(!$document['send'] && str_contains($document['body'], 'запросов со старой формы 1'),
        'A resolved legacy request alone keeps the existing conditional schedule');
    $flags = ['telegram_transport'=>'vps', 'delivery_enabled'=>true, 'access_approved'=>true, 'telegram_target'=>str_repeat('a', 64)];
    sql($journal, "INSERT INTO health(stage,ts,code) VALUES('telegram',?,'verified')", [$first]);
    $summary = siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first, $flags);
    check(in_array('Telegram — нет свежего сигнала VPS', $summary['check'], true), 'Direct diagnostics do not pass for VPS');
    relaySchema($queue);
    sql($queue, "UPDATE lead_relay_state SET target=?,heartbeat=?,health='relay_verified'", [$flags['telegram_target'], $first-720]);
    $summary = siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first, $flags);
    check(str_contains(implode(' ', $summary['check']), 'связь с Jino и права группы подтверждены'), 'Matching VPS heartbeat confirms transport and group');
    sql($queue, "UPDATE lead_relay_state SET health='relay_group_unavailable'");
    $summary = siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first, $flags);
    check(str_contains(implode(' ', $summary['check']), 'не подтвердил группу или права'), 'VPS group failure is explicit');
    sql($queue, "UPDATE lead_relay_state SET heartbeat=?,health='relay_verified'", [$first-721]);
    $summary = siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first, $flags);
    check(in_array('Telegram — нет свежего сигнала VPS', $summary['check'], true), 'Stale VPS heartbeat is missing data');
    // Отчёт №2. Проверка и запись в журнал могут оказаться по разные стороны 09:30.
    $from = when('2026-12-10 09:30');
    $to = when('2026-12-11 09:30');
    foreach (['confirmed','technical','legacy','old','race','next'] as $id) {
        enqueue($queue, ['id'=>$id,'body'=>'fixture'], 'ЖК', $id === 'next' ? $to : $to-1);
    }
    $queue->exec("UPDATE lead_deliveries SET state='SENT',updated=$to");
    $event = static fn($ts,$id,$stage,$code) => sql($journal,
        "INSERT INTO events(ts,site,id,stage,code) VALUES(?,'test',?,?,?)", [$ts,$id,$stage,$code]);
    foreach (['confirmed'=>'verified','technical'=>'captcha_widget_unavailable','legacy'=>'captcha_legacy_unverified',
        'race'=>'verified','next'=>'verified'] as $id=>$code) $event($to+1,$id,'accepted_captcha',$code);
    $event($to,'confirmed','accepted_captcha','verified');
    $event($to,'race','accepted_captcha','captcha_unavailable');
    $event($from,'old','captcha','verified');
    $event($from,'old','accept','replay');
    $event($from,'-','form','trap_missing');
    $event($from,'-','form','trap_invalid');
    $event($from,'-','form','honeypot');
    $event($from+300,'-','telegram_check','relay_missing');
    $event(when('2026-12-11 04:11'),'-','telegram_check','relay_api_unavailable');
    foreach (['mail'=>'ok','maintenance'=>'ok','captcha_probe'=>'reachable'] as $stage=>$code) {
        sql($journal,'INSERT OR REPLACE INTO health VALUES(?,?,?)',[$stage,$to-($stage==='mail'?600:1800),$code]);
    }
    $queue->exec("UPDATE lead_relay_state SET heartbeat=$to,health='relay_verified'");
    $summary = siteSummary($dir, $dir.'/queue.sqlite3', $from, $to, $to+2, $flags);
    check($summary['accepted'] === 5 && $summary['captcha'] === ['verified'=>1,'technical'=>1,'legacy'=>1,'unknown'=>2],
        'Only committed IDs, no inference from attempts, conflicts unknown');
    check($summary['counts']['honeypot'] === 1 && $summary['counts']['other_attempts'] === 2, 'Form reasons');
    check(siteSummary($dir,$dir.'/queue.sqlite3',$to,$to+86400,$to+86400,$flags)['captcha']['verified'] === 1, 'Next period');
    $render = static fn($row) => reportDocument($from,$to,4,false,array_fill_keys(array_keys(SiteLeads\REPORT_SITES),$row));
    $doc = $render($summary);
    check($doc['send'] && !$summary['attention'] && $summary['technical'] === 2
        && str_contains($doc['body'],'Связь с Telegram снова работает. Неудачных попыток — 2')
        && !str_contains($doc['body'],'незавершённая доставка'), 'Recovered diagnostics');
    $queue->exec("UPDATE lead_relay_state SET health='relay_api_unavailable'");
    $doc = $render(siteSummary($dir,$dir.'/queue.sqlite3',$from,$to,$to+2,$flags));
    check(str_contains($doc['body'],'Telegram — VPS не получил ответ') && !str_contains($doc['body'],'Telegram снова работает')
        && !str_contains($doc['body'],'незавершённая доставка'), 'Live failure without pending jobs');
    $queue->exec("UPDATE lead_deliveries SET state='UNCERTAIN' WHERE channel='mail' AND id='old'");
    $doc = $render(siteSummary($dir,$dir.'/queue.sqlite3',$from,$to,$to+2,$flags));
    check(str_contains($doc['body'],'Почта — доставка не подтверждена') && str_contains($doc['body'],'доставка не подтверждена 1'), 'Active channel');
    $retry = new PDO('sqlite::memory:');
    reportingSchema($retry);
    stageReport($retry,$from,$to,$lookup);
    sendReports($retry,$to,static fn()=>'failed');
    stageReport($retry,$from,$to+1800,$lookup);
    sendReports($retry,$to+1800,static fn()=>'accepted');
    check(sql($retry,"SELECT COUNT(*) FROM report_mail WHERE state='SENT' AND attempts=2")->fetchColumn() === 1
        && sql($retry,'SELECT boundary FROM report_cursor')->fetchColumn() === $to, 'Retry retains cursor');
    $journal->exec("UPDATE coverage SET cutoff=$first WHERE kind='journal'");
    check(siteSummary($dir, $dir.'/queue.sqlite3', $active, $first, $first) === null, 'Truncated period is unavailable');
    sql($journal, "INSERT INTO notices(ts,site,stage,code) VALUES(?,'dom-u-morya','captcha','incident'),(?,'dom-u-morya','captcha','recovered')", [$first, $first+1]);
    stageNotices($db, ['dom-u-morya'=>$dir], $active, $first+2);
    stageNotices($db, ['dom-u-morya'=>$dir], $active, $first+3);
    check((int)sql($db, "SELECT COUNT(*) FROM report_mail WHERE category='incident'")->fetchColumn() === 2, 'Incident and recovery staged once');
    sql($journal, "INSERT INTO notices(ts,site,stage,code) VALUES(?,'dom-u-morya','mail','incident'),(?,'dom-u-morya','mail','recovered')", [$first+4, $first+5]);
    stageNotices($db, ['dom-u-morya'=>$dir], $active, $first+6);
    check((int)sql($db, "SELECT COUNT(*) FROM report_mail WHERE category='incident' AND subject LIKE '%Задержка писем%'")->fetchColumn() === 2
        && (int)sql($db, "SELECT COUNT(*) FROM report_mail WHERE body LIKE '%Проверьте Telegram.%'")->fetchColumn() === 1,
        'Mail delay is not presented as a form outage');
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
echo "PASS: Moscow cutoffs, startup, conditional/report catch-up, missing data, SMTP dedup, VPS heartbeat and incidents\n";
