<?php
declare(strict_types=1);

require __DIR__.'/../api/lead-delivery.php';
require __DIR__.'/../api/lead-operations.php';

use function SiteLeads\{captcha, drain, enqueue, group, journal, logEvent, maintenance, privateDatabase, reconcile,
    rotate, schema, sql, states, telegram, telegramParts};

function check(bool $test, string $failure): void
{
    if (!$test) throw new RuntimeException($failure);
}

umask(0077);
$dir = sys_get_temp_dir().'/lead-'.bin2hex(random_bytes(6));
mkdir($dir, 0700);
try {
    $db = privateDatabase($dir.'/queue.sqlite3');
    schema($db);
    $now = time();
    $text = str_repeat("Строка & <a> [_] 😀\n", 600);
    $lead = ['id' => str_repeat('a', 32), 'body' => $text];
    $parts = telegramParts($lead, 'ЖК «Фикстура»');
    check(count($parts) > 2, 'Long text splits');
    $joined = '';
    foreach ($parts as $index => $part) {
        check(strlen(mb_convert_encoding($part, 'UTF-16LE')) / 2 <= 4096, 'Maximum Telegram units');
        check(str_contains($part, 'Часть '.($index+1).'/'.count($parts)), 'Order markers');
        $joined .= explode("\n\n", $part, 2)[1];
    }
    check($joined === $text, 'Text/emoji preserved; no markup encoding needed');
    check(captcha(['server_key'=>'ysc2_fixture'], 'token', 'example.invalid',
        static fn(): array => [0,200,['status'=>'ok','host'=>'other.invalid']]) === 'captcha_rejected', 'Unexpected host');
    check(captcha(['server_key'=>'ysc2_fixture'], 'token', 'example.invalid',
        static fn(): array => [0,200,['status'=>'ok','host'=>'']]) === 'captcha_unavailable', 'Missing host');
    $cfg = ['bot_token'=>'123:synthetic', 'bot_username'=>'FixtureBot'];
    $fake = static function (string $url, array $fields): array {
        return match (basename($url)) {
            'getMe' => [0,200,['ok'=>true,'result'=>['id'=>123,'username'=>'FixtureBot']]],
            'getChat' => $fields['chat_id'] === '-5' ? [0,400,['parameters'=>['migrate_to_chat_id'=>-100000000005]]]
                : [0,200,['ok'=>true,'result'=>['id'=>-100000000005,'type'=>'supergroup','title'=>SiteLeads\GROUP_TITLE,
                    'permissions'=>['can_send_messages'=>true]]]],
            'getChatMember' => [0,200,['ok'=>true,'result'=>['user'=>['id'=>123],'status'=>'member']]],
            'sendMessage' => throw new RuntimeException('Unexpected fixture request'),
        };
    };
    check(group($cfg['bot_token'], '-5', $cfg['bot_username'], $fake) === '-100000000005', 'Verified migrated group and send rights');
    check(group($cfg['bot_token'], '-5', 'OtherBot', $fake) === null, 'Different bot rejected');
    check(telegram($cfg, '<b>&[x]', '-5', static function ($url, $fields) {
        check($fields['parse_mode'] === 'HTML' && $fields['text'] === '<b>&lt;b&gt;&amp;[x]</b>', 'Escaped Telegram HTML');
        return [0,200,['ok'=>true,'result'=>['message_id'=>42]]];
    }) === ['SENT','confirmed',0,'42','-5'], 'Confirmed message id retained');
    check(telegram($cfg, 'test', '-5', static fn() => [28,0,null])[0] === 'UNCERTAIN', 'Post timeout is ambiguous');
    check(telegram($cfg, 'test', '-5', static fn() => [0,429,['ok'=>false,'error_code'=>429,'parameters'=>['retry_after'=>137]]]) ===
        ['PENDING','retry_after',137], 'Retry-After respected');
    check(telegram($cfg, 'test', '-5', static fn() => [0,403,['ok'=>false,'error_code'=>403]])[0] === 'FAILED', 'Permanent rejection');

    enqueue($db, $lead, 'ЖК «Фикстура»', $now);
    $noop = static fn() => null;
    drain($db, $dir, 'telegram', static fn() => ['FAILED','telegram_rejected'], $noop);
    $db = privateDatabase($dir.'/queue.sqlite3');
    drain($db, $dir, 'mail', static fn() => ['SENT','confirmed'], $noop);
    check(states($db, $lead['id']) === ['mail'=>'SENT','telegram'=>'FAILED'], 'Mail independent of Telegram');
    drain($db, $dir, 'mail', static fn() => throw new RuntimeException('Resent confirmed mail'), $noop);
    maintenance($db, $now + 90 * 86400, 1);
    check(sql($db, 'SELECT payload FROM lead_outbox WHERE id=?', [$lead['id']])->fetchColumn() !== '', 'Unfinished retained');

    $second = ['id'=>str_repeat('b',32),'body'=>'Обращение'];
    enqueue($db, $second, 'ЖК «Фикстура»', $now);
    sql($db, "UPDATE lead_deliveries SET state='SENDING' WHERE id=? AND channel='telegram'", [$second['id']]);
    $db = privateDatabase($dir.'/queue.sqlite3');
    $called = false;
    drain($db, $dir, 'telegram', static function () use (&$called) {
        $called = true;
        return ['SENT','confirmed',0,'12','-5'];
    }, $noop);
    check(!$called && states($db, $second['id'])['telegram'] === 'UNCERTAIN', 'Interrupted transport is never replayed');
    check(reconcile($db, ['', 'resolve', $second['id'], 'telegram', '0', 'sent', '12']) === 0, 'Manual reconciliation');
    drain($db, $dir, 'mail', static fn() => ['PENDING','smtp_rejected'], $noop);
    check(states($db, $second['id']) === ['mail'=>'PENDING','telegram'=>'SENT'], 'Telegram independent of mail');
    sql($db, "UPDATE lead_deliveries SET due=0 WHERE id=? AND channel='mail'", [$second['id']]);
    drain($db, $dir, 'mail', static fn() => ['SENT','confirmed'], $noop);
    maintenance($db, $now+2*86400, 1);
    check(sql($db, 'SELECT payload FROM lead_outbox WHERE id=?', [$second['id']])->fetchColumn() === '', 'Completed payload erased');
    maintenance($db, $now+15*86400, 1);
    check(sql($db, 'SELECT payload FROM lead_outbox WHERE id=?', [$second['id']])->fetchColumn() === false, 'Metadata expires');

    foreach ([false,false,false,false,true,true] as $healthy) {
        logEvent($dir, 'dom-u-morya', '-', 'captcha', $healthy ? 'verified' : 'captcha_unavailable', [], $healthy);
    }
    $journal = journal($dir);
    $seq = sql($journal,'SELECT code FROM notices ORDER BY seq')->fetchAll(PDO::FETCH_COLUMN);
    check($seq === ['incident','recovered'], 'One incident and one recovery notice');
    for ($i=0; $i<5; $i++) SiteLeads\recordProbe($journal, $dir, 'dom-u-morya', 'mail', true);
    check((int)sql($journal, "SELECT COUNT(*) FROM events WHERE stage='smtp_config'")->fetchColumn() === 1,
        'Routine health samples do not push out event history');
    for ($i=0; $i<3; $i++) SiteLeads\recordProbe($journal, $dir, 'dom-u-morya', 'captcha_probe', false);
    check((int)sql($journal, "SELECT COUNT(*) FROM notices WHERE code='incident'")->fetchColumn() === 2,
        'Probes detect outages without form traffic');
    sql($journal, "INSERT INTO events(ts,site,id,stage,code) VALUES(?,'test','old','form','honeypot')", [$now-15*86400]);
    $journal->exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<=4200)
        INSERT INTO events(ts,site,id,stage,code) SELECT unixepoch(),'test','-','form','honeypot' FROM n");
    rotate($journal, $now);
    check((int)sql($journal,'SELECT COUNT(*) FROM events')->fetchColumn() <= 4096, 'Bounded journal');
    check(!sql($journal, "SELECT 1 FROM events WHERE id='old'")->fetchColumn(), 'Journal deletes records older than 14 days');
    $pageSize = (int)$journal->query('PRAGMA page_size')->fetchColumn();
    $maximum = (int)$journal->query('PRAGMA max_page_count')->fetchColumn();
    check($pageSize * $maximum <= SiteLeads\JOURNAL_BYTES, 'Explicit on-disk journal cap');
    echo "PASS: Telegram formatting, migration, independent delivery, retry, uncertainty, restart, incidents and retention\n";
} finally {
    unset($journal, $db);
    foreach (glob($dir.'/*') as $path) unlink($path);
    rmdir($dir);
}
